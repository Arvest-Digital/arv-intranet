import { describe, expect, it } from 'vitest';
import { barsOf, dayCellView, halfHours, lanesOf, minutesPerDay } from './day-view';
import { DAYS, dayCell, dayViewFixture } from './test-data';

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

describe('minutesPerDay', () => {
  it('spreads an interval over the working days it covers, skipping the holiday', () => {
    const olena = dayViewFixture().rows[0];
    const atlas = olena?.allocations[0];
    if (!olena || !atlas) throw new Error('fixture');
    expect(minutesPerDay(atlas, olena, DAYS).map((m) => m / 60)).toEqual([
      4, 4, 4, 4, 4, 0, 0, 0, 4, 4, 0, 0, 0, 0,
    ]);
  });
});

describe('bars', () => {
  it('clips bars to the window and stacks overlapping ones', () => {
    const view = dayViewFixture();
    const iryna = view.rows[2];
    if (!iryna) throw new Error('fixture');
    const bars = barsOf(iryna, view);
    expect(bars.map((b) => [b.name, b.start, b.span, b.hoursPerDay])).toEqual([
      ['Atlas CRM', 0, 3, '8h/day'],
      ['Cobalt billing', 2, 2, '8h/day'],
    ]);
    expect(lanesOf(bars).map((l) => l.length)).toEqual([1, 1]);
    const clipped = barsOf(iryna, { ...view, from: '2026-11-17', days: DAYS.slice(1) });
    expect(clipped[0]).toMatchObject({ from: '2026-11-17', start: 0, span: 2 });
  });
});
