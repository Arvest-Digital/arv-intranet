import { describe, expect, it } from 'vitest';
import { dayRail } from './day-rail';
import {
  ATLAS,
  COBALT,
  dayCell,
  TIMELINE_DAY,
  timelineBlock,
  timelineByPerson,
  timelineFixture,
  timelineRow,
} from './test-data';

const H = 60;
const date = TIMELINE_DAY;

/** The rail of the fixture's row named `name`, or of a timeline made of `rows`. */
function railOf(name: string, rows = timelineFixture().rows) {
  const timeline = timelineByPerson({ date, rows });
  const row = timeline.rows.find((r) => r.employee.fullName === name);
  if (!row) throw new Error(name);
  return dayRail(row);
}

const spans = (rail: ReturnType<typeof dayRail>) =>
  rail.parts.map((p) => [p.startMinute / H, p.endMinute / H, p.kind, p.project.name]);

describe('the day rail (owner ruling 2026-12-18, variant A)', () => {
  it("draws all the person's work under a project filter, which narrows only the rows (PT D-15)", () => {
    const timeline = timelineByPerson({ date, rows: timelineFixture().rows });
    const row = timeline.rows.find((r) => r.employee.fullName === 'Olena Kovalenko');
    if (!row) throw new Error('Olena');
    const narrowed = { ...row, projects: row.projects.filter((p) => p.project.id === ATLAS.id) };
    expect(spans(dayRail(narrowed))).toEqual(spans(dayRail(row)));
    expect(spans(dayRail(narrowed)).map((s) => s[3])).toEqual(['Atlas CRM', 'Cobalt billing']);
  });

  it('lays the work on the window by the clock; the figure goes after the window', () => {
    const rail = railOf('Olena Kovalenko');
    expect(rail.window).toEqual({ startMinute: 9 * H, endMinute: 17 * H });
    expect(spans(rail)).toEqual([
      [9, 13, 'in', 'Atlas CRM'],
      [14, 16, 'in', 'Cobalt billing'],
    ]);
    expect(rail.runs).toEqual([]);
    // 6h of 8h: the capacity is not reached.
    expect(rail.capacityAt).toBeNull();
    expect(rail.endMinute).toBe(17 * H);
  });

  it('marks work outside the window, and puts the figure after the last work', () => {
    const rail = railOf('Sofia Lys');
    expect(spans(rail)).toEqual([[17, 19, 'out', 'Atlas CRM']]);
    expect(rail.runs).toEqual([{ startMinute: 17 * H, endMinute: 19 * H, kind: 'out' }]);
    expect(rail.endMinute).toBe(19 * H);
  });

  it('counts all work on a leave day as over, on a hatched rail', () => {
    const rail = railOf('Taras Melnyk');
    expect(rail.away).toBe(true);
    expect(spans(rail)).toEqual([[10, 12, 'over', 'Cobalt billing']]);
    expect(rail.capacityAt).toBeNull();
  });

  it('notches where the capacity runs out, and turns over past the window’s length of work', () => {
    // 09:00–18:00 (8h + the reserve hour), 11h of work: 8h at 17:00, the window's 9h at 18:00.
    const rows = [
      timelineRow(
        1,
        'Olena Kovalenko',
        dayCell(date, 'overbooked', 11, 8),
        [9, 18],
        [
          timelineBlock(ATLAS, [9, 13]),
          timelineBlock(COBALT, [13, 20], { outsideWorkingHours: true }),
        ],
      ),
    ];
    const rail = railOf('Olena Kovalenko', rows);
    expect(spans(rail)).toEqual([
      [9, 13, 'in', 'Atlas CRM'],
      [13, 18, 'in', 'Cobalt billing'],
      [18, 20, 'over', 'Cobalt billing'],
    ]);
    expect(rail.runs).toEqual([{ startMinute: 18 * H, endMinute: 20 * H, kind: 'over' }]);
    expect(rail.capacityAt).toBe(17 * H);
    expect(rail.endMinute).toBe(20 * H);
  });

  it('turns over the work counted past the window even when it sits early, by the clock', () => {
    // 10:00–19:00, 06:30–11:30 by the clock and 13:00–16:30: 8.5h, under the window's 9h.
    const rows = [
      timelineRow(
        1,
        'Olena Kovalenko',
        dayCell(date, 'partly-booked', 8.5, 8),
        [10, 19],
        [
          timelineBlock(ATLAS, [6.5, 11.5], { outsideWorkingHours: true }),
          timelineBlock(COBALT, [13, 16.5]),
        ],
      ),
    ];
    const rail = railOf('Olena Kovalenko', rows);
    expect(spans(rail)).toEqual([
      [6.5, 10, 'out', 'Atlas CRM'],
      [10, 11.5, 'in', 'Atlas CRM'],
      [13, 16.5, 'in', 'Cobalt billing'],
    ]);
    expect(rail.capacityAt).toBe(16 * H);
    expect(rail.endMinute).toBe(19 * H);
  });

  it('lays a day booked round the clock: up to 24:00, the figure at the day’s end', () => {
    // 09:00–18:00, 24h by the clock from 00:00: the capacity at 08:00, the window's 9h at 09:00.
    const rows = [
      timelineRow(
        1,
        'Olena Kovalenko',
        dayCell(date, 'overbooked', 24, 8),
        [9, 18],
        [timelineBlock(ATLAS, [0, 24], { outsideWorkingHours: true })],
      ),
    ];
    const rail = railOf('Olena Kovalenko', rows);
    expect(spans(rail)).toEqual([
      [0, 9, 'out', 'Atlas CRM'],
      [9, 18, 'over', 'Atlas CRM'],
      [18, 24, 'over', 'Atlas CRM'],
    ]);
    expect(rail.runs).toEqual([
      { startMinute: 0, endMinute: 9 * H, kind: 'out' },
      { startMinute: 9 * H, endMinute: 24 * H, kind: 'over' },
    ]);
    expect(rail.capacityAt).toBe(8 * H);
    expect(rail.endMinute).toBe(24 * H);
  });

  it('has no rail on a day without working hours; work there is over', () => {
    const rows = [
      timelineRow(1, 'Olena Kovalenko', dayCell(date, 'overbooked', 2, 0), null, [
        timelineBlock(ATLAS, [10, 12], { outsideWorkingHours: true }),
      ]),
    ];
    const rail = railOf('Olena Kovalenko', rows);
    expect(rail.window).toBeNull();
    expect(spans(rail)).toEqual([[10, 12, 'over', 'Atlas CRM']]);
    expect(rail.endMinute).toBe(12 * H);
  });
});
