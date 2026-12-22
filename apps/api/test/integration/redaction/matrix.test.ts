import {
  EmployeeDirectory,
  EmployeeRecord,
  EmployeeRecordPage,
  PublicHolidayPage,
  TeamPage,
} from '@arv/contracts/org';
import { ProjectMemberList, ProjectPage } from '@arv/contracts/projects';
import {
  AllocationDetail,
  AllocationHistoryPage,
  AllocationSaveResult,
  AllocationSplitParts,
  BoardByPerson as Board,
  type BoardPersonRow,
  DayViewByPerson as DayView,
  FreeList,
  GestureStepTable,
  ImportStatus,
  LayoutPreview,
  MyDayViewByPerson as MyDayView,
  MyScheduleByPerson as MySchedule,
  MyTimelineByPerson as MyTimeline,
  TimeLog,
  TimelineByPerson as Timeline,
} from '@arv/contracts/scheduling';
import { ApiErrorBody } from '@arv/contracts/shared';
import { Schema } from 'effect';
import { beforeAll, describe, expect, it } from 'vitest';
import openapi from '../../../../../docs/features/scheduling/contracts/openapi.yaml?raw';
import { api, resetDb, withDb } from '../../helpers';
import {
  addDays,
  COMBOS,
  day,
  END,
  type Fixture,
  type Flag,
  LATE_END,
  LATE_START,
  LATE_TITLE,
  LEAVE_MONDAY,
  lastWorkdayFrom,
  mondayOf,
  type ResourceFixture,
  seedFixture,
  type Viewer,
  WORK_END,
} from './fixture';

/**
 * T32 — the QG-2 redaction matrix (sad §10: 0 responses leak a leave type or an employment end;
 * AC-03, AC-12b, AC-22, AC-29). Every read operation of openapi.yaml × every combination of the
 * permissions reads decide on × the viewer's own resource and someone else's, through the real
 * Worker, asserting on the response bodies. The expectations below restate the contract's rules
 * (openapi.yaml «Redaction», each operation's «Requires …»), independently of the visibility
 * policy in `@arv/scheduling`.
 *
 * Signed off by the Security Lead at the security review (PRD §6.1; sync report D-5).
 */

let f: Fixture;
beforeAll(async () => {
  await resetDb();
  f = await seedFixture();
}, 60_000);

// ── the rules, as openapi.yaml states them ──────────────────────────────────────────────────

const holds = (v: Viewer, flag: Flag) => v.holds.has(flag);
/** Board, free list, an allocation and its history (AC-03; edit includes view, AC-12b). */
const mayViewBoard = (v: Viewer) => holds(v, 'V') || holds(v, 'E');
/** One allocation and its history, also for its owner (own-schedule-editing AC-09, T05). */
const mayReadAllocation = (v: Viewer, r: ResourceFixture) => mayViewBoard(v) || r === v.own;
/**
 * Layout preview, gesture outcomes and saves: edit-allocations, or the owner of a work allocation
 * (own-schedule-editing T05) they can see — one wholly after an end they may not see answers as a
 * missing one (T06, AC-10).
 */
const mayWrite = (v: Viewer, r: ResourceFixture, id: string) =>
  holds(v, 'E') || (r === v.own && id !== r.leave && (id !== r.late || maySeeEnd(v)));
/** Employment end, allocations after it and needing-attention marks (AC-22). */
const maySeeEnd = (v: Viewer) => holds(v, 'M') || holds(v, 'E');
/** A leave's type: see-leave-reasons, or the resource's own leave (AC-29). */
const maySeeLeaveType = (v: Viewer, resourceId: string) => holds(v, 'L') || v.own.id === resourceId;
/** `listProjects` (and its leave projects, AC-29). */
const mayListProjects = (v: Viewer) => holds(v, 'V') || holds(v, 'E') || holds(v, 'P');
const mayListLeaveProjects = (v: Viewer) => holds(v, 'L') || holds(v, 'E') || holds(v, 'P');
/** `listTeams`. */
const mayListTeams = (v: Viewer) => holds(v, 'V') || holds(v, 'E') || holds(v, 'M');
/** `listEmployeeRecords`, `getEmployeeRecord`. */
const mayReadRecords = (v: Viewer) => holds(v, 'M');
/** `listProjectMembers` (own-schedule-editing AC-11; read-only for planners, its open question 1). */
const mayListMembers = (v: Viewer) => holds(v, 'P') || holds(v, 'E');
/** `listEmployeeDirectory` (own-schedule-editing open question 8, ruling (a)). */
const mayReadDirectory = (v: Viewer) => holds(v, 'M') || holds(v, 'P') || holds(v, 'E');

// ── request and assertion helpers ───────────────────────────────────────────────────────────

const get = async (path: string, v: Viewer) => {
  const res = await api(path, { headers: { authorization: `Bearer ${v.token}` } });
  return { status: res.status, text: await res.text() };
};

const decode = <S extends Schema.Schema.AnyNoContext>(schema: S, text: string) =>
  Schema.decodeUnknownSync(schema)(JSON.parse(text)) as Schema.Schema.Type<S>;

const expectStatus = (res: { status: number; text: string }, status: number) =>
  expect(res.status, res.text).toBe(status);

const expectForbidden = (
  res: { status: number; text: string },
  module: string,
  /** The permission the refusal names, where the contract says which. */
  names?: string,
) => {
  expectStatus(res, 403);
  const { error } = decode(ApiErrorBody, res.text);
  expect(error).toMatchObject({ _tag: 'Forbidden', code: `${module}.missing_permission` });
  if (names) expect(error.details?.missingPermissions).toContain(names);
};

/**
 * The other resource's leave is the only «Sick leave» in the fixture: without see-leave-reasons
 * neither its name nor its project id may appear anywhere in a body (AC-29).
 */
const expectNoSickLeave = (v: Viewer, text: string) => {
  if (holds(v, 'L')) return;
  expect(text).not.toContain(f.sick.name);
  expect(text).not.toContain(f.sick.id);
};

/** `late` lies wholly after the end: its title shows only to viewers who may see it (AC-21). */
const expectNoLateTitle = (v: Viewer, text: string) => {
  if (!maySeeEnd(v)) expect(text).not.toContain(LATE_TITLE);
};

/** Keys of a window's own bounds, which may lie past the end without saying anything about it. */
const WINDOW_KEYS = new Set(['from', 'to']);

/**
 * An answer to an owner who may not see their employment end (own-schedule-editing AC-10): no date
 * after it anywhere but the window's bounds, nothing marked past it, no last bookable day (which
 * would be the end itself), and nothing of `late`.
 */
const expectNothingPastEnd = (v: Viewer, text: string) => {
  if (maySeeEnd(v)) return;
  expect(text).not.toContain('"pastEmploymentEnd":true');
  expect(text).not.toContain(v.own.late);
  expect(text).not.toContain(LATE_TITLE);
  const walk = (value: unknown, key: string): void => {
    if (typeof value === 'string') {
      if (/^\d{4}-\d{2}-\d{2}$/.test(value) && !WINDOW_KEYS.has(key)) {
        expect(value <= END, `${key}: ${value}`).toBe(true);
      }
      if (key === 'lastBookableDate') expect(value).not.toBe(END);
    } else if (Array.isArray(value)) {
      for (const item of value) walk(item, key);
    } else if (value !== null && typeof value === 'object') {
      for (const [k, v2] of Object.entries(value)) walk(v2, k);
    }
  };
  walk(JSON.parse(text), '');
};

const resourceById = (id: string): ResourceFixture | undefined =>
  id === f.other.id ? f.other : f.viewers.find((viewer) => viewer.own.id === id)?.own;

interface SegmentLike {
  readonly startsOn: string;
  readonly endsOn: string;
}
interface AllocationLike {
  readonly id: string;
  readonly project: { readonly id: string; readonly name: string; readonly type: string } | null;
  readonly away: boolean;
  readonly segments: ReadonlyArray<SegmentLike>;
  readonly needsAttention: boolean | null;
}

/** Nothing after a hidden end: segments cut at it, never past it (AC-22). */
const expectCutAtEnd = (v: Viewer, segments: ReadonlyArray<SegmentLike> | null) => {
  if (maySeeEnd(v) || segments === null) return;
  for (const segment of segments) expect(segment.endsOn <= END, segment.endsOn).toBe(true);
};

/**
 * One allocation of resource `r` as viewer `v` may see it. `whole`: the answer carries every
 * segment (an allocation read); a window read carries only the laid-out days in its window
 * (schedule-effort-allocations: one segment per working day).
 */
const expectAllocation = (v: Viewer, r: ResourceFixture, a: AllocationLike, whole = false) => {
  if (a.id === r.leave) {
    expect(a.away).toBe(true);
    expect(a.project).toEqual(
      maySeeLeaveType(v, r.id) ? { ...r.leaveProject, type: 'leave' } : null,
    );
  } else {
    expect(a.away).toBe(false);
    expect(a.project).toEqual({ ...f.atlas, type: 'client' });
  }
  // Work and late run past the end; leave does not (AC-21). Hidden marks are null (AC-22).
  expect(a.needsAttention).toBe(maySeeEnd(v) ? a.id !== r.leave : null);
  expectCutAtEnd(v, a.segments);
  if (a.id === r.work) {
    const last = a.segments.at(-1)?.endsOn ?? '';
    if (whole) expect(last).toBe(lastWorkdayFrom(maySeeEnd(v) ? WORK_END : END));
    else if (maySeeEnd(v)) expect(last > END && last <= WORK_END, last).toBe(true);
    else expect(last).toBe(lastWorkdayFrom(END));
  }
};

type PersonRowsLike = Pick<BoardPersonRow, 'projects' | 'leave'>;

/**
 * The project rows and the leave row of resource `r` (schedule-effort-allocations D-15) as viewer
 * `v` may see them, flattened into allocations for the checks above. On the way: a project row
 * holds only its own project's bars (AC-14); a bar's title follows the allocation's visibility
 * (AC-16, AC-21); its span ends at a hidden end; each piece is marked past the end only for those
 * who may see the marks (AC-08, AC-22).
 */
const flatOf = (v: Viewer, r: ResourceFixture, rows: PersonRowsLike) => [
  ...rows.projects.flatMap((row) =>
    row.allocations.map((bar) => {
      expect(bar.project).toEqual(row.project);
      expect(bar.title).toBe(bar.id === r.late ? LATE_TITLE : null);
      if (!maySeeEnd(v)) expect(bar.endsAt.date <= END, bar.endsAt.date).toBe(true);
      for (const piece of bar.pieces) {
        expect(piece.needsAttention, piece.date).toBe(maySeeEnd(v) ? piece.date > END : null);
        if (!maySeeEnd(v)) expect(piece.date <= END, piece.date).toBe(true);
      }
      // The bar's whole span stands in for the segments: it, too, stops at a hidden end.
      return {
        ...bar,
        away: false,
        segments: [{ startsOn: bar.startsAt.date, endsOn: bar.endsAt.date }],
      };
    }),
  ),
  ...rows.leave.map((bar) => ({
    ...bar,
    away: true,
    segments: [{ startsOn: bar.startsOn, endsOn: bar.endsOn }],
  })),
];

interface ScheduleLike extends PersonRowsLike {
  readonly cells: ReadonlyArray<{
    readonly weekStart: string;
    readonly state: string;
    readonly allocatedMinutes: number;
  }>;
}

/** A board row or my schedule: every allocation redacted, nothing counted after a hidden end. */
const expectSchedule = (v: Viewer, r: ResourceFixture, row: ScheduleLike) => {
  const allocations = flatOf(v, r, row);
  const ids = allocations.map((a) => a.id);
  expect(ids).toContain(r.work);
  expect(ids).toContain(r.leave);
  // An allocation wholly after a hidden end is not shown at all (AC-22).
  expect(ids.includes(r.late)).toBe(maySeeEnd(v));
  expect(ids.every((id) => [r.work, r.late, r.leave].includes(id))).toBe(true);
  for (const a of allocations) {
    expectAllocation(v, r, a);
    if (!maySeeEnd(v)) {
      for (const week of a.minutesPerWeek.filter((w) => w.weekStart > END)) {
        expect(week.minutes).toBe(0);
      }
    }
  }
  const after = row.cells.filter((cell) => cell.weekStart > END);
  expect(after.length).toBeGreaterThan(0);
  if (maySeeEnd(v)) {
    // AC-21b: past the end the weeks need attention rather than overbooked.
    expect(after.some((cell) => cell.state === 'needs-attention')).toBe(true);
  } else {
    // AC-22: zero capacity, nothing allocated, never overbooked or marked.
    for (const cell of after) {
      expect(cell.allocatedMinutes).toBe(0);
      expect(['overbooked', 'needs-attention']).not.toContain(cell.state);
    }
  }
};

/**
 * The two four-week day-view windows (schedule-daily-view AC-02): the first holds the week of
 * leave and the employment end, the second the end and the `late` allocation after it.
 */
const DAY_WINDOWS = () => [
  { from: LEAVE_MONDAY, to: addDays(LEAVE_MONDAY, 27) },
  { from: mondayOf(END), to: addDays(mondayOf(END), 27) },
];

interface DayRowLike extends Omit<ScheduleLike, 'cells'> {
  readonly employmentEnd: string | null;
  readonly workingDayStartMinute: number | null;
  readonly days: ReadonlyArray<{
    readonly date: string;
    readonly state: string;
    readonly allocatedMinutes: number;
    readonly capacityMinutes: number | null;
    readonly away: boolean;
    readonly timeOverlap: boolean;
  }>;
  readonly weeks: ReadonlyArray<{
    readonly weekStart: string;
    readonly state: string;
    readonly allocatedMinutes: number;
    readonly overbookedDays?: ReadonlyArray<string> | undefined;
    readonly daysOver?: ReadonlyArray<{ readonly date: string }> | undefined;
  }>;
}

/**
 * A day-view row of resource `r` over `window` as viewer `v` may see it (schedule-daily-view
 * AC-05, QG-2): leave «away» without type or project unless entitled, and for viewers who may not
 * see the end no end date, nothing allocated, no away, no overbooking and no mark after it.
 */
const expectDayRow = (
  v: Viewer,
  r: ResourceFixture,
  row: DayRowLike,
  window: { readonly from: string; readonly to: string },
) => {
  expect(row.employmentEnd).toBe(maySeeEnd(v) ? END : null);
  // Both windows hold working days before the end, so every viewer gets the start (T17), as the
  // timeline gives them working hours before the end.
  expect(row.workingDayStartMinute).toBe(540);
  const allocations = flatOf(v, r, row);
  const ids = allocations.map((a) => a.id);
  expect(ids).toContain(r.work);
  expect(ids.includes(r.leave)).toBe(
    LEAVE_MONDAY <= window.to && addDays(LEAVE_MONDAY, 4) >= window.from,
  );
  // An allocation wholly after a hidden end is not shown at all (AC-22).
  expect(ids.includes(r.late)).toBe(maySeeEnd(v) && LATE_START <= window.to);
  expect(ids.every((id) => [r.work, r.late, r.leave].includes(id))).toBe(true);
  for (const a of allocations) {
    expectAllocation(v, r, a);
    if (!maySeeEnd(v)) {
      for (const week of a.minutesPerWeek.filter((w) => w.weekStart > END)) {
        expect(week.minutes).toBe(0);
      }
    }
  }

  for (const d of row.days) {
    // `work` and `late` overlap only on the working days of `late`, wholly after the end: marked
    // only for viewers who may see what lies after it (AC-25, AC-05).
    expect(d.timeOverlap, d.date).toBe(maySeeEnd(v) && lateBooks(d.date));
    const onLeave = d.date >= LEAVE_MONDAY && d.date <= addDays(LEAVE_MONDAY, 4);
    if (onLeave) expect(d.away, d.date).toBe(true);
  }
  const daysAfter = row.days.filter((d) => d.date > END);
  expect(daysAfter.length).toBeGreaterThan(0);
  const weeksAfter = row.weeks.filter((w) => w.weekStart > END);
  if (maySeeEnd(v)) {
    // Work runs past the end on working days: those days need attention (AC-21b), when any.
    const worked = daysAfter.filter((d) => d.allocatedMinutes > 0);
    for (const d of worked) expect(d.state, d.date).toBe('needs-attention');
  } else {
    for (const d of daysAfter) {
      expect(d, d.date).toMatchObject({
        allocatedMinutes: 0,
        capacityMinutes: 0,
        away: false,
        state: 'non-working',
        // No working window after a hidden end (working-day-lunch ADR-0001 D1).
        workingHours: null,
      });
    }
    for (const w of weeksAfter) {
      expect(w.allocatedMinutes).toBe(0);
      expect(['overbooked', 'needs-attention']).not.toContain(w.state);
    }
    for (const w of row.weeks) {
      for (const date of w.overbookedDays ?? []) expect(date <= END, date).toBe(true);
      // The hours over of each day come from the same redacted days (T34).
      for (const day of w.daysOver ?? []) expect(day.date <= END, day.date).toBe(true);
    }
  }
};

/** `late` books `date`: one of its days, a weekday that is not the fixture's public holiday. */
const lateBooks = (date: string) => {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  return (
    date >= LATE_START && date <= LATE_END && weekday !== 0 && weekday !== 6 && date !== HOLIDAY
  );
};
const HOLIDAY = day(60);

/** The first day `late` books: a working day after the end, where `work` and `late` overlap. */
const FIRST_LATE_DAY = () => {
  let date = LATE_START;
  while (!lateBooks(date)) date = addDays(date, 1);
  return date;
};

interface TimelineRowLike extends PersonRowsLike {
  readonly employmentEnd: string | null;
  readonly day: { readonly date: string; readonly state: string; readonly timeOverlap: boolean };
  readonly workingHours: { readonly startMinute: number; readonly endMinute: number } | null;
  readonly freeTime: ReadonlyArray<unknown>;
}

/**
 * The timeline row of resource `r` on the leave Monday, before the end, as viewer `v` may see it
 * (schedule-daily-view AC-21, AC-22, AC-29): working hours 09:00–18:00 (with the reserve hour,
 * working-day-lunch ADR-0001) filled by the leave, «away»
 * without type or project unless entitled, `work` drawn over it inside the working hours.
 */
const expectTimelineLeaveDay = (v: Viewer, r: ResourceFixture, row: TimelineRowLike) => {
  expect(row.employmentEnd).toBe(maySeeEnd(v) ? END : null);
  expect(row.workingHours).toEqual({ startMinute: 540, endMinute: 1080 });
  const allocations = flatOf(v, r, row);
  expect(allocations.map((a) => a.id).sort()).toEqual([r.work, r.leave].sort());
  for (const a of allocations) expectAllocation(v, r, a);
  // The work's piece of the day, inside the working hours.
  expect(row.projects.flatMap((p) => p.allocations.flatMap((b) => b.pieces))).toEqual([
    {
      date: LEAVE_MONDAY,
      startMinute: 540,
      endMinute: 780,
      needsAttention: maySeeEnd(v) ? false : null,
    },
  ]);
  // Work on a leave day is overbooked, never an overlap (AC-22).
  expect(row.day).toMatchObject({ state: 'overbooked', timeOverlap: false });
};

/**
 * The resource's own timeline on a day after the end (AC-29): for a viewer who may not see the
 * end, no end date, no blocks, no working hours, no overlap; otherwise both allocations, outside
 * any working hours, and their overlap.
 */
const expectTimelineAfterEnd = (v: Viewer, r: ResourceFixture, row: TimelineRowLike) => {
  expect(row.workingHours).toBeNull();
  expect(row.freeTime).toEqual([]);
  if (maySeeEnd(v)) {
    expect(row.employmentEnd).toBe(END);
    const allocations = flatOf(v, r, row);
    expect(allocations.map((a) => a.id).sort()).toEqual([r.work, r.late].sort());
    // Both past the end: every piece of the day needs attention (AC-08).
    expect(
      row.projects.flatMap((p) =>
        p.allocations.flatMap((b) => b.pieces.map((x) => x.needsAttention)),
      ),
    ).toEqual([true, true]);
    expect(row.day).toMatchObject({ state: 'needs-attention', timeOverlap: true });
  } else {
    expect(row.employmentEnd).toBeNull();
    expect(row.projects).toEqual([]);
    expect(row.leave).toEqual([]);
    expect(row.day).toMatchObject({ state: 'non-working', timeOverlap: false });
  }
};

/**
 * A read narrowed to the sick-leave project (planner-tracker D-15, AC-29). With see-leave-reasons
 * the filter keeps every person and narrows their bookings: no work row anywhere, and leave only
 * where it is that sick leave, which only `other` holds. Without it the filter narrows to nothing,
 * so whether anyone is on sick leave does not leak through who is listed.
 */
const expectNarrowedToSick = (
  v: Viewer,
  rows: ReadonlyArray<{
    readonly employee: { readonly id: string };
    readonly projects: ReadonlyArray<unknown>;
    readonly leave: ReadonlyArray<{ readonly project?: { readonly id: string } | null }>;
  }>,
) => {
  if (!holds(v, 'L')) return expect(rows).toEqual([]);
  const ids = rows.map((row) => row.employee.id);
  expect(ids).toContain(v.own.id);
  expect(ids).toContain(f.other.id);
  for (const row of rows) {
    expect(row.projects).toEqual([]);
    for (const leave of row.leave) expect(leave.project?.id).toBe(f.sick.id);
  }
  expect(rows.filter((row) => row.leave.length > 0).map((row) => row.employee.id)).toEqual([
    f.other.id,
  ]);
};

// ── the matrix: one check per read operation of openapi.yaml ────────────────────────────────

type ReadCheck = (v: Viewer) => Promise<void>;

const MATRIX: Record<string, ReadCheck> = {
  async getBoard(v) {
    const res = await get('/scheduling/board', v);
    expectNoSickLeave(v, res.text);
    expectNoLateTitle(v, res.text);
    if (!mayViewBoard(v)) return expectForbidden(res, 'scheduling');
    expectStatus(res, 200);
    const board = decode(Board, res.text);
    const rowIds = board.rows.map((row) => row.employee.id);
    expect(rowIds).toContain(v.own.id);
    expect(rowIds).toContain(f.other.id);
    for (const row of board.rows) {
      const r = resourceById(row.employee.id);
      expect(r, row.employee.fullName).toBeDefined();
      expect(row.employmentEnd).toBe(maySeeEnd(v) ? END : null);
      expectSchedule(v, r!, row);
    }

    // Narrowing by a leave project only works with see-leave-reasons (AC-29, PT D-15).
    const narrowed = await get(`/scheduling/board?projectId=${f.sick.id}`, v);
    expectStatus(narrowed, 200);
    expectNoSickLeave(v, narrowed.text);
    expectNarrowedToSick(v, decode(Board, narrowed.text).rows);
  },

  async getFreeList(v) {
    const res = await get('/scheduling/free-list?weeks=12&minFreeHours=0', v);
    expectNoSickLeave(v, res.text);
    if (!mayViewBoard(v)) return expectForbidden(res, 'scheduling');
    expectStatus(res, 200);
    // The free list never carries an end date or a mark, whoever looks.
    expect(res.text).not.toContain('employmentEnd');
    expect(res.text).not.toContain('needsAttention');
    const list = decode(FreeList, res.text);
    for (const id of [v.own.id, f.other.id]) {
      const entry = list.items.find((item) => item.employee.id === id);
      expect(entry, id).toBeDefined();
      // Past the end nobody is free: zero capacity (AC-22) or needing attention (AC-21b).
      const after = entry!.freeMinutesPerWeek.filter((week) => week.weekStart > END);
      expect(after.length).toBeGreaterThan(0);
      for (const week of after) expect(week.minutes).toBe(0);
    }
  },

  async getMySchedule(v) {
    const res = await get('/scheduling/my-schedule', v);
    expectStatus(res, 200);
    expect(res.text).not.toContain(f.other.id);
    expectNoSickLeave(v, res.text);
    expect(res.text).not.toContain('employmentEnd');
    expectNoLateTitle(v, res.text);
    const mine = decode(MySchedule, res.text);
    expect(mine.employee.id).toBe(v.own.id);
    // own-schedule-editing AC-03, AC-12: everyone edits their own; a planner is offered every open
    // work project, an employee their member projects (none until T04). Never a leave type.
    expect(mine.canEdit).toBe(true);
    expect(mine.projectOptions).toEqual(
      holds(v, 'E') ? [{ ...f.atlas, type: 'client', closeDate: null }] : [],
    );
    // The resource always sees their own leave type (AC-29); the end only with M or E (AC-22).
    expectSchedule(v, v.own, mine);
  },

  // schedule-daily-view AC-01–AC-05: the board's audience, the board's redaction, by day.
  async getDayView(v) {
    for (const window of DAY_WINDOWS()) {
      const res = await get(`/scheduling/day-view?from=${window.from}&weeks=4`, v);
      expectNoSickLeave(v, res.text);
      expectNoLateTitle(v, res.text);
      if (!mayViewBoard(v)) return expectForbidden(res, 'scheduling');
      expectStatus(res, 200);
      const view = decode(DayView, res.text);
      expect([view.from, view.to]).toEqual([window.from, window.to]);
      const rowIds = view.rows.map((row) => row.employee.id);
      expect(rowIds).toContain(v.own.id);
      expect(rowIds).toContain(f.other.id);
      for (const row of view.rows) {
        const r = resourceById(row.employee.id);
        expect(r, row.employee.fullName).toBeDefined();
        expectDayRow(v, r!, row, window);
      }
    }

    // Narrowing by a leave project only works with see-leave-reasons (AC-01b, AC-29, PT D-15).
    const narrowed = await get(
      `/scheduling/day-view?from=${LEAVE_MONDAY}&weeks=1&projectId=${f.sick.id}`,
      v,
    );
    expectStatus(narrowed, 200);
    expectNoSickLeave(v, narrowed.text);
    expectNarrowedToSick(v, decode(DayView, narrowed.text).rows);
  },

  // schedule-daily-view AC-04, AC-12: any resource, own row only, own leave type always shown.
  async getMyDayView(v) {
    for (const window of DAY_WINDOWS()) {
      const res = await get(`/scheduling/my-schedule/day-view?from=${window.from}&weeks=4`, v);
      expectStatus(res, 200);
      expect(res.text).not.toContain(f.other.id);
      expectNoSickLeave(v, res.text);
      const mine = decode(MyDayView, res.text);
      expectNoLateTitle(v, res.text);
      expect([mine.from, mine.to]).toEqual([window.from, window.to]);
      expect(mine.row.employee.id).toBe(v.own.id);
      expectDayRow(v, v.own, mine.row, window);
    }
  },

  // schedule-daily-view AC-21, AC-22, AC-29: the board's audience and redaction, one day at its times.
  async getTimeline(v) {
    const res = await get(`/scheduling/timeline?date=${LEAVE_MONDAY}`, v);
    expectNoSickLeave(v, res.text);
    expectNoLateTitle(v, res.text);
    if (!mayViewBoard(v)) return expectForbidden(res, 'scheduling');
    expectStatus(res, 200);
    const timeline = decode(Timeline, res.text);
    expect(timeline.date).toBe(LEAVE_MONDAY);
    const rowIds = timeline.rows.map((row) => row.employee.id);
    expect(rowIds).toContain(v.own.id);
    expect(rowIds).toContain(f.other.id);
    for (const row of timeline.rows) {
      const r = resourceById(row.employee.id);
      expect(r, row.employee.fullName).toBeDefined();
      expectTimelineLeaveDay(v, r!, row);
    }

    // After the end, nobody in the fixture is employed: no rows, so no blocks or working hours.
    const after = await get(`/scheduling/timeline?date=${FIRST_LATE_DAY()}`, v);
    expectStatus(after, 200);
    expect(decode(Timeline, after.text).rows).toEqual([]);
    for (const r of [v.own, f.other]) expect(after.text).not.toContain(r.late);

    // Narrowing by a leave project only works with see-leave-reasons (AC-21, AC-29, PT D-15).
    const narrowed = await get(
      `/scheduling/timeline?date=${LEAVE_MONDAY}&projectId=${f.sick.id}`,
      v,
    );
    expectStatus(narrowed, 200);
    expectNoSickLeave(v, narrowed.text);
    expectNarrowedToSick(v, decode(Timeline, narrowed.text).rows);
  },

  // schedule-daily-view AC-29, AC-30: any resource, own row only, own leave type always shown.
  async getMyTimeline(v) {
    const leaveDay = await get(`/scheduling/my-schedule/timeline?date=${LEAVE_MONDAY}`, v);
    expectStatus(leaveDay, 200);
    expect(leaveDay.text).not.toContain(f.other.id);
    expectNoSickLeave(v, leaveDay.text);
    expectNoLateTitle(v, leaveDay.text);
    const mine = decode(MyTimeline, leaveDay.text);
    expect(mine.row.employee.id).toBe(v.own.id);
    expectTimelineLeaveDay(v, v.own, mine.row);

    const after = await get(`/scheduling/my-schedule/timeline?date=${FIRST_LATE_DAY()}`, v);
    expectStatus(after, 200);
    expect(after.text).not.toContain(f.other.id);
    if (!maySeeEnd(v)) {
      expect(after.text).not.toContain(END);
      expect(after.text).not.toContain(v.own.late);
      expect(after.text).not.toContain(LATE_TITLE);
    }
    expectTimelineAfterEnd(v, v.own, decode(MyTimeline, after.text).row);
  },

  async getAllocation(v) {
    for (const r of [v.own, f.other]) {
      for (const id of [r.work, r.late, r.leave]) {
        const res = await get(`/scheduling/allocations/${id}`, v);
        expectNoSickLeave(v, res.text);
        if (!mayReadAllocation(v, r)) {
          expectForbidden(res, 'scheduling');
          continue;
        }
        if (id === r.late && !maySeeEnd(v) && !mayViewBoard(v)) {
          // The owner gets the answer they get for a foreign or missing id (T05).
          expectForbidden(res, 'scheduling');
          continue;
        }
        if (id === r.late && !maySeeEnd(v)) {
          // Wholly after a hidden end: as if it did not exist (AC-22).
          expectStatus(res, 404);
          expect(decode(ApiErrorBody, res.text).error.code).toBe('scheduling.allocation_not_found');
          continue;
        }
        expectStatus(res, 200);
        const detail = decode(AllocationDetail, res.text);
        expect(detail.employee.id).toBe(r.id);
        // Work by its laid-out days, leave by its whole days (schedule-effort-allocations T08).
        expectAllocation(
          v,
          r,
          {
            ...detail,
            segments: detail.away
              ? [{ startsOn: detail.startsOn, endsOn: detail.endsOn }]
              : detail.pieces.map((p) => ({ startsOn: p.date, endsOn: p.date })),
          },
          true,
        );
      }
    }
  },

  // planner-tracker D-09: an allocation's logged time, under `getAllocation`'s check and redaction.
  async getTimeLog(v) {
    for (const r of [v.own, f.other]) {
      for (const id of [r.work, r.late, r.leave]) {
        const res = await get(`/scheduling/allocations/${id}/time-entries`, v);
        expectNoSickLeave(v, res.text);
        if (!mayReadAllocation(v, r)) {
          expectForbidden(res, 'scheduling');
          continue;
        }
        if (id === r.late && !maySeeEnd(v) && !mayViewBoard(v)) {
          expectForbidden(res, 'scheduling');
          continue;
        }
        if (id === r.late && !maySeeEnd(v)) {
          expectStatus(res, 404);
          expect(decode(ApiErrorBody, res.text).error.code).toBe('scheduling.allocation_not_found');
          continue;
        }
        expectStatus(res, 200);
        expect(decode(TimeLog, res.text)).toMatchObject({ allocationId: id, entries: [] });
      }
    }
  },

  // schedule-effort-allocations ADR-0003 (T10): edit-allocations, which sees employment ends, or the
  // owner of the work (own-schedule-editing T05), who sees nothing past an end hidden from them
  // (AC-10, T06). A leave type never shows: the steps name only the work they move (AC-21).
  async getGestureOutcomes(v) {
    for (const r of [v.own, f.other]) {
      for (const id of [r.work, r.late, r.leave]) {
        for (const [kind, scale] of [
          ['move', 'week'],
          ['end', 'day'],
        ] as const) {
          const res = await get(
            `/scheduling/allocations/${id}/gesture-outcomes?kind=${kind}&scale=${scale}&from=${LEAVE_MONDAY}&weeks=4`,
            v,
          );
          expectNoSickLeave(v, res.text);
          if (!mayWrite(v, r, id)) {
            expectForbidden(res, 'scheduling');
            continue;
          }
          expectStatus(res, 200);
          expectNothingPastEnd(v, res.text);
          const outcomes = decode(GestureStepTable, res.text);
          expect(outcomes).toMatchObject({ allocationId: id, kind, scale, from: LEAVE_MONDAY });
          // Only work allocations move, so no leave project is ever named.
          for (const position of outcomes.positions) {
            for (const moved of position.shifted) expect(moved.project.type).not.toBe('leave');
          }
        }
      }
    }
  },

  // schedule-effort-allocations T27 (AC-01): the form's end before saving, edit-allocations or the
  // owner of the work (own-schedule-editing T05; nothing past a hidden end, AC-10, T06).
  // Like the gesture table it names only work allocations it would move, so no leave type shows;
  // a rule the moved start breaks answers 400 as the save does, which leaks nothing either.
  async getLayoutPreview(v) {
    for (const r of [v.own, f.other]) {
      // 8 h stays before the end; 200 h runs past it, an overflow hidden from some owners (AC-10).
      for (const [id, estimate] of [r.work, r.late].flatMap((id) => [
        [id, 480] as const,
        [id, 12_000] as const,
      ])) {
        const res = await get(
          `/scheduling/layout-preview?allocationId=${id}&startsOn=${LEAVE_MONDAY}&startsAtMinute=540&estimateMinutes=${estimate}`,
          v,
        );
        expectNoSickLeave(v, res.text);
        if (!mayWrite(v, r, id)) {
          expectForbidden(res, 'scheduling');
          continue;
        }
        expect([200, 400]).toContain(res.status);
        expectNothingPastEnd(v, res.text);
        if (res.status !== 200) continue;
        const preview = decode(LayoutPreview, res.text);
        for (const moved of preview.shifted) expect(moved.project.type).not.toBe('leave');
      }
    }
  },

  // schedule-effort-allocations T31 (D-21, AC-24): the Remove dialog's parts, under the write
  // policy (edit-allocations, or the owner of the work, own-schedule-editing T05). `late` is made a
  // part of `work`'s split for this check only: a part wholly after an end the viewer may not see
  // is never named, and no part shows a day past it (AC-22, AC-10). Leave has no parts.
  async listSplitParts(v) {
    const lineage = (root: (r: ResourceFixture) => string | null) =>
      withDb(async (db) => {
        for (const r of [f.other, ...f.viewers.map((viewer) => viewer.own)]) {
          const value = root(r);
          await db.execute(
            `UPDATE scheduling.allocations SET split_root = ${value === null ? 'NULL' : `'${value}'`}
             WHERE id = '${r.late}'`,
          );
        }
      });
    await lineage((r) => r.work);
    try {
      for (const r of [v.own, f.other]) {
        for (const id of [r.work, r.late, r.leave]) {
          const res = await get(`/scheduling/allocations/${id}/split-parts`, v);
          expectNoSickLeave(v, res.text);
          if (!mayWrite(v, r, id)) {
            expectForbidden(res, 'scheduling');
            continue;
          }
          expectStatus(res, 200);
          expectNothingPastEnd(v, res.text);
          const { allocationId, parts } = decode(AllocationSplitParts, res.text);
          expect(allocationId).toBe(id);
          expect(parts.map((p) => p.allocationId)).toEqual(
            id === r.leave ? [] : maySeeEnd(v) ? [r.work, r.late] : [r.work],
          );
          if (id === r.work) {
            expect(parts[0]?.endsAt.date).toBe(lastWorkdayFrom(maySeeEnd(v) ? WORK_END : END));
          }
        }
      }
    } finally {
      await lineage(() => null);
    }
  },

  async listAllocationHistory(v) {
    for (const r of [v.own, f.other]) {
      for (const id of [r.work, r.late, r.leave]) {
        const res = await get(`/scheduling/allocations/${id}/history`, v);
        expectNoSickLeave(v, res.text);
        if (!mayReadAllocation(v, r)) {
          expectForbidden(res, 'scheduling');
          continue;
        }
        expectStatus(res, 200);
        const { items } = decode(AllocationHistoryPage, res.text);
        if (id === r.late && !maySeeEnd(v)) {
          expect(items).toEqual([]);
          continue;
        }
        expect(items).toHaveLength(1);
        const [entry] = items;
        expect(entry!.employee.id).toBe(r.id);
        expect(entry!.away).toBe(id === r.leave);
        expect(entry!.project).toEqual(
          id === r.leave
            ? maySeeLeaveType(v, r.id)
              ? { ...r.leaveProject, type: 'leave' }
              : null
            : { ...f.atlas, type: 'client' },
        );
        expectCutAtEnd(v, entry!.before);
        expectCutAtEnd(v, entry!.after);
        if (id === r.work) {
          expect(entry!.after?.at(-1)?.endsOn).toBe(lastWorkdayFrom(maySeeEnd(v) ? WORK_END : END));
        }
      }
    }
  },

  async listEmployeeRecords(v) {
    const res = await get('/org/employee-records?limit=100', v);
    if (!mayReadRecords(v)) return expectForbidden(res, 'org');
    expectStatus(res, 200);
    const page = decode(EmployeeRecordPage, res.text);
    for (const id of [v.own.id, f.other.id]) {
      expect(page.items.find((record) => record.id === id)?.employmentEnd).toBe(END);
    }
  },

  async getEmployeeRecord(v) {
    for (const r of [v.own, f.other]) {
      const res = await get(`/org/employee-records/${r.id}`, v);
      if (!mayReadRecords(v)) {
        expectForbidden(res, 'org');
        continue;
      }
      expectStatus(res, 200);
      expect(decode(EmployeeRecord, res.text)).toMatchObject({ id: r.id, employmentEnd: END });
    }
  },

  async listTeams(v) {
    const res = await get('/org/teams', v);
    if (!mayListTeams(v)) return expectForbidden(res, 'org');
    expectStatus(res, 200);
    expect(decode(TeamPage, res.text).items.map((team) => team.id)).toEqual([f.teamId]);
  },

  async listPublicHolidays(v) {
    const res = await get(`/org/public-holidays?from=${day(0)}&to=${day(365)}`, v);
    expectStatus(res, 200);
    expect(decode(PublicHolidayPage, res.text).items.map((h) => h.name)).toEqual(['Test Day']);
  },

  async listProjects(v) {
    const res = await get('/projects?limit=100', v);
    if (!mayListProjects(v)) return expectForbidden(res, 'projects');
    expectStatus(res, 200);
    const names = decode(ProjectPage, res.text).items.map((project) => project.name);
    expect(names.sort()).toEqual(
      mayListLeaveProjects(v)
        ? [f.atlas.name, f.parental.name, f.sick.name].sort()
        : [f.atlas.name],
    );
    if (!mayListLeaveProjects(v)) expectNoSickLeave(v, res.text);
    // Members are not redacted: every reader sees who is on a project, leave projects carry none
    // (owner ruling 2026-12-09).
    const members = Object.fromEntries(
      decode(ProjectPage, res.text).items.map((project) => [project.name, project.memberIds]),
    );
    expect(members[f.atlas.name]).toEqual([f.other.id]);
    for (const leave of [f.parental.name, f.sick.name]) {
      if (leave in members) expect(members[leave]).toEqual([]);
    }
  },

  // own-schedule-editing AC-11: ids and who added them, nothing of anyone's schedule, employment or
  // leave. Readers get the list (the other resource, on Atlas; none on a leave project) or a 404 for
  // an unknown project; everyone else 403 naming manage-projects, whether the project exists or not.
  async listProjectMembers(v) {
    const unknown = '01933b8e-0000-7000-8000-00000000dead';
    for (const project of [f.atlas.id, f.sick.id, unknown]) {
      const res = await get(`/projects/${project}/members`, v);
      expectNoSickLeave(v, res.text);
      expect(res.text).not.toContain(END);
      if (!mayListMembers(v)) {
        expectForbidden(res, 'projects', 'projects:manage-projects');
        continue;
      }
      if (project === unknown) {
        expectStatus(res, 404);
        expect(decode(ApiErrorBody, res.text).error.code).toBe('projects.project_not_found');
        continue;
      }
      expectStatus(res, 200);
      const { items } = decode(ProjectMemberList, res.text);
      expect(items.map(({ employeeId, addedBy }) => ({ employeeId, addedBy }))).toEqual(
        project === f.atlas.id ? [{ employeeId: f.other.id, addedBy: f.plannerId }] : [],
      );
      // Only the contract's fields: an employee id, when and by whom.
      for (const member of JSON.parse(res.text).items) {
        expect(Object.keys(member).sort()).toEqual(['addedAt', 'addedBy', 'employeeId']);
      }
    }
  },

  // own-schedule-editing T07 (open question 8): every employee as id, name and team; no employment
  // dates, contract or login, so nothing to redact — and nothing else may appear (AC-22).
  async listEmployeeDirectory(v) {
    const res = await get('/org/employee-directory', v);
    expectNoSickLeave(v, res.text);
    if (!mayReadDirectory(v)) return expectForbidden(res, 'org', 'org:manage-employee-records');
    expectStatus(res, 200);
    expect(res.text).not.toContain(END);
    expect(res.text).not.toContain('employmentEnd');
    const { items } = decode(EmployeeDirectory, res.text);
    const all = [f.other, ...f.viewers.map((viewer) => viewer.own)];
    expect(items.map((ref) => ref.id).sort()).toEqual(all.map((r) => r.id).sort());
    for (const r of all) {
      expect(items.find((ref) => ref.id === r.id)).toEqual({
        id: r.id,
        fullName: r.fullName,
        team: { id: f.teamId, name: 'Platform' },
      });
    }
    for (const ref of JSON.parse(res.text).items) {
      expect(Object.keys(ref).sort()).toEqual(['fullName', 'id', 'team']);
      expect(Object.keys(ref.team).sort()).toEqual(['id', 'name']);
    }
  },

  // AC-32: edit-allocations only; names nobody's schedule, so nothing to redact.
  async getImportStatus(v) {
    const res = await get('/scheduling/import', v);
    expectNoSickLeave(v, res.text);
    if (!holds(v, 'E')) return expectForbidden(res, 'scheduling');
    expectStatus(res, 200);
    expect(decode(ImportStatus, res.text)).toEqual({ completed: false, run: null });
  },
};

/**
 * Read operations of openapi.yaml whose route is not built yet, with the task that builds it.
 * Each must still answer 404 `platform.not_found`: once its route is mounted, that test fails
 * until the operation moves into `MATRIX`.
 */
const NOT_YET_MOUNTED: Record<string, { readonly path: string; readonly task: string }> = {};

/** The `operationId` of every `get` operation in openapi.yaml. */
const readOperations = (yaml: string): string[] => {
  const ids: string[] = [];
  let inGet = false;
  for (const line of yaml.split('\n')) {
    const method = /^ {4}(get|put|post|patch|delete|head|options|trace):/.exec(line);
    if (method) inGet = method[1] === 'get';
    const operation = /^ {6}operationId: (\w+)\s*$/.exec(line);
    if (operation && inGet) ids.push(operation[1]!);
  }
  return ids;
};

describe('the matrix covers every read operation of openapi.yaml', () => {
  it('enumerates them all, each once', () => {
    const base = readOperations(openapi);
    expect(base).toContain('getBoard');
    expect(new Set(base).size).toBe(base.length);
    const inContract = [...base].sort();
    expect([...Object.keys(MATRIX), ...Object.keys(NOT_YET_MOUNTED)].sort()).toEqual(inContract);
  });

  it.skipIf(Object.keys(NOT_YET_MOUNTED).length === 0).each(Object.entries(NOT_YET_MOUNTED))(
    '%s is not mounted yet (%o) — move it into MATRIX once it is',
    async (_, { path }) => {
      const res = await get(path, f.viewers.at(-1)!);
      expectStatus(res, 404);
      expect(decode(ApiErrorBody, res.text).error.code).toBe('platform.not_found');
    },
  );

  it('has one viewer per permission combination, each linked to a resource', () => {
    expect(f.viewers).toHaveLength(COMBOS.length);
    expect(new Set(f.viewers.map((v) => v.own.id)).size).toBe(COMBOS.length);
  });
});

describe.each(Object.entries(MATRIX))('%s', (_, check) => {
  it.each(COMBOS.map((combo, i) => [combo.label, i] as const))('viewer holding %s', (_, i) =>
    check(f.viewers[i]!),
  );
});

/**
 * own-schedule-editing AC-10 (T06): a save's answer, its past confirmation included, shows the
 * writer what their reads show. Each viewer retitles their own `work` (which ran before today, so
 * it asks to confirm first); `late` and the other resource are refused unless edit-allocations.
 * Runs after the read matrix: it changes the fixture.
 */
describe('save results (own-schedule-editing AC-10)', () => {
  const patch = (v: Viewer, id: string, json: unknown) =>
    api(`/scheduling/allocations/${id}`, {
      method: 'PATCH',
      headers: { authorization: `Bearer ${v.token}`, 'content-type': 'application/json' },
      body: JSON.stringify(json),
    }).then(async (res) => ({ status: res.status, text: await res.text() }));

  it.each(COMBOS.map((combo, i) => [combo.label, i] as const))(
    'viewer holding %s',
    async (_, i) => {
      const v = f.viewers[i]!;
      for (const r of [v.own, f.other]) {
        for (const id of [r.work, r.late]) {
          if (mayWrite(v, r, id)) continue;
          // A wrong version: only the access check can answer 403.
          expectForbidden(await patch(v, id, { version: 99, title: 'Not mine' }), 'scheduling');
        }
      }
      if (!mayWrite(v, v.own, v.own.work)) return;

      const asked = await patch(v, v.own.work, { version: 1, title: 'Mine' });
      expectNoSickLeave(v, asked.text);
      expectNothingPastEnd(v, asked.text);
      expect(asked.status).toBe(409);

      const saved = await patch(v, v.own.work, { version: 1, title: 'Mine', confirmPast: true });
      expectStatus(saved, 200);
      expectNoSickLeave(v, saved.text);
      expectNothingPastEnd(v, saved.text);
      const { allocation } = decode(AllocationSaveResult, saved.text);
      if (allocation.away) throw new Error('saved work answered as leave');
      expect(allocation.title).toBe('Mine');
      expect(allocation.needsAttention).toBe(maySeeEnd(v) ? true : null);
      expect(allocation.endsAt.date <= END).toBe(!maySeeEnd(v));
    },
  );
});
