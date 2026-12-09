import { type EmployeeId, requirePermission, Today, UnitOfWork } from '@arv/kernel';
import { OrgApi } from '@arv/org';
import { type ImportedProjectInfo, ProjectsApi } from '@arv/projects';
import { Effect, Option } from 'effect';
import type { IsoDate } from '../domain/allocation';
import {
  ImportAlreadyCompleted,
  ImportConfirmationRequired,
  ImportFileInvalid,
} from '../domain/errors';
import { type ImportRowProject, queueImport } from '../domain/import-queue';
import { projectKey } from '../domain/import-rows';
import { EDIT_ALLOCATIONS } from '../permissions';
import { changedBy } from './allocations/context';
import { importQueueOf, loadQueue, storeNewWrites } from './allocations/queue';
import { planImport, requireImportPermissions } from './import-preview';
import { newAllocationId } from './new-id';
import { ImportRunRepository, type StoredImportRun } from './ports';

/** The uploaded spreadsheet: read only after the access and one-time checks pass. */
export interface SpreadsheetUpload {
  readonly size: number;
  readonly text: () => Promise<string>;
}

/** What the upload carries: the file and whether the user confirmed the preview (ADR-0010). */
export interface ImportUploadInput {
  readonly file: SpreadsheetUpload;
  readonly confirm: boolean;
}

/** Far above any planning spreadsheet of 2,000 rows (QS-8); larger uploads are not read at all. */
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

/** The file's text; too large or unreadable → `ImportFileInvalid`. */
const readUpload = (file: SpreadsheetUpload) =>
  file.size > MAX_IMPORT_BYTES
    ? Effect.fail(
        new ImportFileInvalid({
          message: `The file is larger than ${MAX_IMPORT_BYTES / 1024 / 1024} MB`,
        }),
      )
    : Effect.tryPromise({
        try: () => file.text(),
        catch: () => new ImportFileInvalid({ message: 'The file could not be read as text' }),
      });

/** AC-32: fails `ImportAlreadyCompleted` once a run is recorded. */
const requireNoCompletedImport = Effect.flatMap(ImportRunRepository, (runs) =>
  runs.findCompleted(),
).pipe(
  Effect.flatMap(
    Option.match({
      onNone: () => Effect.void,
      onSome: (run) => Effect.fail(new ImportAlreadyCompleted({ completedAt: run.createdAt })),
    }),
  ),
);

/**
 * Flow 13 (AC-30–AC-33, ADR-0010): the one-time import of the planning spreadsheet. The file is
 * never stored: confirming uploads it again, and everything is recomputed on fresh data.
 *
 * - Missing any import permission → `ImportPermissionsMissing` naming each (AC-33), nothing read.
 * - An import already completed → `ImportAlreadyCompleted` (AC-32).
 * - Unreadable file → `ImportFileInvalid`; problem rows → `ImportProblemRows` (AC-31).
 * - Not confirmed → `ImportConfirmationRequired` carrying the preview (AC-30).
 * - Confirmed → in one unit of work: the org records and teams, the projects, then each person's
 *   allocations through the save path of every allocation command (T08): the person's lock and
 *   queue (`loadQueue`), their rows laid out by the aggregate (`queueImport`: leave, then work in
 *   file order, ripple and split applied) and the writes stored by `storeNewWrites` with an
 *   `imported` history entry each — and the completed run, all stamped with the importing user.
 *   Any failure rolls everything back; a concurrent second import loses on the one-time index.
 */
export const importSpreadsheet = (input: ImportUploadInput) =>
  Effect.gen(function* () {
    yield* requireImportPermissions;
    const actor = yield* changedBy;
    yield* requireNoCompletedImport;
    const text = yield* readUpload(input.file);

    if (!input.confirm) {
      const { preview } = yield* planImport(text);
      return yield* new ImportConfirmationRequired(preview);
    }

    const unitOfWork = yield* UnitOfWork;
    return yield* unitOfWork.transactional(
      Effect.gen(function* () {
        // Read again inside the transaction: the plan must hold on the data it commits against.
        yield* requireNoCompletedImport;
        const planned = yield* planImport(text);
        const org = yield* OrgApi;
        const projectsApi = yield* ProjectsApi;
        const runs = yield* ImportRunRepository;
        const today = (yield* (yield* Today).date) as IsoDate;

        // The plan was checked against AC-20 and the team names a moment ago, in this same
        // transaction: a refusal now is a bug, not a user error.
        const imported = yield* org
          .importRecords({ teams: [], records: planned.records }, actor)
          .pipe(Effect.orDie);
        const employeeIds = new Map<string, EmployeeId>();
        planned.plan.resources.forEach((resource, i) => {
          const record = imported.records[i];
          if (record === undefined)
            throw new Error(`import created no record for row ${resource.firstRow}`);
          employeeIds.set(resource.fullName, record.employeeId);
        });

        const projects = yield* projectsApi.importProjects(planned.projects);
        const byKey = new Map<string, ImportedProjectInfo>(
          projects.map((p) => [projectKey(p.name), p]),
        );
        const projectOf = (key: string): ImportRowProject => {
          const project = byKey.get(key);
          if (project === undefined) throw new Error(`import created no project «${key}»`);
          return {
            id: project.id,
            name: project.name,
            isLeave: project.type === 'leave',
            closeDate: project.closeDate as IsoDate | null,
          };
        };

        let allocationsCreated = 0;
        for (const resource of planned.plan.resources) {
          const rows = planned.allocations.filter((a) => a.employee === resource.fullName);
          if (rows.length === 0) continue;
          const employeeId = employeeIds.get(resource.fullName) as EmployeeId;
          const queue = yield* loadQueue(
            employeeId,
            today,
            rows.flatMap((r) => (r.kind === 'leave' ? [r.startsOn, r.endsOn] : [r.startsOn])),
            [...new Set(rows.map((r) => r.projectKey))].flatMap((key) => byKey.get(key) ?? []),
          ).pipe(Effect.orDie);
          const queued = queueImport(
            importQueueOf(queue),
            resource,
            rows,
            projectOf,
            newAllocationId,
          );
          // The same rows passed the preview a moment ago, in this transaction: a refusal now is a bug.
          if (queued.problems.length > 0) {
            return yield* Effect.dieMessage(
              `import row ${queued.problems[0]?.row} refused at commit: ${queued.problems[0]?.message}`,
            );
          }
          yield* storeNewWrites(queue, queued.writes, actor);
          allocationsCreated += queued.writes.filter((w) => w.before === null).length;
        }

        return yield* runs.insert({
          importedBy: actor,
          employeeRecordsCreated: imported.records.length,
          projectsCreated: projects.filter((p) => p.created).length,
          allocationsCreated,
        });
      }),
    );
  });

/**
 * `getImportStatus` (AC-32): the completed run, if any. Requires `scheduling:edit-allocations`; the
 * web offers the import only while there is none.
 */
export const getImportStatus = Effect.gen(function* () {
  yield* requirePermission(EDIT_ALLOCATIONS);
  const runs = yield* ImportRunRepository;
  return yield* runs.findCompleted();
});

export type { StoredImportRun };
