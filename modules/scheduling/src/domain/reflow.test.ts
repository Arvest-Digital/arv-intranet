import { FastCheck } from 'effect';
import { describe, expect, it } from 'vitest';
import { addDays, type EmploymentTerms, type IsoDate } from './capacity';
import { type DayPiece, type Instant, layoutPastLimits } from './layout';
import {
  type QueuedAllocation,
  type ReflowContext,
  type ReflowedAllocation,
  type ReflowOperation,
  reflow,
} from './reflow';
import {
  isOpenByClock,
  type WorkCalendar,
  withoutEmploymentEnd,
  workingSlotOn,
} from './work-calendar';

const MON = '2026-11-16';
const TUE = '2026-11-17';
const WED = '2026-11-18';
const THU = '2026-11-19';
const FRI = '2026-11-20';
const NEXT_MON = '2026-11-23';
const NEXT_TUE = '2026-11-24';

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
const hours = (h: number): number => Math.round(h * 60);

const fullTime: EmploymentTerms = {
  contractMinutes: 40 * 60,
  workingDays: [1, 2, 3, 4, 5],
  employmentStart: '2020-01-01',
  employmentEnd: null,
};

const calendar = (overrides: Partial<WorkCalendar> = {}): WorkCalendar => ({
  terms: fullTime,
  holidays: new Set(),
  leaveDays: new Set(),
  workingDayStartMinute: 540,
  // No reserve: these cases pin the mechanics on a window of exactly the capacity (09:00–17:00);
  // the reserve-hour window (working-day-lunch ADR-0001) is covered in work-calendar and layout.
  reserveMinutes: 0,
  ...overrides,
});

/** A stored allocation laid out from `start` over `cal`, as a save would have stored it. */
const stored = (
  id: string,
  start: Instant,
  estimateHours: number,
  options: { cal?: WorkCalendar; projectCloseDate?: IsoDate | null; projectId?: string } = {},
): QueuedAllocation => ({
  id,
  projectId: options.projectId ?? `p-${id}`,
  title: `title ${id}`,
  start,
  estimateMinutes: hours(estimateHours),
  pieces: layoutPastLimits(start, hours(estimateHours), options.cal ?? calendar()).pieces.map(
    (p) => ({ date: p.date, startsAtMinute: p.startsAtMinute, endsAtMinute: p.endsAtMinute }),
  ),
  projectCloseDate: options.projectCloseDate ?? null,
});

const context = (overrides: Partial<Omit<ReflowContext, 'newId'>> = {}): ReflowContext => {
  let n = 0;
  return {
    calendar: calendar(),
    today: MON,
    newId: () => {
      n += 1;
      return `new-${n}`;
    },
    ...overrides,
  };
};

const plain = (pieces: ReadonlyArray<DayPiece>): DayPiece[] =>
  pieces.map((p) => ({
    date: p.date,
    startsAtMinute: p.startsAtMinute,
    endsAtMinute: p.endsAtMinute,
  }));

/** The queue as `id: change, estimate h, pieces` rows: compact and readable in a diff. */
const summary = (queue: ReadonlyArray<ReflowedAllocation>) =>
  queue.map((a) => ({
    id: a.id,
    change: a.change,
    estimate: a.estimateMinutes / 60,
    pieces: plain(a.pieces),
  }));

const byId = (queue: ReadonlyArray<ReflowedAllocation>, id: string): ReflowedAllocation => {
  const found = queue.find((a) => a.id === id);
  if (found === undefined) throw new Error(`no ${id} in the queue`);
  return found;
};

describe('reflow — insert (AC-03 split, AC-04 push)', () => {
  it('AC-03: X inserted inside A splits it into A1 → X → A2, keeping project, title and estimate', () => {
    const a = stored('A', at(MON, '09:00'), 20);
    const x = stored('X', at(TUE, '09:00'), 8);
    const result = reflow([a], { kind: 'insert', allocation: x }, context());
    expect(summary(result.queue)).toEqual([
      { id: 'A', change: 'split', estimate: 8, pieces: [piece(MON, '09:00', '17:00')] },
      { id: 'X', change: 'inserted', estimate: 8, pieces: [piece(TUE, '09:00', '17:00')] },
      {
        id: 'new-1',
        change: 'createdBySplit',
        estimate: 12,
        pieces: [piece(WED, '09:00', '17:00'), piece(THU, '09:00', '13:00')],
      },
    ]);
    const a2 = byId(result.queue, 'new-1');
    expect(a2.splitOf).toBe('A');
    expect(a2.projectId).toBe(a.projectId);
    expect(a2.title).toBe(a.title);
    expect(a2.start).toEqual(at(WED, '09:00'));
  });

  it('splits at a start in non-working time inside A (Mon 20:00 inside Mon–Wed)', () => {
    const a = stored('A', at(MON, '09:00'), 20);
    const x = stored('X', at(MON, '20:00'), 4);
    const result = reflow([a], { kind: 'insert', allocation: x }, context());
    expect(summary(result.queue)).toEqual([
      { id: 'A', change: 'split', estimate: 8, pieces: [piece(MON, '09:00', '17:00')] },
      { id: 'X', change: 'inserted', estimate: 4, pieces: [piece(TUE, '09:00', '13:00')] },
      {
        id: 'new-1',
        change: 'createdBySplit',
        estimate: 12,
        pieces: [piece(TUE, '13:00', '17:00'), piece(WED, '09:00', '17:00')],
      },
    ]);
    expect(byId(result.queue, 'X').start).toEqual(at(MON, '20:00'));
  });

  it('AC-03 + AC-04: the chain behind A2 is pushed, the gap absorbs, after the gap stays', () => {
    const a = stored('A', at(MON, '09:00'), 8);
    const b = stored('B', at(TUE, '09:00'), 4);
    // 4 h gap Tue 13–17, then C
    const c = stored('C', at(WED, '09:00'), 8);
    const x = stored('X', at(MON, '13:00'), 2);
    const result = reflow([a, b, c], { kind: 'insert', allocation: x }, context());
    expect(summary(result.queue)).toEqual([
      { id: 'A', change: 'split', estimate: 4, pieces: [piece(MON, '09:00', '13:00')] },
      { id: 'X', change: 'inserted', estimate: 2, pieces: [piece(MON, '13:00', '15:00')] },
      {
        id: 'new-1',
        change: 'createdBySplit',
        estimate: 4,
        pieces: [piece(MON, '15:00', '17:00'), piece(TUE, '09:00', '11:00')],
      },
      { id: 'B', change: 'shifted', estimate: 4, pieces: [piece(TUE, '11:00', '15:00')] },
      { id: 'C', change: 'unchanged', estimate: 8, pieces: [piece(WED, '09:00', '17:00')] },
    ]);
  });

  it('inserting at the exact start of A puts X before A and pushes A (no split)', () => {
    const a = stored('A', at(MON, '09:00'), 8);
    const x = stored('X', at(MON, '09:00'), 4);
    const result = reflow([a], { kind: 'insert', allocation: x }, context());
    expect(summary(result.queue)).toEqual([
      { id: 'X', change: 'inserted', estimate: 4, pieces: [piece(MON, '09:00', '13:00')] },
      {
        id: 'A',
        change: 'shifted',
        estimate: 8,
        pieces: [piece(MON, '13:00', '17:00'), piece(TUE, '09:00', '13:00')],
      },
    ]);
  });

  it('inserting into free time touches nothing else', () => {
    const a = stored('A', at(MON, '09:00'), 4);
    const x = stored('X', at(TUE, '09:00'), 4);
    const result = reflow([a], { kind: 'insert', allocation: x }, context());
    expect(summary(result.queue).map((r) => [r.id, r.change])).toEqual([
      ['A', 'unchanged'],
      ['X', 'inserted'],
    ]);
  });
});

describe('reflow — resizeEnd (AC-10, AC-04, AC-05)', () => {
  const a = stored('A', at(MON, '09:00'), 8);
  const b = stored('B', at(TUE, '09:00'), 4);
  const c = stored('C', at(WED, '09:00'), 8); // 4 h gap before C
  const queue = [a, b, c];

  it('AC-10 + AC-04: growing A by 2 h pushes the contiguous B, the 4 h gap absorbs it, C stays', () => {
    const result = reflow(
      queue,
      { kind: 'resizeEnd', id: 'A', estimateMinutes: hours(10) },
      context(),
    );
    expect(summary(result.queue)).toEqual([
      {
        id: 'A',
        change: 'edited',
        estimate: 10,
        pieces: [piece(MON, '09:00', '17:00'), piece(TUE, '09:00', '11:00')],
      },
      { id: 'B', change: 'shifted', estimate: 4, pieces: [piece(TUE, '11:00', '15:00')] },
      { id: 'C', change: 'unchanged', estimate: 8, pieces: [piece(WED, '09:00', '17:00')] },
    ]);
  });

  it('AC-04: growth bigger than the gap pushes past it too', () => {
    const result = reflow(
      queue,
      { kind: 'resizeEnd', id: 'A', estimateMinutes: hours(14) },
      context(),
    );
    expect(summary(result.queue).slice(1)).toEqual([
      {
        id: 'B',
        change: 'shifted',
        estimate: 4,
        pieces: [piece(TUE, '15:00', '17:00'), piece(WED, '09:00', '11:00')],
      },
      {
        id: 'C',
        change: 'shifted',
        estimate: 8,
        pieces: [piece(WED, '11:00', '17:00'), piece(THU, '09:00', '11:00')],
      },
    ]);
  });

  it('AC-05: shrinking A pulls the contiguous B back; C after the gap stays', () => {
    const a1 = stored('A', at(MON, '09:00'), 4);
    const b1 = stored('B', at(MON, '13:00'), 2);
    const c1 = stored('C', at(MON, '16:00'), 1); // 1 h gap before C
    const result = reflow(
      [a1, b1, c1],
      { kind: 'resizeEnd', id: 'A', estimateMinutes: hours(2) },
      context(),
    );
    expect(summary(result.queue)).toEqual([
      { id: 'A', change: 'edited', estimate: 2, pieces: [piece(MON, '09:00', '11:00')] },
      { id: 'B', change: 'shifted', estimate: 2, pieces: [piece(MON, '11:00', '13:00')] },
      { id: 'C', change: 'unchanged', estimate: 1, pieces: [piece(MON, '16:00', '17:00')] },
    ]);
  });

  it('a follower is pulled across the night (planner-tracker D-05, AC-11); C, anchored after a gap, stays', () => {
    // B (stored before anchors) touches A's end across the night: it follows A.
    const result = reflow(
      queue,
      { kind: 'resizeEnd', id: 'A', estimateMinutes: hours(6) },
      context(),
    );
    expect(summary(result.queue)).toEqual([
      { id: 'A', change: 'edited', estimate: 6, pieces: [piece(MON, '09:00', '15:00')] },
      {
        id: 'B',
        change: 'shifted',
        estimate: 4,
        pieces: [piece(MON, '15:00', '17:00'), piece(TUE, '09:00', '11:00')],
      },
      { id: 'C', change: 'unchanged', estimate: 8, pieces: [piece(WED, '09:00', '17:00')] },
    ]);
  });

  it('keeps the stored pieces of A before its old end when it grows (no relayout of the start)', () => {
    // A stored under an older, shorter day: its Mon piece must survive the resize as stored.
    const oldA: QueuedAllocation = {
      ...a,
      pieces: [piece(MON, '09:00', '16:00'), piece(TUE, '09:00', '10:00')],
    };
    const result = reflow(
      [oldA],
      { kind: 'resizeEnd', id: 'A', estimateMinutes: hours(10) },
      context(),
    );
    expect(plain(byId(result.queue, 'A').pieces)).toEqual([
      piece(MON, '09:00', '16:00'),
      piece(TUE, '09:00', '12:00'),
    ]);
  });
});

describe('reflow — remove (AC-05)', () => {
  it('pulls the contiguous chain back to where the removed one started; after a gap stays', () => {
    const a = stored('A', at(MON, '09:00'), 2);
    // 1 h gap Mon 11–12 the planner left on purpose
    const x = stored('X', at(MON, '12:00'), 2);
    const b = stored('B', at(MON, '14:00'), 2); // contiguous with X
    const c = stored('C', at(MON, '16:30'), 0.5); // 30 min gap before C
    const result = reflow([a, x, b, c], { kind: 'remove', id: 'X' }, context());
    expect(summary(result.queue)).toEqual([
      { id: 'A', change: 'unchanged', estimate: 2, pieces: [piece(MON, '09:00', '11:00')] },
      { id: 'B', change: 'shifted', estimate: 2, pieces: [piece(MON, '12:00', '14:00')] },
      { id: 'C', change: 'unchanged', estimate: 0.5, pieces: [piece(MON, '16:30', '17:00')] },
    ]);
    expect(result.removed).toEqual([{ id: 'X', touchesPast: false }]);
  });

  it('a follower takes the removed one’s place across the night (planner-tracker D-05)', () => {
    const x = stored('X', at(MON, '13:00'), 4);
    const b = stored('B', at(TUE, '09:00'), 4); // contiguous with X across the night: follows it
    const result = reflow([x, b], { kind: 'remove', id: 'X' }, context());
    expect(summary(result.queue)).toEqual([
      { id: 'B', change: 'shifted', estimate: 4, pieces: [piece(MON, '13:00', '17:00')] },
    ]);
  });

  it('an event pulls across a weekend, a holiday and leave, which are no gap', () => {
    // Before: Mon a holiday, Tue leave. The holiday goes: B, contiguous with X across the weekend,
    // the holiday and the leave, follows X's end.
    const before = calendar({ holidays: new Set([NEXT_MON]), leaveDays: new Set([NEXT_TUE]) });
    const after = calendar({ leaveDays: new Set([NEXT_TUE]) });
    const x = stored('X', at(FRI, '09:00'), 8, { cal: before });
    const b = stored('B', at(addDays(NEXT_TUE, 1), '09:00'), 4, { cal: before });
    const result = reflow(
      [x, b],
      { kind: 'recalculate', before, floor: MON },
      context({ calendar: after }),
    );
    expect(plain(byId(result.queue, 'B').pieces)).toEqual([piece(NEXT_MON, '09:00', '13:00')]);
    // A manual remove of X: B followed X, so it takes X's place (planner-tracker D-05).
    const removed = reflow([x, b], { kind: 'remove', id: 'X' }, context({ calendar: before }));
    expect(byId(removed.queue, 'B').change).toBe('shifted');
    expect(plain(byId(removed.queue, 'B').pieces)).toEqual([piece(FRI, '09:00', '13:00')]);
  });

  it('D-21: removes the other parts of a split too, the chain closing up behind each', () => {
    const a1 = stored('A1', at(MON, '09:00'), 4);
    const x = stored('X', at(MON, '13:00'), 4);
    const a2 = stored('A2', at(TUE, '09:00'), 4);
    const b = stored('B', at(TUE, '13:00'), 4);
    const c = stored('C', at(THU, '09:00'), 4); // after a gap: stays
    const result = reflow([a1, x, a2, b, c], { kind: 'remove', id: 'A2', also: ['A1'] }, context());
    // The followers close up across the night (planner-tracker D-05): X takes A1's place, B
    // follows X. C, anchored after a gap, stays.
    expect(summary(result.queue)).toEqual([
      { id: 'X', change: 'shifted', estimate: 4, pieces: [piece(MON, '09:00', '13:00')] },
      { id: 'B', change: 'shifted', estimate: 4, pieces: [piece(MON, '13:00', '17:00')] },
      { id: 'C', change: 'unchanged', estimate: 4, pieces: [piece(THU, '09:00', '13:00')] },
    ]);
    // In time order, each judged by where it was stored.
    expect(result.removed).toEqual([
      { id: 'A1', touchesPast: false },
      { id: 'A2', touchesPast: false },
    ]);
    expect(() => reflow([a1, x], { kind: 'remove', id: 'A1', also: ['nope'] }, context())).toThrow(
      RangeError,
    );
  });
});

describe('reflow — move (planner-tracker D-04, D-05: followers close up, anchored work is pushed)', () => {
  const a = stored('A', at(MON, '09:00'), 8);
  const x = stored('X', at(TUE, '09:00'), 8);
  const b = stored('B', at(WED, '09:00'), 8);
  // B put at its start on purpose: anchored, not following X.
  const anchoredB: QueuedAllocation = { ...b, anchor: b.start, follows: false };

  it('moving X 4 h later leaves the hours before it free and pushes the anchored B behind', () => {
    const result = reflow(
      [a, x, anchoredB],
      { kind: 'move', id: 'X', start: at(TUE, '13:00') },
      context(),
    );
    expect(summary(result.queue)).toEqual([
      { id: 'A', change: 'unchanged', estimate: 8, pieces: [piece(MON, '09:00', '17:00')] },
      {
        id: 'X',
        change: 'edited',
        estimate: 8,
        pieces: [piece(TUE, '13:00', '17:00'), piece(WED, '09:00', '13:00')],
      },
      {
        id: 'B',
        change: 'shifted',
        estimate: 8,
        pieces: [piece(WED, '13:00', '17:00'), piece(THU, '09:00', '13:00')],
      },
    ]);
  });

  it('moving X 4 h later: B, which followed X, closes up behind A and X lands inside it (D-05)', () => {
    const result = reflow([a, x, b], { kind: 'move', id: 'X', start: at(TUE, '13:00') }, context());
    expect(summary(result.queue)).toEqual([
      { id: 'A', change: 'unchanged', estimate: 8, pieces: [piece(MON, '09:00', '17:00')] },
      { id: 'B', change: 'split', estimate: 4, pieces: [piece(TUE, '09:00', '13:00')] },
      {
        id: 'X',
        change: 'edited',
        estimate: 8,
        pieces: [piece(TUE, '13:00', '17:00'), piece(WED, '09:00', '13:00')],
      },
      {
        id: 'new-1',
        change: 'createdBySplit',
        estimate: 4,
        pieces: [piece(WED, '13:00', '17:00')],
      },
    ]);
  });

  it('moving X into A splits A around it; B, following, ends where it was stored (unchanged)', () => {
    const result = reflow([a, x, b], { kind: 'move', id: 'X', start: at(MON, '13:00') }, context());
    expect(summary(result.queue)).toEqual([
      { id: 'A', change: 'split', estimate: 4, pieces: [piece(MON, '09:00', '13:00')] },
      {
        id: 'X',
        change: 'edited',
        estimate: 8,
        pieces: [piece(MON, '13:00', '17:00'), piece(TUE, '09:00', '13:00')],
      },
      {
        id: 'new-1',
        change: 'createdBySplit',
        estimate: 4,
        pieces: [piece(TUE, '13:00', '17:00')],
      },
      { id: 'B', change: 'unchanged', estimate: 8, pieces: [piece(WED, '09:00', '17:00')] },
    ]);
  });

  it('moving X earlier into free time: B, which followed X, takes X’s place (D-05)', () => {
    const lone = stored('X', at(WED, '09:00'), 4);
    const after = stored('B', at(WED, '13:00'), 4);
    const result = reflow(
      [lone, after],
      { kind: 'move', id: 'X', start: at(TUE, '09:00') },
      context(),
    );
    expect(summary(result.queue)).toEqual([
      { id: 'X', change: 'edited', estimate: 4, pieces: [piece(TUE, '09:00', '13:00')] },
      { id: 'B', change: 'shifted', estimate: 4, pieces: [piece(WED, '09:00', '13:00')] },
    ]);
  });

  it('moving X earlier leaves an anchored B where it was', () => {
    const lone = stored('X', at(WED, '09:00'), 4);
    const after = stored('B', at(WED, '13:00'), 4);
    const result = reflow(
      [lone, { ...after, anchor: after.start, follows: false }],
      { kind: 'move', id: 'X', start: at(TUE, '09:00') },
      context(),
    );
    expect(summary(result.queue).map((r) => [r.id, r.change])).toEqual([
      ['X', 'edited'],
      ['B', 'unchanged'],
    ]);
  });
});

describe('reflow — recalculate from a floor (AC-07)', () => {
  it('a holiday added reflows only from the floor: the past part is fixed, the end moves, the chain follows', () => {
    const before = calendar();
    const after = calendar({ holidays: new Set([MON, WED]) }); // Mon is in the past
    const a = stored('A', at(MON, '09:00'), 32, { cal: before }); // Mon–Thu
    const b = stored('B', at(FRI, '09:00'), 8, { cal: before }); // contiguous
    const result = reflow(
      [a, b],
      { kind: 'recalculate', before, floor: WED },
      context({ calendar: after, today: WED }),
    );
    expect(summary(result.queue)).toEqual([
      {
        id: 'A',
        change: 'reflowed',
        estimate: 32,
        pieces: [
          piece(MON, '09:00', '17:00'),
          piece(TUE, '09:00', '17:00'),
          piece(THU, '09:00', '17:00'),
          piece(FRI, '09:00', '17:00'),
        ],
      },
      { id: 'B', change: 'reflowed', estimate: 8, pieces: [piece(NEXT_MON, '09:00', '17:00')] },
    ]);
    expect(result.touchesPast).toBe(false);
  });

  it('a holiday removed pulls a chain contiguous across it, never before the floor', () => {
    const before = calendar({ holidays: new Set([MON, THU]) });
    const after = calendar();
    const a = stored('A', at(TUE, '09:00'), 16, { cal: before }); // Tue–Wed
    const b = stored('B', at(FRI, '09:00'), 4, { cal: before }); // contiguous across Thu holiday
    const result = reflow(
      [a, b],
      { kind: 'recalculate', before, floor: WED },
      context({ calendar: after, today: WED }),
    );
    expect(summary(result.queue)).toEqual([
      {
        id: 'A',
        change: 'unchanged',
        estimate: 16,
        pieces: [piece(TUE, '09:00', '17:00'), piece(WED, '09:00', '17:00')],
      },
      { id: 'B', change: 'reflowed', estimate: 4, pieces: [piece(THU, '09:00', '13:00')] },
    ]);
  });

  it('leaves an allocation wholly before the floor untouched, even when its days changed', () => {
    const before = calendar();
    const after = calendar({ holidays: new Set([MON]) });
    const a = stored('A', at(MON, '09:00'), 8, { cal: before });
    const result = reflow(
      [a],
      { kind: 'recalculate', before, floor: WED },
      context({ calendar: after, today: WED }),
    );
    expect(result.queue[0]?.change).toBe('unchanged');
  });

  it('relays an allocation after a gap from its own start (keeps the gap)', () => {
    const before = calendar();
    const after = calendar({ holidays: new Set([THU]) });
    const a = stored('A', at(WED, '09:00'), 4, { cal: before });
    const b = stored('B', at(THU, '09:00'), 4, { cal: before }); // 4 h gap before B
    const result = reflow(
      [a, b],
      { kind: 'recalculate', before, floor: WED },
      context({ calendar: after, today: WED }),
    );
    expect(plain(byId(result.queue, 'A').pieces)).toEqual([piece(WED, '09:00', '13:00')]);
    expect(plain(byId(result.queue, 'B').pieces)).toEqual([piece(FRI, '09:00', '13:00')]);
  });
});

describe('reflow — limits (AC-08, ruling 2026-11-28 option B)', () => {
  it('pushes past the employment end over the usual week and flags the part past it, never drops it', () => {
    const cal = calendar({ terms: { ...fullTime, employmentEnd: FRI } });
    const a = stored('A', at(THU, '09:00'), 8, { cal });
    const b = stored('B', at(FRI, '09:00'), 8, { cal });
    const x = stored('X', at(THU, '09:00'), 8, { cal });
    const result = reflow([a, b], { kind: 'insert', allocation: x }, context({ calendar: cal }));
    const pushed = byId(result.queue, 'B');
    expect(pushed.estimateMinutes).toBe(hours(8));
    expect(pushed.pieces).toEqual([
      { ...piece(NEXT_MON, '09:00', '17:00'), pastEmploymentEnd: true, pastProjectClose: false },
    ]);
    expect(pushed.overflow).toEqual({ pastEmploymentEnd: true, pastProjectClose: false });
    expect(byId(result.queue, 'A').overflow).toEqual({
      pastEmploymentEnd: false,
      pastProjectClose: false,
    });
  });

  it('flags per piece the part pushed past an open project’s close date', () => {
    const a = stored('A', at(THU, '09:00'), 16, { projectCloseDate: FRI });
    const x = stored('X', at(THU, '09:00'), 4);
    const result = reflow([a], { kind: 'insert', allocation: x }, context());
    expect(byId(result.queue, 'A').pieces).toEqual([
      { ...piece(THU, '13:00', '17:00'), pastEmploymentEnd: false, pastProjectClose: false },
      { ...piece(FRI, '09:00', '17:00'), pastEmploymentEnd: false, pastProjectClose: false },
      { ...piece(NEXT_MON, '09:00', '13:00'), pastEmploymentEnd: false, pastProjectClose: true },
    ]);
  });
});

describe('reflow — closed projects are fixed blocks (ruling 2026-11-28)', () => {
  const today = WED; // a project closed on Tue is closed
  const closed = { projectCloseDate: TUE };

  it('a push flows around a closed project’s allocation, splitting the pushed one', () => {
    const a = stored('A', at(MON, '09:00'), 8);
    const f = stored('F', at(TUE, '09:00'), 4, closed);
    const b = stored('B', at(TUE, '13:00'), 4);
    const result = reflow(
      [a, f, b],
      { kind: 'resizeEnd', id: 'A', estimateMinutes: hours(10) },
      context({ today }),
    );
    expect(summary(result.queue)).toEqual([
      { id: 'A', change: 'edited', estimate: 8, pieces: [piece(MON, '09:00', '17:00')] },
      { id: 'F', change: 'unchanged', estimate: 4, pieces: [piece(TUE, '09:00', '13:00')] },
      {
        id: 'new-1',
        change: 'createdBySplit',
        estimate: 2,
        pieces: [piece(TUE, '13:00', '15:00')],
      },
      {
        id: 'B',
        change: 'shifted',
        estimate: 4,
        pieces: [piece(TUE, '15:00', '17:00'), piece(WED, '09:00', '11:00')],
      },
    ]);
    expect(byId(result.queue, 'new-1').splitOf).toBe('A');
    expect(byId(result.queue, 'F').fixed).toBe(true);
  });

  it('a pull through a closed block splits the pulled allocation around it', () => {
    const a = stored('A', at(MON, '09:00'), 4); // Mon 09–13
    const f = stored('F', at(MON, '13:00'), 2, closed); // Mon 13–15
    const b = stored('B', at(MON, '15:00'), 4); // Mon 15–17, Tue 09–11
    const result = reflow(
      [a, f, b],
      { kind: 'resizeEnd', id: 'A', estimateMinutes: hours(2) },
      context({ today }),
    );
    expect(summary(result.queue)).toEqual([
      { id: 'A', change: 'edited', estimate: 2, pieces: [piece(MON, '09:00', '11:00')] },
      { id: 'B', change: 'split', estimate: 2, pieces: [piece(MON, '11:00', '13:00')] },
      { id: 'F', change: 'unchanged', estimate: 2, pieces: [piece(MON, '13:00', '15:00')] },
      {
        id: 'new-1',
        change: 'createdBySplit',
        estimate: 2,
        pieces: [piece(MON, '15:00', '17:00')],
      },
    ]);
  });

  it('an insert inside a closed block is never split into it: X starts after the block', () => {
    const f = stored('F', at(MON, '09:00'), 8, closed);
    const x = stored('X', at(MON, '11:00'), 4);
    const result = reflow([f], { kind: 'insert', allocation: x }, context({ today }));
    expect(summary(result.queue)).toEqual([
      { id: 'F', change: 'unchanged', estimate: 8, pieces: [piece(MON, '09:00', '17:00')] },
      { id: 'X', change: 'inserted', estimate: 4, pieces: [piece(TUE, '09:00', '13:00')] },
    ]);
  });
});

describe('reflow — past changes (D-09, D-10)', () => {
  it('flags a manual change touching days before today, and ripples in the past', () => {
    const a = stored('A', at(MON, '09:00'), 8);
    const b = stored('B', at(TUE, '09:00'), 8);
    const result = reflow(
      [a, b],
      { kind: 'resizeEnd', id: 'A', estimateMinutes: hours(12) },
      context({ today: WED }),
    );
    // A's past days are unchanged up to Mon 17:00, but it now books Tue 09–13: a past day.
    expect(byId(result.queue, 'A').touchesPast).toBe(true);
    expect(byId(result.queue, 'B').touchesPast).toBe(true);
    expect(result.touchesPast).toBe(true);
  });

  it('a growth wholly in the future does not touch the past', () => {
    const a = stored('A', at(MON, '09:00'), 20); // Mon–Wed 13:00
    const result = reflow(
      [a],
      { kind: 'resizeEnd', id: 'A', estimateMinutes: hours(24) },
      context({ today: WED }),
    );
    expect(result.touchesPast).toBe(false);
  });

  it('an insert splitting an allocation in the past touches the past', () => {
    const a = stored('A', at(MON, '09:00'), 16);
    const x = stored('X', at(MON, '13:00'), 2);
    const result = reflow([a], { kind: 'insert', allocation: x }, context({ today: WED }));
    expect(byId(result.queue, 'A').touchesPast).toBe(true);
    expect(byId(result.queue, 'X').touchesPast).toBe(true);
  });
});

it('a split part cut around a fixed block stays one booking over the night and split off the original', () => {
  // A Mon 09–16; F, a closed project's block, Tue 10–11. X at Mon 12:00 splits A; A's 4 h tail runs
  // Mon 15–17 + Tue 09–10 as one part (planner-tracker D-01), stops at F and goes on Tue 11–12.
  // Every part comes from A.
  const a = stored('A', at(MON, '09:00'), 7);
  const f = stored('F', at(TUE, '10:00'), 1, { projectCloseDate: '2026-11-01' });
  const x = stored('X', at(MON, '12:00'), 3);
  const result = reflow([a, f], { kind: 'insert', allocation: x }, context());
  const parts = result.queue.filter((q) => q.id !== 'A' && q.id !== 'F' && q.id !== 'X');
  expect(parts.map((q) => plain(q.pieces))).toEqual([
    [piece(MON, '15:00', '17:00'), piece(TUE, '09:00', '10:00')],
    [piece(TUE, '11:00', '12:00')],
  ]);
  for (const q of parts) expect(q.splitOf, q.id).toBe('A');
});

it('refuses an operation on an allocation not in the queue as a defect', () => {
  expect(() => reflow([], { kind: 'remove', id: 'nope' }, context())).toThrow(RangeError);
});

describe('reflow — property: work never overlaps and estimates are kept', () => {
  const DAYS = [MON, TUE, WED, THU, FRI, NEXT_MON, NEXT_TUE, addDays(NEXT_TUE, 1)];
  const quarter = (n: number) => n * 15;

  /** A valid queue: allocations laid out one after another with random gaps. */
  const queueArb = FastCheck.record({
    holidays: FastCheck.subarray([TUE, THU, NEXT_TUE]),
    leave: FastCheck.subarray([WED, NEXT_MON]),
    items: FastCheck.array(
      FastCheck.record({
        gap: FastCheck.integer({ min: 0, max: 40 }),
        estimate: FastCheck.integer({ min: 1, max: 48 }),
        closed: FastCheck.boolean(),
        // overtime: laid out by the clock, its gap then in clock time on the same day
        byClock: FastCheck.boolean(),
      }),
      { minLength: 1, maxLength: 7 },
    ),
    employmentEnd: FastCheck.option(FastCheck.constantFrom(...DAYS), { nil: null }),
  });

  const opArb = FastCheck.record({
    kind: FastCheck.constantFrom(
      'insert',
      'move',
      'resizeEnd',
      'remove',
      'recalculate',
      'relayout',
    ),
    byClock: FastCheck.boolean(),
    pick: FastCheck.nat(),
    day: FastCheck.constantFrom(...DAYS),
    quarterOfDay: FastCheck.integer({ min: 0, max: 96 }),
    estimate: FastCheck.integer({ min: 1, max: 48 }),
    holidayFlip: FastCheck.constantFrom(...DAYS),
    floor: FastCheck.constantFrom(...DAYS),
  });

  const overlaps = (queue: ReadonlyArray<ReflowedAllocation>): string | null => {
    const byDate = new Map<string, Array<{ id: string; s: number; e: number }>>();
    for (const a of queue) {
      for (const p of a.pieces) {
        const list = byDate.get(p.date) ?? [];
        for (const other of list) {
          if (p.startsAtMinute < other.e && other.s < p.endsAtMinute) {
            return `${a.id} overlaps ${other.id} on ${p.date}`;
          }
        }
        list.push({ id: a.id, s: p.startsAtMinute, e: p.endsAtMinute });
        byDate.set(p.date, list);
      }
    }
    return null;
  };

  it('holds after any operation', () => {
    FastCheck.assert(
      FastCheck.property(queueArb, opArb, (setup, op) => {
        const today = WED;
        const cal = calendar({
          holidays: new Set(setup.holidays),
          leaveDays: new Set(setup.leave),
          terms: { ...fullTime, employmentEnd: setup.employmentEnd },
        });
        const queue: QueuedAllocation[] = [];
        let cursor: Instant = at(MON, '09:00');
        setup.items.forEach((item, i) => {
          const start = item.byClock
            ? { date: cursor.date, minute: Math.min(1440, cursor.minute + quarter(item.gap)) }
            : layoutPastLimits(cursor, quarter(item.gap), cal).end;
          // closed projects only in the past part of the queue (they were trimmed at close)
          const closeDate = item.closed ? TUE : null;
          const estimate = quarter(item.estimate);
          const a: QueuedAllocation = {
            ...stored(`a${i}`, start, estimate / 60, { cal, projectCloseDate: closeDate }),
            pieces: plain(layoutPastLimits(start, estimate, cal, closeDate, item.byClock).pieces),
            byClock: item.byClock,
          };
          queue.push(a);
          const last = a.pieces[a.pieces.length - 1];
          cursor = last ? { date: last.date, minute: last.endsAtMinute } : start;
        });
        const target = queue[op.pick % queue.length]!;
        const start = { date: op.day, minute: Math.min(1440, quarter(op.quarterOfDay)) };
        const operation: ReflowOperation =
          op.kind === 'insert'
            ? {
                kind: 'insert',
                allocation: {
                  id: 'X',
                  projectId: 'px',
                  title: null,
                  start,
                  estimateMinutes: quarter(op.estimate),
                  projectCloseDate: null,
                  byClock: op.byClock,
                },
              }
            : op.kind === 'move'
              ? { kind: 'move', id: target.id, start }
              : op.kind === 'resizeEnd'
                ? { kind: 'resizeEnd', id: target.id, estimateMinutes: quarter(op.estimate) }
                : op.kind === 'remove'
                  ? { kind: 'remove', id: target.id }
                  : op.kind === 'relayout'
                    ? { kind: 'relayout', id: target.id }
                    : { kind: 'recalculate', before: cal, floor: op.floor };
        // A relayout follows a mode switch: the target's mode is flipped in the queue it reads.
        const input =
          op.kind === 'relayout'
            ? queue.map((q) => (q.id === target.id ? { ...q, byClock: !q.byClock } : q))
            : queue;
        const afterCal =
          op.kind === 'recalculate'
            ? calendar({
                ...cal,
                holidays: new Set(
                  setup.holidays.includes(op.holidayFlip)
                    ? setup.holidays.filter((d) => d !== op.holidayFlip)
                    : [...setup.holidays, op.holidayFlip],
                ),
              })
            : cal;
        const result = reflow(input, operation, context({ calendar: afterCal, today }));

        // 1. no two work allocations overlap
        expect(overlaps(result.queue)).toBeNull();

        // 2. every piece lies in working time (fixed blocks and a recalculate's kept past excepted);
        //    a by-clock allocation's piece may lie anywhere on an open day (overtime D-09)
        const unbounded = withoutEmploymentEnd(afterCal);
        for (const a of result.queue) {
          if (a.fixed) continue;
          for (const p of a.pieces) {
            if (op.kind === 'recalculate' && p.date < op.floor) continue;
            // by the clock (overtime D-09): any open day, 00:00–24:00
            if (a.byClock && isOpenByClock(unbounded, p.date)) continue;
            const slot = workingSlotOn(unbounded, p.date);
            expect(slot._tag, `${a.id} on ${p.date}`).toBe('Some');
            if (slot._tag === 'Some') {
              expect(p.startsAtMinute).toBeGreaterThanOrEqual(slot.value.startMinute);
              expect(p.endsAtMinute).toBeLessThanOrEqual(slot.value.endMinute);
            }
          }
          // laid minutes match the estimate (no calendar here is incomplete)
          const laid = a.pieces.reduce((s, p) => s + p.endsAtMinute - p.startsAtMinute, 0);
          expect(laid).toBe(a.estimateMinutes);
        }

        // 2b. one booking (planner-tracker D-01, D-02): no two neighbouring parts of one split are
        //     left touching in clock time (end of one = start of the next, 24:00 = 00:00), bar
        //     fixed blocks and, under a recalculate, a part with a piece before the floor
        const instantOf = (date: string, minute: number) =>
          minute === 1440 ? `${addDays(date, 1)}@0` : `${date}@${minute}`;
        const work = result.queue.filter((a) => !a.fixed && a.pieces.length > 0);
        for (let i = 1; i < work.length; i++) {
          const prev = work[i - 1] as (typeof work)[number];
          const next = work[i] as (typeof work)[number];
          if ((prev.splitRoot ?? prev.id) !== (next.splitRoot ?? next.id)) continue;
          if (op.kind === 'recalculate' && next.pieces.some((p) => p.date < op.floor)) continue;
          const end = prev.pieces[prev.pieces.length - 1] as (typeof prev.pieces)[number];
          const start = next.pieces[0] as (typeof next.pieces)[number];
          expect(
            instantOf(end.date, end.endsAtMinute) === instantOf(start.date, start.startsAtMinute),
            `${prev.id} and ${next.id} touch but were not joined`,
          ).toBe(false);
        }

        // 3. closed projects' allocations never move
        for (const q of queue) {
          if (q.projectCloseDate !== null && q.projectCloseDate < today && q.id !== target.id) {
            const r = byId(result.queue, q.id);
            expect(plain(r.pieces)).toEqual(q.pieces);
          }
        }

        // 4. estimates are kept per original allocation (parts summed), bar the edited one
        const totals = new Map<string, number>();
        for (const a of result.queue) {
          const root = a.splitOf ?? a.id;
          totals.set(root, (totals.get(root) ?? 0) + a.estimateMinutes);
        }
        for (const q of queue) {
          const edited = (op.kind === 'resizeEnd' || op.kind === 'remove') && q.id === target.id;
          // the mode is kept: by the allocation and every part split off it
          if (q.id !== target.id || op.kind !== 'relayout') {
            for (const r of result.queue.filter((a) => a.id === q.id || a.splitOf === q.id)) {
              expect(r.byClock, `${r.id} mode`).toBe(q.byClock ?? false);
            }
          }
          if (!edited) expect(totals.get(q.id)).toBe(q.estimateMinutes);
        }

        // 5. recalculate never changes a piece before the floor
        if (op.kind === 'recalculate') {
          for (const q of queue) {
            const r = result.queue.filter((a) => a.id === q.id || a.splitOf === q.id);
            const pastBefore = q.pieces.filter((p) => p.date < op.floor);
            const pastAfter = r.flatMap((a) => plain(a.pieces)).filter((p) => p.date < op.floor);
            expect(pastAfter).toEqual(pastBefore);
          }
        }
      }),
      { numRuns: 400 },
    );
  });
});
