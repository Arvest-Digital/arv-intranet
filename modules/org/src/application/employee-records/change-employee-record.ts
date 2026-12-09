import { type EmployeeId, requirePermission, UnitOfWork, type UserId } from '@arv/kernel';
import { Effect, Option } from 'effect';
import type { CalendarDate, IsoWeekday } from '../../domain/calendar';
import {
  checkVersion,
  type EmployeeName,
  type EmployeeRecord,
  EmployeeRecordVersionConflict,
  type EmployeeTerms,
  validateEmployeeTerms,
} from '../../domain/employee-record';
import { EmployeeRecordNotFound, ReflowConfirmationRequired } from '../../domain/errors';
import type { TeamId } from '../../domain/team';
import { MANAGE_EMPLOYEE_RECORDS } from '../../permissions';
import { EmployeeRecordRepository, type ScheduleChange, ScheduleReflowHook } from '../ports';
import { changedBy } from './changed-by';
import { requireLogin, requireTeam } from './references';

/**
 * An edit as the form sends it: fields left out keep their value, `null` clears a nullable one
 * (openapi `EmployeeRecordChange`). Linking or unlinking a login is an edit of `userId`.
 */
export interface EmployeeRecordChange {
  /** The version the form was opened at (sad §8 Concurrency). */
  readonly version: number;
  readonly fullName?: EmployeeName;
  readonly userId?: UserId | null;
  readonly teamId?: TeamId | null;
  readonly contractMinutes?: number | null;
  readonly workingDays?: ReadonlyArray<IsoWeekday>;
  readonly employmentStart?: CalendarDate | null;
  readonly employmentEnd?: CalendarDate | null;
  /** Minutes from midnight; changes the working hours only, never capacity (AC-27). */
  readonly workingDayStart?: number;
  /** The user saw what the change moves and confirms it (schedule-effort-allocations T09). */
  readonly confirm?: boolean;
}

/** `change[key]` when the form sent it, else the record's current value. */
const pick = <K extends keyof EmployeeRecordChange & keyof EmployeeRecord>(
  change: EmployeeRecordChange,
  record: EmployeeRecord,
  key: K,
) => (change[key] === undefined ? record[key] : change[key]) as EmployeeRecord[K];

/**
 * The terms a person's work is laid out over changed: contract hours, working days, working-day
 * start or employment period (schedule-effort-allocations D-07).
 */
const workingTimeChanged = (record: EmployeeTerms, terms: EmployeeTerms): boolean =>
  record.contractMinutes !== terms.contractMinutes ||
  record.workingDays.join() !== terms.workingDays.join() ||
  record.workingDayStart !== terms.workingDayStart ||
  record.employmentStart !== terms.employmentStart ||
  record.employmentEnd !== terms.employmentEnd;

const termsOf = (record: EmployeeTerms): EmployeeTerms => ({
  contractMinutes: record.contractMinutes,
  workingDays: record.workingDays,
  employmentStart: record.employmentStart,
  employmentEnd: record.employmentEnd,
  workingDayStart: record.workingDayStart,
});

/**
 * Flow 9: edits an employee record, including linking or unlinking its login (AC-19, AC-19a).
 *
 * - Missing `org:manage-employee-records` → `PermissionDenied`, nothing read (AC-22).
 * - Gone → `EmployeeRecordNotFound`; opened at an older version → `EmployeeRecordVersionConflict`
 *   carrying the current values and who changed them (sad §8).
 * - Every broken AC-20 / AC-27b rule at once → `InvalidEmployeeRecord`.
 * - A login linked to another record → `LoginAlreadyLinked` naming it (AC-19b).
 * - New contract hours, working days, working-day start or employment period that would move
 *   scheduled work → `ReflowConfirmationRequired` naming how many allocations, unless `confirm`
 *   (schedule-effort-allocations D-07, T09).
 * - Saved: in the same unit of work, scheduling lays the person's work out again over the new
 *   terms from today on (D-08), each moved allocation `reflowed`; a new or earlier employment end
 *   trims the estimates past it (`trimmed`, D-17). History is attributed to the user.
 */
export const changeEmployeeRecord = (id: EmployeeId, change: EmployeeRecordChange) =>
  Effect.gen(function* () {
    yield* requirePermission(MANAGE_EMPLOYEE_RECORDS);
    const actor = yield* changedBy;
    const records = yield* EmployeeRecordRepository;
    const reflow = yield* ScheduleReflowHook;
    const unitOfWork = yield* UnitOfWork;

    return yield* unitOfWork.transactional(
      Effect.gen(function* () {
        const found = yield* records.findById(id);
        if (Option.isNone(found)) return yield* new EmployeeRecordNotFound({ id });
        const current = yield* checkVersion(found.value, change.version);

        // `current` lets a record that predates the «ends by 24:00» rule take edits that leave
        // its start, hours and days alone (AC-27b).
        const terms = yield* validateEmployeeTerms(
          {
            contractMinutes: pick(change, current, 'contractMinutes'),
            workingDays: pick(change, current, 'workingDays'),
            employmentStart: pick(change, current, 'employmentStart'),
            employmentEnd: pick(change, current, 'employmentEnd'),
            workingDayStart: pick(change, current, 'workingDayStart'),
          },
          current,
        );
        const userId = pick(change, current, 'userId');
        const teamId = pick(change, current, 'teamId');
        // Only a newly named team or login is looked up; the current ones were checked when set.
        if (teamId !== current.teamId) yield* requireTeam(teamId);
        if (userId !== current.userId) yield* requireLogin(userId);

        const moves: ScheduleChange | null = workingTimeChanged(current, terms)
          ? { kind: 'terms_changed', employeeId: id, before: termsOf(current), after: terms }
          : null;
        if (moves !== null && change.confirm !== true) {
          const preview = yield* reflow.preview(moves);
          if (preview.allocations > 0) return yield* new ReflowConfirmationRequired(preview);
        }

        const fullName = (change.fullName ?? current.fullName) as EmployeeName;
        const saved = yield* records.update(
          id,
          change.version,
          { ...terms, fullName, userId, teamId },
          actor,
        );
        if (Option.isSome(saved)) {
          if (moves !== null) yield* reflow.apply(moves, actor);
          return saved.value;
        }

        // No row matched: someone saved or removed it since the read above.
        const latest = yield* records.findById(id);
        if (Option.isNone(latest)) return yield* new EmployeeRecordNotFound({ id });
        return yield* new EmployeeRecordVersionConflict({ current: latest.value });
      }),
    );
  });
