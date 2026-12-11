import { EmployeeId, ProjectId } from '@arv/kernel';
import { Either } from 'effect';
import { describe, expect, it } from 'vitest';
import { AllocationId } from './allocation';
import type { EmploymentTerms } from './capacity';
import {
  changeWorkAllocation,
  createWorkAllocation,
  type QueueContext,
  WorkAllocation,
} from './effort-allocation';
import { stepOf } from './gesture-outcomes';
import { type DayPiece, type Instant, layout, layoutPastLimits } from './layout';
import {
  type QueuedAllocation,
  type ReflowContext,
  type ReflowedAllocation,
  reflow,
} from './reflow';
import type { WorkCalendar } from './work-calendar';

// One allocation per day (schedule-effort-allocations D-22, AC-25; overtime D-08): a by-clock start
// day runs to 24:00, later days are windows. Window 09:00–18:00 (8 h + reserve 1 h).

const MON = '2026-11-16'; // today
const TUE = '2026-11-17';
const WED = '2026-11-18';
const SAT = '2026-11-21';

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
const cal: WorkCalendar = {
  terms: fullTime,
  holidays: new Set(),
  leaveDays: new Set(),
  workingDayStartMinute: 9 * H,
  reserveMinutes: H,
};

const context = (): ReflowContext => {
  let n = 0;
  return {
    calendar: cal,
    today: MON,
    newId: () => {
      n += 1;
      return `new-${n}`;
    },
  };
};

/** Stored as an older save would have: laid out whole, possibly over several days. */
const stored = (
  id: string,
  start: Instant,
  estimateMinutes: number,
  extra: Partial<QueuedAllocation> = {},
): QueuedAllocation => ({
  id,
  projectId: `p-${id}`,
  title: `title ${id}`,
  start,
  estimateMinutes,
  pieces: layoutPastLimits(start, estimateMinutes, cal, null, extra.byClock ?? false).pieces.map(
    (p) => ({ date: p.date, startsAtMinute: p.startsAtMinute, endsAtMinute: p.endsAtMinute }),
  ),
  projectCloseDate: null,
  ...extra,
});

const plain = (pieces: ReadonlyArray<DayPiece>) =>
  pieces.map((p) => ({
    date: p.date,
    startsAtMinute: p.startsAtMinute,
    endsAtMinute: p.endsAtMinute,
  }));

const rows = (queue: ReadonlyArray<ReflowedAllocation>) =>
  queue.map((a) => ({
    id: a.id,
    change: a.change,
    estimate: a.estimateMinutes,
    splitOf: a.splitOf,
    splitRoot: a.splitRoot,
    pieces: plain(a.pieces),
  }));

describe('by the clock: clock time runs on past midnight (overtime D-07, D-09)', () => {
  it('a start in or before the window runs by the clock to 24:00, then on from 00:00', () => {
    expect(layout(at(MON, '09:00'), 20 * H, cal, true).pieces).toEqual([
      piece(MON, '09:00', '24:00'),
      piece(TUE, '00:00', '05:00'),
    ]);
    expect(layout(at(MON, '07:00'), 5 * H, cal, true).pieces).toEqual([
      piece(MON, '07:00', '12:00'),
    ]);
  });

  it('an evening or weekend start runs by the clock; past 24:00 the next day goes on from 00:00', () => {
    expect(layout(at(MON, '18:00'), 3 * H, cal, true).pieces).toEqual([
      piece(MON, '18:00', '21:00'),
    ]);
    expect(layout(at(MON, '22:00'), 3 * H, cal, true).pieces).toEqual([
      piece(MON, '22:00', '24:00'),
      piece(TUE, '00:00', '01:00'),
    ]);
    expect(layout(at(SAT, '10:00'), 4 * H, cal, true).pieces).toEqual([
      piece(SAT, '10:00', '14:00'),
    ]);
    expect(layout(at(SAT, '22:00'), 4 * H, cal, true).pieces).toEqual([
      piece(SAT, '22:00', '24:00'),
      piece('2026-11-22', '00:00', '02:00'),
    ]);
  });
});

describe('past midnight by the clock (overtime D-09)', () => {
  const insertO = (queue: QueuedAllocation[]) =>
    reflow(
      queue,
      {
        kind: 'insert',
        allocation: {
          id: 'O',
          projectId: 'po',
          title: 'Release',
          start: at(MON, '22:00'),
          estimateMinutes: 3 * H,
          projectCloseDate: null,
          byClock: true,
        },
      },
      context(),
    );

  it('a part of its own split later on Tuesday stays until the growth reaches it, then joins', () => {
    // A1 by the clock Mon 22:00–24:00; A2, a part of the same split, Tue 10:00–12:00.
    const a1 = stored('A1', at(MON, '22:00'), 2 * H, { byClock: true });
    const a2 = stored('A2', at(TUE, '10:00'), 2 * H, { byClock: true, splitRoot: 'A1' });
    // One hour more: a new day part Tue 00:00–01:00; A2 keeps its place (no join across free time).
    const near = reflow(
      [a1, a2],
      { kind: 'resizeEnd', id: 'A1', estimateMinutes: 3 * H },
      context(),
    );
    expect(rows(near.queue).map((r) => [r.id, r.change, r.pieces])).toEqual([
      ['A1', 'edited', [piece(MON, '22:00', '24:00')]],
      ['new-1', 'createdBySplit', [piece(TUE, '00:00', '01:00')]],
      ['A2', 'unchanged', [piece(TUE, '10:00', '12:00')]],
    ]);
    expect(near.joined).toEqual([]);
    // Grown up to 10:00, the new part meets A2: they join, Tue 00:00–12:00.
    const reached = reflow(
      [a1, a2],
      { kind: 'resizeEnd', id: 'A1', estimateMinutes: 12 * H },
      context(),
    );
    // The join runs before the day cut, so A1 is the part that took A2 (`joined`).
    expect(rows(reached.queue).map((r) => [r.id, r.change, r.pieces])).toEqual([
      ['A1', 'joined', [piece(MON, '22:00', '24:00')]],
      ['new-1', 'createdBySplit', [piece(TUE, '00:00', '12:00')]],
    ]);
    expect(reached.joined.map((j) => j.id)).toEqual(['A2']);
  });

  it('the new day part starts at Tue 00:00 and pushes the work already there', () => {
    // B booked by the clock Tue 00:00–02:00.
    const b = stored('B', at(TUE, '00:00'), 2 * H, { byClock: true });
    const result = insertO([b]);
    expect(rows(result.queue).map((r) => [r.id, r.change, r.pieces])).toEqual([
      ['O', 'inserted', [piece(MON, '22:00', '24:00')]],
      ['new-1', 'createdBySplit', [piece(TUE, '00:00', '01:00')]],
      ['B', 'shifted', [piece(TUE, '01:00', '03:00')]],
    ]);
    expect(result.removed).toEqual([]);
  });

  it('a part of its own split already there on Tuesday joins the new day part', () => {
    // A1 Mon 22:00–24:00 and A2 Tue 01:00–03:00, one split; A1 grows by an hour by the clock.
    const a1 = stored('A1', at(MON, '22:00'), 2 * H, { byClock: true });
    const a2 = stored('A2', at(TUE, '01:00'), 2 * H, { byClock: true, splitRoot: 'A1' });
    const result = reflow(
      [a1, a2],
      { kind: 'resizeEnd', id: 'A1', estimateMinutes: 3 * H },
      context(),
    );
    expect(rows(result.queue).map((r) => [r.id, r.change, r.estimate, r.pieces])).toEqual([
      // An edit that also takes a part is one `joined` entry (T30 ruling).
      ['A1', 'joined', 2 * H, [piece(MON, '22:00', '24:00')]],
      ['new-1', 'createdBySplit', 3 * H, [piece(TUE, '00:00', '03:00')]],
    ]);
    expect(result.joined.map((j) => [j.id, j.into])).toEqual([['A2', 'A1']]);
  });
});

describe('one allocation per day (D-22, AC-25)', () => {
  it('a booking of 20 h becomes three parts of one split, one per day', () => {
    const result = reflow(
      [],
      {
        kind: 'insert',
        allocation: {
          id: 'A',
          projectId: 'pa',
          title: 'Spec',
          start: at(MON, '09:00'),
          estimateMinutes: 20 * H,
          projectCloseDate: null,
          byClock: false,
        },
      },
      context(),
    );
    expect(rows(result.queue)).toEqual([
      {
        id: 'A',
        change: 'inserted',
        estimate: 9 * H,
        splitOf: null,
        splitRoot: null,
        pieces: [piece(MON, '09:00', '18:00')],
      },
      {
        id: 'new-1',
        change: 'createdBySplit',
        estimate: 9 * H,
        splitOf: 'A',
        splitRoot: 'A',
        pieces: [piece(TUE, '09:00', '18:00')],
      },
      {
        id: 'new-2',
        change: 'createdBySplit',
        estimate: 2 * H,
        splitOf: 'A',
        splitRoot: 'A',
        pieces: [piece(WED, '09:00', '11:00')],
      },
    ]);
    expect(result.queue.every((a) => !a.byClock)).toBe(true);
    expect(result.queue.every((a) => a.title === 'Spec')).toBe(true);
  });

  it('a push over the day end cuts again: B Tue 09–18 pushed by 2 h → Tue 11–18 + Wed 09–11', () => {
    const a = stored('A', at(MON, '09:00'), 9 * H);
    const b = stored('B', at(TUE, '09:00'), 9 * H);
    const result = reflow(
      [a, b],
      { kind: 'resizeEnd', id: 'A', estimateMinutes: 11 * H },
      context(),
    );
    expect(rows(result.queue)).toEqual([
      {
        id: 'A',
        change: 'edited',
        estimate: 9 * H,
        splitOf: null,
        splitRoot: null,
        pieces: [piece(MON, '09:00', '18:00')],
      },
      {
        id: 'new-1',
        change: 'createdBySplit',
        estimate: 2 * H,
        splitOf: 'A',
        splitRoot: 'A',
        pieces: [piece(TUE, '09:00', '11:00')],
      },
      {
        id: 'B',
        change: 'split',
        estimate: 7 * H,
        splitOf: null,
        splitRoot: null,
        pieces: [piece(TUE, '11:00', '18:00')],
      },
      {
        id: 'new-2',
        change: 'createdBySplit',
        estimate: 2 * H,
        splitOf: 'B',
        splitRoot: 'B',
        pieces: [piece(WED, '09:00', '11:00')],
      },
    ]);
  });

  it('removing a day part pulls nothing from a later day, so the parts left never join', () => {
    const a1 = stored('A1', at(MON, '09:00'), 9 * H);
    const a2 = stored('A2', at(TUE, '09:00'), 9 * H, { splitRoot: 'A1' });
    const a3 = stored('A3', at(WED, '09:00'), 2 * H, { splitRoot: 'A1' });
    const result = reflow([a1, a2, a3], { kind: 'remove', id: 'A2' }, context());
    expect(rows(result.queue).map((r) => [r.id, r.change, r.pieces])).toEqual([
      ['A1', 'unchanged', [piece(MON, '09:00', '18:00')]],
      ['A3', 'unchanged', [piece(WED, '09:00', '11:00')]],
    ]);
    expect(result.joined).toEqual([]);
  });

  it('shrinking a day part leaves its day short; the next day keeps its place', () => {
    const a = stored('A', at(MON, '09:00'), 9 * H);
    const a2 = stored('A2', at(TUE, '09:00'), 9 * H, { splitRoot: 'A' });
    const result = reflow(
      [a, a2],
      { kind: 'resizeEnd', id: 'A', estimateMinutes: 7 * H },
      context(),
    );
    expect(rows(result.queue).map((r) => [r.id, r.change, r.pieces])).toEqual([
      ['A', 'edited', [piece(MON, '09:00', '16:00')]],
      ['A2', 'unchanged', [piece(TUE, '09:00', '18:00')]],
    ]);
  });

  it('parts that meet on one day join, and a later day stays', () => {
    // A1 Mon 09–12, X Mon 12–14, A2 Mon 14–18, A3 Tue 09–18 (one split); X goes.
    const a1 = stored('A1', at(MON, '09:00'), 3 * H);
    const x = stored('X', at(MON, '12:00'), 2 * H);
    const a2 = stored('A2', at(MON, '14:00'), 4 * H, { splitRoot: 'A1' });
    const a3 = stored('A3', at(TUE, '09:00'), 9 * H, { splitRoot: 'A1' });
    const result = reflow([a1, x, a2, a3], { kind: 'remove', id: 'X' }, context());
    expect(rows(result.queue).map((r) => [r.id, r.change, r.estimate, r.pieces])).toEqual([
      ['A1', 'joined', 7 * H, [piece(MON, '09:00', '16:00')]],
      ['A3', 'unchanged', 9 * H, [piece(TUE, '09:00', '18:00')]],
    ]);
    expect(result.joined.map((j) => j.id)).toEqual(['A2']);
  });

  it('a join takes only what fits on the day; the later part keeps its id for the rest', () => {
    // An older A2 laid over two days: Mon 14–18 + Tue 09–18 (13 h).
    const a1 = stored('A1', at(MON, '09:00'), 3 * H);
    const x = stored('X', at(MON, '12:00'), 2 * H);
    const a2 = stored('A2', at(MON, '14:00'), 13 * H, { splitRoot: 'A1' });
    const result = reflow([a1, x, a2], { kind: 'remove', id: 'X' }, context());
    expect(rows(result.queue).map((r) => [r.id, r.change, r.estimate, r.pieces])).toEqual([
      ['A1', 'joined', 9 * H, [piece(MON, '09:00', '18:00')]],
      ['A2', 'shifted', 7 * H, [piece(TUE, '09:00', '16:00')]],
    ]);
    expect(result.joined).toEqual([]);
  });

  it('a stored multi-day allocation is cut on the next save in the chain, without the past check', () => {
    const old = stored('A', at(MON, '09:00'), 20 * H);
    const c = stored('C', at('2026-11-20', '09:00'), H);
    const result = reflow(
      [old, c],
      { kind: 'resizeEnd', id: 'C', estimateMinutes: 2 * H },
      {
        ...context(),
        today: TUE,
      },
    );
    expect(rows(result.queue).map((r) => [r.id, r.change, r.pieces])).toEqual([
      ['A', 'split', [piece(MON, '09:00', '18:00')]],
      ['new-1', 'createdBySplit', [piece(TUE, '09:00', '18:00')]],
      ['new-2', 'createdBySplit', [piece(WED, '09:00', '11:00')]],
      ['C', 'edited', [piece('2026-11-20', '09:00', '11:00')]],
    ]);
    expect(result.touchesPast).toBe(false);
  });

  it('a closed project block is never cut', () => {
    const closed = stored('K', at(MON, '09:00'), 20 * H, { projectCloseDate: '2026-11-01' });
    const result = reflow(
      [closed],
      {
        kind: 'insert',
        allocation: {
          id: 'X',
          projectId: 'px',
          title: null,
          start: at('2026-11-20', '09:00'),
          estimateMinutes: H,
          projectCloseDate: null,
        },
      },
      context(),
    );
    expect(result.queue.find((a) => a.id === 'K')?.pieces).toHaveLength(3);
  });
});

describe('the step of a save that cuts its own allocation (D-22)', () => {
  const uuid = (n: number) => `01933b8e-0000-7000-8000-${String(n).padStart(12, '0')}`;
  const work = (n: number, start: Instant, minutes: number, splitRoot: number | null = null) =>
    new WorkAllocation({
      id: AllocationId.make(uuid(n)),
      employeeId: EmployeeId.make(uuid(301)),
      projectId: ProjectId.make(uuid(501)),
      version: 1,
      startsOn: start.date,
      startsAtMinute: start.minute,
      estimateMinutes: minutes,
      title: 'Spec',
      splitRoot: splitRoot === null ? null : AllocationId.make(uuid(splitRoot)),
      pieces: plain(layoutPastLimits(start, minutes, cal).pieces),
    });
  const queueCtx = (): QueueContext => {
    let n = 900;
    return {
      today: MON,
      employeeId: EmployeeId.make(uuid(301)),
      calendar: cal,
      projectCloseDates: new Map(),
      newId: () => {
        n += 1;
        return AllocationId.make(uuid(n));
      },
    };
  };

  it('grown by 1 h next to its own Tuesday part: ends Tue 11:00 and asks 9 h, not 10 h', () => {
    // A Mon 10–18 (8 h) and its part A′ Tue 09–10 (1 h).
    const a = work(1, at(MON, '10:00'), 8 * H);
    const a2 = work(2, at(TUE, '09:00'), H, 1);
    const update = Either.getOrThrow(
      changeWorkAllocation([a, a2], a.id, 1, { estimateMinutes: 9 * H }, queueCtx()),
    );
    const step = stepOf(1, a.id, update, { start: at(MON, '10:00'), end: at(MON, '18:00') });
    expect(step.end).toEqual(at(TUE, '11:00'));
    expect(step.estimateMinutes).toBe(9 * H);
  });

  it('a create of 20 h by the clock previews its whole booking: ends Tue 05:00, 20 h', () => {
    const update = Either.getOrThrow(
      createWorkAllocation(
        [],
        {
          projectId: ProjectId.make(uuid(501)),
          isLeaveProject: false,
          startsOn: MON,
          startsAtMinute: 9 * H,
          estimateMinutes: 20 * H,
          title: null,
          byClock: true,
        },
        queueCtx(),
      ),
    );
    const own = update.allocation?.id as string;
    const step = stepOf(0, own, update, { start: at(MON, '09:00'), end: at(MON, '09:00') });
    expect(step.end).toEqual(at(TUE, '05:00'));
    expect(step.estimateMinutes).toBe(20 * H);
  });
});
