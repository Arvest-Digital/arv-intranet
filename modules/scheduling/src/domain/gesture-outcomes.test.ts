import { EmployeeId, ProjectId } from '@arv/kernel';
import { Option } from 'effect';
import { describe, expect, it } from 'vitest';
import { Allocation, AllocationId, type BookingContext, Segment } from './allocation';
import { type EmploymentTerms, type Holidays, isWorkingDay } from './capacity';
import {
  type GestureAllowed,
  type GestureInput,
  type GestureKind,
  type GestureOutcome,
  type GestureRefused,
  gestureOutcomes,
} from './gesture-outcomes';
import { hoursToTicks } from './ticks';
import type { ScheduledAllocation } from './weekly-figures';

// Weeks of 2026: Mondays 11-23, 11-30, 12-07, 12-14, 12-21.
const TODAY = '2026-11-30';
const WINDOW = { from: '2026-11-30', to: '2026-12-27' };
const NO_HOLIDAYS: Holidays = new Set();
const h = hoursToTicks;

const terms: EmploymentTerms = {
  contractMinutes: 40 * 60,
  workingDays: [1, 2, 3, 4, 5],
  employmentStart: '2020-01-01',
  employmentEnd: null,
};

const ctx = (overrides: Partial<BookingContext> = {}): BookingContext => ({
  today: TODAY,
  employment: { startsOn: '2020-01-01', endsOn: null },
  projectCloseDate: null,
  ...overrides,
});

const EMPLOYEE = EmployeeId.make('018f0000-0000-7000-8000-000000000001');
const PROJECT = ProjectId.make('018f0000-0000-7000-8000-000000000002');
const ID = AllocationId.make('018f0000-0000-7000-8000-000000000003');

const NINE = 540;
const allocation = (
  startsOn: string,
  endsOn: string,
  time: { startsAtMinute: number | null; endsAtMinute: number | null } = {
    startsAtMinute: NINE,
    endsAtMinute: NINE + 4 * 60,
  },
) =>
  new Allocation({
    id: ID,
    employeeId: EMPLOYEE,
    projectId: PROJECT,
    version: 3,
    segments: [new Segment({ startsOn, endsOn, ...time })],
  });
const LEAVE = { startsAtMinute: null, endsAtMinute: null };

type Other = ScheduledAllocation & { readonly id: string };
const other = (startsOn: string, endsOn: string, from: number, to: number): Other => ({
  id: 'other',
  segments: [{ startsOn, endsOn, startsAtMinute: from, endsAtMinute: to }],
});

const outcomes = (
  kind: GestureKind,
  subject: Allocation,
  overrides: Partial<Omit<GestureInput<Other>, 'allocation' | 'kind'>> = {},
): ReadonlyArray<GestureOutcome<Other>> =>
  gestureOutcomes<Other>({
    allocation: subject,
    kind,
    window: WINDOW,
    schedule: { terms, allocations: [] },
    holidays: NO_HOLIDAYS,
    ctx: ctx(),
    ...overrides,
  });

const at = (list: ReadonlyArray<GestureOutcome<Other>>, steps: number) => {
  const found = list.find((o) => o.steps === steps);
  if (found === undefined) throw new Error(`no position at ${steps} steps`);
  return found;
};
const allowed = (list: ReadonlyArray<GestureOutcome<Other>>, steps: number) => {
  const o = at(list, steps);
  if (o._tag !== 'Allowed') throw new Error(`refused at ${steps}: ${JSON.stringify(o.reason)}`);
  return o as GestureAllowed<Other>;
};
const refused = (list: ReadonlyArray<GestureOutcome<Other>>, steps: number) => {
  const o = at(list, steps);
  if (o._tag !== 'Refused') throw new Error(`allowed at ${steps}`);
  return o as GestureRefused;
};
const rulesOf = (o: GestureRefused) =>
  o.reason._tag === 'AllocationRulesBroken' ? o.reason.rules : [o.reason._tag];
const noImpact = {
  overbookedDays: [],
  overbookedWeeks: [],
  workOnLeaveDays: [],
  timeOverlaps: [],
};

describe('AC-13: a move steps by working days and keeps the working-day count', () => {
  const monToWed = allocation('2026-12-07', '2026-12-09');

  it('two steps later: Wednesday to Friday, same interval, no confirmation (QG-1 row)', () => {
    const o = allowed(outcomes('move', monToWed), 2);
    expect([o.startsOn, o.endsOn]).toEqual(['2026-12-09', '2026-12-11']);
    expect(o.segments).toEqual([
      new Segment({
        startsOn: '2026-12-09',
        endsOn: '2026-12-11',
        startsAtMinute: NINE,
        endsAtMinute: NINE + 240,
      }),
    ]);
    expect(o.impact).toEqual(noImpact);
    expect(o.weeks).toMatchObject([
      {
        weekStart: '2026-12-07',
        state: 'partly-booked',
        capacity: Option.some(h(40)),
        allocated: h(12),
        change: h(12),
        overbookedDays: [],
      },
    ]);
  });

  it('skips the weekend: three steps later runs Thursday to Monday', () => {
    const o = allowed(outcomes('move', monToWed), 3);
    expect([o.startsOn, o.endsOn]).toEqual(['2026-12-10', '2026-12-14']);
    expect(o.weeks.map((w) => [w.weekStart, w.change])).toEqual([
      ['2026-12-07', h(8)],
      ['2026-12-14', h(4)],
    ]);
  });

  it('skips a public holiday (QG-1 row): with Friday off, two steps later runs Wednesday to Monday', () => {
    const holidays: Holidays = new Set(['2026-12-11']);
    const o = allowed(outcomes('move', monToWed, { holidays }), 2);
    expect([o.startsOn, o.endsOn]).toEqual(['2026-12-09', '2026-12-14']);
    // Still three working days (Wed, Thu, Mon), so still 12 hours.
    expect(o.weeks.map((w) => [w.weekStart, w.change])).toEqual([
      ['2026-12-07', h(8)],
      ['2026-12-14', h(4)],
    ]);
  });

  it('lands both ends of every position on working days and steps without gaps', () => {
    const holidays: Holidays = new Set(['2026-12-11', '2026-12-24']);
    const list = outcomes('move', monToWed, { holidays });
    const steps = list.map((o) => o.steps);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
    expect(steps).not.toContain(0);
    // Consecutive steps, with only the current position (0) left out.
    expect(steps).toEqual(
      Array.from({ length: steps.length + 1 }, (_, i) => (steps[0] ?? 0) + i).filter(
        (s) => s !== 0,
      ),
    );
    for (const o of list) {
      expect(isWorkingDay(terms, holidays, o.startsOn)).toBe(true);
      expect(isWorkingDay(terms, holidays, o.endsOn)).toBe(true);
    }
  });

  it('reaches every position whose bar shows in the window, and no other', () => {
    const list = outcomes('move', monToWed);
    // First: ends on the window's first day (Mon 11-30), starting Thu 11-26.
    expect(list[0]).toMatchObject({ startsOn: '2026-11-26', endsOn: '2026-11-30' });
    // Last: starts on the window's last working day (Fri 12-25, the window ends on Sun 12-27).
    expect(list.at(-1)).toMatchObject({ startsOn: '2026-12-25', endsOn: '2026-12-29' });
  });

  it('moves leave the same way and names the work on its new days', () => {
    const leave = allocation('2026-12-07', '2026-12-08', LEAVE);
    const work = other('2026-12-09', '2026-12-09', NINE, NINE + 120);
    const o = allowed(outcomes('move', leave, { schedule: { terms, allocations: [work] } }), 1);
    expect([o.startsOn, o.endsOn]).toEqual(['2026-12-08', '2026-12-09']);
    expect(o.impact.workOnLeaveDays).toEqual([{ allocation: work, days: ['2026-12-09'] }]);
    expect(o.impact.timeOverlaps).toEqual([]);
  });
});

describe('AC-14: past plans are not rewritten', () => {
  // Started on 11-23, today is 11-30.
  const started = allocation('2026-11-23', '2026-12-11');

  it('refuses every move of a started allocation (QG-1 row)', () => {
    const list = outcomes('move', started);
    expect(list.length).toBeGreaterThan(0);
    for (const o of list) {
      expect(o._tag).toBe('Refused');
      expect(rulesOf(o as GestureRefused)).toContain('starts_before_today');
    }
  });

  it('refuses every start-edge position of a started allocation', () => {
    const list = outcomes('start-edge', started);
    expect(list.length).toBeGreaterThan(0);
    expect(list.every((o) => o._tag === 'Refused')).toBe(true);
  });

  it('refuses its end edge before today and allows it from today on (QG-1 row)', () => {
    const list = outcomes('end-edge', started, {
      window: { from: '2026-11-23', to: '2026-12-27' },
    });
    const friday = list.find((o) => o.endsOn === '2026-11-27') as GestureRefused;
    expect(rulesOf(friday)).toEqual(['ends_before_today']);
    const today = list.find((o) => o.endsOn === TODAY) as GestureAllowed<Other>;
    expect(today._tag).toBe('Allowed');
    // Changed from today: the past keeps its days, one segment with the same interval.
    expect(today.segments).toEqual([
      new Segment({
        startsOn: '2026-11-23',
        endsOn: TODAY,
        startsAtMinute: NINE,
        endsAtMinute: NINE + 240,
      }),
    ]);
  });

  it('refuses moving a future allocation, or its start edge, to before today', () => {
    const future = allocation('2026-12-01', '2026-12-02');
    expect(rulesOf(refused(outcomes('move', future), -2))).toEqual(['starts_before_today']);
    expect(
      rulesOf(
        refused(
          outcomes('start-edge', future, { window: { from: '2026-11-23', to: '2026-12-27' } }),
          -2,
        ),
      ),
    ).toEqual(['starts_before_today']);
    expect(allowed(outcomes('move', future), 1).startsOn).toBe('2026-12-02');
  });
});

describe('AC-15: positions carry what they make worse', () => {
  // Our 4 h on Monday; an 8 h allocation on Wednesday from 09:00.
  const monday = allocation('2026-12-07', '2026-12-07');
  const wednesday = other('2026-12-09', '2026-12-09', NINE, NINE + 8 * 60);
  const list = outcomes('move', monday, { schedule: { terms, allocations: [wednesday] } });

  it('a step onto the full day names the day, its week and the overlap', () => {
    const o = allowed(list, 2);
    expect(o.impact.overbookedDays).toEqual([
      { date: '2026-12-09', capacity: h(8), allocated: h(12), over: h(4) },
    ]);
    expect(o.impact.overbookedWeeks).toMatchObject([
      { weekStart: '2026-12-07', allocated: h(12), over: 0, overbookedDays: ['2026-12-09'] },
    ]);
    expect(o.impact.timeOverlaps).toMatchObject([
      { date: '2026-12-09', startMinute: NINE, endMinute: NINE + 240 },
    ]);
    expect(o.weeks).toMatchObject([
      {
        weekStart: '2026-12-07',
        state: 'overbooked',
        capacity: Option.some(h(40)),
        allocated: h(12),
        change: h(4),
        overbookedDays: ['2026-12-09'],
        daysOver: [{ date: '2026-12-09', capacity: h(8), allocated: h(12), over: h(4) }],
      },
    ]);
  });

  it('a step that makes nothing worse carries an empty impact', () => {
    expect(allowed(list, 1).impact).toEqual(noImpact);
  });
});

describe('AC-16: employment period and closed project', () => {
  const allocationMonToWed = allocation('2026-12-07', '2026-12-09');

  it('refuses an end past the employment end, naming the last date (QG-1 row)', () => {
    const list = outcomes('end-edge', allocationMonToWed, {
      ctx: ctx({ employment: { startsOn: '2020-01-01', endsOn: '2026-12-15' } }),
    });
    const tuesday = list.find((o) => o.endsOn === '2026-12-15');
    expect(tuesday?._tag).toBe('Allowed');
    const wednesday = list.find((o) => o.endsOn === '2026-12-16') as GestureRefused;
    expect(wednesday.reason).toMatchObject({
      _tag: 'AllocationRulesBroken',
      rules: ['outside_employment_period'],
      lastBookableDate: '2026-12-15',
    });
  });

  it('refuses a move past the employment end', () => {
    const list = outcomes('move', allocationMonToWed, {
      ctx: ctx({ employment: { startsOn: '2020-01-01', endsOn: '2026-12-15' } }),
    });
    expect(rulesOf(refused(list, 5))).toEqual(['outside_employment_period']);
  });

  it('refuses every position of a closed project (QG-1 row)', () => {
    for (const kind of ['move', 'start-edge', 'end-edge'] as const) {
      const list = outcomes(kind, allocationMonToWed, {
        ctx: ctx({ projectCloseDate: '2026-11-27' }),
      });
      expect(list.length).toBeGreaterThan(0);
      for (const o of list) {
        expect(o._tag).toBe('Refused');
        expect((o as GestureRefused).reason._tag).toBe('ProjectClosed');
      }
    }
  });

  it('refuses a position past the open project’s close date', () => {
    const list = outcomes('end-edge', allocationMonToWed, {
      ctx: ctx({ projectCloseDate: '2026-12-10' }),
    });
    expect(allowed(list, 1).endsOn).toBe('2026-12-10');
    expect(refused(list, 2).reason).toMatchObject({
      rules: ['past_project_close_date'],
      lastBookableDate: '2026-12-10',
    });
  });
});

describe('AC-19: an edge drag keeps the interval and hours per day', () => {
  // 4 h a day, Monday to Friday, three full weeks: 20 hours a week.
  const threeWeeks = allocation('2026-11-30', '2026-12-18');

  it('two working days into the following week gives it 8 hours (QG-1 row)', () => {
    const o = allowed(outcomes('end-edge', threeWeeks), 2);
    expect([o.startsOn, o.endsOn]).toEqual(['2026-11-30', '2026-12-22']);
    expect(o.segments).toEqual([
      new Segment({
        startsOn: '2026-11-30',
        endsOn: '2026-12-22',
        startsAtMinute: NINE,
        endsAtMinute: NINE + 240,
      }),
    ]);
    expect(o.weeks).toMatchObject([
      {
        weekStart: '2026-12-21',
        state: 'partly-booked',
        capacity: Option.some(h(40)),
        allocated: h(8),
        change: h(8),
        overbookedDays: [],
      },
    ]);
    expect(o.impact).toEqual(noImpact);
  });

  it('dragging an edge of leave adds whole working days at full daily capacity', () => {
    const leave = allocation('2026-12-07', '2026-12-08', LEAVE);
    const work = other('2026-12-09', '2026-12-09', NINE, NINE + 60);
    const o = allowed(outcomes('end-edge', leave, { schedule: { terms, allocations: [work] } }), 1);
    expect(o.weeks).toMatchObject([{ weekStart: '2026-12-07', change: h(24), allocated: h(25) }]);
    expect(o.impact.workOnLeaveDays).toEqual([{ allocation: work, days: ['2026-12-09'] }]);
  });
});

describe('reach of the edges', () => {
  it('keeps at least one working day between the edges', () => {
    const monToWed = allocation('2026-12-07', '2026-12-09');
    const start = outcomes('start-edge', monToWed);
    expect(start.at(-1)).toMatchObject({ steps: 2, startsOn: '2026-12-09' });
    const end = outcomes('end-edge', monToWed);
    expect(end[0]).toMatchObject({ steps: -2, endsOn: '2026-12-07' });
  });

  it('lists only edge positions inside the window', () => {
    const list = outcomes('end-edge', allocation('2026-12-07', '2026-12-09'), {
      window: { from: '2026-12-07', to: '2026-12-13' },
    });
    expect(list.map((o) => o.endsOn)).toEqual([
      '2026-12-07',
      '2026-12-08',
      '2026-12-10',
      '2026-12-11',
    ]);
  });

  it('is empty for an inverted window, or a resource with no working days', () => {
    const monToWed = allocation('2026-12-07', '2026-12-09');
    expect(
      outcomes('move', monToWed, { window: { from: '2026-12-10', to: '2026-12-01' } }),
    ).toEqual([]);
    expect(
      outcomes('move', monToWed, {
        schedule: { terms: { ...terms, workingDays: [] }, allocations: [] },
      }),
    ).toEqual([]);
  });
});
