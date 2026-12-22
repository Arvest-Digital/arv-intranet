import { EmployeeId, ProjectId } from '@arv/kernel';
import { Either } from 'effect';
import { describe, expect, it } from 'vitest';
import { AllocationId } from './allocation';
import type { EmploymentTerms, IsoDate } from './capacity';
import {
  type AllocationWrite,
  changeWorkAllocation,
  createWorkAllocation,
  type QueueContext,
  type QueueUpdate,
  recalculateQueue,
  removeWorkAllocation,
  WorkAllocation,
} from './effort-allocation';
import { type DayPiece, layoutPastLimits } from './layout';
import type { WorkCalendar } from './work-calendar';

// Joining split parts back (schedule-effort-allocations D-20, AC-23; T30). Every case goes through
// the save's own command, so what is joined here is what a save stores.

const LAST_FRI = '2026-11-13';
const MON = '2026-11-16'; // today
const TUE = '2026-11-17';
const WED = '2026-11-18';
const THU = '2026-11-19';
const FRI = '2026-11-20';
const NEXT_MON = '2026-11-23';
const NEXT_TUE = '2026-11-24';

const uuid = (n: number) => `01933b8e-0000-7000-8000-${String(n).padStart(12, '0')}`;
const aid = (n: number) => AllocationId.make(uuid(n));
const employeeId = EmployeeId.make(uuid(301));
const projectA = ProjectId.make(uuid(501));
const projectX = ProjectId.make(uuid(503));
const closedProject = ProjectId.make(uuid(504));

const H = 60;
const minute = (hhmm: string): number => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};
const piece = (date: string, from: string, to: string): DayPiece => ({
  date,
  startsAtMinute: minute(from),
  endsAtMinute: minute(to),
});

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
  reserveMinutes: 0,
  ...overrides,
});

/** A stored work allocation laid out from its start, as a save would have stored it. */
const work = (
  n: number,
  projectId: ProjectId,
  startsOn: IsoDate,
  startsAt: string,
  estimateMinutes: number,
  options: { splitRoot?: number; title?: string | null; cal?: WorkCalendar } = {},
) =>
  new WorkAllocation({
    id: aid(n),
    employeeId,
    projectId,
    version: 1,
    startsOn,
    startsAtMinute: minute(startsAt),
    estimateMinutes,
    title: options.title === undefined ? 'Discovery' : options.title,
    splitRoot: options.splitRoot === undefined ? null : aid(options.splitRoot),
    pieces: layoutPastLimits(
      { date: startsOn, minute: minute(startsAt) },
      estimateMinutes,
      options.cal ?? calendar(),
    ).pieces.map((p) => ({
      date: p.date,
      startsAtMinute: p.startsAtMinute,
      endsAtMinute: p.endsAtMinute,
    })),
  });

const context = (overrides: Partial<Omit<QueueContext, 'newId'>> = {}): QueueContext => {
  let n = 900;
  return {
    today: MON,
    employeeId,
    calendar: calendar(),
    projectCloseDates: new Map(),
    newId: () => {
      n += 1;
      return aid(n);
    },
    ...overrides,
  };
};

const right = <A, E>(either: Either.Either<A, E>): A =>
  Either.getOrThrowWith(either, (e) => new Error(`expected Right, got ${JSON.stringify(e)}`));

const writeOf = (update: QueueUpdate, id: string): AllocationWrite => {
  const found = update.writes.find((w) => w.allocationId === id);
  if (found === undefined) throw new Error(`no write for ${id}`);
  return found;
};

const afterOf = (update: QueueUpdate, id: string) => {
  const after = writeOf(update, id).after;
  if (after?.kind !== 'work') throw new Error(`${id} is not stored as work after the save`);
  return after;
};

const plain = (pieces: ReadonlyArray<DayPiece>) =>
  pieces.map((p) => ({
    date: p.date,
    startsAtMinute: p.startsAtMinute,
    endsAtMinute: p.endsAtMinute,
  }));

/** The person's work after the save: the stored queue with the writes applied. */
const queueAfter = (queue: ReadonlyArray<WorkAllocation>, update: QueueUpdate) => {
  const written = new Map(update.writes.map((w) => [w.allocationId as string, w]));
  const kept = queue.flatMap((a) => {
    const w = written.get(a.id);
    if (w === undefined) return [a];
    return w.after?.kind === 'work' ? [w.after] : [];
  });
  const inserted = update.writes.flatMap((w) =>
    w.before === null && w.after?.kind === 'work' ? [w.after] : [],
  );
  return [...kept, ...inserted].sort((a, b) =>
    a.startsOn === b.startsOn
      ? a.startsAtMinute - b.startsAtMinute
      : a.startsOn < b.startsOn
        ? -1
        : 1,
  );
};

/** The join's own two entries: the kept part `joined`, the later part `removed` via join. */
const expectJoined = (update: QueueUpdate, keptId: string, goneId: string) => {
  const kept = writeOf(update, keptId);
  expect(kept.history.changeKind).toBe('joined');
  expect(kept.history.joinedInto).toBeNull();
  const gone = writeOf(update, goneId);
  expect(gone.after).toBeNull();
  expect(gone.history).toMatchObject({
    changeKind: 'removed',
    after: null,
    splitOf: null,
    joinedInto: keptId,
  });
};

describe('split lineage (D-06, D-20)', () => {
  it('a part a split makes is rooted at the allocation split; a part of a part keeps that root', () => {
    const a = work(1, projectA, MON, '09:00', 16 * H);
    const first = right(
      createWorkAllocation(
        [a],
        {
          projectId: projectX,
          isLeaveProject: false,
          startsOn: MON,
          startsAtMinute: 13 * H,
          estimateMinutes: 2 * H,
          title: null,
        },
        context(),
      ),
    );
    const part = afterOf(first, aid(902));
    expect(part).toMatchObject({ splitRoot: aid(1) });
    expect(writeOf(first, aid(902)).history.splitOf).toBe(aid(1));
    expect(afterOf(first, aid(1)).splitRoot).toBeNull();

    // The part is split again: its own part is rooted at the original, split off from the part.
    const queue = queueAfter([a], first);
    const ctx = context();
    ctx.newId(); // 901
    ctx.newId(); // 902
    const second = right(
      createWorkAllocation(
        queue,
        {
          projectId: projectX,
          isLeaveProject: false,
          startsOn: TUE,
          startsAtMinute: 13 * H,
          estimateMinutes: 1 * H,
          title: null,
        },
        ctx,
      ),
    );
    const grandPart = second.writes.find((w) => w.before === null && w.history.splitOf !== null);
    expect(grandPart?.history.splitOf).toBe(aid(902));
    expect(grandPart?.after).toMatchObject({ splitRoot: aid(1) });
  });
});

describe('join split parts (D-20, AC-23)', () => {
  it('AC-23: A1 → X → A2 with X moved out of the chain joins A1 and A2 (estimate summed, laid out from A1’s start)', () => {
    // A (Mon 09–17 + Tue 09–13, 12 h) was split by X on Mon 13:00: A1 Mon 09–13, X Mon 13–17,
    // A2 Tue 09–17.
    const a1 = work(1, projectA, MON, '09:00', 4 * H);
    const x = work(2, projectX, MON, '13:00', 4 * H, { title: 'X' });
    const a2 = work(3, projectA, TUE, '09:00', 8 * H, { splitRoot: 1 });
    const update = right(
      changeWorkAllocation(
        [a1, x, a2],
        aid(2),
        1,
        { startsOn: FRI, startsAtMinute: 9 * H },
        context(),
      ),
    );
    expectJoined(update, aid(1), aid(3));
    const kept = afterOf(update, aid(1));
    expect(kept).toMatchObject({
      startsOn: MON,
      startsAtMinute: 9 * H,
      estimateMinutes: 12 * H,
      projectId: projectA,
      title: 'Discovery',
      version: 2,
    });
    // Laid out from A1's start: it fills X's old slot.
    expect(plain(kept.pieces)).toEqual([
      piece(MON, '09:00', '17:00'),
      piece(TUE, '09:00', '13:00'),
    ]);
    expect(writeOf(update, aid(1)).history.before).toMatchObject({ estimateMinutes: 4 * H });
    expect(writeOf(update, aid(1)).history.after).toMatchObject({ estimateMinutes: 12 * H });
    expect(update.touchesPast).toBe(false);
    expect(queueAfter([a1, x, a2], update).map((a) => a.id)).toEqual([aid(1), aid(2)]);
  });

  it('AC-23: X moved after A2 makes A1 and A2 neighbours: they join', () => {
    const a1 = work(1, projectA, MON, '09:00', 4 * H);
    const x = work(2, projectX, MON, '13:00', 4 * H, { title: 'X' });
    const a2 = work(3, projectA, TUE, '09:00', 8 * H, { splitRoot: 1 });
    const update = right(
      changeWorkAllocation(
        [a1, x, a2],
        aid(2),
        1,
        { startsOn: WED, startsAtMinute: 9 * H },
        context(),
      ),
    );
    expectJoined(update, aid(1), aid(3));
    expect(afterOf(update, aid(1)).estimateMinutes).toBe(12 * H);
  });

  it('AC-23: removing X between A1 and A2 joins them on the same save', () => {
    const a1 = work(1, projectA, MON, '09:00', 4 * H);
    const x = work(2, projectX, MON, '13:00', 4 * H, { title: 'X' });
    const a2 = work(3, projectA, TUE, '09:00', 8 * H, { splitRoot: 1 });
    const update = right(removeWorkAllocation([a1, x, a2], aid(2), 1, context()));
    expectJoined(update, aid(1), aid(3));
    expect(plain(afterOf(update, aid(1)).pieces)).toEqual([
      piece(MON, '09:00', '17:00'),
      piece(TUE, '09:00', '13:00'),
    ]);
    expect(queueAfter([a1, x, a2], update).map((a) => a.id)).toEqual([aid(1)]);
  });

  it('AC-23: the parts of a double split join transitively', () => {
    // A split twice: A1 → X → A2 → Y → A3, A2 and A3 both rooted at A (= A1).
    const a1 = work(1, projectA, MON, '09:00', 4 * H);
    const x = work(2, projectX, MON, '13:00', 4 * H, { title: 'X' });
    const a2 = work(3, projectA, TUE, '09:00', 4 * H, { splitRoot: 1 });
    const y = work(4, projectX, TUE, '13:00', 4 * H, { title: 'Y' });
    const a3 = work(5, projectA, WED, '09:00', 4 * H, { splitRoot: 1 });
    // Y goes first: A2 and A3 become neighbours and join into A2.
    const first = right(removeWorkAllocation([a1, x, a2, y, a3], aid(4), 1, context()));
    expectJoined(first, aid(3), aid(5));
    const afterFirst = queueAfter([a1, x, a2, y, a3], first);
    expect(afterFirst.map((a) => a.id)).toEqual([aid(1), aid(2), aid(3)]);
    // Then X goes: what is left of A joins into one allocation.
    const second = right(removeWorkAllocation(afterFirst, aid(2), 1, context()));
    expectJoined(second, aid(1), aid(3));
    const [only, ...rest] = queueAfter(afterFirst, second);
    expect(rest).toEqual([]);
    expect(only).toMatchObject({ id: aid(1), estimateMinutes: 12 * H });
  });

  it('AC-23: three neighbouring parts of one split join into the first on one save', () => {
    // Old data: three parts already side by side; any save in the chain joins them all.
    const a1 = work(1, projectA, MON, '09:00', 4 * H);
    const a2 = work(2, projectA, MON, '13:00', 4 * H, { splitRoot: 1 });
    const a3 = work(3, projectA, TUE, '09:00', 4 * H, { splitRoot: 1 });
    const update = right(
      createWorkAllocation(
        [a1, a2, a3],
        {
          projectId: projectX,
          isLeaveProject: false,
          startsOn: FRI,
          startsAtMinute: 9 * H,
          estimateMinutes: 4 * H,
          title: null,
        },
        context(),
      ),
    );
    expectJoined(update, aid(1), aid(2));
    expect(writeOf(update, aid(3)).history.joinedInto).toBe(aid(1));
    expect(afterOf(update, aid(1))).toMatchObject({ estimateMinutes: 12 * H });
    expect(plain(afterOf(update, aid(1)).pieces)).toEqual([
      piece(MON, '09:00', '17:00'),
      piece(TUE, '09:00', '13:00'),
    ]);
    // The pieces did not move: joining them changes nothing before today.
    expect(update.touchesPast).toBe(false);
  });

  describe('neighbours join when no free working time lies between them, across days (planner-tracker D-02)', () => {
    const saveAfar = (a1: WorkAllocation, a2: WorkAllocation, ctx: QueueContext) =>
      right(
        createWorkAllocation(
          [a1, a2],
          {
            projectId: projectX,
            isLeaveProject: false,
            startsOn: '2026-12-14',
            startsAtMinute: 9 * H,
            estimateMinutes: 1 * H,
            title: null,
          },
          ctx,
        ),
      );

    const staysApart = (a1: WorkAllocation, a2: WorkAllocation, ctx: QueueContext) => {
      const update = saveAfar(a1, a2, ctx);
      // Only the new allocation is written: the parts are left as they are.
      expect(update.writes.map((w) => w.allocationId)).toEqual([aid(901)]);
    };

    const joinAcross = (
      a1: WorkAllocation,
      a2: WorkAllocation,
      ctx: QueueContext,
      expected: ReadonlyArray<DayPiece>,
    ) => {
      const update = saveAfar(a1, a2, ctx);
      expectJoined(update, a1.id, a2.id);
      expect(plain(afterOf(update, a1.id).pieces)).toEqual(expected);
      // The kept part takes the whole joined estimate.
      expect(afterOf(update, a1.id).estimateMinutes).toBe(a1.estimateMinutes + a2.estimateMinutes);
    };

    it('a free hour on one day that nothing left stays apart (amended D-20: only touching or vacated time)', () => {
      staysApart(
        work(1, projectA, MON, '09:00', 3 * H),
        work(2, projectA, MON, '13:00', 4 * H, { splitRoot: 1 }),
        context(),
      );
    });

    it('a free morning on the next day stays apart', () => {
      staysApart(
        work(1, projectA, MON, '13:00', 4 * H),
        work(2, projectA, TUE, '13:00', 2 * H, { splitRoot: 1 }),
        context(),
      );
    });

    it('a day end joins', () => {
      joinAcross(
        work(1, projectA, MON, '13:00', 4 * H),
        work(2, projectA, TUE, '09:00', 2 * H, { splitRoot: 1 }),
        context(),
        [piece(MON, '13:00', '17:00'), piece(TUE, '09:00', '11:00')],
      );
    });

    it('a weekend joins', () => {
      joinAcross(
        work(1, projectA, FRI, '13:00', 4 * H),
        work(2, projectA, NEXT_MON, '09:00', 2 * H, { splitRoot: 1 }),
        context(),
        [piece(FRI, '13:00', '17:00'), piece(NEXT_MON, '09:00', '11:00')],
      );
    });

    it('leave joins', () => {
      const cal = calendar({ leaveDays: new Set([WED]) });
      joinAcross(
        work(1, projectA, TUE, '13:00', 4 * H, { cal }),
        work(2, projectA, THU, '09:00', 2 * H, { splitRoot: 1, cal }),
        context({ calendar: cal }),
        [piece(TUE, '13:00', '17:00'), piece(THU, '09:00', '11:00')],
      );
    });
  });

  it('two never-split allocations with the same project and title stay apart', () => {
    const b1 = work(1, projectA, MON, '09:00', 2 * H);
    const x = work(2, projectX, MON, '11:00', 2 * H, { title: 'X' });
    const b2 = work(3, projectA, MON, '13:00', 2 * H);
    const update = right(removeWorkAllocation([b1, x, b2], aid(2), 1, context()));
    expect(update.writes.map((w) => [w.allocationId, w.history.changeKind])).toEqual([
      [aid(2), 'removed'],
      [aid(3), 'shifted'],
    ]);
    expect(queueAfter([b1, x, b2], update).map((a) => a.id)).toEqual([aid(1), aid(3)]);
  });

  it('parts of two different splits stay apart', () => {
    const a1 = work(1, projectA, MON, '09:00', 4 * H);
    const b2 = work(2, projectA, MON, '13:00', 4 * H, { splitRoot: 7 });
    const update = right(
      createWorkAllocation(
        [a1, b2],
        {
          projectId: projectX,
          isLeaveProject: false,
          startsOn: FRI,
          startsAtMinute: 9 * H,
          estimateMinutes: 1 * H,
          title: null,
        },
        context(),
      ),
    );
    expect(update.writes.map((w) => w.allocationId)).toEqual([aid(901)]);
  });

  it('a split part moved by hand next to its sibling joins it: the earlier stays', () => {
    const a1 = work(1, projectA, MON, '09:00', 2 * H);
    const x = work(2, projectX, MON, '11:00', 2 * H, { title: 'X' });
    const a2 = work(3, projectA, MON, '13:00', 4 * H, { splitRoot: 1 });
    // A2 dropped at A1's end: it goes in before X, and joins A1.
    const update = right(
      changeWorkAllocation(
        [a1, x, a2],
        aid(3),
        1,
        { startsOn: MON, startsAtMinute: 11 * H },
        context(),
      ),
    );
    expectJoined(update, aid(1), aid(3));
    // The operation's own write comes first: A2's removal via join.
    expect(update.writes[0]?.allocationId).toBe(aid(3));
    expect(update.allocation).toBeNull();
    expect(afterOf(update, aid(1))).toMatchObject({ startsOn: MON, estimateMinutes: 6 * H });
    // X is pushed behind the joined allocation.
    expect(afterOf(update, aid(2))).toMatchObject({ startsOn: MON, startsAtMinute: 15 * H });
  });

  it('the original moved by hand next to its later part takes it', () => {
    const a1 = work(1, projectA, MON, '09:00', 2 * H);
    const x = work(2, projectX, MON, '11:00', 2 * H, { title: 'X' });
    const a2 = work(3, projectA, MON, '15:00', 2 * H, { splitRoot: 1 });
    // A1 moves to Mon 13:00, right before A2 (a free slot between X and A2).
    const update = right(
      changeWorkAllocation(
        [a1, x, a2],
        aid(1),
        1,
        { startsOn: MON, startsAtMinute: 13 * H },
        context(),
      ),
    );
    expectJoined(update, aid(1), aid(3));
    expect(update.allocation).toMatchObject({
      id: aid(1),
      startsOn: MON,
      startsAtMinute: 13 * H,
      estimateMinutes: 4 * H,
    });
  });

  it('a part created by the same save and its stored sibling join: the stored one is removed via join', () => {
    // X lands inside A1 and is moved out of A1/A2's way in one drag: A1 → X → A1b, then A1b and A2
    // are neighbours (A1b new, A2 stored).
    const a1 = work(1, projectA, MON, '09:00', 2 * H);
    const x = work(2, projectX, MON, '11:00', 2 * H, { title: 'X' });
    const a2 = work(3, projectA, MON, '13:00', 2 * H, { splitRoot: 1 });
    const update = right(
      changeWorkAllocation(
        [a1, x, a2],
        aid(2),
        1,
        { startsOn: MON, startsAtMinute: 10 * H },
        context(),
      ),
    );
    const created = update.writes.find((w) => w.before === null);
    expect(created?.history).toMatchObject({ changeKind: 'created', splitOf: aid(1) });
    expect(created?.after).toMatchObject({ splitRoot: aid(1), estimateMinutes: 3 * H });
    expect(writeOf(update, aid(3)).history.joinedInto).toBe(created?.allocationId);
  });

  it('a fixed block between two parts keeps them apart', () => {
    const a1 = work(1, projectA, MON, '09:00', 4 * H);
    const fixed = work(2, closedProject, MON, '13:00', 4 * H, { title: null });
    const a2 = work(3, projectA, TUE, '09:00', 4 * H, { splitRoot: 1 });
    const update = right(
      createWorkAllocation(
        [a1, fixed, a2],
        {
          projectId: projectX,
          isLeaveProject: false,
          startsOn: FRI,
          startsAtMinute: 9 * H,
          estimateMinutes: 1 * H,
          title: null,
        },
        context({ projectCloseDates: new Map([[closedProject, LAST_FRI]]) }),
      ),
    );
    expect(update.writes.map((w) => w.allocationId)).toEqual([aid(901)]);
  });

  it('a join that closes a gap before today touches the past and asks to confirm', () => {
    // X between A1 and A2 last Monday is moved away: the hole it leaves is closed by the join.
    const lastMon = '2026-11-09';
    const a1 = work(1, projectA, lastMon, '09:00', 4 * H);
    const x = work(3, projectX, lastMon, '13:00', 2 * H);
    const a2 = work(2, projectA, lastMon, '15:00', 2 * H, { splitRoot: 1 });
    const update = right(
      changeWorkAllocation(
        [a1, x, a2],
        aid(3),
        1,
        { startsOn: FRI, startsAtMinute: 9 * H },
        context(),
      ),
    );
    expectJoined(update, aid(1), aid(2));
    expect(writeOf(update, aid(1)).touchesPast).toBe(true);
    expect(writeOf(update, aid(2)).touchesPast).toBe(true);
    expect(update.touchesPast).toBe(true);
  });

  it('an event never joins away a part with days before today (D-08)', () => {
    const a1 = work(1, projectA, LAST_FRI, '13:00', 4 * H);
    const a2 = work(2, projectA, MON, '09:00', 4 * H, { splitRoot: 1 });
    const a3 = work(3, projectA, MON, '13:00', 4 * H, { splitRoot: 1 });
    // A holiday on next Tuesday: the queue is laid out again from today.
    const after = calendar({ holidays: new Set([NEXT_TUE]) });
    const update = right(
      recalculateQueue([a1, a2, a3], calendar(), MON, context({ calendar: after })),
    );
    // A2 (today on) joins A1 (before today) over the weekend, which holds no free working time
    // (planner-tracker D-02): A1's past pieces stay, A2's minutes follow from today. A3 joins too,
    // transitively.
    expectJoined(update, aid(1), aid(2));
    expect(writeOf(update, aid(3)).history.joinedInto).toBe(aid(1));
    expect(plain(afterOf(update, aid(1)).pieces)).toEqual([
      piece(LAST_FRI, '13:00', '17:00'),
      piece(MON, '09:00', '17:00'),
    ]);
    expect(update.touchesPast).toBe(false);

    // A part that itself lies before today is never removed by an event, even touching its sibling
    // across a day end.
    const b1 = work(1, projectA, '2026-11-12', '09:00', 8 * H);
    const b2 = work(2, projectA, LAST_FRI, '09:00', 4 * H, { splitRoot: 1 });
    const event = right(recalculateQueue([b1, b2], calendar(), MON, context({ calendar: after })));
    expect(event.writes).toEqual([]);
  });
});
