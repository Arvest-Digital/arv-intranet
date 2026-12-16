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
import { type DayPiece, type Instant, layoutPastLimits } from './layout';
import {
  type QueuedAllocation,
  type ReflowContext,
  type ReflowedAllocation,
  reflow,
} from './reflow';
import type { WorkCalendar } from './work-calendar';

// One booking over days and midnight (planner-tracker D-01, D-02, AC-01–AC-07): an allocation keeps
// every day piece its layout gives it; parts of one split join when no free time lies between them,
// across days and midnight. Window 09:00–18:00 (8 h + reserve 1 h).
// day runs to 24:00, later days are windows. Window 09:00–18:00 (8 h + reserve 1 h).

const MON = '2026-11-16'; // today
const TUE = '2026-11-17';
const WED = '2026-11-18';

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

const insert = (id: string, start: Instant, estimateMinutes: number, byClock: boolean) =>
  ({
    kind: 'insert',
    allocation: {
      id,
      projectId: `p-${id}`,
      title: `title ${id}`,
      start,
      estimateMinutes,
      projectCloseDate: null,
      byClock,
    },
  }) as const;

describe('one booking over days and midnight (D-01)', () => {
  it('AC-01: by the clock Mon 22:00 + 3 h is one allocation, Mon 22–24 and Tue 00–01', () => {
    const result = reflow([], insert('A', at(MON, '22:00'), 3 * H, true), context());
    expect(rows(result.queue)).toEqual([
      {
        id: 'A',
        change: 'inserted',
        estimate: 3 * H,
        splitOf: null,
        splitRoot: null,
        pieces: [piece(MON, '22:00', '24:00'), piece(TUE, '00:00', '01:00')],
      },
    ]);
  });

  it('AC-02: ordinary Mon 09:00 + 20 h is one allocation, Mon 09–18, Tue 09–18, Wed 09–11', () => {
    const result = reflow([], insert('A', at(MON, '09:00'), 20 * H, false), context());
    expect(rows(result.queue).map((r) => [r.id, r.estimate, r.pieces])).toEqual([
      [
        'A',
        20 * H,
        [piece(MON, '09:00', '18:00'), piece(TUE, '09:00', '18:00'), piece(WED, '09:00', '11:00')],
      ],
    ]);
  });

  it('a push over the day end moves the booking whole: B Tue 09–18 pushed 2 h → Tue 11–18 + Wed 09–11', () => {
    const a = stored('A', at(MON, '09:00'), 18 * H);
    const b = stored('B', at(WED, '09:00'), 9 * H);
    const result = reflow(
      [a, b],
      { kind: 'resizeEnd', id: 'A', estimateMinutes: 20 * H },
      context(),
    );
    expect(rows(result.queue).map((r) => [r.id, r.change, r.pieces])).toEqual([
      [
        'A',
        'edited',
        [piece(MON, '09:00', '18:00'), piece(TUE, '09:00', '18:00'), piece(WED, '09:00', '11:00')],
      ],
      ['B', 'shifted', [piece(WED, '11:00', '18:00'), piece('2026-11-19', '09:00', '11:00')]],
    ]);
  });

  it('AC-03: dragged over midnight it pushes Tuesday work; dragged back, nothing of it stays on Tuesday', () => {
    const a = stored('A', at(MON, '20:00'), 3 * H, { byClock: true });
    const b = stored('B', at(TUE, '00:30'), 90, { byClock: true });
    const over = reflow([a, b], { kind: 'move', id: 'A', start: at(MON, '22:00') }, context());
    expect(rows(over.queue).map((r) => [r.id, r.change, r.estimate, r.pieces])).toEqual([
      ['A', 'edited', 3 * H, [piece(MON, '22:00', '24:00'), piece(TUE, '00:00', '01:00')]],
      ['B', 'shifted', 90, [piece(TUE, '01:00', '02:30')]],
    ]);
    const saved = over.queue.map((r) => ({
      id: r.id,
      projectId: r.projectId,
      title: r.title,
      start: r.start,
      estimateMinutes: r.estimateMinutes,
      pieces: plain(r.pieces),
      projectCloseDate: null,
      byClock: r.byClock,
      anchor: r.anchor,
      follows: r.follows,
    }));
    const back = reflow(saved, { kind: 'move', id: 'A', start: at(MON, '21:00') }, context());
    expect(rows(back.queue).map((r) => [r.id, r.estimate, r.pieces])).toEqual([
      ['A', 3 * H, [piece(MON, '21:00', '24:00')]],
      // AC-10 (planner-tracker D-04): pushed B returns to its anchor, 00:30.
      ['B', 90, [piece(TUE, '00:30', '02:00')]],
    ]);
  });

  it('a closed project block still splits a booking laid out through it', () => {
    const closed = stored('K', at(TUE, '09:00'), 2 * H, { projectCloseDate: '2026-11-01' });
    const result = reflow([closed], insert('A', at(MON, '09:00'), 12 * H, false), context());
    expect(rows(result.queue).map((r) => [r.id, r.change, r.pieces])).toEqual([
      ['A', 'inserted', [piece(MON, '09:00', '18:00')]],
      ['K', 'unchanged', [piece(TUE, '09:00', '11:00')]],
      ['new-1', 'createdBySplit', [piece(TUE, '11:00', '14:00')]],
    ]);
  });
});

describe('parts of one split join when they touch on the clock or follow, across days (D-02, D-13)', () => {
  it('AC-05: stored parts Mon 22–24 and Tue 00–01 join on the next save, the kept one whole', () => {
    const a1 = stored('A1', at(MON, '22:00'), 2 * H, { byClock: true });
    const a2 = stored('A2', at(TUE, '00:00'), H, { byClock: true, splitRoot: 'A1' });
    const other = stored('X', at(WED, '10:00'), H);
    const result = reflow(
      [a1, a2, other],
      { kind: 'resizeEnd', id: 'X', estimateMinutes: 2 * H },
      context(),
    );
    expect(rows(result.queue).map((r) => [r.id, r.change, r.estimate, r.pieces])).toEqual([
      ['A1', 'joined', 3 * H, [piece(MON, '22:00', '24:00'), piece(TUE, '00:00', '01:00')]],
      ['X', 'edited', 2 * H, [piece(WED, '10:00', '12:00')]],
    ]);
    expect(result.joined.map((j) => [j.id, j.into, j.touchesPast])).toEqual([['A2', 'A1', false]]);
    expect(result.touchesPast).toBe(false);
  });

  it('AC-06: ordinary parts over the night join; free working time in the morning keeps them apart', () => {
    const a1 = stored('A1', at(MON, '09:00'), 9 * H);
    const a2 = stored('A2', at(TUE, '09:00'), 9 * H, { splitRoot: 'A1' });
    const other = stored('X', at(WED, '10:00'), H);
    const op = { kind: 'resizeEnd', id: 'X', estimateMinutes: 2 * H } as const;
    const joined = reflow([a1, a2, other], op, context());
    expect(rows(joined.queue).map((r) => [r.id, r.estimate, r.pieces])).toEqual([
      ['A1', 18 * H, [piece(MON, '09:00', '18:00'), piece(TUE, '09:00', '18:00')]],
      ['X', 2 * H, [piece(WED, '10:00', '12:00')]],
    ]);
    const late = stored('A2', at(TUE, '10:00'), 8 * H, { splitRoot: 'A1' });
    const apart = reflow([a1, late, other], op, context());
    expect(apart.queue.map((r) => r.id)).toEqual(['A1', 'A2', 'X']);
    expect(apart.joined).toEqual([]);
  });

  it('AC-07: free clock time keeps by-clock parts apart until the earlier one grows into the later', () => {
    const a1 = stored('A1', at(MON, '20:00'), 2 * H, { byClock: true });
    const a2 = stored('A2', at(TUE, '10:00'), H, { byClock: true, splitRoot: 'A1' });
    const near = reflow(
      [a1, a2],
      { kind: 'resizeEnd', id: 'A1', estimateMinutes: 5 * H },
      context(),
    );
    expect(rows(near.queue).map((r) => [r.id, r.change, r.pieces])).toEqual([
      ['A1', 'edited', [piece(MON, '20:00', '24:00'), piece(TUE, '00:00', '01:00')]],
      ['A2', 'unchanged', [piece(TUE, '10:00', '11:00')]],
    ]);
    const reached = reflow(
      [a1, a2],
      { kind: 'resizeEnd', id: 'A1', estimateMinutes: 14 * H },
      context(),
    );
    expect(rows(reached.queue).map((r) => [r.id, r.change, r.estimate, r.pieces])).toEqual([
      ['A1', 'joined', 15 * H, [piece(MON, '20:00', '24:00'), piece(TUE, '00:00', '11:00')]],
    ]);
    expect(reached.joined.map((j) => j.id)).toEqual(['A2']);
  });

  it('D-13: ordinary parts over a night that do not follow stay apart; touching on the clock they join', () => {
    const a1 = stored('A1', at(MON, '09:00'), 9 * H);
    const anchored = stored('A2', at(TUE, '09:00'), 9 * H, {
      splitRoot: 'A1',
      anchor: at(TUE, '09:00'),
      follows: false,
    });
    const other = stored('X', at(WED, '10:00'), H);
    const op = { kind: 'resizeEnd', id: 'X', estimateMinutes: 2 * H } as const;
    const apart = reflow([a1, anchored, other], op, context());
    expect(apart.queue.map((r) => r.id)).toEqual(['A1', 'A2', 'X']);
    expect(apart.joined).toEqual([]);
    // The same day, end to start: they touch on the clock and join.
    const morning = stored('A1', at(MON, '09:00'), 4 * H);
    const afternoon = stored('A2', at(MON, '13:00'), 5 * H, {
      splitRoot: 'A1',
      anchor: at(MON, '13:00'),
      follows: false,
    });
    const touching = reflow([morning, afternoon, other], op, context());
    expect(rows(touching.queue).map((r) => [r.id, r.estimate, r.pieces])).toEqual([
      ['A1', 9 * H, [piece(MON, '09:00', '18:00')]],
      ['X', 2 * H, [piece(WED, '10:00', '12:00')]],
    ]);
  });

  it('D-13: parts in different modes that touch stay apart', () => {
    const day = stored('A1', at(MON, '09:00'), 9 * H);
    const evening = stored('A2', at(MON, '18:00'), 2 * H, {
      byClock: true,
      splitRoot: 'A1',
      anchor: at(MON, '18:00'),
      follows: false,
    });
    const other = stored('X', at(WED, '10:00'), H);
    const result = reflow(
      [day, evening, other],
      { kind: 'resizeEnd', id: 'X', estimateMinutes: 2 * H },
      context(),
    );
    expect(result.queue.map((r) => r.id)).toEqual(['A1', 'A2', 'X']);
    expect(result.joined).toEqual([]);
  });

  it('S-6: X moved away from between A1 and A2 on different days, they join', () => {
    // A1 Mon 22:00–24:00, X Tue 00:00–01:00, A2 Tue 01:00–02:00, all by the clock.
    const a1 = stored('A1', at(MON, '22:00'), 2 * H, { byClock: true });
    const x = stored('X', at(TUE, '00:00'), H, { byClock: true });
    const a2 = stored('A2', at(TUE, '01:00'), H, { byClock: true, splitRoot: 'A1' });
    const result = reflow(
      [a1, x, a2],
      { kind: 'move', id: 'X', start: at(WED, '10:00') },
      context(),
    );
    expect(rows(result.queue).map((r) => [r.id, r.estimate, r.pieces])).toEqual([
      ['A1', 3 * H, [piece(MON, '22:00', '24:00'), piece(TUE, '00:00', '01:00')]],
      ['X', H, [piece(WED, '10:00', '11:00')]],
    ]);
  });
});

describe('the step of a save that joins a part into its own allocation', () => {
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

  it('grown by 1 h into its own Tuesday part: one booking to Tue 11:00, and asks 9 h, not 10 h', () => {
    // A Mon 10–18 (8 h) and its part A′ Tue 09–10 (1 h): joined over the night (D-02).
    const a = work(1, at(MON, '10:00'), 8 * H);
    const a2 = work(2, at(TUE, '09:00'), H, 1);
    const update = Either.getOrThrow(
      changeWorkAllocation([a, a2], a.id, 1, { estimateMinutes: 9 * H }, queueCtx()),
    );
    const step = stepOf(1, a.id, update, { start: at(MON, '10:00'), end: at(MON, '18:00') });
    expect(step.end).toEqual(at(TUE, '11:00'));
    expect(step.estimateMinutes).toBe(9 * H);
  });

  it('a create of 20 h by the clock previews one booking: ends Tue 05:00, 20 h, nothing else moves', () => {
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
    expect(step.shifted).toEqual([]);
  });
});

describe('detach a day (D-03, AC-08)', () => {
  const THU = '2026-11-19';
  const booking = () => stored('A', at(MON, '09:00'), 20 * H);

  it('AC-08: Tuesday detached to Thu 09:00; Monday and Wednesday keep their time', () => {
    const result = reflow(
      [booking()],
      { kind: 'detach', id: 'A', date: TUE, start: at(THU, '09:00') },
      context(),
    );
    expect(rows(result.queue)).toEqual([
      {
        id: 'A',
        change: 'split',
        estimate: 9 * H,
        splitOf: null,
        splitRoot: null,
        pieces: [piece(MON, '09:00', '18:00')],
      },
      {
        id: 'new-2',
        change: 'createdBySplit',
        estimate: 2 * H,
        splitOf: 'A',
        splitRoot: 'A',
        pieces: [piece(WED, '09:00', '11:00')],
      },
      {
        id: 'new-1',
        change: 'createdBySplit',
        estimate: 9 * H,
        splitOf: 'A',
        splitRoot: 'A',
        pieces: [piece(THU, '09:00', '18:00')],
      },
    ]);
  });

  it('the first day detached keeps the id; the rest stays where it is', () => {
    const result = reflow(
      [booking()],
      { kind: 'detach', id: 'A', date: MON, start: at(THU, '09:00') },
      context(),
    );
    expect(rows(result.queue).map((r) => [r.id, r.change, r.pieces])).toEqual([
      ['new-1', 'createdBySplit', [piece(TUE, '09:00', '18:00'), piece(WED, '09:00', '11:00')]],
      ['A', 'edited', [piece(THU, '09:00', '18:00')]],
    ]);
  });

  it('dropped back where it was, the day rejoins Monday, which it follows; Wednesday, anchored, stays apart (D-13)', () => {
    const result = reflow(
      [booking()],
      { kind: 'detach', id: 'A', date: TUE, start: at(TUE, '09:00') },
      context(),
    );
    expect(rows(result.queue).map((r) => [r.id, r.estimate, r.pieces])).toEqual([
      ['A', 18 * H, [piece(MON, '09:00', '18:00'), piece(TUE, '09:00', '18:00')]],
      ['new-2', 2 * H, [piece(WED, '09:00', '11:00')]],
    ]);
  });

  it('AC-27: Tuesday put at Tue 10:00 by the clock keeps its 9 h there; Monday and Wednesday stay, nothing joins (D-11–D-13)', () => {
    const result = reflow(
      [booking()],
      { kind: 'detach', id: 'A', date: TUE, start: at(TUE, '10:00'), byClock: true },
      context(),
    );
    expect(rows(result.queue).map((r) => [r.id, r.change, r.estimate, r.pieces])).toEqual([
      ['A', 'split', 9 * H, [piece(MON, '09:00', '18:00')]],
      ['new-1', 'createdBySplit', 9 * H, [piece(TUE, '10:00', '19:00')]],
      ['new-2', 'createdBySplit', 2 * H, [piece(WED, '09:00', '11:00')]],
    ]);
    expect(result.joined).toEqual([]);
  });

  it('AC-28: Tuesday resized to 20:00 by the clock; to 16:00 it stays ordinary and rejoins Monday (D-12, D-13)', () => {
    const longer = reflow(
      [booking()],
      {
        kind: 'detach',
        id: 'A',
        date: TUE,
        start: at(TUE, '09:00'),
        estimateMinutes: 11 * H,
        byClock: true,
      },
      context(),
    );
    expect(rows(longer.queue).map((r) => [r.id, r.estimate, r.pieces])).toEqual([
      ['A', 9 * H, [piece(MON, '09:00', '18:00')]],
      ['new-1', 11 * H, [piece(TUE, '09:00', '20:00')]],
      ['new-2', 2 * H, [piece(WED, '09:00', '11:00')]],
    ]);
    const shorter = reflow(
      [booking()],
      { kind: 'detach', id: 'A', date: TUE, start: at(TUE, '09:00'), estimateMinutes: 7 * H },
      context(),
    );
    expect(rows(shorter.queue).map((r) => [r.id, r.estimate, r.pieces])).toEqual([
      ['A', 16 * H, [piece(MON, '09:00', '18:00'), piece(TUE, '09:00', '16:00')]],
      ['new-2', 2 * H, [piece(WED, '09:00', '11:00')]],
    ]);
  });

  it('a run glued through midnight is one: its Tuesday hour cannot be taken from its Monday (D-11)', () => {
    const a = stored('A', at(MON, '22:00'), 3 * H, { byClock: true });
    expect(() =>
      reflow([a], { kind: 'detach', id: 'A', date: TUE, start: at(TUE, '10:00') }, context()),
    ).toThrow(RangeError);
  });

  it('a run is detached whole: the midnight run of a by-clock booking over leave', () => {
    // By the clock 30 h from Mon 22:00 with Wednesday on leave: Mon 22–24 + Tue 00–24, then Thu
    // 00–04. The run of Tuesday is Monday and Tuesday; Thursday stays where it is.
    const onLeave: WorkCalendar = { ...cal, leaveDays: new Set([WED]) };
    const ctx: ReflowContext = { ...context(), calendar: onLeave };
    const a: QueuedAllocation = {
      ...stored('A', at(MON, '22:00'), 30 * H, { byClock: true }),
      pieces: [
        piece(MON, '22:00', '24:00'),
        piece(TUE, '00:00', '24:00'),
        piece(THU, '00:00', '04:00'),
      ],
    };
    const result = reflow(
      [a],
      { kind: 'detach', id: 'A', date: TUE, start: at(MON, '21:00') },
      ctx,
    );
    expect(rows(result.queue).map((r) => [r.id, r.estimate, r.pieces])).toEqual([
      ['A', 26 * H, [piece(MON, '21:00', '24:00'), piece(TUE, '00:00', '23:00')]],
      ['new-1', 4 * H, [piece(THU, '00:00', '04:00')]],
    ]);
  });
});

describe('anchor and follows (planner-tracker D-04, D-05, AC-10–AC-12)', () => {
  const saved = (result: ReturnType<typeof reflow>): QueuedAllocation[] =>
    result.queue.map((r) => ({
      id: r.id,
      projectId: r.projectId,
      title: r.title,
      start: r.start,
      estimateMinutes: r.estimateMinutes,
      pieces: plain(r.pieces),
      projectCloseDate: null,
      splitRoot: r.splitRoot,
      byClock: r.byClock,
      anchor: r.anchor,
      follows: r.follows,
    }));

  it('AC-10: pushed work returns to its anchor when the push goes away, never earlier', () => {
    const a = stored('A', at(MON, '09:00'), 2 * H, { anchor: at(MON, '09:00'), follows: false });
    const b = stored('B', at(MON, '12:00'), H, { anchor: at(MON, '12:00'), follows: false });
    const grown = reflow([a, b], { kind: 'resizeEnd', id: 'A', estimateMinutes: 4 * H }, context());
    expect(rows(grown.queue).map((r) => [r.id, r.pieces])).toEqual([
      ['A', [piece(MON, '09:00', '13:00')]],
      ['B', [piece(MON, '13:00', '14:00')]],
    ]);
    expect(grown.queue.find((r) => r.id === 'B')?.anchor).toEqual(at(MON, '12:00'));
    const shrunk = reflow(
      saved(grown),
      { kind: 'resizeEnd', id: 'A', estimateMinutes: H },
      context(),
    );
    expect(rows(shrunk.queue).map((r) => [r.id, r.pieces])).toEqual([
      ['A', [piece(MON, '09:00', '10:00')]],
      ['B', [piece(MON, '12:00', '13:00')]],
    ]);
  });

  it('AC-11: work created at the end of other work follows it both ways, across the night', () => {
    const a = stored('A', at(MON, '09:00'), 9 * H, { anchor: at(MON, '09:00'), follows: false });
    const created = reflow([a], insert('B', at(MON, '18:00'), 2 * H, false), context());
    const b = created.queue.find((r) => r.id === 'B');
    expect(b?.follows).toBe(true);
    // Ordinary B at 18:00 starts on Tuesday's window; it still follows A.
    const shorter = reflow(
      saved(created),
      { kind: 'resizeEnd', id: 'A', estimateMinutes: 8 * H },
      context(),
    );
    expect(rows(shorter.queue).map((r) => [r.id, r.pieces])).toEqual([
      ['A', [piece(MON, '09:00', '17:00')]],
      ['B', [piece(MON, '17:00', '18:00'), piece(TUE, '09:00', '10:00')]],
    ]);
  });

  it('work put after a gap is anchored and stays when the work before it shrinks', () => {
    const a = stored('A', at(MON, '09:00'), 4 * H, { anchor: at(MON, '09:00'), follows: false });
    const created = reflow([a], insert('B', at(MON, '15:00'), H, false), context());
    expect(created.queue.find((r) => r.id === 'B')?.follows).toBe(false);
    const shorter = reflow(
      saved(created),
      { kind: 'resizeEnd', id: 'A', estimateMinutes: 2 * H },
      context(),
    );
    expect(shorter.queue.find((r) => r.id === 'B')?.change).toBe('unchanged');
  });

  it('AC-12: X moved away from A1 → X → A2, the continuation A2 takes its place and joins A1', () => {
    const a = stored('A', at(MON, '09:00'), 6 * H, { anchor: at(MON, '09:00'), follows: false });
    const split = reflow([a], insert('X', at(MON, '11:00'), 2 * H, false), context());
    expect(rows(split.queue).map((r) => [r.id, r.pieces])).toEqual([
      ['A', [piece(MON, '09:00', '11:00')]],
      ['X', [piece(MON, '11:00', '13:00')]],
      ['new-1', [piece(MON, '13:00', '17:00')]],
    ]);
    const away = reflow(
      saved(split),
      { kind: 'move', id: 'X', start: at(WED, '09:00') },
      context(),
    );
    expect(rows(away.queue).map((r) => [r.id, r.estimate, r.pieces])).toEqual([
      ['A', 6 * H, [piece(MON, '09:00', '15:00')]],
      ['X', 2 * H, [piece(WED, '09:00', '11:00')]],
    ]);
  });

  it('removing anchored work hands its anchor to the work that followed it', () => {
    const a = stored('A', at(MON, '09:00'), 2 * H, { anchor: at(MON, '09:00'), follows: false });
    const x = stored('X', at(MON, '13:00'), H, { anchor: at(MON, '13:00'), follows: false });
    const b = stored('B', at(MON, '14:00'), H, { anchor: at(MON, '14:00'), follows: true });
    const result = reflow([a, x, b], { kind: 'remove', id: 'X' }, context());
    expect(rows(result.queue).map((r) => [r.id, r.pieces])).toEqual([
      ['A', [piece(MON, '09:00', '11:00')]],
      ['B', [piece(MON, '13:00', '14:00')]],
    ]);
  });
});
