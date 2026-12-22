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
 * OpenAPI `ProjectOption` (own-schedule-editing AC-03): a project the own schedule's create form may
 * offer. `ProjectRef` plus the close date (`null` = none), so the form narrows the list to the
 * projects open on the start date; a project has no open date.
 */
export const ProjectOption = Schema.Struct({
  ...ProjectRef.fields,
  closeDate: Schema.NullOr(IsoDate),
});
export type ProjectOption = typeof ProjectOption.Type;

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
 * OpenAPI `DayOver`: an overbooked day of a week cell in exact minutes, for «Wed +8h»
 * (schedule-daily-view AC-06, AC-07, design V3), computed from the same redacted day figures as
 * the cell (QG-2).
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

/**
 * OpenAPI `ChangeKind` (AC-16; schedule-effort-allocations: `split` cut by another allocation's
 * start, `shifted` moved by someone else's save, `reflowed` moved by a working-time event,
 * `joined` took a neighbouring part of the same split, D-20).
 */
export const ChangeKind = Schema.Literal(
  'created',
  'imported',
  'changed',
  'split',
  'shifted',
  'reflowed',
  'trimmed',
  'joined',
  'removed',
);
export type ChangeKind = typeof ChangeKind.Type;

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
 * OpenAPI `DayCell`: one resource-day (schedule-daily-view S1). `capacityMinutes` is null for an
 * incomplete record and 0 on a weekend, public holiday or non-working day. `away` (a leave day) and
 * `overbooked` can hold together. `timeOverlap`: the day has a time overlap between two non-leave
 * allocations (S3, AC-25). * `workingHours` (working-day-lunch ADR-0001 D1): the day's working window, start + capacity + the
 * reserve hour, cut at 24:00; null on a day without one, as `TimelineRow.workingHours`.
 */
export const DayCell = Schema.Struct({
  date: IsoDate,
  state: CellState,
  allocatedMinutes: Minutes,
  capacityMinutes: Schema.NullOr(Minutes),
  away: Schema.Boolean,
  timeOverlap: Schema.Boolean,
  workingHours: Schema.NullOr(TimeSpan),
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

// ───────────── schedule-effort-allocations (T07): start + estimate + title, project rows ─────────────
// docs/features/scheduling/contracts/openapi.yaml (ADR-0001, ADR-0003). These
// schemas sit beside the date-range + daily-interval ones above until their consumers move over:
// T12 switches the reads to the person rows, T08 / T14 the detail and the save result. The old row,
// bar and detail schemas are removed then.

/** OpenAPI `AllocationTitle` (BRIEF D-18, AC-16): what the allocation is about, 1–200 chars, trimmed. */
export const AllocationTitle = Schema.NonEmptyTrimmedString.pipe(Schema.maxLength(200));
export type AllocationTitle = typeof AllocationTitle.Type;

/**
 * OpenAPI `AllocationInstant`: a point on the company-time-zone calendar, a date and minutes from
 * midnight. A start sits on a 15-minute step (a domain rule); a computed end may fall off it, even
 * off a whole minute, for part-timers (resource-scheduling ADR-0009), so `minute` is exact.
 */
export const AllocationInstant = Schema.Struct({
  date: IsoDate,
  minute: Schema.Number.pipe(Schema.between(0, 1440)),
});
export type AllocationInstant = typeof AllocationInstant.Type;

/** OpenAPI `AllocationSpan`: where an estimate is laid out, from its start to its computed end. */
export const AllocationSpan = Schema.Struct({
  startsAt: AllocationInstant,
  endsAt: AllocationInstant,
});
export type AllocationSpan = typeof AllocationSpan.Type;

/**
 * OpenAPI `HistorySpan` (T21, AC-16): a work allocation as a history entry shows it — start,
 * computed end, estimate and title. Past an employment end the viewer may not see, the end and the
 * estimate stop at it (like `AllocationBar`).
 */
export const HistorySpan = Schema.Struct({
  startsAt: AllocationInstant,
  endsAt: AllocationInstant,
  estimateMinutes: Minutes,
  title: Schema.NullOr(AllocationTitle),
  /** Laid out by the clock (overtime BRIEF «History»: the mode shows in before / after). */
  byClock: Schema.optional(Schema.Boolean),
});
export type HistorySpan = typeof HistorySpan.Type;

/**
 * OpenAPI `AllocationHistoryEntry` (AC-16). From schedule-effort-allocations on, a work
 * allocation's `before` / `after` are its laid-out days, one segment per day.
 */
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
  /** The work allocation before the change (T21); null for leave, `created` and `imported`. */
  beforeSpan: Schema.NullOr(HistorySpan),
  /** The work allocation after the change (T21); null for leave and `removed`. */
  afterSpan: Schema.NullOr(HistorySpan),
  /**
   * The allocation this part was split off from (D-06, owner ruling 2026-11-29): set only on the
   * `created` entry of a part a split made; null otherwise. A part shares its origin's project and
   * title, so the entry's own `project` and `afterSpan.title` name the origin.
   */
  splitOf: Schema.NullOr(Schema.UUID),
  /**
   * The part this one joined (D-20, AC-23): set only on the `removed` entry of a part a join took
   * («removed via join»); null otherwise.
   */
  joinedInto: Schema.NullOr(Schema.UUID),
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
 * OpenAPI `LayoutPiece` (ADR-0001, D-02, D-03): one day of an allocation's stored layout, the
 * working time it takes that day, in exact minutes like `TimeSpan`.
 */
export const LayoutPiece = Schema.Struct({ date: IsoDate, ...TimeSpan.fields });
export type LayoutPiece = typeof LayoutPiece.Type;

/**
 * OpenAPI `AllocationOverflow` (D-17, AC-08): the span runs past the employment end or the project
 * close date. It is saved anyway and the part past the limit is marked needs attention.
 */
export const AllocationOverflow = Schema.Struct({
  pastEmploymentEnd: Schema.Boolean,
  pastProjectClose: Schema.Boolean,
});
export type AllocationOverflow = typeof AllocationOverflow.Type;

/**
 * What a save does to one allocation (OpenAPI `AllocationMoveKind`, ADR-0001): the edited one is
 * `created`, `changed` or `removed`; a neighbour the queue moved is `shifted`; an allocation the new
 * start fell inside is `split`, and its second part is `created` (AC-03). Two neighbouring parts
 * of one split join (D-20, AC-23): the earlier is `joined` (it grows), the later `removed`.
 */
export const AllocationMoveKind = Schema.Literal(
  'created',
  'changed',
  'removed',
  'split',
  'shifted',
  'joined',
);
export type AllocationMoveKind = typeof AllocationMoveKind.Type;

/**
 * OpenAPI `AllocationMove` (D-04–D-06, D-09, D-17): one work allocation a save or a gesture step
 * moves, from `before` to `after`. `allocationId` is null for a part that does not exist yet (the
 * second part of a split in a preview, or the allocation being created); `before` is null for a
 * created one and `after` for a removed one. `touchesPast`: either span reaches before today
 * (AC-06).
 */
export const AllocationMove = Schema.Struct({
  allocationId: Schema.NullOr(Schema.UUID),
  kind: AllocationMoveKind,
  project: ProjectRef,
  title: Schema.NullOr(AllocationTitle),
  /** Laid out by the clock (overtime D-01), after the move (before it for a removal). Absent = ordinary. */
  byClock: Schema.optional(Schema.Boolean),
  before: Schema.NullOr(AllocationSpan),
  after: Schema.NullOr(AllocationSpan),
  touchesPast: Schema.Boolean,
  overflow: AllocationOverflow,
  /**
   * Deprecated (planner-tracker D-01): no longer sent, since a booking is one allocation over all
   * its days. Was: a later day cut off the booked allocation (schedule-effort-allocations D-22).
   */
  dayPart: Schema.optional(Schema.Literal(true)),
});
export type AllocationMove = typeof AllocationMove.Type;
export type AllocationMoveEncoded = typeof AllocationMove.Encoded;

const AllocationVersion = Schema.Int.pipe(Schema.greaterThanOrEqualTo(1));

/**
 * OpenAPI `AllocationSplitPart` (schedule-effort-allocations D-21): one part of a split as the
 * Remove dialog lists it, with the version it was read at.
 */
export const AllocationSplitPart = Schema.Struct({
  allocationId: Schema.UUID,
  version: AllocationVersion,
  startsAt: AllocationInstant,
  endsAt: AllocationInstant,
  estimateMinutes: Minutes,
});
export type AllocationSplitPart = typeof AllocationSplitPart.Type;

/**
 * OpenAPI `AllocationSplitParts` (`listSplitParts` 200, D-21, AC-24): every part of the split the
 * allocation belongs to, itself included, in time order, as the caller may see them. One part for
 * an allocation never split or whose other parts are gone; none for leave.
 */
export const AllocationSplitParts = Schema.Struct({
  allocationId: Schema.UUID,
  parts: Schema.Array(AllocationSplitPart),
});
export type AllocationSplitParts = typeof AllocationSplitParts.Type;
export type AllocationSplitPartsEncoded = typeof AllocationSplitParts.Encoded;

/**
 * OpenAPI `BarPiece` (D-17, AC-08, ADR-0001 ruling 1): a layout piece on a bar, marked when it lies
 * past the employment end or the project close date — the «part past the limit» of a bar.
 * `needsAttention` null when the viewer may not see the mark (resource-scheduling AC-22).
 */
export const BarPiece = Schema.Struct({
  ...LayoutPiece.fields,
  needsAttention: Schema.NullOr(Schema.Boolean),
});
export type BarPiece = typeof BarPiece.Type;

/**
 * OpenAPI `AllocationBar` (AC-01, AC-08, AC-14, AC-16): a work allocation on a project row. `pieces`
 * and `minutesPerWeek` cover the window only; `startsAt` / `endsAt` are the whole span and may lie
 * outside it. `estimateMinutes` is exact: a trimmed estimate may carry a fraction (D-17). `title`
 * null = no title (titles follow allocation visibility, AC-21). `needsAttention` (some part of the
 * span is past a limit; each piece says which part) null when the viewer may not see why
 * (resource-scheduling AC-22). For a viewer who may not see the employment end, the span, estimate
 * and pieces stop at that end (AC-21).
 */
export const AllocationBar = Schema.Struct({
  id: Schema.UUID,
  project: ProjectRef,
  title: Schema.NullOr(AllocationTitle),
  startsAt: AllocationInstant,
  endsAt: AllocationInstant,
  estimateMinutes: Minutes,
  /** Laid out by the clock (overtime D-01): the bar carries the clock mark. Absent = ordinary work. */
  byClock: Schema.optional(Schema.Boolean),
  /** Follows the allocation before it (planner-tracker D-05). Absent = anchored. */
  follows: Schema.optional(Schema.Literal(true)),
  /**
   * Clock minutes the queue pushed it past where it was put (planner-tracker D-04): it returns when
   * room frees up. Absent = at its anchor.
   */
  pushedMinutes: Schema.optional(Minutes),
  /**
   * Planner-tracker D-09 (contract 0.15.0): minutes of closed logged time. Absent = none logged.
   * Progress is this, plus a running timer's time, over the estimate.
   */
  loggedMinutes: Schema.optional(Minutes),
  /** Planner-tracker D-09: when its running timer started. Absent = no timer runs on it. */
  timerStartedAt: Schema.optional(AllocationInstant),
  /**
   * Planner-tracker D-09 (contract 0.17.0): its logged time on the days shown, cut at midnight, a
   * running timer up to now, by start; drawn next to the plan on views with hours. Absent = none
   * logged on those days, or an older api.
   */
  loggedPieces: Schema.optional(Schema.Array(LayoutPiece)),
  pieces: Schema.Array(BarPiece),
  minutesPerWeek: Schema.Array(WeekMinutes),
  needsAttention: Schema.NullOr(Schema.Boolean),
  version: AllocationVersion,
  lastChangedBy: UserRef,
  lastChangedAt: Schema.Date,
});
export type AllocationBar = typeof AllocationBar.Type;
export type AllocationBarEncoded = typeof AllocationBar.Encoded;

/**
 * OpenAPI `LeaveBar` (D-11, AC-20, AC-29): leave stays a whole-day range on the person's leave row.
 * `project` is null when the viewer may not see the leave type («away»).
 */
export const LeaveBar = Schema.Struct({
  id: Schema.UUID,
  project: Schema.NullOr(ProjectRef),
  startsOn: IsoDate,
  endsOn: IsoDate,
  minutesPerWeek: Schema.Array(WeekMinutes),
  needsAttention: Schema.NullOr(Schema.Boolean),
  version: AllocationVersion,
  lastChangedBy: UserRef,
  lastChangedAt: Schema.Date,
});
export type LeaveBar = typeof LeaveBar.Type;

/**
 * OpenAPI `ProjectRow` (D-15, AC-14): every bar of one project for one person. A row exists only for
 * a project with allocations in the window, so it is never empty; two projects never share a row.
 */
export const ProjectRow = Schema.Struct({
  project: ProjectRef,
  allocations: Schema.NonEmptyArray(AllocationBar),
});
export type ProjectRow = typeof ProjectRow.Type;

/** The rows under a person's summary on every view (D-15): one per project, then the leave row. */
const PersonRowsFields = {
  projects: Schema.Array(ProjectRow),
  leave: Schema.Array(LeaveBar),
};

/** OpenAPI `BoardPersonRow` (weeks): week cells as the summary, then project rows and leave. */
export const BoardPersonRow = Schema.Struct({
  employee: EmployeeRef,
  employmentEnd: Schema.NullOr(IsoDate),
  incomplete: Schema.Boolean,
  cells: Schema.Array(BoardCell),
  ...PersonRowsFields,
});
export type BoardPersonRow = typeof BoardPersonRow.Type;
export type BoardPersonRowEncoded = typeof BoardPersonRow.Encoded;

/**
 * OpenAPI `DayViewPersonRow` (week): day and week figures as the summary, then the rows.
 * `workingDayStartMinute` (T17): when the working day starts; with a day's `capacityMinutes` it
 * gives that day's working hours. Null when no day of the window has working hours the viewer may
 * see (incomplete record, all days non-working or past a hidden employment end), as the timeline's
 * `workingHours`.
 */
export const DayViewPersonRow = Schema.Struct({
  employee: EmployeeRef,
  employmentEnd: Schema.NullOr(IsoDate),
  incomplete: Schema.Boolean,
  workingDayStartMinute: Schema.NullOr(MinuteOfDay),
  days: Schema.Array(DayCell),
  weeks: Schema.Array(BoardCell),
  ...PersonRowsFields,
});
export type DayViewPersonRow = typeof DayViewPersonRow.Type;

/** One piece of a person's work on the timeline's day, by the clock, with its project. */
export const DayWorkSpan = Schema.Struct({ ...TimeSpan.fields, project: ProjectRef });
export type DayWorkSpan = typeof DayWorkSpan.Type;

/**
 * OpenAPI `TimelinePersonRow` (day): the day's figures, working hours and free time as the summary,
 * then the rows. Work never overlaps under the queue (D-04), so there are no overlaps to list.
 * `dayWork`: the day's work pieces over all the person's projects, by start, taken before a project
 * filter narrows `projects`, so the day rail still shows the whole day (planner-tracker D-15).
 */
export const TimelinePersonRow = Schema.Struct({
  employee: EmployeeRef,
  employmentEnd: Schema.NullOr(IsoDate),
  incomplete: Schema.Boolean,
  day: DayCell,
  workingHours: Schema.NullOr(TimeSpan),
  freeTime: Schema.Array(TimeSpan),
  dayWork: Schema.Array(DayWorkSpan),
  ...PersonRowsFields,
});
export type TimelinePersonRow = typeof TimelinePersonRow.Type;

const WeekWindowFields = { from: IsoDate, to: IsoDate, weeks: Schema.Array(IsoDate) };

/**
 * What the own schedule may edit (own-schedule-editing AC-03, AC-12, AC-13): `canEdit` when the
 * viewer may write here (a planner, or the employee on their own work), and `projectOptions`, the
 * projects the create form offers (named apart from `projects`, the own project rows): every open work project for a planner, the employee's open member projects
 * otherwise. Leave is never offered.
 */
const OwnEditingFields = { canEdit: Schema.Boolean, projectOptions: Schema.Array(ProjectOption) };

/**
 * `getBoard` 200 from this feature on (OpenAPI `Board`, AC-14): one person row per resource. Named
 * apart from the old `Board` until the web moves over (T16).
 */
export const BoardByPerson = Schema.Struct({
  ...WeekWindowFields,
  rows: Schema.Array(BoardPersonRow),
});
export type BoardByPerson = typeof BoardByPerson.Type;
export type BoardByPersonEncoded = typeof BoardByPerson.Encoded;

/**
 * `getMySchedule` 200 from this feature on (OpenAPI `MySchedule`, AC-15): the own week cells, then
 * the own project rows and leave, read only.
 */
export const MyScheduleByPerson = Schema.Struct({
  employee: EmployeeRef,
  ...WeekWindowFields,
  cells: Schema.Array(BoardCell),
  ...PersonRowsFields,
  ...OwnEditingFields,
});
export type MyScheduleByPerson = typeof MyScheduleByPerson.Type;
export type MyScheduleByPersonEncoded = typeof MyScheduleByPerson.Encoded;

/**
 * Planner-tracker D-08 (contract 0.14.0): the moment the api answered, on the company-time-zone
 * calendar, for the «now» line. The client moves it on by its own clock. Left out by an older api.
 */
const NowField = { now: Schema.optional(AllocationInstant) };

const DayWindowFields = {
  from: IsoDate,
  to: IsoDate,
  days: DayViewDays,
  weeks: DayViewWeeks,
  ...NowField,
};

/** `getDayView` 200 from this feature on (OpenAPI `DayView`, AC-14). */
export const DayViewByPerson = Schema.Struct({
  ...DayWindowFields,
  rows: Schema.Array(DayViewPersonRow),
});
export type DayViewByPerson = typeof DayViewByPerson.Type;
export type DayViewByPersonEncoded = typeof DayViewByPerson.Encoded;

/** `getMyDayView` 200 from this feature on (OpenAPI `MyDayView`, AC-15). */
export const MyDayViewByPerson = Schema.Struct({
  ...DayWindowFields,
  row: DayViewPersonRow,
  ...OwnEditingFields,
});
export type MyDayViewByPerson = typeof MyDayViewByPerson.Type;
export type MyDayViewByPersonEncoded = typeof MyDayViewByPerson.Encoded;

/** `getTimeline` 200 from this feature on (OpenAPI `Timeline`, AC-14). */
export const TimelineByPerson = Schema.Struct({
  date: IsoDate,
  rows: Schema.Array(TimelinePersonRow),
  ...NowField,
});
export type TimelineByPerson = typeof TimelineByPerson.Type;
export type TimelineByPersonEncoded = typeof TimelineByPerson.Encoded;

/** `getMyTimeline` 200 from this feature on (OpenAPI `MyTimeline`, AC-15). */
export const MyTimelineByPerson = Schema.Struct({
  date: IsoDate,
  row: TimelinePersonRow,
  ...OwnEditingFields,
  ...NowField,
});
export type MyTimelineByPerson = typeof MyTimelineByPerson.Type;
export type MyTimelineByPersonEncoded = typeof MyTimelineByPerson.Encoded;

const DetailFields = {
  id: Schema.UUID,
  employee: EmployeeRef,
  needsAttention: Schema.NullOr(Schema.Boolean),
  version: AllocationVersion,
  lastChangedBy: UserRef,
  lastChangedAt: Schema.Date,
  createdAt: Schema.Date,
};

/** OpenAPI `WorkAllocationDetail`: a work allocation by its start, estimate and title (D-01). */
export const WorkAllocationDetail = Schema.Struct({
  ...DetailFields,
  away: Schema.Literal(false),
  project: ProjectRef,
  title: Schema.NullOr(AllocationTitle),
  startsAt: AllocationInstant,
  endsAt: AllocationInstant,
  estimateMinutes: Minutes,
  /** Laid out by the clock (overtime D-01): the form opens with «Any time» ticked. Absent = ordinary. */
  byClock: Schema.optional(Schema.Boolean),
  /** Follows the allocation before it (planner-tracker D-05). Absent = anchored. */
  follows: Schema.optional(Schema.Literal(true)),
  /**
   * Clock minutes the queue pushed it past where it was put (planner-tracker D-04): it returns when
   * room frees up. Absent = at its anchor.
   */
  pushedMinutes: Schema.optional(Minutes),
  /** Empty only while the record is incomplete and no working time can take the estimate. */
  pieces: Schema.Array(LayoutPiece),
});
export type WorkAllocationDetail = typeof WorkAllocationDetail.Type;

/** OpenAPI `LeaveAllocationDetail`: leave by whole days (D-11); `project` null when the type is hidden. */
export const LeaveAllocationDetail = Schema.Struct({
  ...DetailFields,
  away: Schema.Literal(true),
  project: Schema.NullOr(ProjectRef),
  startsOn: IsoDate,
  endsOn: IsoDate,
});
export type LeaveAllocationDetail = typeof LeaveAllocationDetail.Type;

/** OpenAPI `AllocationDetail` (`getAllocation` 200 from this feature on), told apart by `away`. */
export const AllocationDetail = Schema.Union(WorkAllocationDetail, LeaveAllocationDetail);
export type AllocationDetail = typeof AllocationDetail.Type;
export type AllocationDetailEncoded = typeof AllocationDetail.Encoded;
