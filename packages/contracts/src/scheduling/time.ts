import { Schema } from 'effect';
import { IsoDate } from '../org/values';
import { AllocationInstant, Minutes } from './reads';

// Logged time, the fact (planner-tracker D-09, stage 5; contract 0.15.0): spans of clock time on
// the company calendar spent on one work allocation, kept apart from its plan. A running timer is
// an entry without an end.

/** A moment the user enters: a date and a whole minute of the day, 0–1440 (24:00 ends a day). */
export const TimeInstant = Schema.Struct({
  date: IsoDate,
  minute: Schema.Int.pipe(Schema.between(0, 1440)),
});
export type TimeInstant = typeof TimeInstant.Type;

/** One logged span; `endsAt` null while its timer runs. */
export const TimeEntry = Schema.Struct({
  id: Schema.UUID,
  startsAt: AllocationInstant,
  endsAt: Schema.NullOr(AllocationInstant),
  version: Schema.Int.pipe(Schema.greaterThanOrEqualTo(1)),
});
export type TimeEntry = typeof TimeEntry.Type;

/**
 * An allocation's logged time: its entries by start, the minutes of the closed ones, and when its
 * running timer started (null when none runs). Progress is logged time over the estimate.
 */
export const TimeLog = Schema.Struct({
  allocationId: Schema.UUID,
  loggedMinutes: Minutes,
  runningSince: Schema.NullOr(AllocationInstant),
  entries: Schema.Array(TimeEntry),
});
export type TimeLog = typeof TimeLog.Type;
export type TimeLogEncoded = typeof TimeLog.Encoded;

/** `logTime` body: a span that ends after it starts, by now, sharing no time with other entries. */
export const LogTimeBody = Schema.Struct({ startsAt: TimeInstant, endsAt: TimeInstant });
export type LogTimeBody = typeof LogTimeBody.Type;

/** `logTimeUntilNow` body: «+30m / +1h» once time is logged, ending now (D-08, D-09). */
export const LogTimeUntilNowBody = Schema.Struct({
  minutes: Schema.Int.pipe(Schema.between(1, 24 * 60)),
});
export type LogTimeUntilNowBody = typeof LogTimeUntilNowBody.Type;

/** `changeTimeEntry` body: the new span at the version shown; `endsAt` null keeps a timer running. */
export const ChangeTimeEntryBody = Schema.Struct({
  version: Schema.Int.pipe(Schema.greaterThanOrEqualTo(1)),
  startsAt: TimeInstant,
  endsAt: Schema.NullOr(TimeInstant),
});
export type ChangeTimeEntryBody = typeof ChangeTimeEntryBody.Type;

export const TimeEntryIdPath = Schema.Struct({ timeEntryId: Schema.UUID });

/** `removeTimeEntry` query: the version shown. */
export const RemoveTimeEntryQuery = Schema.Struct({
  version: Schema.NumberFromString.pipe(Schema.int(), Schema.greaterThanOrEqualTo(1)),
});
