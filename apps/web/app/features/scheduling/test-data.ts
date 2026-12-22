import {
  type AllocationBar,
  type AllocationSegment,
  type Board,
  type BoardAllocation,
  BoardByPerson,
  type BoardCell,
  type BoardRow,
  type CellState,
  type DayCell,
  type DayView,
  DayViewByPerson,
  type DayViewRow,
  type LeaveBar,
  type MyDayView,
  MyDayViewByPerson,
  MyScheduleByPerson,
  type MyTimeline,
  MyTimelineByPerson,
  type Timeline,
  type TimelineBlock,
  TimelineByPerson,
  type TimelinePersonRow,
  type TimelineRow,
  type TimeSpan,
} from '@arv/contracts/scheduling';
import { Schema } from 'effect';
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
      [
        {
          // 48/40 with a 13h Wednesday: 4h above its 09:00–18:00 window (working-day-lunch C2).
          ...cell(W47, 'overbooked', 48, 40),
          overbookedDays: ['2026-11-18'],
          daysOver: [
            { date: '2026-11-18', capacityMinutes: 480, allocatedMinutes: 780, overMinutes: 240 },
          ],
        },
        cell(W48, 'partly-booked', 40, 40),
      ],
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

const MARKO_REF = { id: '01933b8e-0000-7000-8000-000000000201', name: 'Marko Ivanov' };

/** A work bar laid out 09:00–17:00 (to `endMinute` on its last day) on each of `dates`. */
const ownBar = (
  n: number,
  project: AllocationBar['project'],
  title: string | null,
  dates: ReadonlyArray<string>,
  endMinute = 1020,
): AllocationBar => {
  const pieces = dates.map((date, i) => ({
    date,
    startMinute: 540,
    endMinute: i === dates.length - 1 ? endMinute : 1020,
    needsAttention: false,
  }));
  const perWeek = new Map<string, number>();
  for (const p of pieces) {
    const d = new Date(`${p.date}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    const monday = d.toISOString().slice(0, 10);
    perWeek.set(monday, (perWeek.get(monday) ?? 0) + p.endMinute - p.startMinute);
  }
  const first = pieces[0];
  const last = pieces[pieces.length - 1];
  if (!first || !last) throw new Error('a bar needs a day');
  return {
    id: `01933b8e-0000-7000-8000-${String(1100 + n).padStart(12, '0')}`,
    project,
    title,
    startsAt: { date: first.date, minute: first.startMinute },
    endsAt: { date: last.date, minute: last.endMinute },
    estimateMinutes: pieces.reduce((sum, p) => sum + p.endMinute - p.startMinute, 0),
    pieces,
    minutesPerWeek: [...perWeek].map(([weekStart, minutes]) => ({ weekStart, minutes })),
    needsAttention: false,
    version: 1,
    lastChangedBy: MARKO_REF,
    lastChangedAt: new Date('2026-11-10T09:00:00Z'),
  };
};

/**
 * The own reads' editing context (own-schedule-editing AC-03) with nothing to edit: the own
 * schedule draws read only, as before T08 (own-schedule-editing AC-13).
 */
export const READ_ONLY = { canEdit: false, projectOptions: [] } as const;

/**
 * Olena's own schedule for W47–W48 as the api sends it (schedule-effort-allocations AC-15, AC-16):
 * an Atlas CRM row with «CRM discovery» Mon 16 09:00 – Wed 18 17:00 (24h) and an untitled bar
 * Mon 23 – Tue 24 (16h), a Cobalt billing row with «Invoice export» Thu 19 09:00–13:00 (4h), and
 * her own sick leave Wed 25 – Thu 26 named with its type (AC-17).
 */
export function mySchedule(): MyScheduleByPerson {
  return {
    employee: {
      id: '01933b8e-0000-7000-8000-000000000301',
      fullName: 'Olena Kovalenko',
      team: TEAM_DELIVERY,
    },
    from: W47,
    to: '2026-11-29',
    weeks: [W47, W48],
    cells: [cell(W47, 'partly-booked', 28, 40), cell(W48, 'partly-booked', 32, 40, 2)],
    ...READ_ONLY,
    projects: [
      {
        project: ATLAS,
        allocations: [
          ownBar(1, ATLAS, 'CRM discovery', [W47, '2026-11-17', '2026-11-18']),
          ownBar(2, ATLAS, null, [W48, '2026-11-24']),
        ],
      },
      {
        project: COBALT,
        allocations: [ownBar(3, COBALT, 'Invoice export', ['2026-11-19'], 780)],
      },
    ],
    leave: [
      {
        id: '01933b8e-0000-7000-8000-000000001104',
        project: SICK,
        startsOn: '2026-11-25',
        endsOn: '2026-11-26',
        minutesPerWeek: [{ weekStart: W48, minutes: 960 }],
        needsAttention: false,
        version: 1,
        lastChangedBy: MARKO_REF,
        lastChangedAt: new Date('2026-11-10T09:00:00Z'),
      },
    ],
  };
}

// ---------- allocation history (T42; schedule-effort-allocations T21) ----------

// History entries for the history tests: Olena's Atlas CRM work, imported Mon 16 Nov 10:00 for 20 h
// over 09:00–17:00 (to Wed 18 Nov 14:00), then split, moved by another change, reflowed by an
// event, trimmed and retitled; and Sofia's leave as a viewer without see-leave-reasons gets it
// (AC-29).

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

/** One laid-out work day, as a history segment. */
const workDay = (date: string, from: number, to: number) => ({
  startsOn: date,
  endsOn: date,
  startsAtMinute: from * H,
  endsAtMinute: to * H,
});

/** A work span: start and end as [date, hour], the estimate in hours. */
const historySpan = (
  [startDate, startHour]: readonly [string, number],
  [endDate, endHour]: readonly [string, number],
  estimateHours: number,
  title: string | null = 'Discovery',
) => ({
  startsAt: { date: startDate, minute: startHour * H },
  endsAt: { date: endDate, minute: endHour * H },
  estimateMinutes: estimateHours * H,
  title,
});

const away = (startsOn: string, endsOn: string) => ({
  startsOn,
  endsOn,
  startsAtMinute: null,
  endsAtMinute: null,
});

const whole = [
  workDay('2026-11-16', 10, 17),
  workDay('2026-11-17', 9, 17),
  workDay('2026-11-18', 9, 14),
];
const wholeSpan = historySpan(['2026-11-16', 10], ['2026-11-18', 14], 20);
const firstPart = [workDay('2026-11-16', 10, 17)];
const firstSpan = historySpan(['2026-11-16', 10], ['2026-11-16', 17], 7);
const shifted = [workDay('2026-11-17', 10, 17)];
const shiftedSpan = historySpan(['2026-11-17', 10], ['2026-11-17', 17], 7);
const reflowed = [workDay('2026-11-18', 10, 17)];
const reflowedSpan = historySpan(['2026-11-18', 10], ['2026-11-18', 17], 7);
const trimmed = [workDay('2026-11-18', 10, 14)];
const trimmedSpan = historySpan(['2026-11-18', 10], ['2026-11-18', 14], 4);

const atlasEntry = (
  n: number,
  changeKind: HistoryEntry['changeKind'],
  by: typeof MARKO,
  createdAt: string,
  [before, beforeSpan]: readonly [HistoryEntry['before'], HistoryEntry['beforeSpan']],
  [after, afterSpan]: readonly [HistoryEntry['after'], HistoryEntry['afterSpan']],
): HistoryEntry => ({
  id: `01933b8e-0000-7000-8000-00000000080${n}`,
  allocationId: ATLAS_ALLOCATION,
  employee: HISTORY_OLENA,
  project: ATLAS,
  away: false,
  changeKind,
  effectiveFrom: null,
  before,
  after,
  beforeSpan,
  afterSpan,
  splitOf: null,
  joinedInto: null,
  changedBy: by,
  createdAt,
});

/** Atlas CRM's history, oldest first, as the api sends it. */
export const atlasHistory: ReadonlyArray<HistoryEntry> = [
  atlasEntry(1, 'imported', ANDRII, '2026-09-28T16:40:00.000Z', [null, null], [whole, wholeSpan]),
  atlasEntry(
    2,
    'split',
    MARKO,
    '2026-11-02T10:15:00.000Z',
    [whole, wholeSpan],
    [firstPart, firstSpan],
  ),
  atlasEntry(
    3,
    'shifted',
    MARKO,
    '2026-11-03T11:00:00.000Z',
    [firstPart, firstSpan],
    [shifted, shiftedSpan],
  ),
  atlasEntry(
    4,
    'reflowed',
    ANDRII,
    '2026-11-04T08:30:00.000Z',
    [shifted, shiftedSpan],
    [reflowed, reflowedSpan],
  ),
  atlasEntry(
    5,
    'trimmed',
    ANDRII,
    '2026-11-05T09:00:00.000Z',
    [reflowed, reflowedSpan],
    [trimmed, trimmedSpan],
  ),
  atlasEntry(
    6,
    'changed',
    MARKO,
    '2026-11-18T14:32:00.000Z',
    [trimmed, trimmedSpan],
    [trimmed, { ...trimmedSpan, title: 'Discovery workshop' }],
  ),
];

/** The rest of Atlas CRM that Marko's split made: its creation names where it came from (D-06). */
export const atlasRestHistory: ReadonlyArray<HistoryEntry> = [
  {
    ...atlasEntry(
      7,
      'created',
      MARKO,
      '2026-11-02T10:15:00.000Z',
      [null, null],
      [
        [workDay('2026-11-17', 9, 17), workDay('2026-11-18', 9, 14)],
        historySpan(['2026-11-17', 9], ['2026-11-18', 14], 13),
      ],
    ),
    allocationId: '01933b8e-0000-7000-8000-000000000611',
    splitOf: ATLAS_ALLOCATION,
    joinedInto: null,
  },
];

/**
 * The rest of Atlas CRM joined back into Atlas CRM once they were neighbours again (D-20, AC-23):
 * the kept part `joined` (its estimate grew), the later part `removed` via join.
 */
export const atlasJoinedHistory: ReadonlyArray<HistoryEntry> = [
  atlasEntry(
    8,
    'joined',
    MARKO,
    '2026-11-03T11:00:00.000Z',
    [[workDay('2026-11-16', 10, 17)], historySpan(['2026-11-16', 10], ['2026-11-16', 17], 7)],
    [
      [workDay('2026-11-16', 10, 17), workDay('2026-11-17', 9, 17), workDay('2026-11-18', 9, 14)],
      historySpan(['2026-11-16', 10], ['2026-11-18', 14], 20),
    ],
  ),
];

export const atlasRestJoinedHistory: ReadonlyArray<HistoryEntry> = [
  {
    ...atlasEntry(
      9,
      'removed',
      MARKO,
      '2026-11-03T11:00:00.000Z',
      [
        [workDay('2026-11-17', 9, 17), workDay('2026-11-18', 9, 14)],
        historySpan(['2026-11-17', 9], ['2026-11-18', 14], 13),
      ],
      [null, null],
    ),
    allocationId: '01933b8e-0000-7000-8000-000000000611',
    joinedInto: ATLAS_ALLOCATION,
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
    beforeSpan: null,
    afterSpan: null,
    splitOf: null,
    joinedInto: null,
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
    beforeSpan: null,
    afterSpan: null,
    splitOf: null,
    joinedInto: null,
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
  // The api's window from 09:00: capacity + the reserve hour (working-day-lunch ADR-0001 D1).
  workingHours:
    capacityHours === null || capacityHours === 0
      ? null
      : { startMinute: 9 * H, endMinute: 9 * H + capacityHours * H + H },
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
          // 16h of a 09:00–18:00 window: 7h over it (working-day-lunch C2).
          { date: '2026-11-18', capacityMinutes: 480, allocatedMinutes: 960, overMinutes: 420 },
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

/** A timeline fixture as the api's person rows, decoded, as the timeline draws it (T18). */
export const timelineByPerson = (timeline: Timeline): TimelineByPerson =>
  Schema.decodeUnknownSync(TimelineByPerson)(timelineAnswer(timeline));

export const DAY_ATLAS = '01933b8e-0000-7000-8000-000000001301';
export const DAY_COBALT = '01933b8e-0000-7000-8000-000000001302';

/**
 * Olena on the timeline next Tuesday with start + estimate bars (schedule-effort-allocations T18):
 * an Atlas CRM row with «CRM discovery» Mon 23 09:00 – Tue 24 12:00 (11h, continuing from Monday,
 * ending this day), a Cobalt billing row with a bar Tue 24 13:00 – Wed 25 11:00 (6h, continuing
 * to Wednesday), working hours 09:00–17:00, free 12:00–13:00, no leave.
 */
export function effortTimeline(): TimelineByPerson {
  const date = TIMELINE_DAY;
  const bar = (
    id: string,
    project: AllocationBar['project'],
    title: string | null,
    pieces: ReadonlyArray<readonly [string, number, number]>,
    version: number,
  ): AllocationBar => {
    const first = pieces[0];
    const last = pieces[pieces.length - 1];
    if (!first || !last) throw new Error('a bar needs a piece');
    return {
      id,
      project,
      title,
      startsAt: { date: first[0], minute: first[1] },
      endsAt: { date: last[0], minute: last[2] },
      estimateMinutes: pieces.reduce((sum, [, start, end]) => sum + end - start, 0),
      pieces: pieces.map(([d, startMinute, endMinute]) => ({
        date: d,
        startMinute,
        endMinute,
        needsAttention: false,
      })),
      minutesPerWeek: [],
      needsAttention: false,
      version,
      lastChangedBy: MARKO_REF,
      lastChangedAt: new Date('2026-11-10T09:00:00Z'),
    };
  };
  const atlas = bar(
    DAY_ATLAS,
    ATLAS,
    'CRM discovery',
    [
      ['2026-11-23', 540, 1020],
      [date, 540, 720],
    ],
    3,
  );
  const cobalt = bar(
    DAY_COBALT,
    COBALT,
    null,
    [
      [date, 780, 1020],
      ['2026-11-25', 540, 660],
    ],
    2,
  );
  return {
    date,
    rows: [
      {
        employee: {
          id: '01933b8e-0000-7000-8000-000000000301',
          fullName: 'Olena Kovalenko',
          team: TEAM_DELIVERY,
        },
        employmentEnd: null,
        incomplete: false,
        day: dayCell(date, 'partly-booked', 7, 8),
        workingHours: span(9, 17),
        freeTime: [span(12, 13)],
        dayWork: [
          { ...span(9, 12), project: ATLAS },
          { ...span(13, 17), project: COBALT },
        ],
        projects: [
          { project: ATLAS, allocations: [atlas] },
          { project: COBALT, allocations: [cobalt] },
        ],
        leave: [],
      },
    ],
  };
}

// ---------- the api's person rows (schedule-effort-allocations T12) ----------

// The api answers every schedule read with person rows (`projects[]` + `leave[]`). These turn the
// flat fixtures above into that answer, encoded, so the loaders run their real decode and bridge
// (`person-rows.ts`) back to the same fixtures. A range segment becomes one piece per calendar day.

const eachDate = (from: string, to: string): string[] => {
  const dates: string[] = [];
  for (let d = new Date(`${from}T00:00:00Z`); d.toISOString().slice(0, 10) <= to; ) {
    dates.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return dates;
};

const personRowsOf = (allocations: ReadonlyArray<BoardAllocation>) => {
  const projects: Array<{ project: AllocationBar['project']; allocations: AllocationBar[] }> = [];
  const leave: LeaveBar[] = [];
  for (const a of allocations) {
    const common = {
      id: a.id,
      minutesPerWeek: a.minutesPerWeek,
      needsAttention: a.needsAttention,
      version: a.version,
      lastChangedBy: a.lastChangedBy,
      lastChangedAt: a.lastChangedAt,
    };
    const first = a.segments[0];
    const last = a.segments[a.segments.length - 1];
    if (first === undefined || last === undefined) continue;
    if (a.away || a.project === null) {
      leave.push({ ...common, project: a.project, startsOn: first.startsOn, endsOn: last.endsOn });
      continue;
    }
    const pieces = a.segments.flatMap((s) =>
      eachDate(s.startsOn, s.endsOn).map((date) => ({
        date,
        startMinute: s.startsAtMinute ?? 0,
        endMinute: s.endsAtMinute ?? 0,
        needsAttention: a.needsAttention,
      })),
    );
    const bar: AllocationBar = {
      ...common,
      project: a.project,
      title: null,
      startsAt: { date: first.startsOn, minute: first.startsAtMinute ?? 0 },
      endsAt: { date: last.endsOn, minute: last.endsAtMinute ?? 0 },
      estimateMinutes: a.minutesPerWeek.reduce((sum, w) => sum + w.minutes, 0),
      pieces,
    };
    const project = a.project;
    const row = projects.find((r) => r.project.id === project.id);
    if (row === undefined) projects.push({ project, allocations: [bar] });
    else row.allocations.push(bar);
  }
  return {
    projects: projects.flatMap(({ project, allocations: [head, ...rest] }) =>
      head === undefined ? [] : [{ project, allocations: [head, ...rest] as const }],
    ),
    leave,
  };
};

const timelinePersonRow = (
  date: string,
  { blocks, overlaps: _overlaps, ...row }: TimelineRow,
): TimelinePersonRow => ({
  ...row,
  dayWork: blocks
    .filter((b) => !b.away && b.project !== null)
    .map((b) => ({ ...b.span, project: b.project as AllocationBar['project'] }))
    .sort((a, b) => a.startMinute - b.startMinute),
  ...personRowsOf(
    blocks.map(
      (b): BoardAllocation => ({
        id: b.allocationId,
        project: b.project,
        away: b.away,
        segments: [
          {
            startsOn: date,
            endsOn: date,
            startsAtMinute: b.away ? null : b.span.startMinute,
            endsAtMinute: b.away ? null : b.span.endMinute,
          },
        ],
        minutesPerWeek: [],
        needsAttention: false,
        version: 1,
        lastChangedBy: { id: '01933b8e-0000-7000-8000-000000000201', name: 'Marko Ivanov' },
        lastChangedAt: new Date('2026-11-10T09:00:00Z'),
      }),
    ),
  ),
});

const withPersonRows = <R extends { readonly allocations: ReadonlyArray<BoardAllocation> }>({
  allocations,
  ...row
}: R) => ({ ...row, ...personRowsOf(allocations) });

/** `getBoard`'s answer for a board fixture. */
export const boardAnswer = (b: Board) =>
  Schema.encodeSync(BoardByPerson)({ ...b, rows: b.rows.map(withPersonRows) });

/** A board fixture as the api's person rows, decoded, as the weeks board draws it (T16). */
export const boardByPerson = (b: Board): BoardByPerson =>
  Schema.decodeUnknownSync(BoardByPerson)(boardAnswer(b));

export const WEEKS_ATLAS = '01933b8e-0000-7000-8000-000000001201';
export const WEEKS_COBALT = '01933b8e-0000-7000-8000-000000001202';
export const WEEKS_LEAVE = '01933b8e-0000-7000-8000-000000001203';

/**
 * Olena on the weeks board, W47–W48 (schedule-effort-allocations T16): an Atlas CRM row with «CRM
 * discovery» Wed 18 09:00 – Tue 24 17:00 (40h, across the two weeks), a Cobalt billing row with a
 * bar Wed 25 – Thu 26 (16h) whose Thursday lies past the project's close date (needs attention,
 * AC-08), and leave on Fri 27, its type shown only with `leaveReasons` (AC-21, AC-29).
 */
export function weeksBoard({
  leaveReasons = true,
  attention = true,
}: {
  leaveReasons?: boolean;
  /** The viewer may see needing-attention marks (AC-22); else the api sends them as null. */
  attention?: boolean;
} = {}): BoardByPerson {
  const atlas = {
    ...ownBar(1, ATLAS, 'CRM discovery', [
      '2026-11-18',
      '2026-11-19',
      '2026-11-20',
      '2026-11-23',
      '2026-11-24',
    ]),
    id: WEEKS_ATLAS,
    version: 3,
  };
  const cobaltBar = ownBar(2, COBALT, null, ['2026-11-25', '2026-11-26']);
  const cobalt: AllocationBar = {
    ...cobaltBar,
    id: WEEKS_COBALT,
    pieces: cobaltBar.pieces.map((p) => ({
      ...p,
      needsAttention: attention ? p.date === '2026-11-26' : null,
    })),
    needsAttention: attention ? true : null,
  };
  return {
    from: W47,
    to: '2026-11-29',
    weeks: [W47, W48],
    rows: [
      {
        employee: {
          id: '01933b8e-0000-7000-8000-000000000301',
          fullName: 'Olena Kovalenko',
          team: TEAM_DELIVERY,
        },
        employmentEnd: null,
        incomplete: false,
        cells: [cell(W47, 'partly-booked', 24, 40), cell(W48, 'overbooked', 48, 40, 1)],
        projects: [
          { project: ATLAS, allocations: [atlas] },
          { project: COBALT, allocations: [cobalt] },
        ],
        leave: [
          {
            id: WEEKS_LEAVE,
            project: leaveReasons ? SICK : null,
            startsOn: '2026-11-27',
            endsOn: '2026-11-27',
            minutesPerWeek: [{ weekStart: W48, minutes: 480 }],
            needsAttention: attention ? false : null,
            version: 1,
            lastChangedBy: MARKO_REF,
            lastChangedAt: new Date('2026-11-10T09:00:00Z'),
          },
        ],
      },
    ],
  };
}

/** `getMySchedule`'s answer for a my-schedule fixture. */
export const myScheduleAnswer = (mine: MyScheduleByPerson) =>
  Schema.encodeSync(MyScheduleByPerson)(mine);

/** A day-view row as the api's person row: its working day starts at 09:00 unless incomplete (T17). */
const dayPersonRow = (r: DayView['rows'][number]) => ({
  ...withPersonRows(r),
  workingDayStartMinute: r.incomplete ? null : 540,
});

/** `getDayView`'s answer for a day-view fixture. */
export const dayViewAnswer = (view: DayView) =>
  Schema.encodeSync(DayViewByPerson)({ ...view, rows: view.rows.map(dayPersonRow) });

/** `getMyDayView`'s answer for an own day-view fixture. */
export const myDayViewAnswer = (view: MyDayView) =>
  Schema.encodeSync(MyDayViewByPerson)({ ...view, row: dayPersonRow(view.row), ...READ_ONLY });

/** `getTimeline`'s answer for a timeline fixture. */
export const timelineAnswer = (timeline: Timeline) =>
  Schema.encodeSync(TimelineByPerson)({
    date: timeline.date,
    rows: timeline.rows.map((r) => timelinePersonRow(timeline.date, r)),
  });

/** `getMyTimeline`'s answer for an own timeline fixture. */
export const myTimelineAnswer = (mine: MyTimeline) =>
  Schema.encodeSync(MyTimelineByPerson)({
    date: mine.date,
    row: timelinePersonRow(mine.date, mine.row),
    ...READ_ONLY,
  });

/** An own day-view fixture as the api's person rows, decoded (T20). */
export const myDayViewByPerson = (view: MyDayView): MyDayViewByPerson =>
  Schema.decodeUnknownSync(MyDayViewByPerson)(myDayViewAnswer(view));

/** An own timeline fixture as the api's person rows, decoded (T20). */
export const myTimelineByPerson = (
  who: 'iryna' | 'taras' | 'sofia' = 'iryna',
): MyTimelineByPerson =>
  Schema.decodeUnknownSync(MyTimelineByPerson)(myTimelineAnswer(myTimelineFixture(who)));

/** A day-view fixture as the api's person rows, decoded, as the week view draws it (T17). */
export const dayViewByPerson = (view: DayView): DayViewByPerson =>
  Schema.decodeUnknownSync(DayViewByPerson)(dayViewAnswer(view));

export const WEEK_ATLAS = '01933b8e-0000-7000-8000-000000001701';
export const WEEK_COBALT = '01933b8e-0000-7000-8000-000000001702';
export const WEEK_LEAVE = '01933b8e-0000-7000-8000-000000001703';

/**
 * Olena on the week view, W47 (schedule-effort-allocations T17): 8 h days from 09:00, Mon–Fri. An
 * Atlas CRM row with «CRM discovery» Mon 16 09:00 – Tue 17 14:00 (13 h), a Cobalt billing row with
 * a bar on Thu 19 09:00–17:00 (8 h), and annual leave on Fri 20.
 */
export function weekDayView(): DayViewByPerson {
  const days = DAYS.slice(0, 7);
  return {
    from: W47,
    to: '2026-11-22',
    days,
    weeks: [W47],
    rows: [
      {
        employee: {
          id: '01933b8e-0000-7000-8000-000000000301',
          fullName: 'Olena Kovalenko',
          team: TEAM_DELIVERY,
        },
        employmentEnd: null,
        incomplete: false,
        workingDayStartMinute: 540,
        days: days.map((date, i) => {
          if (i >= 5) return dayCell(date, 'non-working', 0, 0);
          if (i === 4) return dayCell(date, 'partly-booked', 8, 8, true);
          const booked = [8, 5, 0, 8][i] ?? 0;
          return dayCell(date, booked === 0 ? 'free' : 'partly-booked', booked, 8);
        }),
        weeks: [cell(W47, 'partly-booked', 21, 40, 1)],
        projects: [
          {
            project: ATLAS,
            allocations: [
              {
                ...ownBar(1, ATLAS, 'CRM discovery', ['2026-11-16', '2026-11-17'], 840),
                id: WEEK_ATLAS,
                version: 3,
              },
            ],
          },
          {
            project: COBALT,
            allocations: [{ ...ownBar(2, COBALT, null, ['2026-11-19']), id: WEEK_COBALT }],
          },
        ],
        leave: [
          {
            id: WEEK_LEAVE,
            project: ANNUAL,
            startsOn: '2026-11-20',
            endsOn: '2026-11-20',
            minutesPerWeek: [{ weekStart: W47, minutes: 480 }],
            needsAttention: false,
            version: 1,
            lastChangedBy: MARKO_REF,
            lastChangedAt: new Date('2026-11-10T09:00:00Z'),
          },
        ],
      },
    ],
  };
}
