import { describe, expect, it } from 'vitest';
import { groupByProject } from './board';
import {
  clockDayScale,
  dayCellView,
  dayPosition,
  dayShareOf,
  gridDayScale,
  halfHours,
  hourOverflowShare,
  hourPlace,
  minuteAtShare,
  offHoursBackground,
  projectDayTotals,
  selectionTerms,
  USUAL_DAY_SCALE,
} from './day-view';
import { DAYS, dayCell, weekDayView } from './test-data';

describe('halfHours', () => {
  it('rounds to the nearest half hour (AC-01)', () => {
    expect(halfHours(240)).toBe('4');
    expect(halfHours(255)).toBe('4.5');
    expect(halfHours(254)).toBe('4');
    expect(halfHours(286)).toBe('5');
    expect(halfHours(0)).toBe('0');
  });
});

describe('dayCellView', () => {
  it('shows the work on a leave day above the leave, overbooked', () => {
    const view = dayCellView(dayCell('2026-11-20', 'overbooked', 12, 8, true));
    expect(view).toMatchObject({ kind: 'overbooked', figure: 'Away · 4h', note: '+4h over' });
    expect(view.description).toBe('Overtime · away · 4h of work · +4h over');
  });

  it('reads a 9h day of 8h capacity as fully booked, not overbooked (working-day-lunch C2)', () => {
    // The api judges a day against its window (capacity + the reserve hour): 9/8 is not over.
    const view = dayCellView(dayCell('2026-11-17', 'partly-booked', 9, 8));
    expect(view).toMatchObject({ kind: 'fully-booked', figure: '9/8', note: null, fill: 100 });
    expect(view.description).toBe('Fully booked · 9h of 8h');
  });

  it('gives the hours over the window, not over capacity, on a day above it (C2)', () => {
    const view = dayCellView(dayCell('2026-11-17', 'overbooked', 10, 8));
    expect(view).toMatchObject({ kind: 'overbooked', figure: '10/8', note: '+1h over' });
    // A sliver over the window never reads «+0h over».
    const sliver = dayCellView({
      ...dayCell('2026-11-17', 'overbooked', 9, 8),
      allocatedMinutes: 555,
    });
    expect(sliver.note).toBe('+0.5h over');
  });

  it('reads leave alone as away, with no figures', () => {
    const view = dayCellView(dayCell('2026-11-26', 'partly-booked', 8, 8, true));
    expect(view).toMatchObject({ kind: 'away', figure: 'Away', note: null });
  });

  it('marks a day with a time overlap as booked twice, in words too (AC-25)', () => {
    const plain = dayCellView(dayCell('2026-11-24', 'partly-booked', 5, 8));
    expect(plain.timeOverlap).toBe(false);
    expect(plain.description).not.toContain('booked twice');
    const view = dayCellView({
      ...dayCell('2026-11-24', 'partly-booked', 5, 8),
      timeOverlap: true,
    });
    expect(view).toMatchObject({ kind: 'partly-booked', figure: '5/8', timeOverlap: true });
    expect(view.description).toBe('Partly booked · 5h of 8h · booked twice');
  });
});

describe('projectDayTotals (AC-01b; schedule-effort-allocations T19)', () => {
  it('totals the hours laid out on each project per day, and counts the people away under leave', () => {
    const view = weekDayView();
    const totals = Object.fromEntries(
      groupByProject(view.rows).map((g) => [g.name, projectDayTotals(g, view.days)]),
    );
    // CRM discovery: Mon 09:00–17:00, Tue 09:00–14:00; Cobalt Thu; annual leave Fri.
    expect(totals).toEqual({
      'Atlas CRM': ['8', '5', '', '', '', '', ''],
      'Cobalt billing': ['', '', '', '8', '', '', ''],
      'Annual leave': ['', '', '', '', '1 away', '', ''],
    });
  });
});

// schedule-effort-allocations T17: bars at hour precision in day columns.

/**
 * Mon 16 – Sun 22 Nov: Mon–Fri 8 h from 09:00, the weekend off. The api sends each day's window,
 * capacity + the reserve hour (working-day-lunch ADR-0001 D1): 09:00–18:00.
 */
const WEEK = DAYS.slice(0, 7);
const row = (start: number | null = 540) => ({
  workingDayStartMinute: start,
  days: WEEK.map((date, i) => ({
    ...dayCell(date, i < 5 ? 'free' : 'non-working', 0, i < 5 ? 8 : 0),
    workingHours: i < 5 && start !== null ? { startMinute: start, endMinute: start + 540 } : null,
  })),
});
const at = (date: string, minute: number) => ({ date, minute });

// Planner-tracker D-07: every day column is 00:00–24:00 on one scale for the grid. With the window
// 09:00–18:00 at 60 % of a column, the 15 other hours share 40 %: 09:00 lies at 0.24, 18:00 at 0.84.
const NINE = 0.24;
const EIGHTEEN = 0.84;

describe('gridDayScale (planner-tracker D-07)', () => {
  it('spans the earliest start and the latest window end of every row, else 09:00–18:00', () => {
    expect(gridDayScale([row()])).toEqual({ windowStart: 540, windowEnd: 1080 });
    // 08:00–17:00 and 10:00–19:00 rows: one grid window 08:00–19:00.
    expect(gridDayScale([row(480), row(600)])).toEqual({ windowStart: 480, windowEnd: 1140 });
    expect(gridDayScale([row(null)])).toEqual(USUAL_DAY_SCALE);
    expect(gridDayScale([])).toEqual(USUAL_DAY_SCALE);
  });

  it('gives the window 60 % of a column and the other hours the rest, in proportion', () => {
    const scale = USUAL_DAY_SCALE;
    expect(dayShareOf(scale, 0)).toBe(0);
    expect(dayShareOf(scale, 540)).toBeCloseTo(NINE);
    expect(dayShareOf(scale, 840)).toBeCloseTo(NINE + 0.6 * (5 / 9));
    expect(dayShareOf(scale, 1080)).toBeCloseTo(EIGHTEEN);
    expect(dayShareOf(scale, 1200)).toBeCloseTo(EIGHTEEN + 0.4 * (120 / 900));
    expect(dayShareOf(scale, 1440)).toBeCloseTo(1);
    for (const minute of [0, 90, 540, 600, 1079, 1080, 1300, 1440]) {
      expect(minuteAtShare(scale, dayShareOf(scale, minute))).toBeCloseTo(minute);
    }
  });

  it('shades the hours outside the window', () => {
    expect(offHoursBackground(USUAL_DAY_SCALE)).toContain('24.00%');
    expect(offHoursBackground(USUAL_DAY_SCALE)).toContain('84.00%');
  });
});

describe('dayPosition', () => {
  const position = dayPosition(WEEK, USUAL_DAY_SCALE);

  it('lays every day out 00:00–24:00 on the grid’s one scale (planner-tracker D-07, AC-16)', () => {
    expect(position(at('2026-11-16', 540))).toBeCloseTo(NINE);
    expect(position(at('2026-11-17', 1080))).toBeCloseTo(1 + EIGHTEEN);
    // Midnight is the column edge: Monday 24:00 = Tuesday 00:00.
    expect(position(at('2026-11-16', 1440))).toBe(1);
    expect(position(at('2026-11-17', 0))).toBe(1);
    // A day without working hours (Saturday) is on the same scale.
    expect(position(at('2026-11-21', 540))).toBeCloseTo(5 + NINE);
  });

  it('places 12:00 alike in every row: the scale is the grid’s, not the person’s (AC-16)', () => {
    const grid = gridDayScale([row(540), row(600)]);
    const noon = dayPosition(WEEK, grid)(at('2026-11-16', 720));
    expect(noon).toBeGreaterThan(dayShareOf(grid, 540));
    expect(noon).toBeLessThan(dayShareOf(grid, 1140));
  });

  it('draws one by-clock booking over midnight across both day columns (planner-tracker D-01)', () => {
    const piece = (date: string, startMinute: number, endMinute: number) => ({
      date,
      startMinute,
      endMinute,
      needsAttention: null,
    });
    const bar = {
      byClock: true,
      startsAt: at('2026-11-16', 1320),
      endsAt: at('2026-11-17', 60),
      pieces: [piece('2026-11-16', 1320, 1440), piece('2026-11-17', 0, 60)],
    };
    const place = hourPlace(position, bar);
    expect(place?.start).toBeCloseTo(EIGHTEEN + 0.4 * (240 / 900));
    expect((place?.start ?? 0) + (place?.span ?? 0)).toBeCloseTo(1 + 0.4 * (60 / 900));
  });

  it('clips to the window', () => {
    expect(position(at('2026-11-10', 540))).toBe(0);
    expect(position(at('2026-11-30', 540))).toBe(7);
    const after = { startsAt: at('2026-11-30', 540), endsAt: at('2026-12-01', 600) };
    expect(hourPlace(position, after)).toBeNull();
  });

  it('outlines the part from the first marked piece (AC-08)', () => {
    const piece = (date: string, needsAttention: boolean | null) => ({
      date,
      startMinute: 540,
      endMinute: 1080,
      needsAttention,
    });
    const bar = {
      startsAt: at('2026-11-16', 540),
      endsAt: at('2026-11-17', 1080),
      pieces: [piece('2026-11-16', false), piece('2026-11-17', true)],
    };
    // From Tue 09:00 (1.24) on a bar from 0.24 to 1.84: 1 of 1.6.
    expect(hourOverflowShare(position, bar)?.left).toBeCloseTo(1 / 1.6);
    const hidden = { ...bar, pieces: bar.pieces.map((p) => ({ ...p, needsAttention: null })) };
    expect(hourOverflowShare(position, hidden)).toBeNull();
  });
});

describe('clockDayScale', () => {
  // 100 px per day from x = 0.
  const scale = clockDayScale({
    days: WEEK,
    weeks: 1,
    scale: USUAL_DAY_SCALE,
    columns: () => ({ left: 0, width: 100 }),
  });

  it('steps by the hour and reads every hour of every day on the one scale (D-13, D-07)', () => {
    expect(scale.scale).toBe('day');
    expect([scale.from, scale.weeks]).toEqual(['2026-11-16', 1]);
    expect(scale.at(100 + NINE * 100)).toEqual(at('2026-11-17', 540));
    expect(scale.at(100 + EIGHTEEN * 100)).toEqual(at('2026-11-17', 1080));
    // The evening is reachable for every bar: Tue 20:00.
    expect(scale.at(100 + dayShareOf(USUAL_DAY_SCALE, 1200) * 100)).toEqual(at('2026-11-17', 1200));
    // Saturday reads on the same scale.
    expect(scale.at(500 + NINE * 100)).toEqual(at('2026-11-21', 540));
  });

  it('reads the pointer left of the window as days before it', () => {
    expect(scale.at(-100 + NINE * 100)).toEqual(at('2026-11-15', 540));
  });

  it('draws a span where the grid places it, by the clock or not', () => {
    const span = { startsAt: at('2026-11-16', 540), endsAt: at('2026-11-17', 1080) };
    const extent = scale.extent(span);
    expect(extent?.left).toBeCloseTo(NINE * 100);
    expect(extent?.right).toBeCloseTo(100 + EIGHTEEN * 100);
    expect(scale.extent({ ...span, byClock: true })).toEqual(extent);
  });
});

describe('selectionTerms (AC-13)', () => {
  it('starts at the first day’s window start with the selected days’ capacity, not their window (open question 4)', () => {
    expect(selectionTerms(row(), '2026-11-17', '2026-11-19')).toEqual({
      startsAtMinute: 540,
      estimateMinutes: 24 * 60,
    });
    // The weekend adds nothing.
    expect(selectionTerms(row(480), '2026-11-20', '2026-11-22')).toEqual({
      startsAtMinute: 480,
      estimateMinutes: 8 * 60,
    });
  });

  it('leaves out away days, and has neither for an incomplete record', () => {
    const base = row();
    const withLeave = {
      ...base,
      days: base.days.map((d) => (d.date === '2026-11-18' ? { ...d, away: true } : d)),
    };
    expect(selectionTerms(withLeave, '2026-11-17', '2026-11-19').estimateMinutes).toBe(16 * 60);
    const incomplete = {
      workingDayStartMinute: null,
      days: WEEK.map((date) => dayCell(date, 'incomplete-record', 0, null)),
    };
    expect(selectionTerms(incomplete, '2026-11-17', '2026-11-19')).toEqual({
      startsAtMinute: null,
      estimateMinutes: null,
    });
  });
});
