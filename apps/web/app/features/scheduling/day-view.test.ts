import { describe, expect, it } from 'vitest';
import { groupByProject } from './board';
import {
  dayCellView,
  dayPosition,
  halfHours,
  hourOverflowShare,
  hourPlace,
  projectDayTotals,
  selectionTerms,
  workingHoursScale,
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

// schedule-effort-allocations T17: bars at hour precision in day cells of working hours.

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

describe('dayPosition', () => {
  it('draws a day cell as the working window: 14:00 of an 09:00–18:00 day is 5/9 in (AC-09)', () => {
    const position = dayPosition(WEEK, row());
    expect(position(at('2026-11-16', 540))).toBe(0);
    expect(position(at('2026-11-17', 840))).toBe(1 + 5 / 9);
    // The reserve hour is inside the cell: 17:00 is 8/9 in, 18:00 its right edge.
    expect(position(at('2026-11-17', 1020))).toBe(1 + 8 / 9);
    expect(position(at('2026-11-17', 1080))).toBe(2);
    // Before and after the working hours: the cell's edges.
    expect(position(at('2026-11-18', 0))).toBe(2);
    expect(position(at('2026-11-18', 1440))).toBe(3);
  });

  it('follows the person’s own start, and spreads a day without working hours over its cell', () => {
    expect(dayPosition(WEEK, row(480))(at('2026-11-16', 750))).toBe(0.5);
    // Saturday has no working hours: the whole day.
    expect(dayPosition(WEEK, row())(at('2026-11-21', 720))).toBe(5.5);
    // An incomplete record has no start: whole days too.
    expect(dayPosition(WEEK, row(null))(at('2026-11-16', 720))).toBe(0.5);
  });

  it('widens a day cell to work booked by the clock there (overtime D-01)', () => {
    // Mon: A 09:00–18:00 and O 18:00–21:00 by the clock; the cell spans 09:00–21:00.
    const piece = (startMinute: number, endMinute: number) => ({
      date: '2026-11-16',
      startMinute,
      endMinute,
      needsAttention: null,
    });
    const bars = (byClock: boolean) => [
      { allocations: [{ byClock, pieces: [piece(1080, 1260)] }] },
    ];
    const widened = { ...row(), projects: bars(true) } as unknown as Parameters<
      typeof dayPosition
    >[1];
    const position = dayPosition(WEEK, widened);
    expect(position(at('2026-11-16', 1080))).toBe(0.75);
    expect(position(at('2026-11-16', 1260))).toBe(1);
    // Tuesday keeps its window; ordinary bars never widen a cell.
    expect(position(at('2026-11-17', 840))).toBe(1 + 5 / 9);
    const plain = { ...row(), projects: bars(false) } as unknown as Parameters<
      typeof dayPosition
    >[1];
    expect(dayPosition(WEEK, plain)(at('2026-11-16', 1080))).toBe(1);
    // The pointer reads the same widened cell.
    const scale = workingHoursScale({
      days: WEEK,
      weeks: 1,
      row: widened,
      columns: () => ({ left: 0, width: 100 }),
    });
    expect(scale.at(75)).toEqual({ date: '2026-11-16', minute: 1080 });
  });

  it('draws one by-clock booking over midnight across both day cells (planner-tracker D-01, AC-01)', () => {
    // Mon 22:00 + 3h by the clock: pieces Mon 22:00–24:00 and Tue 00:00–01:00, one allocation.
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
    const booked = { ...row(), projects: [{ allocations: [bar] }] } as unknown as Parameters<
      typeof dayPosition
    >[1];
    const position = dayPosition(WEEK, booked);
    // Monday widens to 09:00–24:00, Tuesday to 00:00–18:00: each piece fills its part of its cell.
    expect(position(at('2026-11-16', 1320))).toBeCloseTo(13 / 15);
    expect(position(at('2026-11-16', 1440))).toBe(1);
    expect(position(at('2026-11-17', 0))).toBe(1);
    expect(position(at('2026-11-17', 60))).toBeCloseTo(1 + 1 / 18);
    const place = hourPlace(position, bar);
    expect(place?.start).toBeCloseTo(13 / 15);
    expect((place?.start ?? 0) + (place?.span ?? 0)).toBeCloseTo(1 + 1 / 18);
    // A gesture draws the same span the same way on a row without it (cells widened to its clock time).
    const scale = workingHoursScale({
      days: WEEK,
      weeks: 1,
      row: row(),
      columns: () => ({ left: 0, width: 100 }),
    });
    const extent = scale.extent(bar);
    expect(extent?.left).toBeCloseTo((13 / 15) * 100);
    expect(extent?.right).toBeCloseTo(100 + 100 / 18);
  });

  it('clips to the window', () => {
    const position = dayPosition(WEEK, row());
    expect(position(at('2026-11-10', 540))).toBe(0);
    expect(position(at('2026-11-30', 540))).toBe(7);
    const after = { startsAt: at('2026-11-30', 540), endsAt: at('2026-12-01', 600) };
    expect(hourPlace(position, after)).toBeNull();
    const inside = { startsAt: at('2026-11-16', 540), endsAt: at('2026-11-17', 840) };
    expect(hourPlace(position, inside)).toEqual({ start: 0, span: 1 + 5 / 9 });
  });

  it('outlines the part from the first marked piece (AC-08)', () => {
    const position = dayPosition(WEEK, row());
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
    expect(hourOverflowShare(position, bar)).toEqual({ left: 0.5 });
    const hidden = { ...bar, pieces: bar.pieces.map((p) => ({ ...p, needsAttention: null })) };
    expect(hourOverflowShare(position, hidden)).toBeNull();
  });
});

describe('workingHoursScale', () => {
  // 100 px per day from x = 0.
  const scale = workingHoursScale({
    days: WEEK,
    weeks: 1,
    row: row(),
    columns: () => ({ left: 0, width: 100 }),
  });

  it('steps by the hour and reads the pointer against the working hours (D-13)', () => {
    expect(scale.scale).toBe('day');
    expect([scale.from, scale.weeks]).toEqual(['2026-11-16', 1]);
    // Half-way through Tuesday is 13:30 of an 09:00–18:00 day.
    expect(scale.at(150)).toEqual(at('2026-11-17', 810));
    // The right edge of Monday's cell reads 18:00, the window's end (AC-08).
    expect(scale.at(99.99)).toEqual(at('2026-11-16', 1080));
    // Saturday: the whole day.
    expect(scale.at(550)).toEqual(at('2026-11-21', 720));
  });

  it('reads the pointer left of the window as days before it, at the usual working hours', () => {
    // Half a column before Monday: the Sunday before, read as 09:00–18:00 → 13:30.
    expect(scale.at(-50)).toEqual(at('2026-11-15', 810));
    // A column and a quarter before Monday: three quarters into Saturday, 15:45.
    expect(scale.at(-125)).toEqual(at('2026-11-14', 945));
  });

  it('draws a span where the grid places it', () => {
    const span = { startsAt: at('2026-11-16', 540), endsAt: at('2026-11-17', 810) };
    expect(scale.extent(span)).toEqual({ left: 0, right: 150 });
  });

  it('draws an aimed by-clock evening inside a day without by-clock work (overtime AC-11)', () => {
    // O moved to Tue 19:00–22:00; Tue holds no by-clock work, so its cell widens to 09:00–22:00.
    const evening = {
      startsAt: at('2026-11-17', 1140),
      endsAt: at('2026-11-17', 1320),
      byClock: true,
    };
    const extent = scale.extent(evening);
    expect(extent?.left).toBeCloseTo(100 + (10 / 13) * 100);
    expect(extent?.right).toBeCloseTo(200);
    // The same span as ordinary work keeps the window and collapses at its edge.
    expect(scale.extent({ ...evening, byClock: false })).toEqual({ left: 200, right: 200 });
  });

  it('reads the pointer over the whole day for a by-clock move (overtime AC-11)', () => {
    // Three quarters into Tuesday: 18:00 by the clock, not 15:45 of the working window.
    expect(scale.at(175, { anyTime: true })).toEqual(at('2026-11-17', 1080));
    expect(scale.at(175)).toEqual(at('2026-11-17', 945));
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
