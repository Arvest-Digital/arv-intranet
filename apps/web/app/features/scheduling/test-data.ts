import type {
  AllocationSegment,
  Board,
  BoardAllocation,
  BoardCell,
  BoardRow,
  CellState,
  DayCell,
  DayView,
  DayViewRow,
  MySchedule,
  MyTimeline,
  Timeline,
  TimelineBlock,
  TimelineRow,
  TimeSpan,
} from '@arv/contracts/scheduling';
import type { HistoryEntry } from './history';

// A board for W47–W48 2026 (Mon 16 Nov, Mon 23 Nov) used by the scheduling tests.

export const W47 = '2026-11-16';
export const W48 = '2026-11-23';

export const TEAM_DELIVERY = { id: '01933b8e-0000-7000-8000-000000000101', name: 'Delivery' };
export const ATLAS = {
  id: '01933b8e-0000-7000-8000-000000000501',
  name: 'Atlas CRM',
  type: 'client' as const,
};
export const COBALT = {
  id: '01933b8e-0000-7000-8000-000000000502',
  name: 'Cobalt billing',
  type: 'client' as const,
};
export const SICK = {
  id: '01933b8e-0000-7000-8000-000000000509',
  name: 'Sick leave',
  type: 'leave' as const,
};

const H = 60;

export const cell = (
  weekStart: string,
  state: CellState,
  allocatedHours: number,
  capacityHours: number | null,
  leaveDays = 0,
): BoardCell => ({
  weekStart,
  state,
  allocatedMinutes: allocatedHours * H,
  capacityMinutes: capacityHours === null ? null : capacityHours * H,
  leaveDays,
});

let next = 0;
export const allocation = (
  project: BoardAllocation['project'],
  perWeek: ReadonlyArray<readonly [string, number]>,
  away = false,
): BoardAllocation => {
  next += 1;
  return {
    id: `01933b8e-0000-7000-8000-${String(700 + next).padStart(12, '0')}`,
    project,
    away,
    segments: [
      {
        startsOn: W47,
        endsOn: '2026-11-29',
        startsAtMinute: away ? null : 540,
        endsAtMinute: away ? null : 1020,
      },
    ],
    minutesPerWeek: perWeek.map(([weekStart, h]) => ({ weekStart, minutes: h * H })),
    needsAttention: false,
    version: 1,
    lastChangedBy: { id: '01933b8e-0000-7000-8000-000000000201', name: 'Marko Ivanov' },
    lastChangedAt: new Date('2026-11-10T09:00:00Z'),
  };
};

export const row = (
  n: number,
  fullName: string,
  cells: ReadonlyArray<BoardCell>,
  allocations: ReadonlyArray<BoardAllocation> = [],
  extra: Partial<BoardRow> = {},
): BoardRow => ({
  employee: { id: `01933b8e-0000-7000-8000-00000000030${n}`, fullName, team: TEAM_DELIVERY },
  employmentEnd: null,
  incomplete: false,
  cells,
  allocations,
  ...extra,
});

export const board = (
  rows: ReadonlyArray<BoardRow>,
  weeks: ReadonlyArray<string> = [W47, W48],
): Board => ({
  from: weeks[0] ?? W47,
  to: '2026-11-29',
  weeks,
  rows,
});

/** One row per cell state (AC-01, AC-06, AC-21), plus redacted leave (AC-29). */
export function everyStateBoard(): Board {
  return board([
    row(
      1,
      'Olena Kovalenko',
      [cell(W47, 'free', 0, 40), cell(W48, 'partly-booked', 24, 40)],
      [allocation(ATLAS, [[W48, 24]])],
    ),
    row(
      2,
      'Taras Melnyk',
      [cell(W47, 'overbooked', 48, 40), cell(W48, 'partly-booked', 40, 40)],
      [
        allocation(ATLAS, [
          [W47, 24],
          [W48, 24],
        ]),
        allocation(COBALT, [
          [W47, 24],
          [W48, 16],
        ]),
      ],
    ),
    row(
      3,
      'Iryna Bondar',
      [cell(W47, 'non-working', 0, 0), cell(W48, 'incomplete-record', 0, null)],
      [],
      {
        employee: {
          id: '01933b8e-0000-7000-8000-000000000303',
          fullName: 'Iryna Bondar',
          team: null,
        },
        incomplete: true,
      },
    ),
    row(
      4,
      'Andrii Shevchenko',
      [cell(W47, 'needs-attention', 16, 0), cell(W48, 'partly-booked', 16, 40, 2)],
      [allocation(ATLAS, [[W47, 16]]), allocation(null, [[W48, 16]], true)],
    ),
  ]);
}

/** Olena's own schedule for W47–W48: work, and her own sick leave named with its type (AC-17). */
export function mySchedule(): MySchedule {
  return {
    employee: {
      id: '01933b8e-0000-7000-8000-000000000301',
      fullName: 'Olena Kovalenko',
      team: TEAM_DELIVERY,
    },
    from: W47,
    to: '2026-11-29',
    weeks: [W47, W48],
    cells: [cell(W47, 'partly-booked', 24, 40), cell(W48, 'partly-booked', 32, 40, 2)],
    allocations: [
      allocation(ATLAS, [
        [W47, 24],
        [W48, 16],
      ]),
      allocation(SICK, [[W48, 16]], true),
    ],
  };
}

// ---------- allocation history (T42) ----------

// History entries for the T42 tests: Atlas CRM for Olena, imported, trimmed when Atlas closed,
// then changed; and Sofia's leave as a viewer without see-leave-reasons gets it (AC-29).

const HISTORY_OLENA = {
  id: '01933b8e-0000-7000-8000-000000000301',
  fullName: 'Olena Kovalenko',
  team: null,
};
const SOFIA = {
  id: '01933b8e-0000-7000-8000-000000000302',
  fullName: 'Sofia Lys',
  team: null,
};
const MARKO = { id: '01933b8e-0000-7000-8000-000000000201', name: 'Marko Ivanov' };
const ANDRII = { id: '01933b8e-0000-7000-8000-000000000202', name: 'Andrii Melnyk' };

export const ATLAS_ALLOCATION = '01933b8e-0000-7000-8000-000000000601';
export const LEAVE_ALLOCATION = '01933b8e-0000-7000-8000-000000000602';

/** `hours` a week before stage 3, as a daily interval from 09:00 over five working days. */
const week = (startsOn: string, endsOn: string, hours: number) => ({
  startsOn,
  endsOn,
  startsAtMinute: 540,
  endsAtMinute: 540 + (hours * 60) / 5,
});

const away = (startsOn: string, endsOn: string) => ({
  startsOn,
  endsOn,
  startsAtMinute: null,
  endsAtMinute: null,
});

/** Atlas CRM's history, oldest first, as the api sends it. */
export const atlasHistory: ReadonlyArray<HistoryEntry> = [
  {
    id: '01933b8e-0000-7000-8000-000000000801',
    allocationId: ATLAS_ALLOCATION,
    employee: HISTORY_OLENA,
    project: ATLAS,
    away: false,
    changeKind: 'imported',
    effectiveFrom: null,
    before: null,
    after: [week('2026-10-01', '2026-12-31', 20)],
    changedBy: ANDRII,
    createdAt: '2026-09-28T16:40:00.000Z',
  },
  {
    id: '01933b8e-0000-7000-8000-000000000802',
    allocationId: ATLAS_ALLOCATION,
    employee: HISTORY_OLENA,
    project: ATLAS,
    away: false,
    changeKind: 'trimmed',
    effectiveFrom: '2026-12-01',
    before: [week('2026-10-01', '2026-12-31', 20)],
    after: [week('2026-10-01', '2026-11-30', 20)],
    changedBy: ANDRII,
    createdAt: '2026-11-02T10:15:00.000Z',
  },
  {
    id: '01933b8e-0000-7000-8000-000000000803',
    allocationId: ATLAS_ALLOCATION,
    employee: HISTORY_OLENA,
    project: ATLAS,
    away: false,
    changeKind: 'changed',
    effectiveFrom: '2026-11-18',
    before: [week('2026-10-01', '2026-11-30', 20)],
    after: [week('2026-10-01', '2026-11-17', 20), week('2026-11-18', '2026-11-30', 10)],
    changedBy: MARKO,
    createdAt: '2026-11-18T14:32:00.000Z',
  },
];

/** Sofia's sick leave as a viewer without see-leave-reasons gets it: no project (AC-29). */
export const redactedLeaveHistory: ReadonlyArray<HistoryEntry> = [
  {
    id: '01933b8e-0000-7000-8000-000000000811',
    allocationId: LEAVE_ALLOCATION,
    employee: SOFIA,
    project: null,
    away: true,
    changeKind: 'created',
    effectiveFrom: null,
    before: null,
    after: [away('2026-11-12', '2026-11-12')],
    changedBy: MARKO,
    createdAt: '2026-11-12T08:05:00.000Z',
  },
  {
    id: '01933b8e-0000-7000-8000-000000000812',
    allocationId: LEAVE_ALLOCATION,
    employee: SOFIA,
    project: null,
    away: true,
    changeKind: 'changed',
    effectiveFrom: '2026-11-13',
    before: [away('2026-11-12', '2026-11-12')],
    after: [away('2026-11-12', '2026-11-13')],
    changedBy: MARKO,
    createdAt: '2026-11-13T09:20:00.000Z',
  },
];

/** The same leave for a viewer who may see its type. */
export const visibleLeaveHistory: ReadonlyArray<HistoryEntry> = redactedLeaveHistory.map((e) => ({
  ...e,
  project: SICK,
}));

// ---------- day view (schedule-daily-view T08) ----------

// The AC-01 window: W47–W48 2026 (Mon 16 – Sun 29 Nov), public holiday Mon 23 Nov.

export const ANNUAL = {
  id: '01933b8e-0000-7000-8000-000000000508',
  name: 'Annual leave',
  type: 'leave' as const,
};

export const DAYS = Array.from({ length: 14 }, (_, i) => `2026-11-${String(16 + i)}`);
export const HOLIDAY = '2026-11-23';

export const dayCell = (
  date: string,
  state: CellState,
  allocatedHours: number,
  capacityHours: number | null,
  away = false,
): DayCell => ({
  date,
  state,
  allocatedMinutes: allocatedHours * H,
  capacityMinutes: capacityHours === null ? null : capacityHours * H,
  away,
  timeOverlap: false,
});

/** Mon–Fri 8h except the holiday; `spec` overrides a day as [state, allocated, away?]. */
const fortnight = (
  spec: Record<string, readonly [CellState, number, boolean?]>,
): ReadonlyArray<DayCell> =>
  DAYS.map((date) => {
    const weekend = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7 >= 5;
    const capacity = weekend || date === HOLIDAY ? 0 : 8;
    const s = spec[date];
    if (s) return dayCell(date, s[0], s[1], capacity, s[2] ?? false);
    return dayCell(date, capacity === 0 ? 'non-working' : 'free', 0, capacity);
  });

/**
 * A segment from 09:00 of `hours` a day; `week` hours are spread over five working days, `full-day`
 * is leave (no interval, schedule-daily-view ADR-0002).
 */
const daySegment = (
  startsOn: string,
  endsOn: string,
  period: 'day' | 'week' | 'full-day',
  hours: number | null,
): AllocationSegment =>
  period === 'full-day' || hours === null
    ? { startsOn, endsOn, startsAtMinute: null, endsAtMinute: null }
    : {
        startsOn,
        endsOn,
        startsAtMinute: 9 * H,
        endsAtMinute: 9 * H + (period === 'week' ? (hours * H) / 5 : hours * H),
      };

export const dayAllocation = (
  project: BoardAllocation['project'],
  segments: ReadonlyArray<AllocationSegment>,
  perWeek: ReadonlyArray<readonly [string, number]>,
): BoardAllocation => ({
  ...allocation(
    project,
    perWeek,
    segments.every((s) => s.startsAtMinute === null),
  ),
  segments,
});

const dayRow = (
  n: number,
  fullName: string,
  days: ReadonlyArray<DayCell>,
  weeks: ReadonlyArray<BoardCell>,
  allocations: ReadonlyArray<BoardAllocation>,
): DayViewRow => ({
  employee: { id: `01933b8e-0000-7000-8000-00000000030${n}`, fullName, team: TEAM_DELIVERY },
  employmentEnd: null,
  incomplete: false,
  days,
  weeks,
  allocations,
});

/**
 * The AC-01 day view. Olena: 40h Mon–Fri, Atlas CRM 20h/week Mon 16 – Wed 25 Nov («4/8»), annual
 * leave Thu 26, the holiday Mon 23. Taras: Cobalt 4h/day Mon 16 – Fri 20 and sick leave on Fri 20,
 * a work-on-leave day («Away · 4h», overbooked). Iryna: Atlas 8h/day Mon–Wed and Cobalt 8h/day
 * Wed–Thu, overbooked on Wed 18 («16/8»). Without `leaveReasons` the leave arrives redacted
 * (`project: null`), as for a viewer without see-leave-reasons (AC-05).
 */
export function dayViewFixture({ leaveReasons = true } = {}): DayView {
  const annual = leaveReasons ? ANNUAL : null;
  const sick = leaveReasons ? SICK : null;
  const olena = dayRow(
    1,
    'Olena Kovalenko',
    fortnight({
      '2026-11-16': ['partly-booked', 4],
      '2026-11-17': ['partly-booked', 4],
      '2026-11-18': ['partly-booked', 4],
      '2026-11-19': ['partly-booked', 4],
      '2026-11-20': ['partly-booked', 4],
      '2026-11-24': ['partly-booked', 4],
      '2026-11-25': ['partly-booked', 4],
      '2026-11-26': ['partly-booked', 8, true],
    }),
    [cell(W47, 'partly-booked', 20, 40), cell(W48, 'partly-booked', 16, 32, 1)],
    [
      dayAllocation(
        ATLAS,
        [daySegment(W47, '2026-11-25', 'week', 20)],
        [
          [W47, 20],
          [W48, 8],
        ],
      ),
      dayAllocation(annual, [daySegment('2026-11-26', '2026-11-26', 'full-day', null)], [[W48, 8]]),
    ],
  );
  const taras = dayRow(
    2,
    'Taras Melnyk',
    fortnight({
      '2026-11-16': ['partly-booked', 4],
      '2026-11-17': ['partly-booked', 4],
      '2026-11-18': ['partly-booked', 4],
      '2026-11-19': ['partly-booked', 4],
      '2026-11-20': ['overbooked', 12, true],
    }),
    [
      {
        ...cell(W47, 'overbooked', 28, 40, 1),
        overbookedDays: ['2026-11-20'],
        daysOver: [
          { date: '2026-11-20', capacityMinutes: 480, allocatedMinutes: 720, overMinutes: 240 },
        ],
      },
      cell(W48, 'free', 0, 32),
    ],
    [
      dayAllocation(COBALT, [daySegment(W47, '2026-11-20', 'day', 4)], [[W47, 20]]),
      dayAllocation(sick, [daySegment('2026-11-20', '2026-11-20', 'full-day', null)], [[W47, 8]]),
    ],
  );
  const iryna = dayRow(
    3,
    'Iryna Bondar',
    fortnight({
      '2026-11-16': ['partly-booked', 8],
      '2026-11-17': ['partly-booked', 8],
      '2026-11-18': ['overbooked', 16],
      '2026-11-19': ['partly-booked', 8],
    }),
    [
      {
        ...cell(W47, 'overbooked', 40, 40),
        overbookedDays: ['2026-11-18'],
        daysOver: [
          { date: '2026-11-18', capacityMinutes: 480, allocatedMinutes: 960, overMinutes: 480 },
        ],
      },
      cell(W48, 'free', 0, 32),
    ],
    [
      dayAllocation(ATLAS, [daySegment(W47, '2026-11-18', 'day', 8)], [[W47, 24]]),
      dayAllocation(COBALT, [daySegment('2026-11-18', '2026-11-19', 'day', 8)], [[W47, 16]]),
    ],
  );
  return {
    from: W47,
    to: '2026-11-29',
    days: DAYS,
    weeks: [W47, W48],
    rows: [olena, taras, iryna],
  };
}

// ---------- the one-day timeline (schedule-daily-view AC-21, AC-22, AC-25, AC-26) ----------

/** «Next Tuesday» of the timeline tests: Tue 24 Nov 2026, and a public holiday the day after. */
export const TIMELINE_DAY = '2026-11-24';
export const TIMELINE_HOLIDAY = '2026-11-25';

const span = (startHour: number, endHour: number): TimeSpan => ({
  startMinute: startHour * H,
  endMinute: endHour * H,
});

let nextBlock = 0;
export const timelineBlock = (
  project: TimelineBlock['project'],
  [startHour, endHour]: readonly [number, number],
  extra: Partial<TimelineBlock> = {},
): TimelineBlock => {
  nextBlock += 1;
  return {
    allocationId: `01933b8e-0000-7000-8000-${String(900 + nextBlock).padStart(12, '0')}`,
    project,
    away: false,
    span: span(startHour, endHour),
    minutes: (endHour - startHour) * H,
    outsideWorkingHours: false,
    ...extra,
  };
};

export const timelineRow = (
  n: number,
  fullName: string,
  day: DayCell,
  workingHours: readonly [number, number] | null,
  blocks: ReadonlyArray<TimelineBlock>,
  extra: Partial<TimelineRow> = {},
): TimelineRow => ({
  employee: { id: `01933b8e-0000-7000-8000-00000000030${n}`, fullName, team: TEAM_DELIVERY },
  employmentEnd: null,
  incomplete: false,
  day,
  workingHours: workingHours === null ? null : span(workingHours[0], workingHours[1]),
  blocks,
  freeTime: [],
  overlaps: [],
  ...extra,
});

/**
 * Next Tuesday on the timeline. Olena (AC-21): 09:00–17:00, Atlas CRM 09:00–13:00 and Cobalt
 * billing 14:00–16:00, «6/8», free 13:00–14:00 and 16:00–17:00. Taras (AC-22): on leave, the leave
 * filling his working hours and Cobalt 10:00–12:00 drawn over it, overbooked. Iryna (AC-25): Atlas
 * 09:00–13:00 and Cobalt 11:00–12:00, booked twice 11:00–12:00. Sofia (AC-26): Atlas 17:00–19:00,
 * outside her working hours. Without `leaveReasons` the leave arrives as «away» (AC-29).
 */
export function timelineFixture({ leaveReasons = true } = {}): Timeline {
  const date = TIMELINE_DAY;
  const atlasMorning = timelineBlock(ATLAS, [9, 13]);
  const cobaltMidday = timelineBlock(COBALT, [11, 12]);
  return {
    date,
    rows: [
      timelineRow(
        1,
        'Olena Kovalenko',
        dayCell(date, 'partly-booked', 6, 8),
        [9, 17],
        [timelineBlock(ATLAS, [9, 13]), timelineBlock(COBALT, [14, 16])],
        { freeTime: [span(13, 14), span(16, 17)] },
      ),
      timelineRow(
        2,
        'Taras Melnyk',
        dayCell(date, 'overbooked', 10, 8, true),
        [9, 17],
        [
          timelineBlock(leaveReasons ? SICK : null, [9, 17], { away: true }),
          timelineBlock(COBALT, [10, 12]),
        ],
      ),
      timelineRow(
        3,
        'Iryna Bondar',
        { ...dayCell(date, 'partly-booked', 5, 8), timeOverlap: true },
        [9, 17],
        [atlasMorning, cobaltMidday],
        {
          freeTime: [span(13, 17)],
          overlaps: [
            {
              date,
              startMinute: 11 * H,
              endMinute: 12 * H,
              allocations: [
                { allocationId: atlasMorning.allocationId, project: ATLAS },
                { allocationId: cobaltMidday.allocationId, project: COBALT },
              ],
            },
          ],
        },
      ),
      timelineRow(
        4,
        'Sofia Lys',
        dayCell(date, 'partly-booked', 2, 8),
        [9, 17],
        [timelineBlock(ATLAS, [17, 19], { outsideWorkingHours: true })],
        { freeTime: [span(9, 17)] },
      ),
    ],
  };
}

/** The public holiday on the timeline: Olena non-working all day, no blocks (AC-22). */
export function timelineHolidayFixture(): Timeline {
  const date = TIMELINE_HOLIDAY;
  return {
    date,
    rows: [timelineRow(1, 'Olena Kovalenko', dayCell(date, 'non-working', 0, 0), null, [])],
  };
}

/**
 * The own timeline (AC-30): one row of the AC-21 timeline as the signed-in resource's own day.
 * Iryna by default (working hours, two blocks booked twice 11:00–12:00, free time); Taras has his
 * own sick leave by its type with work drawn over it, overbooked; Sofia works outside her hours.
 */
export function myTimelineFixture(who: 'iryna' | 'taras' | 'sofia' = 'iryna'): MyTimeline {
  const timeline = timelineFixture();
  const row = timeline.rows[{ taras: 1, iryna: 2, sofia: 3 }[who]];
  if (!row) throw new Error('fixture row missing');
  return { date: timeline.date, row };
}
