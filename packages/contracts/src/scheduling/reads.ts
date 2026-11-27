import { Schema } from 'effect';
import { EmployeeRef, IsoDate, UserRef } from '../org/values';
import { ProjectType } from '../projects/projects';
import { PageQuery } from '../shared/page';

// The scheduling read views (openapi.yaml `getBoard`, `getFreeList`, `getMySchedule`,
// `getAllocation`, `listAllocationHistory`). Redacted fields are always present, as `null`
// (api-sync-report Notes): the web never receives what the viewer may not see.

/** Exact computed minutes (ADR-0009); may carry a fraction. Round only for display (OpenAPI `Minutes`). */
export const Minutes = Schema.Number.pipe(Schema.nonNegative());

/** OpenAPI `ProjectRef`. */
export const ProjectRef = Schema.Struct({
  id: Schema.UUID,
  name: Schema.String.pipe(Schema.maxLength(200)),
  type: ProjectType,
});
export type ProjectRef = typeof ProjectRef.Type;

/**
 * OpenAPI `MinuteOfDay`: a time of day, minutes from midnight in the company time zone; 1440 =
 * 24:00 (schedule-daily-view ADR-0002). The 15-minute step is a domain rule, not a schema one: an
 * off-step time answers `scheduling.invalid_allocation` with `interval_off_quarter_hour` (AC-24).
 */
export const MinuteOfDay = Schema.Int.pipe(Schema.between(0, 1440));

/**
 * OpenAPI `AllocationSegment` (schedule-daily-view S3): both minutes are null exactly for leave;
 * otherwise hours per day are `endsAtMinute − startsAtMinute` (ADR-0002). There is no rate.
 */
export const AllocationSegment = Schema.Struct({
  startsOn: IsoDate,
  endsOn: IsoDate,
  startsAtMinute: Schema.NullOr(MinuteOfDay),
  endsAtMinute: Schema.NullOr(MinuteOfDay),
});
export type AllocationSegment = typeof AllocationSegment.Type;

/** OpenAPI `OverlapSide`: one allocation of a time overlap; `allocationId` is null for the one being created. */
export const OverlapSide = Schema.Struct({
  allocationId: Schema.NullOr(Schema.UUID),
  project: ProjectRef,
});
export type OverlapSide = typeof OverlapSide.Type;

/**
 * OpenAPI `TimeOverlap` (schedule-daily-view S3, AC-25): two non-leave allocations of one resource
 * booked at the same time on `date`, from `startMinute` to `endMinute`, naming both projects.
 */
export const TimeOverlap = Schema.Struct({
  date: IsoDate,
  startMinute: MinuteOfDay,
  endMinute: MinuteOfDay,
  allocations: Schema.Tuple(OverlapSide, OverlapSide),
});
export type TimeOverlap = typeof TimeOverlap.Type;

/** OpenAPI `WeekMinutes`. */
export const WeekMinutes = Schema.Struct({ weekStart: IsoDate, minutes: Minutes });
export type WeekMinutes = typeof WeekMinutes.Type;

/** Exactly one per cell (AC-01, AC-06, AC-21b). */
export const CellState = Schema.Literal(
  'free',
  'partly-booked',
  'overbooked',
  'non-working',
  'incomplete-record',
  'needs-attention',
);
export type CellState = typeof CellState.Type;

/**
 * OpenAPI `DayOver`: an overbooked day in exact minutes — one a save would overbook
 * (schedule-daily-view AC-06), or one of a week cell for «Wed +8h» (AC-07, design V3), computed
 * from the same redacted day figures as the cell (QG-2).
 */
export const DayOver = Schema.Struct({
  date: IsoDate,
  capacityMinutes: Minutes,
  allocatedMinutes: Minutes,
  overMinutes: Minutes,
});
export type DayOver = typeof DayOver.Type;

/**
 * OpenAPI `BoardCell`; `capacityMinutes` is null for an incomplete record (AC-06). From the day view
 * (schedule-daily-view S1) a week is overbooked when its hours exceed capacity or it contains an
 * overbooked day, and `overbookedDays` names those days. Optional until every read sends it.
 */
export const BoardCell = Schema.Struct({
  weekStart: IsoDate,
  state: CellState,
  allocatedMinutes: Minutes,
  capacityMinutes: Schema.NullOr(Minutes),
  leaveDays: Schema.Int.pipe(Schema.between(0, 7)),
  overbookedDays: Schema.optional(Schema.Array(IsoDate)),
  /**
   * The same days with their figures in exact minutes, for «Wed +8h» (design V3). Optional like
   * `overbookedDays`.
   */
  daysOver: Schema.optional(Schema.Array(DayOver)),
});
export type BoardCell = typeof BoardCell.Type;

/** OpenAPI `BoardAllocation`: `project` null for redacted leave (AC-29), `needsAttention` null when hidden (AC-22). */
export const BoardAllocation = Schema.Struct({
  id: Schema.UUID,
  project: Schema.NullOr(ProjectRef),
  away: Schema.Boolean,
  segments: Schema.Array(AllocationSegment),
  minutesPerWeek: Schema.Array(WeekMinutes),
  needsAttention: Schema.NullOr(Schema.Boolean),
  version: Schema.Int.pipe(Schema.greaterThanOrEqualTo(1)),
  lastChangedBy: UserRef,
  lastChangedAt: Schema.Date,
});
export type BoardAllocation = typeof BoardAllocation.Type;

/** OpenAPI `BoardRow`; `employmentEnd` null when there is none or the viewer may not see it (AC-22). */
export const BoardRow = Schema.Struct({
  employee: EmployeeRef,
  employmentEnd: Schema.NullOr(IsoDate),
  incomplete: Schema.Boolean,
  cells: Schema.Array(BoardCell),
  allocations: Schema.Array(BoardAllocation),
});
export type BoardRow = typeof BoardRow.Type;

/** `getBoard` 200 (AC-01). */
export const Board = Schema.Struct({
  from: IsoDate,
  to: IsoDate,
  weeks: Schema.Array(IsoDate),
  rows: Schema.Array(BoardRow),
});
export type Board = typeof Board.Type;
export type BoardEncoded = typeof Board.Encoded;

/** `getMySchedule` 200 (AC-17). */
export const MySchedule = Schema.Struct({
  employee: EmployeeRef,
  from: IsoDate,
  to: IsoDate,
  weeks: Schema.Array(IsoDate),
  cells: Schema.Array(BoardCell),
  allocations: Schema.Array(BoardAllocation),
});
export type MySchedule = typeof MySchedule.Type;
export type MyScheduleEncoded = typeof MySchedule.Encoded;

/** OpenAPI `FreeListEntry`. */
export const FreeListEntry = Schema.Struct({
  employee: EmployeeRef,
  freeMinutesTotal: Minutes,
  freeMinutesPerWeek: Schema.Array(WeekMinutes),
});
export type FreeListEntry = typeof FreeListEntry.Type;

/** `getFreeList` 200 (AC-04, AC-06): most free first, incomplete records apart. */
export const FreeList = Schema.Struct({
  from: IsoDate,
  to: IsoDate,
  weeks: Schema.Array(IsoDate),
  items: Schema.Array(FreeListEntry),
  incompleteRecords: Schema.Array(EmployeeRef),
});
export type FreeList = typeof FreeList.Type;
export type FreeListEncoded = typeof FreeList.Encoded;

/** `getAllocation` 200 (US-05, AC-07b). */
export const Allocation = Schema.Struct({
  id: Schema.UUID,
  employee: EmployeeRef,
  project: Schema.NullOr(ProjectRef),
  away: Schema.Boolean,
  segments: Schema.NonEmptyArray(AllocationSegment),
  needsAttention: Schema.NullOr(Schema.Boolean),
  version: Schema.Int.pipe(Schema.greaterThanOrEqualTo(1)),
  lastChangedBy: UserRef,
  lastChangedAt: Schema.Date,
  createdAt: Schema.Date,
});
export type Allocation = typeof Allocation.Type;
export type AllocationEncoded = typeof Allocation.Encoded;

export const ChangeKind = Schema.Literal('created', 'imported', 'changed', 'trimmed', 'removed');
export type ChangeKind = typeof ChangeKind.Type;

/** OpenAPI `AllocationHistoryEntry` (AC-16). */
export const AllocationHistoryEntry = Schema.Struct({
  id: Schema.UUID,
  allocationId: Schema.UUID,
  employee: EmployeeRef,
  project: Schema.NullOr(ProjectRef),
  away: Schema.Boolean,
  changeKind: ChangeKind,
  effectiveFrom: Schema.NullOr(IsoDate),
  before: Schema.NullOr(Schema.Array(AllocationSegment)),
  after: Schema.NullOr(Schema.Array(AllocationSegment)),
  changedBy: UserRef,
  createdAt: Schema.Date,
});
export type AllocationHistoryEntry = typeof AllocationHistoryEntry.Type;

/** `listAllocationHistory` 200: a cursor page, oldest first. */
export const AllocationHistoryPage = Schema.Struct({
  items: Schema.Array(AllocationHistoryEntry),
  hasNext: Schema.Boolean,
  hasPrev: Schema.Boolean,
  nextCursor: Schema.NullOr(Schema.UUID),
});
export type AllocationHistoryPage = typeof AllocationHistoryPage.Type;
export type AllocationHistoryPageEncoded = typeof AllocationHistoryPage.Encoded;

/**
 * OpenAPI `DayCell`: one resource-day (schedule-daily-view S1). `capacityMinutes` is null for an
 * incomplete record and 0 on a weekend, public holiday or non-working day. `away` (a leave day) and
 * `overbooked` can hold together. `timeOverlap`: the day has a time overlap between two non-leave
 * allocations (S3, AC-25).
 */
export const DayCell = Schema.Struct({
  date: IsoDate,
  state: CellState,
  allocatedMinutes: Minutes,
  capacityMinutes: Schema.NullOr(Minutes),
  away: Schema.Boolean,
  timeOverlap: Schema.Boolean,
});
export type DayCell = typeof DayCell.Type;

/**
 * OpenAPI `DayViewRow`: a resource's days, the same week figures as the board (never sums of
 * rounded days), and its allocation bars.
 */
export const DayViewRow = Schema.Struct({
  employee: EmployeeRef,
  employmentEnd: Schema.NullOr(IsoDate),
  incomplete: Schema.Boolean,
  days: Schema.Array(DayCell),
  weeks: Schema.Array(BoardCell),
  allocations: Schema.Array(BoardAllocation),
});
export type DayViewRow = typeof DayViewRow.Type;

/** The window's dates: 7 to 28 days, 1 to 4 ISO weeks. */
const DayViewDays = Schema.Array(IsoDate).pipe(Schema.minItems(7), Schema.maxItems(28));
const DayViewWeeks = Schema.Array(IsoDate).pipe(Schema.minItems(1), Schema.maxItems(4));

/** `getDayView` 200 (schedule-daily-view AC-01). */
export const DayView = Schema.Struct({
  from: IsoDate,
  to: IsoDate,
  days: DayViewDays,
  weeks: DayViewWeeks,
  rows: Schema.Array(DayViewRow),
});
export type DayView = typeof DayView.Type;
export type DayViewEncoded = typeof DayView.Encoded;

/** `getMyDayView` 200 (schedule-daily-view AC-04, AC-12): the own row, own leave type always shown. */
export const MyDayView = Schema.Struct({
  from: IsoDate,
  to: IsoDate,
  days: DayViewDays,
  weeks: DayViewWeeks,
  row: DayViewRow,
});
export type MyDayView = typeof MyDayView.Type;
export type MyDayViewEncoded = typeof MyDayView.Encoded;

/**
 * OpenAPI `TimeSpan` (schedule-daily-view S3): a span of one day in minutes from midnight. Computed
 * spans (working hours, leave filling them, free time) may end off a 15-minute step or a whole
 * minute for part-timers and are sent exactly (AC-27b).
 */
export const TimeSpan = Schema.Struct({
  startMinute: Schema.Number.pipe(Schema.between(0, 1440)),
  endMinute: Schema.Number.pipe(Schema.between(0, 1440)),
});
export type TimeSpan = typeof TimeSpan.Type;

/**
 * OpenAPI `TimelineBlock` (AC-21, AC-22, AC-26): an allocation at its time on the day. Leave has no
 * interval of its own and fills the working hours, `project: null` («away») unless the viewer may
 * see its type.
 */
export const TimelineBlock = Schema.Struct({
  allocationId: Schema.UUID,
  project: Schema.NullOr(ProjectRef),
  away: Schema.Boolean,
  span: TimeSpan,
  minutes: Minutes,
  outsideWorkingHours: Schema.Boolean,
});
export type TimelineBlock = typeof TimelineBlock.Type;

/**
 * OpenAPI `TimelineRow` (AC-21, AC-22, AC-25, AC-29): one resource's day. `workingHours` is null on
 * a non-working day or public holiday, for an incomplete record, and after an employment end
 * hidden from the viewer, who then gets no blocks either.
 */
export const TimelineRow = Schema.Struct({
  employee: EmployeeRef,
  employmentEnd: Schema.NullOr(IsoDate),
  incomplete: Schema.Boolean,
  day: DayCell,
  workingHours: Schema.NullOr(TimeSpan),
  blocks: Schema.Array(TimelineBlock),
  freeTime: Schema.Array(TimeSpan),
  overlaps: Schema.Array(TimeOverlap),
});
export type TimelineRow = typeof TimelineRow.Type;

/** `getTimeline` 200 (schedule-daily-view AC-21): one day, always grouped by resource. */
export const Timeline = Schema.Struct({ date: IsoDate, rows: Schema.Array(TimelineRow) });
export type Timeline = typeof Timeline.Type;
export type TimelineEncoded = typeof Timeline.Encoded;

/** `getMyTimeline` 200 (schedule-daily-view AC-30): the own row, own leave type always shown. */
export const MyTimeline = Schema.Struct({ date: IsoDate, row: TimelineRow });
export type MyTimeline = typeof MyTimeline.Type;
export type MyTimelineEncoded = typeof MyTimeline.Encoded;

/** Number of week columns, 1 to 12, as a query string (OpenAPI `WindowWeeks`). */
const WindowWeeks = Schema.NumberFromString.pipe(Schema.int(), Schema.between(1, 12));

/**
 * The week window of the board and my schedule (OpenAPI `WindowFrom`, `WindowWeeks`, ADR-0002).
 * Whether `from` lies within 12 months back and 52 weeks ahead is the server's rule
 * (`scheduling.window_out_of_range`), since it depends on today.
 */
export const MyScheduleQuery = Schema.Struct({
  from: Schema.optional(IsoDate),
  weeks: Schema.optional(WindowWeeks),
});
export type MyScheduleQuery = typeof MyScheduleQuery.Type;

/** `getBoard` query: the window plus a team and / or project filter (AC-02). */
export const BoardQuery = Schema.Struct({
  ...MyScheduleQuery.fields,
  teamId: Schema.optional(Schema.UUID),
  projectId: Schema.optional(Schema.UUID),
});
export type BoardQuery = typeof BoardQuery.Type;

/**
 * The day view's number of weeks, 1 to 4 (OpenAPI `DayWindowWeeks`). Not checked by the query: a
 * `weeks` outside it answers `scheduling.window_out_of_range` (schedule-daily-view AC-03), not
 * `platform.validation_failed`, so the server tests it against this schema.
 */
export const DayWindowWeeks = Schema.Int.pipe(Schema.between(1, 4));

/**
 * The day view's window as query strings (OpenAPI `WindowFrom`, `DayWindowWeeks`): a malformed date
 * or a `weeks` that is not a whole number is a validation failure; the range is the server's rule.
 */
export const MyDayViewQuery = Schema.Struct({
  from: Schema.optional(IsoDate),
  weeks: Schema.optional(Schema.NumberFromString.pipe(Schema.int())),
});
export type MyDayViewQuery = typeof MyDayViewQuery.Type;

/** `getDayView` query: the day window plus a team and / or project filter. */
export const DayViewQuery = Schema.Struct({
  ...MyDayViewQuery.fields,
  teamId: Schema.optional(Schema.UUID),
  projectId: Schema.optional(Schema.UUID),
});
export type DayViewQuery = typeof DayViewQuery.Type;

/**
 * `getMyTimeline` query (OpenAPI `TimelineDate`): the one day shown. Whether it lies within 12
 * months back and 52 weeks ahead is the server's rule (`scheduling.window_out_of_range`, AC-21).
 */
export const MyTimelineQuery = Schema.Struct({ date: IsoDate });
export type MyTimelineQuery = typeof MyTimelineQuery.Type;

/** `getTimeline` query: the day plus a team and / or project filter (AC-21). */
export const TimelineQuery = Schema.Struct({
  ...MyTimelineQuery.fields,
  teamId: Schema.optional(Schema.UUID),
  projectId: Schema.optional(Schema.UUID),
});
export type TimelineQuery = typeof TimelineQuery.Type;

/**
 * `getFreeList` query (AC-04). Both arrive as raw strings: the server checks the ranges and that
 * each is a number, so every bad value answers with the one AC-05 message.
 */
export const FreeListQuery = Schema.Struct({ weeks: Schema.String, minFreeHours: Schema.String });
export type FreeListQuery = typeof FreeListQuery.Type;

/** `listAllocationHistory` query: the page. */
export const AllocationHistoryQuery = PageQuery;
export type AllocationHistoryQuery = typeof AllocationHistoryQuery.Type;

/** `allocationId` path parameter. */
export const AllocationIdPath = Schema.Struct({ allocationId: Schema.UUID });
