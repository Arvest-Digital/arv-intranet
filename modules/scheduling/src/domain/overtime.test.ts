import { EmployeeId, ProjectId } from '@arv/kernel';
import { Either } from 'effect';
import { describe, expect, it } from 'vitest';
import { AllocationId } from './allocation';
import type { EmploymentTerms, IsoDate } from './capacity';
import {
  changeWorkAllocation,
  createWorkAllocation,
  type QueueContext,
  type QueueUpdate,
  WorkAllocation,
} from './effort-allocation';
import { workGestureOutcomes } from './gesture-outcomes';
import { type DayPiece, estimateUntil, type Instant, layout, layoutPastLimits } from './layout';
import { type QueuedAllocation, type ReflowedAllocation, reflow } from './reflow';
import { isOpenByClock, type WorkCalendar } from './work-calendar';

/**
 * Overtime (docs/features/scheduling/decisions.md): laying out by the clock, at domain level. The window
 * is 09:00–18:00 (8 h of capacity plus the 60-minute reserve), Monday to Friday.
 */

const MON = '2026-11-16';
const TUE = '2026-11-17';
const WED = '2026-11-18';
const THU = '2026-11-19';
const FRI = '2026-11-20';
const SAT = '2026-11-21';
const SUN = '2026-11-22';
const NEXT_MON = '2026-11-23';

const minute = (hhmm: string): number => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};
const at = (date: string, hhmm: string): Instant => ({ date, minute: minute(hhmm) });
const piece = (date: string, from: string, to: string): DayPiece => ({
  date,
  startsAtMinute: minute(from),
  endsAtMinute: minute(to),
});
const H = 60;

const fullTime: EmploymentTerms = {
  contractMinutes: 40 * H,
  workingDays: [1, 2, 3, 4, 5],
  employmentStart: '2020-01-01',
  employmentEnd: null,
};

const calendar = (overrides: Partial<WorkCalendar> = {}): WorkCalendar => ({
  terms: fullTime,
  holidays: new Set(),
  leaveDays: new Set(),
  workingDayStartMinute: 9 * H,
  reserveMinutes: 60,
  ...overrides,
});

const plain = (pieces: ReadonlyArray<DayPiece>): DayPiece[] =>
  pieces.map((p) => ({
    date: p.date,
    startsAtMinute: p.startsAtMinute,
    endsAtMinute: p.endsAtMinute,
  }));

// ─── Layout ─────────────────────────────────────────────────────────────────────────────────

describe('overtime — isOpenByClock (D-03: any day but leave)', () => {
  it.each<[string, Partial<WorkCalendar>, IsoDate, boolean]>([
    ['a working day', {}, MON, true],
    ['a Saturday', {}, SAT, true],
    ['a public holiday', { holidays: new Set([WED]) }, WED, true],
    ['a leave day', { leaveDays: new Set([MON]) }, MON, false],
    ['before the employment start', { terms: { ...fullTime, employmentStart: TUE } }, MON, false],
    ['after the employment end', { terms: { ...fullTime, employmentEnd: FRI } }, SAT, false],
    ['the last day of employment', { terms: { ...fullTime, employmentEnd: FRI } }, FRI, true],
  ])('%s → %s', (_, overrides, date, open) => {
    expect(isOpenByClock(calendar(overrides), date)).toBe(open);
  });
});

describe('overtime — layout by the clock (D-01–D-03, D-07, defaults)', () => {
  it.each<[string, Instant, number, Partial<WorkCalendar>, DayPiece[]]>([
    // AC-01
    ['AC-01 evening: Mon 18:00 + 3 h', at(MON, '18:00'), 3, {}, [piece(MON, '18:00', '21:00')]],
    // The start day runs by the clock to 24:00, so a shifted day (AC-02) booked from 15:00 runs
    // into the evening.
    [
      'AC-02 shifted day: Mon 15:00 + 5 h runs 15:00–20:00',
      at(MON, '15:00'),
      5,
      {},
      [piece(MON, '15:00', '20:00')],
    ],
    [
      'D-09: Mon 15:00 + 12 h runs to 24:00, then on from Tuesday 00:00',
      at(MON, '15:00'),
      12,
      {},
      [piece(MON, '15:00', '24:00'), piece(TUE, '00:00', '03:00')],
    ],
    [
      'a start before the window: Mon 07:00 + 5 h runs by the clock into it',
      at(MON, '07:00'),
      5,
      {},
      [piece(MON, '07:00', '12:00')],
    ],
    ['AC-03 weekend: Sat 10:00 + 4 h', at(SAT, '10:00'), 4, {}, [piece(SAT, '10:00', '14:00')]],
    [
      'AC-03 public holiday: Wed 10:00 + 4 h',
      at(WED, '10:00'),
      4,
      { holidays: new Set([WED]) },
      [piece(WED, '10:00', '14:00')],
    ],
    [
      'AC-03 leave: Mon 10:00 + 4 h lays out from the next working time',
      at(MON, '10:00'),
      4,
      { leaveDays: new Set([MON]) },
      [piece(TUE, '09:00', '13:00')],
    ],
    ['an early start: Mon 06:00 + 2 h', at(MON, '06:00'), 2, {}, [piece(MON, '06:00', '08:00')]],
    [
      'AC-06 pushed: Tue 17:00 + 3 h runs 17:00–20:00',
      at(TUE, '17:00'),
      3,
      {},
      [piece(TUE, '17:00', '20:00')],
    ],
    [
      'AC-06 pushed late: Tue 23:00 + 3 h runs on from Wednesday 00:00 (D-09)',
      at(TUE, '23:00'),
      3,
      {},
      [piece(TUE, '23:00', '24:00'), piece(WED, '00:00', '02:00')],
    ],
    [
      'Sat 22:00 + 4 h runs on into Sunday from 00:00 (D-09)',
      at(SAT, '22:00'),
      4,
      {},
      [piece(SAT, '22:00', '24:00'), piece(SUN, '00:00', '02:00')],
    ],
    [
      'past midnight into leave: skips the leave day, on from the next open day 00:00 (D-09)',
      at(MON, '22:00'),
      3,
      { leaveDays: new Set([TUE]) },
      [piece(MON, '22:00', '24:00'), piece(WED, '00:00', '01:00')],
    ],
    [
      'a start at 24:00 goes on from 00:00 of the next day (D-09)',
      at(MON, '24:00'),
      2,
      {},
      [piece(TUE, '00:00', '02:00')],
    ],
    [
      'before the employment start: like ordinary work',
      at(MON, '19:00'),
      2,
      { terms: { ...fullTime, employmentStart: TUE } },
      [piece(TUE, '09:00', '11:00')],
    ],
  ])('%s', (_, start, hours, overrides, pieces) => {
    const laid = layout(start, hours * H, calendar(overrides), true);
    expect(laid.pieces).toEqual(pieces);
    expect(laid.overflowMinutes).toBe(0);
    expect(laid.end).toEqual(
      pieces.length === 0
        ? start
        : { date: pieces.at(-1)?.date, minute: pieces.at(-1)?.endsAtMinute },
    );
  });

  it('ordinary layout is unchanged by the mode’s default', () => {
    expect(layout(at(MON, '15:00'), 5 * H, calendar()).pieces).toEqual([
      piece(MON, '15:00', '18:00'),
      piece(TUE, '09:00', '11:00'),
    ]);
  });

  it('a calendar that can never work still takes the open start day, the rest overflows', () => {
    const cal = calendar({ terms: { ...fullTime, contractMinutes: null } });
    expect(layout(at(MON, '20:00'), 6 * H, cal, true)).toEqual({
      pieces: [piece(MON, '20:00', '24:00')],
      end: at(MON, '24:00'),
      overflowMinutes: 2 * H,
    });
  });

  it('AC-13: by-clock pieces past the employment end or project close are laid out and flagged', () => {
    const cal = calendar({ terms: { ...fullTime, employmentEnd: FRI } });
    expect(layoutPastLimits(at(SAT, '10:00'), 4 * H, cal, null, true).pieces).toEqual([
      { ...piece(SAT, '10:00', '14:00'), pastEmploymentEnd: true, pastProjectClose: false },
    ]);
    expect(layoutPastLimits(at(FRI, '20:00'), 6 * H, calendar(), THU, true).pieces).toEqual([
      { ...piece(FRI, '20:00', '24:00'), pastEmploymentEnd: false, pastProjectClose: true },
      { ...piece(SAT, '00:00', '02:00'), pastEmploymentEnd: false, pastProjectClose: true },
    ]);
  });

  it('estimateUntil by the clock is the inverse of the clock layout (AC-11 resize)', () => {
    const cases: Array<[Instant, number, Partial<WorkCalendar>]> = [
      [at(MON, '18:00'), 3 * H, {}],
      [at(SAT, '10:00'), 4 * H, {}],
      [at(TUE, '23:00'), 3 * H, {}],
      [at(MON, '10:00'), 4 * H, { leaveDays: new Set([MON]) }],
      [at(FRI, '15:00'), 20 * H, { holidays: new Set([NEXT_MON]) }],
    ];
    for (const [start, minutes, overrides] of cases) {
      const cal = calendar(overrides);
      const end = layout(start, minutes, cal, true).end;
      expect(estimateUntil(start, end, cal, true)).toBe(minutes);
    }
    // The ordinary count over the same span skips the evening; by the clock it counts it.
    expect(estimateUntil(at(MON, '15:00'), at(MON, '20:00'), calendar())).toBe(3 * H);
    expect(estimateUntil(at(MON, '15:00'), at(MON, '20:00'), calendar(), true)).toBe(5 * H);
    expect(estimateUntil(at(MON, '09:00'), at(MON, '23:00'), calendar(), true)).toBe(14 * H);
    expect(estimateUntil(at(MON, '18:00'), at(MON, '23:00'), calendar(), true)).toBe(5 * H);
    // Past midnight the clock goes on (D-09).
    expect(estimateUntil(at(MON, '22:00'), at(TUE, '03:00'), calendar(), true)).toBe(5 * H);
  });

  it('D-09: Mon 09:00 + 20 h by the clock runs to 24:00, then on from Tuesday 00:00', () => {
    expect(layout(at(MON, '09:00'), 20 * H, calendar(), true).pieces).toEqual([
      piece(MON, '09:00', '24:00'),
      piece(TUE, '00:00', '05:00'),
    ]);
    // More than a day: whole open days by the clock.
    expect(layout(at(MON, '22:00'), 30 * H, calendar(), true).pieces).toEqual([
      piece(MON, '22:00', '24:00'),
      piece(TUE, '00:00', '24:00'),
      piece(WED, '00:00', '04:00'),
    ]);
  });
});

// ─── Reflow ─────────────────────────────────────────────────────────────────────────────────

const stored = (
  id: string,
  start: Instant,
  hours: number,
  options: { byClock?: boolean; cal?: WorkCalendar; projectCloseDate?: IsoDate | null } = {},
): QueuedAllocation => ({
  id,
  projectId: `p-${id}`,
  title: null,
  start,
  estimateMinutes: hours * H,
  pieces: plain(
    layoutPastLimits(start, hours * H, options.cal ?? calendar(), null, options.byClock ?? false)
      .pieces,
  ),
  projectCloseDate: options.projectCloseDate ?? null,
  byClock: options.byClock ?? false,
});

const reflowCtx = (overrides: { calendar?: WorkCalendar; today?: IsoDate } = {}) => {
  let n = 0;
  return {
    calendar: overrides.calendar ?? calendar(),
    today: overrides.today ?? MON,
    newId: () => `new-${++n}`,
  };
};

const rows = (queue: ReadonlyArray<ReflowedAllocation>) =>
  queue.map((a) => ({
    id: a.id,
    change: a.change,
    byClock: a.byClock,
    hours: a.estimateMinutes / H,
    pieces: plain(a.pieces),
  }));

describe('overtime — reflow keeps each allocation’s mode (D-02, AC-05–AC-09)', () => {
  it('AC-01: O by the clock after a full day lands Mon 18:00–21:00 and nothing moves', () => {
    const a = stored('A', at(MON, '09:00'), 9);
    const o: QueuedAllocation = {
      ...stored('O', at(MON, '18:00'), 3, { byClock: true }),
      pieces: [],
    };
    const result = reflow([a], { kind: 'insert', allocation: o }, reflowCtx());
    expect(rows(result.queue)).toEqual([
      {
        id: 'A',
        change: 'unchanged',
        byClock: false,
        hours: 9,
        pieces: [piece(MON, '09:00', '18:00')],
      },
      {
        id: 'O',
        change: 'inserted',
        byClock: true,
        hours: 3,
        pieces: [piece(MON, '18:00', '21:00')],
      },
    ]);
  });

  it('AC-05: A grows by 1 h → A ends Tue 10:00, O is Tue 10:00–13:00 by the clock, B from 13:00', () => {
    const a = stored('A', at(MON, '09:00'), 9);
    const o = stored('O', at(MON, '18:00'), 3, { byClock: true });
    const b = stored('B', at(MON, '21:00'), 4); // ordinary, from the next working time: Tue 09–13
    expect(b.pieces).toEqual([piece(TUE, '09:00', '13:00')]);
    const result = reflow(
      [a, o, b],
      { kind: 'resizeEnd', id: 'A', estimateMinutes: 10 * H },
      reflowCtx(),
    );
    expect(rows(result.queue)).toEqual([
      // A's hour on Tuesday stays on A: one booking keeps every day piece (planner-tracker D-01).
      {
        id: 'A',
        change: 'edited',
        byClock: false,
        hours: 10,
        pieces: [piece(MON, '09:00', '18:00'), piece(TUE, '09:00', '10:00')],
      },
      {
        id: 'O',
        change: 'shifted',
        byClock: true,
        hours: 3,
        pieces: [piece(TUE, '10:00', '13:00')],
      },
      {
        id: 'B',
        change: 'shifted',
        byClock: false,
        hours: 4,
        pieces: [piece(TUE, '13:00', '17:00')],
      },
    ]);
  });

  it('AC-06: pushed to Tue 17:00, O runs 17:00–20:00 by the clock', () => {
    const a = stored('A', at(TUE, '09:00'), 7);
    const o = stored('O', at(TUE, '16:00'), 3, { byClock: true });
    const result = reflow(
      [a, o],
      { kind: 'resizeEnd', id: 'A', estimateMinutes: 8 * H },
      reflowCtx(),
    );
    expect(rows(result.queue).slice(1)).toEqual([
      {
        id: 'O',
        change: 'shifted',
        byClock: true,
        hours: 3,
        pieces: [piece(TUE, '17:00', '20:00')],
      },
    ]);
  });

  it('AC-06: pushed to Tue 23:00, O runs 23:00–24:00 and goes on from Wed 00:00 (D-09)', () => {
    const p = stored('P', at(TUE, '19:00'), 3, { byClock: true });
    const o = stored('O', at(TUE, '22:00'), 3, { byClock: true });
    const result = reflow(
      [p, o],
      { kind: 'resizeEnd', id: 'P', estimateMinutes: 4 * H },
      reflowCtx(),
    );
    expect(rows(result.queue)).toEqual([
      {
        id: 'P',
        change: 'edited',
        byClock: true,
        hours: 4,
        pieces: [piece(TUE, '19:00', '23:00')],
      },
      // Past 24:00 it stays one allocation (planner-tracker D-01).
      {
        id: 'O',
        change: 'shifted',
        byClock: true,
        hours: 3,
        pieces: [piece(TUE, '23:00', '24:00'), piece(WED, '00:00', '02:00')],
      },
    ]);
  });

  it('AC-07: a Saturday block that does not touch A stays put when A shrinks (clock gap)', () => {
    const a = stored('A', at(FRI, '09:00'), 9);
    const o = stored('O', at(SAT, '10:00'), 4, { byClock: true });
    const result = reflow(
      [a, o],
      { kind: 'resizeEnd', id: 'A', estimateMinutes: 8 * H },
      reflowCtx(),
    );
    expect(rows(result.queue)[1]).toEqual({
      id: 'O',
      change: 'unchanged',
      byClock: true,
      hours: 4,
      pieces: [piece(SAT, '10:00', '14:00')],
    });
  });

  it('AC-07: O starting exactly at A’s end (Fri 18:00) is contiguous and pulled back with A', () => {
    const a = stored('A', at(FRI, '09:00'), 9);
    const o = stored('O', at(FRI, '18:00'), 3, { byClock: true });
    const result = reflow(
      [a, o],
      { kind: 'resizeEnd', id: 'A', estimateMinutes: 8 * H },
      reflowCtx(),
    );
    expect(rows(result.queue).slice(1)).toEqual([
      {
        id: 'O',
        change: 'shifted',
        byClock: true,
        hours: 3,
        pieces: [piece(FRI, '17:00', '20:00')],
      },
    ]);
  });

  it('AC-07: an ordinary allocation following A on a later day is pulled across the weekend (planner-tracker D-05)', () => {
    const a = stored('A', at(FRI, '09:00'), 9);
    const b = stored('B', at(NEXT_MON, '09:00'), 2); // no working time between: follows A
    const result = reflow(
      [a, b],
      { kind: 'resizeEnd', id: 'A', estimateMinutes: 8 * H },
      reflowCtx(),
    );
    expect(rows(result.queue)[1]).toMatchObject({
      id: 'B',
      change: 'shifted',
      pieces: [piece(FRI, '17:00', '18:00'), piece(NEXT_MON, '09:00', '10:00')],
    });
  });

  it('AC-07: an ordinary allocation anchored on a later day stays when A shrinks', () => {
    const a = stored('A', at(FRI, '09:00'), 9);
    const b = stored('B', at(NEXT_MON, '09:00'), 2);
    const result = reflow(
      [a, { ...b, anchor: b.start, follows: false }],
      { kind: 'resizeEnd', id: 'A', estimateMinutes: 8 * H },
      reflowCtx(),
    );
    expect(rows(result.queue)[1]).toMatchObject({
      id: 'B',
      change: 'unchanged',
      pieces: [piece(NEXT_MON, '09:00', '11:00')],
    });
  });

  it('AC-07: removing the allocation before a by-clock block pulls it only when it touched', () => {
    const a = stored('A', at(SAT, '10:00'), 2, { byClock: true });
    const touching = stored('O', at(SAT, '12:00'), 2, { byClock: true });
    const pulled = reflow([a, touching], { kind: 'remove', id: 'A' }, reflowCtx());
    expect(rows(pulled.queue)).toEqual([
      {
        id: 'O',
        change: 'shifted',
        byClock: true,
        hours: 2,
        pieces: [piece(SAT, '10:00', '12:00')],
      },
    ]);
    const apart = stored('O', at(SAT, '13:00'), 2, { byClock: true });
    const kept = reflow([a, apart], { kind: 'remove', id: 'A' }, reflowCtx());
    expect(rows(kept.queue)[0]?.change).toBe('unchanged');
  });

  it('AC-08: O by the clock inside A splits it into A1 → O → A2; A2 goes on from O’s end', () => {
    const a = stored('A', at(MON, '09:00'), 20);
    const o: QueuedAllocation = {
      ...stored('O', at(TUE, '12:00'), 3, { byClock: true }),
      pieces: [],
    };
    const result = reflow([a], { kind: 'insert', allocation: o }, reflowCtx());
    // Only O cuts A (planner-tracker D-01): A1 Mon + Tue 09–12, A2 Tue 15–18 + Wed 09–14.
    expect(rows(result.queue)).toEqual([
      {
        id: 'A',
        change: 'split',
        byClock: false,
        hours: 12,
        pieces: [piece(MON, '09:00', '18:00'), piece(TUE, '09:00', '12:00')],
      },
      {
        id: 'O',
        change: 'inserted',
        byClock: true,
        hours: 3,
        pieces: [piece(TUE, '12:00', '15:00')],
      },
      {
        id: 'new-1',
        change: 'createdBySplit',
        byClock: false,
        hours: 8,
        pieces: [piece(TUE, '15:00', '18:00'), piece(WED, '09:00', '14:00')],
      },
    ]);
  });

  it('AC-08: an evening O between two working days of A splits A; its time stays where it was', () => {
    // The queue is a sequence (schedule-effort-allocations D-04): O between A's Monday and Tuesday
    // makes A two parts, so a later change of A pushes O and A2 in order. A's pieces are kept.
    const a = stored('A', at(MON, '09:00'), 12);
    const o: QueuedAllocation = {
      ...stored('O', at(MON, '18:00'), 3, { byClock: true }),
      pieces: [],
    };
    const result = reflow([a], { kind: 'insert', allocation: o }, reflowCtx());
    expect(rows(result.queue)).toEqual([
      {
        id: 'A',
        change: 'split',
        byClock: false,
        hours: 9,
        pieces: [piece(MON, '09:00', '18:00')],
      },
      {
        id: 'O',
        change: 'inserted',
        byClock: true,
        hours: 3,
        pieces: [piece(MON, '18:00', '21:00')],
      },
      {
        id: 'new-1',
        change: 'createdBySplit',
        byClock: false,
        hours: 3,
        pieces: [piece(TUE, '09:00', '12:00')],
      },
    ]);
  });

  it('AC-08: a by-clock allocation split by X gives two by-clock parts, the second from X’s end', () => {
    const a = stored('A', at(MON, '15:00'), 6, { byClock: true });
    const x: QueuedAllocation = { ...stored('X', at(MON, '17:00'), 1), pieces: [] };
    const result = reflow([a], { kind: 'insert', allocation: x }, reflowCtx());
    expect(rows(result.queue)).toEqual([
      { id: 'A', change: 'split', byClock: true, hours: 2, pieces: [piece(MON, '15:00', '17:00')] },
      {
        id: 'X',
        change: 'inserted',
        byClock: false,
        hours: 1,
        pieces: [piece(MON, '17:00', '18:00')],
      },
      {
        id: 'new-1',
        change: 'createdBySplit',
        byClock: true,
        hours: 4,
        pieces: [piece(MON, '18:00', '22:00')],
      },
    ]);
  });

  it('D-20: the parts of a by-clock split join back when X goes', () => {
    const a = stored('A', at(MON, '15:00'), 2, { byClock: true });
    const x = stored('X', at(MON, '17:00'), 1);
    const a2: QueuedAllocation = {
      ...stored('A2', at(MON, '18:00'), 4, { byClock: true }),
      splitRoot: 'A',
    };
    const result = reflow([a, x, a2], { kind: 'remove', id: 'X' }, reflowCtx());
    // A takes A2's 4 h from its own end, by the clock on its start day (to 24:00).
    expect(rows(result.queue)).toEqual([
      {
        id: 'A',
        change: 'joined',
        byClock: true,
        hours: 6,
        pieces: [piece(MON, '15:00', '21:00')],
      },
    ]);
    expect(result.joined.map((j) => j.id)).toEqual(['A2']);
  });

  it('AC-09: a holiday added on O’s start day keeps O by the clock where it is', () => {
    const o = stored('O', at(MON, '18:00'), 3, { byClock: true });
    const after = calendar({ holidays: new Set([MON]) });
    const result = reflow(
      [o],
      { kind: 'recalculate', before: calendar(), floor: MON },
      reflowCtx({ calendar: after }),
    );
    expect(rows(result.queue)).toEqual([
      {
        id: 'O',
        change: 'unchanged',
        byClock: true,
        hours: 3,
        pieces: [piece(MON, '18:00', '21:00')],
      },
    ]);
  });

  it('AC-09: leave booked on O’s start day moves O to the next working time, still by the clock', () => {
    const o = stored('O', at(MON, '18:00'), 3, { byClock: true });
    const after = calendar({ leaveDays: new Set([MON]) });
    const result = reflow(
      [o],
      { kind: 'recalculate', before: calendar(), floor: MON },
      reflowCtx({ calendar: after }),
    );
    expect(rows(result.queue)).toEqual([
      {
        id: 'O',
        change: 'reflowed',
        byClock: true,
        hours: 3,
        pieces: [piece(TUE, '09:00', '12:00')],
      },
    ]);
  });

  it('AC-09: an event reflows from today on; a by-clock block before the floor never changes', () => {
    const o = stored('O', at(MON, '18:00'), 3, { byClock: true });
    const b = stored('B', at(TUE, '09:00'), 2);
    const after = calendar({ leaveDays: new Set([MON, TUE]) });
    const result = reflow(
      [o, b],
      { kind: 'recalculate', before: calendar(), floor: TUE },
      reflowCtx({ calendar: after, today: TUE }),
    );
    expect(rows(result.queue)).toEqual([
      {
        id: 'O',
        change: 'unchanged',
        byClock: true,
        hours: 3,
        pieces: [piece(MON, '18:00', '21:00')],
      },
      {
        id: 'B',
        change: 'reflowed',
        byClock: false,
        hours: 2,
        pieces: [piece(WED, '09:00', '11:00')],
      },
    ]);
  });

  it('AC-09: one started on leave before the floor is laid out over the window from the floor', () => {
    // Booked by the clock on Mon, a leave day: laid out like ordinary work, Tue 09:00–12:00.
    const leaveMon = calendar({ leaveDays: new Set([MON]) });
    const o = stored('O', at(MON, '20:00'), 3, { byClock: true, cal: leaveMon });
    expect(o.pieces).toEqual([piece(TUE, '09:00', '12:00')]);
    const after = calendar({ leaveDays: new Set([MON]), holidays: new Set([TUE]) });
    const result = reflow(
      [o],
      { kind: 'recalculate', before: leaveMon, floor: TUE },
      reflowCtx({ calendar: after, today: TUE }),
    );
    expect(rows(result.queue)).toEqual([
      {
        id: 'O',
        change: 'reflowed',
        byClock: true,
        hours: 3,
        pieces: [piece(WED, '09:00', '12:00')],
      },
    ]);
  });

  it('closed projects stay obstacles: a by-clock layout goes on after a fixed block', () => {
    const fixed = stored('F', at(SAT, '12:00'), 1, {
      byClock: true,
      projectCloseDate: '2026-11-01',
    });
    const o: QueuedAllocation = {
      ...stored('O', at(SAT, '10:00'), 4, { byClock: true }),
      pieces: [],
    };
    const result = reflow([fixed], { kind: 'insert', allocation: o }, reflowCtx());
    expect(rows(result.queue)).toEqual([
      {
        id: 'O',
        change: 'inserted',
        byClock: true,
        hours: 2,
        pieces: [piece(SAT, '10:00', '12:00')],
      },
      {
        id: 'F',
        change: 'unchanged',
        byClock: true,
        hours: 1,
        pieces: [piece(SAT, '12:00', '13:00')],
      },
      {
        id: 'new-1',
        change: 'createdBySplit',
        byClock: true,
        hours: 2,
        pieces: [piece(SAT, '13:00', '15:00')],
      },
    ]);
  });

  it('AC-13: a by-clock allocation past the employment end is laid out and flagged', () => {
    const cal = calendar({ terms: { ...fullTime, employmentEnd: FRI } });
    const o: QueuedAllocation = {
      ...stored('O', at(SAT, '10:00'), 4, { byClock: true }),
      pieces: [],
    };
    const result = reflow([], { kind: 'insert', allocation: o }, reflowCtx({ calendar: cal }));
    expect(result.queue[0]?.pieces).toEqual([
      { ...piece(SAT, '10:00', '14:00'), pastEmploymentEnd: true, pastProjectClose: false },
    ]);
    expect(result.queue[0]?.overflow).toEqual({ pastEmploymentEnd: true, pastProjectClose: false });
  });

  it('relayout: switching to the clock lays it out again and pulls the chain behind it', () => {
    // Booked at Mon 18:00 as ordinary work: Tue 09–14. By the clock it runs Mon 18–23.
    const x: QueuedAllocation = { ...stored('X', at(MON, '18:00'), 5), byClock: true };
    const b = stored('B', at(TUE, '14:00'), 2);
    const result = reflow([x, b], { kind: 'relayout', id: 'X' }, reflowCtx());
    expect(rows(result.queue)).toEqual([
      {
        id: 'X',
        change: 'edited',
        byClock: true,
        hours: 5,
        pieces: [piece(MON, '18:00', '23:00')],
      },
      {
        id: 'B',
        change: 'shifted',
        byClock: false,
        hours: 2,
        pieces: [piece(TUE, '09:00', '11:00')],
      },
    ]);
  });

  it('relayout: switching back to ordinary pushes the chain', () => {
    // By the clock Mon 18–21; ordinary it goes to Tuesday's window and pushes B.
    const x: QueuedAllocation = {
      ...stored('X', at(MON, '18:00'), 3, { byClock: true }),
      byClock: false,
    };
    const b = stored('B', at(TUE, '09:00'), 2);
    const result = reflow([x, b], { kind: 'relayout', id: 'X' }, reflowCtx());
    expect(rows(result.queue)).toEqual([
      {
        id: 'X',
        change: 'edited',
        byClock: false,
        hours: 3,
        pieces: [piece(TUE, '09:00', '12:00')],
      },
      {
        id: 'B',
        change: 'shifted',
        byClock: false,
        hours: 2,
        pieces: [piece(TUE, '12:00', '14:00')],
      },
    ]);
  });
});

// ─── The aggregate ──────────────────────────────────────────────────────────────────────────

const uuid = (n: number) => `01933b8e-0000-7000-8000-${String(n).padStart(12, '0')}`;
const employeeId = EmployeeId.make(uuid(301));
const project = ProjectId.make(uuid(501));

const workAllocation = (n: number, start: Instant, hours: number, byClock = false) =>
  new WorkAllocation({
    id: AllocationId.make(uuid(n)),
    employeeId,
    projectId: project,
    version: 1,
    startsOn: start.date,
    startsAtMinute: start.minute,
    estimateMinutes: hours * H,
    title: null,
    pieces: plain(layoutPastLimits(start, hours * H, calendar(), null, byClock).pieces),
    byClock,
  });

const queueCtx = (overrides: Partial<QueueContext> = {}): QueueContext => {
  let n = 900;
  return {
    today: MON,
    employeeId,
    calendar: calendar(),
    projectCloseDates: new Map(),
    newId: () => AllocationId.make(uuid(++n)),
    ...overrides,
  };
};

const ok = <A, E>(result: Either.Either<A, E>): A => {
  if (Either.isLeft(result))
    throw new Error(`expected a right, got ${JSON.stringify(result.left)}`);
  return result.right;
};

const changes = (update: QueueUpdate) =>
  update.writes.map((w) => [w.after?.id ?? w.before?.id, w.history.changeKind]);

describe('overtime — the aggregate (D-01, D-07, AC-04, history)', () => {
  const create = (start: Instant, hours: number, byClock: boolean, cal = calendar()) =>
    createWorkAllocation(
      [],
      {
        projectId: project,
        isLeaveProject: false,
        startsOn: start.date,
        startsAtMinute: start.minute,
        estimateMinutes: hours * H,
        title: null,
        byClock,
      },
      queueCtx({ calendar: cal }),
    );

  it('AC-03: books Sat 10:00 + 4 h by the clock, keeps the mode and records it in history', () => {
    const update = ok(create(at(SAT, '10:00'), 4, true));
    expect(update.allocation?.byClock).toBe(true);
    expect(update.allocation?.pieces).toEqual([piece(SAT, '10:00', '14:00')]);
    expect(update.writes[0]?.history.after).toMatchObject({ kind: 'work', byClock: true });
  });

  it('ordinary work keeps its terms in history without a mode', () => {
    const update = ok(create(at(MON, '09:00'), 2, false));
    expect(update.allocation?.byClock).toBe(false);
    expect(update.writes[0]?.history.after).not.toHaveProperty('byClock');
  });

  const piecesOf = (update: QueueUpdate) =>
    update.writes.map((w) => (w.after?.kind === 'work' ? plain(w.after.pieces) : []));

  it('AC-04 (D-07, D-09): Mon 22:00 + 3 h by the clock runs to 24:00 and on from Tue 00:00, one allocation', () => {
    const update = ok(create(at(MON, '22:00'), 3, true));
    expect(piecesOf(update)).toEqual([
      [piece(MON, '22:00', '24:00'), piece(TUE, '00:00', '01:00')],
    ]);
    expect(changes(update).map(([, kind]) => kind)).toEqual(['created']);
    // D-09 example: Mon 09:00 + 20 h → Mon 09–24 + Tue 00–05, one booking (planner-tracker D-01).
    expect(piecesOf(ok(create(at(MON, '09:00'), 20, true)))).toEqual([
      [piece(MON, '09:00', '24:00'), piece(TUE, '00:00', '05:00')],
    ]);
    // The same as ordinary work is laid out over the windows.
    expect(ok(create(at(MON, '22:00'), 3, false)).allocation?.pieces).toEqual([
      piece(TUE, '09:00', '12:00'),
    ]);
  });

  it('AC-03: on a leave day the save lays it out from the next working time', () => {
    const update = ok(create(at(MON, '22:00'), 3, true, calendar({ leaveDays: new Set([MON]) })));
    expect(update.allocation?.pieces).toEqual([piece(TUE, '09:00', '12:00')]);
    expect(update.allocation?.byClock).toBe(true);
  });

  it('AC-05: A grows by 1 h → A changed, O and B shifted, O by the clock Tue 10:00–13:00', () => {
    const a = workAllocation(1, at(MON, '09:00'), 9);
    const o = workAllocation(2, at(MON, '18:00'), 3, true);
    const b = workAllocation(3, at(MON, '21:00'), 4);
    const update = ok(
      changeWorkAllocation([a, o, b], a.id, 1, { estimateMinutes: 10 * H }, queueCtx()),
    );
    // A's hour on Tuesday stays on A (planner-tracker D-01).
    expect(changes(update)).toEqual([
      [a.id, 'changed'],
      [o.id, 'shifted'],
      [b.id, 'shifted'],
    ]);
    const after = update.writes.find((w) => w.allocationId === o.id)?.after;
    expect(after).toMatchObject({ byClock: true, startsOn: TUE, startsAtMinute: minute('10:00') });
    expect(after?.kind === 'work' ? after.pieces : []).toEqual([piece(TUE, '10:00', '13:00')]);
  });

  it('a title change keeps a by-clock allocation the queue pushed past 24:00 in place', () => {
    // Pushed by the queue to Tue 23:00 (D-02), it keeps its place while only its title changes.
    const o = workAllocation(2, at(TUE, '23:00'), 3, true);
    expect(o.pieces).toEqual([piece(TUE, '23:00', '24:00'), piece(WED, '00:00', '02:00')]);
    const update = ok(changeWorkAllocation([o], o.id, 1, { title: 'Release' }, queueCtx()));
    expect(changes(update)).toEqual([[o.id, 'changed']]);
  });

  it('AC-11 (D-07, D-09): a resize past 24:00 goes on from Tue 00:00, one allocation', () => {
    const o = workAllocation(2, at(MON, '18:00'), 3, true);
    const update = ok(changeWorkAllocation([o], o.id, 1, { estimateMinutes: 7 * H }, queueCtx()));
    expect(update.allocation).toMatchObject({ estimateMinutes: 7 * H });
    expect(piecesOf(update)).toEqual([
      [piece(MON, '18:00', '24:00'), piece(TUE, '00:00', '01:00')],
    ]);
  });

  it('switching the mode relays it out from its start and records the mode in history', () => {
    // Booked at Mon 18:00 as ordinary work (Tue 09–14); by the clock Mon 18–23.
    const x = workAllocation(1, at(MON, '18:00'), 5);
    const b = workAllocation(2, at(TUE, '14:00'), 2);
    const update = ok(changeWorkAllocation([x, b], x.id, 1, { byClock: true }, queueCtx()));
    expect(update.allocation).toMatchObject({ byClock: true, version: 2 });
    expect(update.allocation?.pieces).toEqual([piece(MON, '18:00', '23:00')]);
    const own = update.writes[0]?.history;
    expect(own?.before).not.toHaveProperty('byClock');
    expect(own?.after).toMatchObject({ byClock: true });
    expect(changes(update)).toEqual([
      [x.id, 'changed'],
      [b.id, 'shifted'],
    ]);
  });

  it('switching to the clock where it runs past 24:00 goes on from Tue 00:00 (D-09)', () => {
    const x = workAllocation(1, at(MON, '22:00'), 3);
    const update = ok(changeWorkAllocation([x], x.id, 1, { byClock: true }, queueCtx()));
    // Tuesday's hour stays on X (planner-tracker D-01).
    expect(piecesOf(update)).toEqual([
      [piece(MON, '22:00', '24:00'), piece(TUE, '00:00', '01:00')],
    ]);
  });

  it('switching to the clock lays out from where the layout starts, and stores that start', () => {
    // X was booked at Mon 20:00 as ordinary work (Tue 09:00–13:00); O came later by the clock,
    // Mon 18:00–21:00. Switched to the clock, X is laid out from O's end, Mon 21:00: 3 h to 24:00,
    // the last hour from Tue 00:00 (D-09).
    const x = workAllocation(1, at(MON, '20:00'), 4);
    const o = workAllocation(2, at(MON, '18:00'), 3, true);
    expect(x.pieces).toEqual([piece(TUE, '09:00', '13:00')]);
    const update = ok(changeWorkAllocation([o, x], x.id, 1, { byClock: true }, queueCtx()));
    expect(update.allocation).toMatchObject({ startsOn: MON, startsAtMinute: minute('21:00') });
    expect(update.allocation?.pieces).toEqual([
      piece(MON, '21:00', '24:00'),
      piece(TUE, '00:00', '01:00'),
    ]);
    // One booking (planner-tracker D-01): nothing is created for the hour past midnight.
    expect(update.writes.some((w) => w.before === null)).toBe(false);
  });

  it('a by-clock booking that skips a fixed block goes on past 24:00 from Tue 00:00', () => {
    // F: a closed project's block Mon 20:00–22:00. O Mon 18:00 + 5 h laid out around F runs
    // 18–20, 22–24 and its last hour from Tue 00:00 (D-09).
    const closed = ProjectId.make(uuid(502));
    const f = new WorkAllocation({
      ...workAllocation(3, at(MON, '20:00'), 2, true),
      projectId: closed,
    });
    const ctx = () => queueCtx({ projectCloseDates: new Map([[closed, '2026-11-01']]) });
    const create = (hours: number) =>
      createWorkAllocation(
        [f],
        {
          projectId: project,
          isLeaveProject: false,
          startsOn: MON,
          startsAtMinute: minute('18:00'),
          estimateMinutes: hours * H,
          title: null,
          byClock: true,
        },
        ctx(),
      );
    const update = ok(create(5));
    const pieces = update.writes
      .flatMap((w) => (w.after?.kind === 'work' && w.after.id !== f.id ? w.after.pieces : []))
      .map((p) => [p.date, p.startsAtMinute, p.endsAtMinute]);
    expect(pieces).toEqual([
      [MON, minute('18:00'), minute('20:00')],
      [MON, minute('22:00'), minute('24:00')],
      [TUE, minute('00:00'), minute('01:00')],
    ]);
  });
});

// ─── Gestures ───────────────────────────────────────────────────────────────────────────────

describe('overtime — gestures keep the mode (AC-11)', () => {
  const window = { from: MON, to: SUN };

  it('moving a by-clock bar lists evening and weekend starts with the clock layout', () => {
    const o = workAllocation(2, at(MON, '18:00'), 3, true);
    const steps = workGestureOutcomes({
      queue: [o],
      allocation: o,
      kind: 'move',
      scale: 'day',
      window,
      ctx: queueCtx(),
    });
    const bySpan = (date: string, hhmm: string) =>
      steps.find((s) => s.start.date === date && s.start.minute === minute(hhmm));
    expect(bySpan(TUE, '19:00')).toMatchObject({
      end: at(TUE, '22:00'),
      estimateMinutes: 3 * H,
      refusal: null,
    });
    expect(bySpan(SAT, '10:00')).toMatchObject({ end: at(SAT, '13:00') });
    // A start inside the window runs by the clock too.
    expect(bySpan(MON, '17:00')).toMatchObject({ steps: -1, end: at(MON, '20:00') });
    // No midnight limit (D-07): a late start runs on from 00:00 of the next day (D-09).
    expect(bySpan(TUE, '22:00')).toMatchObject({ end: at(WED, '01:00'), refusal: null });
  });

  it('numbers by-clock move steps through every hour of the day, past 21:00 too', () => {
    const o = workAllocation(2, at(MON, '18:00'), 3, true);
    const steps = workGestureOutcomes({
      queue: [o],
      allocation: o,
      kind: 'move',
      scale: 'day',
      window,
      ctx: queueCtx(),
    });
    const numbers = steps.map((s) => s.steps);
    const earlier = numbers.filter((n) => n < 0);
    const later = numbers.filter((n) => n > 0);
    expect(earlier).toEqual(earlier.map((_, i) => i - earlier.length));
    expect(later).toEqual(later.map((_, i) => i + 1));
    // From Mon 21:00 (+3) the next steps are 22:00, 23:00 and Tue 00:00 (D-07).
    const step = (n: number) => steps.find((s) => s.steps === n)?.start;
    expect(step(3)).toEqual(at(MON, '21:00'));
    expect(step(4)).toEqual(at(MON, '22:00'));
    expect(step(6)).toEqual(at(TUE, '00:00'));
  });

  it('resizing a by-clock bar steps its end by the clock, past 24:00 too (D-09)', () => {
    const o = workAllocation(2, at(MON, '18:00'), 3, true);
    const steps = workGestureOutcomes({
      queue: [o],
      allocation: o,
      kind: 'end',
      scale: 'day',
      window,
      ctx: queueCtx(),
    });
    expect(steps.slice(0, 6).map((s) => [s.steps, s.estimateMinutes, s.end])).toEqual([
      [-2, 1 * H, at(MON, '19:00')],
      [-1, 2 * H, at(MON, '20:00')],
      [1, 4 * H, at(MON, '22:00')],
      [2, 5 * H, at(MON, '23:00')],
      [3, 6 * H, at(MON, '24:00')],
      [4, 7 * H, at(TUE, '01:00')],
    ]);
  });

  it('an ordinary bar moved outside the window turns by the clock (planner-tracker D-07, D-12, AC-15)', () => {
    const a = workAllocation(1, at(MON, '10:00'), 3);
    const steps = workGestureOutcomes({
      queue: [a],
      allocation: a,
      kind: 'move',
      scale: 'day',
      window,
      ctx: queueCtx(),
    });
    // The place decides (D-12): ordinary only when the whole 3 h lies inside 09:00–18:00.
    const inside = (s: { start: Instant; end: Instant }) =>
      s.start.date !== SAT &&
      s.start.date !== SUN &&
      s.end.date === s.start.date &&
      s.start.minute >= minute('09:00') &&
      s.end.minute <= minute('18:00');
    for (const s of steps) expect(s.byClock).toBe(!inside(s));
    // Mon 16:00 starts inside the window but ends past it: by the clock, 16:00–19:00.
    const late = steps.find((s) => s.start.date === MON && s.start.minute === minute('16:00'));
    expect(late).toMatchObject({ byClock: true, end: at(MON, '19:00') });
    // Mon 20:00: starts where it was dropped, by the clock, 20:00–23:00.
    const evening = steps.find((s) => s.start.date === MON && s.start.minute === minute('20:00'));
    expect(evening).toMatchObject({ byClock: true, end: at(MON, '23:00') });
    expect(steps.some((s) => s.start.date === SAT && s.byClock)).toBe(true);
  });

  it('the weeks board step keeps ordinary work ordinary (planner-tracker D-07)', () => {
    const a = workAllocation(1, at(MON, '10:00'), 3);
    const steps = workGestureOutcomes({
      queue: [a],
      allocation: a,
      kind: 'move',
      scale: 'week',
      window,
      ctx: queueCtx(),
    });
    expect(steps.length).toBeGreaterThan(0);
    expect(steps.every((s) => !s.byClock)).toBe(true);
  });
});
