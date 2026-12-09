import { Database, type DbError, query } from '@arv/db';
import { EmployeeId, ProjectId, UserId } from '@arv/kernel';
import { and, asc, eq, gte, lt, min } from 'drizzle-orm';
import { Effect, Layer } from 'effect';
import { AllocationHistoryRepository, type StoredTermsHistoryEntry } from '../application/ports';
import { AllocationId } from '../domain/allocation';
import {
  type ChangeKind as TermsChangeKind,
  HistoryEntry as TermsHistoryEntry,
} from '../domain/effort-allocation';
import { decodeTerms, encodeSnapshot, encodeTerms } from './history-snapshot';
import { allocationHistory } from './schema';

type Row = typeof allocationHistory.$inferSelect;

/** Rows per batched INSERT in `appendMany`. */
const BATCH_SIZE = 1000;

/** A row as a start + estimate entry; a row the decoder refuses is a defect. */
const toStoredTerms = (row: Row): StoredTermsHistoryEntry => {
  const projectId = ProjectId.make(row.projectId);
  return {
    id: row.id,
    allocationId: AllocationId.make(row.allocationId),
    employeeId: EmployeeId.make(row.employeeId),
    projectId,
    changedBy: UserId.make(row.changedBy),
    createdAt: row.createdAt,
    entry: new TermsHistoryEntry({
      changeKind: row.changeKind as TermsChangeKind,
      before: decodeTerms(row.beforeValues, projectId),
      after: decodeTerms(row.afterValues, projectId),
      splitOf: row.splitOf === null ? null : AllocationId.make(row.splitOf),
      joinedInto: row.joinedInto === null ? null : AllocationId.make(row.joinedInto),
    }),
  };
};

const byCreatedAt = (allocationId: AllocationId, since: Date) =>
  and(eq(allocationHistory.allocationId, allocationId), gte(allocationHistory.createdAt, since));

export const DrizzleAllocationHistoryRepositoryLive = Layer.effect(
  AllocationHistoryRepository,
  Effect.gen(function* () {
    // Resolved once, so the port's methods have no requirements. DB failures become defects.
    const database = yield* Database;
    const run = <A>(effect: Effect.Effect<A, DbError, Database>) =>
      effect.pipe(Effect.provideService(Database, database), Effect.orDie);

    return {
      // 9 bind parameters a row, well below Postgres's 65,535. No effective date: nothing is
      // effective-dated any more (ADR-0001).
      appendTerms: (entries) =>
        run(
          query(async (db) => {
            for (let i = 0; i < entries.length; i += BATCH_SIZE) {
              await db.insert(allocationHistory).values(
                entries.slice(i, i + BATCH_SIZE).map((e) => ({
                  allocationId: e.allocationId,
                  employeeId: e.employeeId,
                  projectId: e.projectId,
                  changeKind: e.entry.changeKind,
                  effectiveFrom: null,
                  beforeValues: encodeTerms(e.entry.before),
                  afterValues: encodeTerms(e.entry.after),
                  splitOf: e.entry.splitOf,
                  joinedInto: e.entry.joinedInto,
                  changedBy: e.changedBy,
                })),
              );
            }
          }),
        ),
      listTermsForAllocation: (allocationId, since) =>
        run(
          query((db) =>
            db
              .select()
              .from(allocationHistory)
              .where(byCreatedAt(allocationId, since))
              .orderBy(asc(allocationHistory.createdAt), asc(allocationHistory.id)),
          ),
        ).pipe(Effect.map((rows) => rows.map(toStoredTerms))),
      append: ({ allocationId, employeeId, projectId, entry, changedBy }) =>
        run(
          query((db) =>
            db.insert(allocationHistory).values({
              allocationId,
              employeeId,
              projectId,
              changeKind: entry.changeKind,
              effectiveFrom: entry.effectiveFrom,
              beforeValues: encodeSnapshot(entry.before),
              afterValues: encodeSnapshot(entry.after),
              changedBy,
            }),
          ),
        ),
      // Batched for the import (flow 13): 8 bind parameters a row, well below Postgres's 65,535.
      appendMany: (entries) =>
        run(
          query(async (db) => {
            for (let i = 0; i < entries.length; i += BATCH_SIZE) {
              await db.insert(allocationHistory).values(
                entries.slice(i, i + BATCH_SIZE).map((e) => ({
                  allocationId: e.allocationId,
                  employeeId: e.employeeId,
                  projectId: e.projectId,
                  changeKind: e.entry.changeKind,
                  effectiveFrom: e.entry.effectiveFrom,
                  beforeValues: encodeSnapshot(e.entry.before),
                  afterValues: encodeSnapshot(e.entry.after),
                  changedBy: e.changedBy,
                })),
              );
            }
          }),
        ),
      deleteBefore: (cutOff) =>
        run(
          query((db) =>
            db
              .delete(allocationHistory)
              .where(lt(allocationHistory.createdAt, cutOff))
              .returning({ id: allocationHistory.id }),
          ),
        ).pipe(Effect.map((rows) => rows.length)),
      // `idx_allocation_history_created_at`: the index's first entry.
      oldestCreatedAt: () =>
        run(
          query((db) =>
            db.select({ oldest: min(allocationHistory.createdAt) }).from(allocationHistory),
          ),
        ).pipe(Effect.map((rows) => rows[0]?.oldest ?? null)),
    };
  }),
);
