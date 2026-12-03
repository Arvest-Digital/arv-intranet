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
    expect(view.description).toBe('Overbooked · away · 4h of work · +4h over');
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

/** Mon 16 – Sun 22 Nov: Mon–Fri 8 h from 09:00, the weekend off. */
const WEEK = DAYS.slice(0, 7);
const row = (start: number | null = 540) => ({
  workingDayStartMinute: start,
  days: WEEK.map((date, i) => dayCell(date, i < 5 ? 'free' : 'non-working', 0, i < 5 ? 8 : 0)),
});
const at = (date: string, minute: number) => ({ date, minute });

describe('dayPosition', () => {
  it('draws a day cell as the working hours: 14:00 of an 09:00–17:00 day is 5/8 in (AC-09)', () => {
    const position = dayPosition(WEEK, row());
    expect(position(at('2026-11-16', 540))).toBe(0);
    expect(position(at('2026-11-17', 840))).toBe(1 + 5 / 8);
    expect(position(at('2026-11-17', 1020))).toBe(2);
    // Before and after the working hours: the cell's edges.
    expect(position(at('2026-11-18', 0))).toBe(2);
    expect(position(at('2026-11-18', 1440))).toBe(3);
  });

  it('follows the person’s own start, and spreads a day without working hours over its cell', () => {
    expect(dayPosition(WEEK, row(480))(at('2026-11-16', 720))).toBe(0.5);
    // Saturday has no working hours: the whole day.
    expect(dayPosition(WEEK, row())(at('2026-11-21', 720))).toBe(5.5);
    // An incomplete record has no start: whole days too.
    expect(dayPosition(WEEK, row(null))(at('2026-11-16', 720))).toBe(0.5);
  });

  it('clips to the window', () => {
    const position = dayPosition(WEEK, row());
    expect(position(at('2026-11-10', 540))).toBe(0);
    expect(position(at('2026-11-30', 540))).toBe(7);
    const after = { startsAt: at('2026-11-30', 540), endsAt: at('2026-12-01', 600) };
    expect(hourPlace(position, after)).toBeNull();
    const inside = { startsAt: at('2026-11-16', 540), endsAt: at('2026-11-17', 840) };
    expect(hourPlace(position, inside)).toEqual({ start: 0, span: 1 + 5 / 8 });
  });

  it('outlines the part from the first marked piece (AC-08)', () => {
    const position = dayPosition(WEEK, row());
    const piece = (date: string, needsAttention: boolean | null) => ({
      date,
      startMinute: 540,
      endMinute: 1020,
      needsAttention,
    });
    const bar = {
      startsAt: at('2026-11-16', 540),
      endsAt: at('2026-11-17', 1020),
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
    // Half-way through Tuesday is 13:00 of an 09:00–17:00 day.
    expect(scale.at(150)).toEqual(at('2026-11-17', 780));
    // Saturday: the whole day.
    expect(scale.at(550)).toEqual(at('2026-11-21', 720));
  });

  it('reads the pointer left of the window as days before it, at the usual working hours', () => {
    // Half a column before Monday: the Sunday before, read as 09:00–17:00 → 13:00.
    expect(scale.at(-50)).toEqual(at('2026-11-15', 780));
    // A column and a quarter before Monday: three quarters into Saturday, 15:00.
    expect(scale.at(-125)).toEqual(at('2026-11-14', 900));
  });

  it('draws a span where the grid places it', () => {
    const span = { startsAt: at('2026-11-16', 540), endsAt: at('2026-11-17', 840) };
    expect(scale.extent(span)).toEqual({ left: 0, right: 162.5 });
  });
});

describe('selectionTerms (AC-13)', () => {
  it('starts at the first day’s working-day start with the selected days’ working hours', () => {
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
