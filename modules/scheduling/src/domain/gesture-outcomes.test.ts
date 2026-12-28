import { EmployeeId, ProjectId } from '@arv/kernel';
import { Either } from 'effect';
import { describe, expect, it } from 'vitest';
import { AllocationId } from './allocation';
import type { EmploymentTerms } from './capacity';
import { changeWorkAllocation, type QueueContext, WorkAllocation } from './effort-allocation';
import {
  type GestureStep,
  type GestureWindow,
  leavePositions,
  type WorkGestureInput,
  workGestureOutcomes,
} from './gesture-outcomes';
import { layout, type Scale } from './layout';
import type { WorkCalendar } from './work-calendar';

// Today is Wednesday 28 October 2026; the person works 09:00–17:00 Monday to Friday.
// The queue is A (Mon 2 Nov, 8 h) → B (Tue, 8 h) → gap (Wed) → C (Thu, 8 h).
const TODAY = '2026-10-28';
const MON = '2026-11-02';
const TUE = '2026-11-03';
const WED = '2026-11-04';
const THU = '2026-11-05';
const FRI = '2026-11-06';
const H = 60;

const uuid = (n: number) => `01933b8e-0000-7000-8000-${String(n).padStart(12, '0')}`;
const employeeId = EmployeeId.make(uuid(301));
const atlas = ProjectId.make(uuid(501));
const shut = ProjectId.make(uuid(502));

const terms = (overrides: Partial<EmploymentTerms> = {}): EmploymentTerms => ({
  contractMinutes: 40 * H,
  workingDays: [1, 2, 3, 4, 5],
  employmentStart: '2020-01-01',
  employmentEnd: null,
  ...overrides,
});
const calendar = (overrides: Partial<WorkCalendar> = {}): WorkCalendar => ({
  terms: terms(),
  holidays: new Set(),
  leaveDays: new Set(),
  workingDayStartMinute: 9 * H,
  // No reserve: these cases pin the mechanics on a window of exactly the capacity (09:00–17:00);
  // the reserve-hour window (working-day-lunch ADR-0001) is covered in work-calendar and layout.
  reserveMinutes: 0,
  ...overrides,
});

const work = (
  n: number,
  startsOn: string,
  estimateMinutes: number,
  { minute = 9 * H, projectId = atlas, cal = calendar() } = {},
) =>
  new WorkAllocation({
    kind: 'work',
    id: AllocationId.make(uuid(n)),
    employeeId,
    projectId,
    version: 1,
    startsOn,
    startsAtMinute: minute,
    estimateMinutes,
    title: null,
    pieces: layout({ date: startsOn, minute }, estimateMinutes, cal).pieces,
  });

let ids = 900;
const ctx = (overrides: Partial<QueueContext> = {}): QueueContext => ({
  today: TODAY,
  employeeId,
  calendar: calendar(),
  projectCloseDates: new Map(),
  newId: () => AllocationId.make(uuid(++ids)),
  ...overrides,
});

const A = work(1, MON, 8 * H);
const B = work(2, TUE, 8 * H);
const C = work(3, THU, 8 * H);
const QUEUE = [A, B, C];
const WEEK: GestureWindow = { from: MON, to: '2026-11-08' };

const outcomes = (overrides: Partial<WorkGestureInput> & { scale: Scale }) =>
  workGestureOutcomes({
    queue: QUEUE,
    allocation: A,
    kind: 'move',
    window: WEEK,
    ctx: ctx(),
    ...overrides,
  });
const at = (steps: ReadonlyArray<GestureStep>, n: number) => {
  const found = steps.find((s) => s.steps === n);
  if (found === undefined) throw new Error(`no position at ${n} steps`);
  return found;
};
/** The position whose start is `start` (planner-tracker D-07 lists the clock hours too). */
const startingAt = (steps: ReadonlyArray<GestureStep>, date: string, minute: number) => {
  const found = steps.find((s) => s.start.date === date && s.start.minute === minute);
  if (found === undefined) throw new Error(`no position at ${date} ${minute}`);
  return found;
};
/** The positions that keep ordinary work ordinary: starts inside the working window. */
const inWindow = (steps: ReadonlyArray<GestureStep>) => steps.filter((s) => !s.byClock);

const moved = (step: GestureStep) =>
  step.shifted.map((w) => ({
    id: w.before === null ? null : w.allocationId,
    kind: w.history.changeKind,
    startsOn: w.after?.startsOn,
  }));

describe('workGestureOutcomes — move', () => {
  it('week scale: one working day per step, the start minute kept; B, following A, takes its place (AC-09, planner-tracker D-05)', () => {
    const steps = outcomes({ scale: 'week' });
    // Mon → Tue … Fri in the window; the current Monday is not listed.
    expect(steps.map((s) => s.steps)).toEqual([1, 2, 3, 4]);
    const tue = at(steps, 1);
    expect(tue.start).toEqual({ date: TUE, minute: 9 * H });
    expect(tue.end).toEqual({ date: TUE, minute: 17 * H });
    expect(tue.estimateMinutes).toBe(8 * H);
    expect(tue.refusal).toBeNull();
    expect(tue.touchesPast).toBe(false);
    // B followed A, so it closes up to A's old start (D-05) and A lands after it; C, anchored
    // after the gap, stays.
    expect(moved(tue)).toEqual([{ id: B.id, kind: 'shifted', startsOn: MON }]);
  });

  it('day scale: every clock hour; inside the window it stays ordinary, past it it turns by the clock (planner-tracker D-12)', () => {
    const steps = outcomes({ scale: 'day' });
    // A is 8 h on a 09:00–17:00 window: only a 09:00 start keeps it inside, Tue … Fri.
    expect(inWindow(steps).map((s) => s.start)).toEqual(
      [TUE, WED, THU, FRI].map((date) => ({ date, minute: 9 * H })),
    );
    // One key press is one listed position: −n…−1, then 1…m.
    const earlier = steps.filter((s) => s.steps < 0).length;
    expect(steps.map((s) => s.steps)).toEqual(
      steps.map((_, i) => (i < earlier ? i - earlier : i - earlier + 1)),
    );
    // Tue 10:00 leaves the window at 17:00: by the clock, Tue 10:00–18:00, nothing spills into
    // Wednesday. B followed A: it takes A's old place on Monday (planner-tracker D-05).
    const tue10 = startingAt(steps, TUE, 10 * H);
    expect(tue10.byClock).toBe(true);
    expect(tue10.end).toEqual({ date: TUE, minute: 18 * H });
    expect(moved(tue10)).toEqual([{ id: B.id, kind: 'shifted', startsOn: MON }]);
    // Wed 10:00 ends Wed 18:00 by the clock and no longer reaches C on Thursday.
    expect(moved(startingAt(steps, WED, 10 * H))).toEqual([
      { id: B.id, kind: 'shifted', startsOn: MON },
    ]);
    const tue9 = startingAt(steps, TUE, 9 * H);
    expect(tue9.byClock).toBe(false);
    expect(tue9.end).toEqual({ date: TUE, minute: 17 * H });
  });

  it('quarter scale: 15 minutes per step on a one-day window, every quarter of the clock', () => {
    const steps = outcomes({ scale: 'quarter', window: { from: TUE, to: TUE } });
    // A by the clock shows on Tuesday from a Mon 16:15 start (ends Tue 00:15) up to Tue 23:45.
    expect(steps[0]?.start).toEqual({ date: MON, minute: 16 * H + 15 });
    expect(steps.at(-1)?.start).toEqual({ date: TUE, minute: 23 * H + 45 });
    expect(steps).toHaveLength(31 + 96);
    expect(steps.map((s) => s.steps)).toEqual(steps.map((_, i) => i + 1));
    // Only Tue 09:00 keeps it inside the window, ordinary.
    expect(inWindow(steps).map((s) => s.start)).toEqual([{ date: TUE, minute: 9 * H }]);
  });

  it('predicts exactly what the save does at every step', () => {
    for (const scale of ['week', 'day'] as const) {
      for (const step of outcomes({ scale })) {
        const saved = changeWorkAllocation(
          QUEUE,
          A.id,
          A.version,
          {
            startsOn: step.start.date,
            startsAtMinute: step.start.minute,
            ...(scale === 'week' ? {} : { byClock: step.byClock }),
          },
          ctx(),
        );
        if (Either.isLeft(saved)) throw saved.left;
        const own = saved.right.writes[0]?.after;
        expect(own?.kind === 'work' && own.byClock).toBe(step.byClock);
        expect(saved.right.writes.slice(1).map((w) => w.after?.startsOn)).toEqual(
          step.shifted.map((w) => w.after?.startsOn),
        );
        expect(saved.right.touchesPast).toBe(step.touchesPast);
      }
    }
  });

  it('marks steps before today touchesPast (D-09, AC-06)', () => {
    const steps = outcomes({ scale: 'week', window: { from: '2026-10-26', to: MON } });
    const past = steps.filter((s) => s.start.date < TODAY);
    expect(past.length).toBeGreaterThan(0);
    for (const s of past) expect(s.touchesPast).toBe(true);
    for (const s of steps.filter((s) => s.start.date >= TODAY)) expect(s.touchesPast).toBe(false);
  });

  it('refuses starts past the employment end and flags overflow before it (AC-08)', () => {
    const cal = calendar({ terms: terms({ employmentEnd: WED }) });
    const steps = outcomes({ scale: 'week', ctx: ctx({ calendar: cal }) });
    const thu = steps.find((s) => s.start.date === THU);
    expect(thu?.refusal).toMatchObject({
      _tag: 'AllocationTermsRulesBroken',
      rules: ['outside_employment_period'],
      lastBookableDate: WED,
    });
    expect(thu?.shifted).toEqual([]);
    // Wednesday is allowed: B and C are pushed past the end, and A ends on it.
    const wed = steps.find((s) => s.start.date === WED);
    expect(wed?.refusal).toBeNull();
    expect(wed?.overflow).toEqual({ pastEmploymentEnd: false, pastProjectClose: false });
  });

  it('refuses every step of a project closed before today', () => {
    const closed = work(4, FRI, 4 * H, { projectId: shut });
    const steps = workGestureOutcomes({
      queue: [...QUEUE, closed],
      allocation: closed,
      kind: 'move',
      scale: 'week',
      window: WEEK,
      ctx: ctx({ projectCloseDates: new Map([[shut, '2026-10-27']]) }),
    });
    expect(steps.length).toBeGreaterThan(0);
    for (const s of steps) expect(s.refusal?._tag).toBe('ProjectClosed');
  });

  it('rounds an off-grid start onto the quarter-hour grid', () => {
    const odd = work(5, FRI, 2 * H, { minute: 9 * H + 7 });
    const steps = workGestureOutcomes({
      queue: [...QUEUE, odd],
      allocation: odd,
      kind: 'move',
      scale: 'day',
      window: WEEK,
      ctx: ctx(),
    });
    for (const s of steps) expect(s.start.minute % 15).toBe(0);
    expect(steps.every((s) => s.refusal === null)).toBe(true);
  });
});

describe('workGestureOutcomes — end (right-edge resize)', () => {
  it('week scale: the end moves a working day, the estimate by its hours (AC-10)', () => {
    const steps = outcomes({ scale: 'week', kind: 'end' });
    // A ends Mon 17:00: ends on Tue … Fri; nothing earlier keeps a positive estimate in the window.
    expect(steps.map((s) => s.steps)).toEqual([1, 2, 3, 4]);
    const tue = at(steps, 1);
    expect(tue.start).toEqual({ date: MON, minute: 9 * H });
    expect(tue.estimateMinutes).toBe(16 * H);
    expect(tue.end).toEqual({ date: TUE, minute: 17 * H });
    // Growth pushes B into the gap; C stays.
    expect(moved(tue)).toEqual([{ id: B.id, kind: 'shifted', startsOn: WED }]);
  });

  it('day scale: an hour per step both ways, past the window by the clock; shrinking pulls the following B across the night (planner-tracker D-05, D-12)', () => {
    const steps = outcomes({ scale: 'day', kind: 'end' });
    const shorter = at(steps, -1);
    expect(shorter.estimateMinutes).toBe(7 * H);
    expect(shorter.end).toEqual({ date: MON, minute: 16 * H });
    expect(shorter.byClock).toBe(false);
    // B follows A across the night: it starts where A now ends, Mon 16:00.
    expect(moved(shorter)).toEqual([{ id: B.id, kind: 'shifted', startsOn: MON }]);
    // An hour longer ends Mon 18:00, past the window: by the clock, and B stays on Tuesday.
    const longer = at(steps, 1);
    expect(longer.estimateMinutes).toBe(9 * H);
    expect(longer.end).toEqual({ date: MON, minute: 18 * H });
    expect(longer.byClock).toBe(true);
    expect(moved(longer)).toEqual([]);
    // The smallest is one hour; the largest ends at Sunday's 24:00, by the clock all the way.
    expect(steps[0]?.estimateMinutes).toBe(H);
    expect(steps.at(-1)?.end).toEqual({ date: '2026-11-08', minute: 24 * H });
    expect(steps.at(-1)?.estimateMinutes).toBe(15 * H + 6 * 24 * H);
  });

  it('quarter scale: 15 minutes per step, up to 24:00', () => {
    const steps = outcomes({ scale: 'quarter', kind: 'end', window: { from: MON, to: MON } });
    expect(steps.map((s) => s.estimateMinutes)).toEqual(
      Array.from({ length: 60 }, (_, i) => (i + 1) * 15).filter((m) => m !== 8 * H),
    );
  });

  it('with the reserve hour, an end dragged to 18:00 gives 9 h, still ordinary (working-day-lunch AC-05)', () => {
    const cal = calendar({ reserveMinutes: 60 });
    const a = work(1, MON, 8 * H, { cal });
    const steps = workGestureOutcomes({
      queue: [a],
      allocation: a,
      kind: 'end',
      window: { from: MON, to: MON },
      ctx: ctx({ calendar: cal }),
      scale: 'day',
    });
    const longer = at(steps, 1);
    expect(longer.end).toEqual({ date: MON, minute: 18 * H });
    expect(longer.estimateMinutes).toBe(9 * H);
    expect(longer.byClock).toBe(false);
    expect(at(steps, 2).byClock).toBe(true);
    expect(steps.at(-1)?.end).toEqual({ date: MON, minute: 24 * H });
  });
});

/**
 * ADR-0003 / T10 budget: a 4-week table in ≤ 150 ms locally. Since planner-tracker D-07 an
 * ordinary move steps through every hour of every open day (685 positions instead of 166), and
 * run alone this chain takes about 145 ms (move) on a laptop, after memoising the date arithmetic
 * and the daily share; the resize steps are unchanged.
 *
 * The time is only measured when `GESTURE_BUDGET_MS` is set. `pnpm test` runs every workspace in
 * parallel and, on a CI runner, slowed this chain 5–7× (664–1029 ms best of five), so it checks
 * the table's shape only; CI measures the time in its own step with nothing else running
 * (`pnpm --filter @arv/scheduling test:budget`, 600 ms: the budget with headroom for slower
 * hardware). Set `GESTURE_BUDGET_MS=150` to check the bare budget on a laptop.
 */
const BUDGET_MS = Number(process.env.GESTURE_BUDGET_MS);

describe('workGestureOutcomes — budget (ADR-0003: ≤ 150 ms for a 4-week table)', () => {
  // 40 back-to-back working days from Monday: every step ripples the whole chain behind it.
  const days: string[] = [];
  for (let d = new Date(`${MON}T00:00:00Z`); days.length < 40; d.setUTCDate(d.getUTCDate() + 1)) {
    if (d.getUTCDay() % 6 !== 0) days.push(d.toISOString().slice(0, 10));
  }
  const chain = days.map((date, i) => work(100 + i, date, 8 * H));
  const head = chain[0] as WorkAllocation;
  const window = { from: MON, to: '2026-11-29' };
  const compute = (kind: 'move' | 'end') => () =>
    workGestureOutcomes({
      queue: chain,
      allocation: head,
      kind,
      scale: 'day',
      window,
      ctx: ctx(),
    });

  it('computes the hour-scale table of a 40-allocation contiguous chain', () => {
    for (const kind of ['move', 'end'] as const) {
      const steps = compute(kind)();
      expect(steps.length).toBeGreaterThan(150);
      expect(steps.length).toBeLessThanOrEqual(700);
    }
  });

  it.runIf(Number.isFinite(BUDGET_MS))('computes the table in time', () => {
    for (const kind of ['move', 'end'] as const) {
      const run = compute(kind);
      const steps = run();
      // The best of five warm runs: the cost of the computation, not of a busy test machine.
      const runs = [0, 1, 2, 3, 4].map(() => {
        const started = performance.now();
        run();
        return performance.now() - started;
      });
      expect(Math.min(...runs), `${kind}: ${steps.length} steps`).toBeLessThan(BUDGET_MS);
    }
  });
});

describe('leavePositions', () => {
  it('moves by working days keeping the count, and resizes the last day', () => {
    const leave = { startsOn: MON, endsOn: TUE };
    const cal = { terms: terms(), holidays: new Set([WED]) };
    const moves = leavePositions(leave, 'move', WEEK, cal);
    // Wednesday is a holiday: one step later is Tue + Thu.
    expect(moves.find((p) => p.steps === 1)).toEqual({ steps: 1, startsOn: TUE, endsOn: THU });
    const ends = leavePositions(leave, 'end', WEEK, cal);
    expect(ends.map((p) => p.endsOn)).toEqual([MON, THU, FRI]);
    expect(ends.map((p) => p.steps)).toEqual([-1, 1, 2]);
  });
});

describe('the views with hours take the grabbed day (planner-tracker D-11, D-12)', () => {
  // M: Mon 09–17, Tue 09–17, Wed 09–13 (20 h over 09:00–17:00), nothing else.
  const M = work(10, MON, 20 * H);
  const grab = (overrides: Partial<WorkGestureInput> = {}) =>
    workGestureOutcomes({
      queue: [M],
      allocation: M,
      kind: 'move',
      scale: 'day',
      window: WEEK,
      ctx: ctx(),
      day: TUE,
      ...overrides,
    });
  const piecesOf = (step: GestureStep) =>
    step.shifted.map((w) =>
      w.after?.kind === 'work'
        ? [
            w.history.changeKind,
            w.after.pieces.map((p) => [p.date, p.startsAtMinute, p.endsAtMinute]),
          ]
        : [w.history.changeKind],
    );

  it('AC-27: Tuesday moved an hour later turns by the clock, 10:00–18:00; Monday and Wednesday stay', () => {
    const step = startingAt(grab(), TUE, 10 * H);
    expect(step.end).toEqual({ date: TUE, minute: 18 * H });
    expect(step.estimateMinutes).toBe(8 * H);
    expect(step.byClock).toBe(true);
    expect(piecesOf(step)).toEqual([
      ['split', [[MON, 9 * H, 17 * H]]],
      ['created', [[WED, 9 * H, 13 * H]]],
    ]);
  });

  it('AC-28: Tuesday resized to 19:00 by the clock; to 15:00 it stays ordinary and rejoins Monday', () => {
    const steps = grab({ kind: 'end' });
    const longer = steps.find((s) => s.end.date === TUE && s.end.minute === 19 * H);
    expect(longer?.estimateMinutes).toBe(10 * H);
    expect(longer?.byClock).toBe(true);
    expect(longer && piecesOf(longer)).toEqual([
      ['split', [[MON, 9 * H, 17 * H]]],
      ['created', [[WED, 9 * H, 13 * H]]],
    ]);
    const shorter = steps.find((s) => s.end.date === TUE && s.end.minute === 15 * H);
    expect(shorter?.estimateMinutes).toBe(6 * H);
    expect(shorter?.byClock).toBe(false);
    expect(shorter?.start).toEqual({ date: TUE, minute: 9 * H });
    expect(shorter && piecesOf(shorter)).toEqual([
      [
        'joined',
        [
          [MON, 9 * H, 17 * H],
          [TUE, 9 * H, 15 * H],
        ],
      ],
      ['created', [[WED, 9 * H, 13 * H]]],
    ]);
  });

  it('left out, a move takes the first run and a resize the last', () => {
    const move = startingAt(grab({ day: undefined }), MON, 10 * H);
    expect(move.byClock).toBe(true);
    expect(piecesOf(move)).toEqual([
      [
        'created',
        [
          [TUE, 9 * H, 17 * H],
          [WED, 9 * H, 13 * H],
        ],
      ],
    ]);
    const end = at(grab({ day: undefined, kind: 'end' }), 1);
    expect(end.start).toEqual({ date: WED, minute: 9 * H });
    expect(end.estimateMinutes).toBe(5 * H);
  });

  it('AC-29: a run glued through midnight moves whole, grabbed by either day', () => {
    const N = new WorkAllocation({
      ...work(11, MON, 4 * H, { minute: 22 * H }),
      byClock: true,
      pieces: layout({ date: MON, minute: 22 * H }, 4 * H, calendar(), true).pieces,
    });
    const byTuesday = workGestureOutcomes({
      queue: [N],
      allocation: N,
      kind: 'move',
      scale: 'day',
      window: WEEK,
      ctx: ctx(),
      day: TUE,
    });
    const later = startingAt(byTuesday, MON, 23 * H);
    expect(later.end).toEqual({ date: TUE, minute: 3 * H });
    expect(later.shifted).toEqual([]);
    const earlier = startingAt(
      workGestureOutcomes({
        queue: [N],
        allocation: N,
        kind: 'move',
        scale: 'day',
        window: WEEK,
        ctx: ctx(),
        day: MON,
      }),
      MON,
      20 * H,
    );
    expect(earlier.end).toEqual({ date: MON, minute: 24 * H });
    expect(earlier.byClock).toBe(true);
  });

  it('AC-30: a by-clock block put back inside the window turns ordinary', () => {
    const E = new WorkAllocation({
      ...work(12, MON, 3 * H, { minute: 20 * H }),
      byClock: true,
      pieces: [{ date: MON, startsAtMinute: 20 * H, endsAtMinute: 23 * H }],
    });
    const step = startingAt(
      workGestureOutcomes({
        queue: [E],
        allocation: E,
        kind: 'move',
        scale: 'day',
        window: WEEK,
        ctx: ctx(),
      }),
      TUE,
      10 * H,
    );
    expect(step.byClock).toBe(false);
    expect(step.end).toEqual({ date: TUE, minute: 13 * H });
  });

  it('AC-31: the weeks board moves the whole booking a working day and keeps it ordinary', () => {
    const step = at(grab({ scale: 'week' }), 1);
    expect(step.start).toEqual({ date: TUE, minute: 9 * H });
    expect(step.byClock).toBe(false);
    expect(step.estimateMinutes).toBe(20 * H);
    expect(step.shifted).toEqual([]);
  });

  it('change command: the detached day lands at its new start, Monday keeps its id', () => {
    const update = Either.getOrThrow(
      changeWorkAllocation(
        [M],
        M.id,
        1,
        { detachDay: TUE, startsOn: THU, startsAtMinute: 9 * H },
        ctx(),
      ),
    );
    const rows = update.writes.map((w) => [
      w.allocationId === M.id ? 'M' : 'new',
      w.history.changeKind,
      w.after?.kind === 'work' ? w.after.pieces.map((p) => p.date) : null,
    ]);
    expect(rows).toEqual([
      ['M', 'split', [MON]],
      ['new', 'created', [WED]],
      ['new', 'created', [THU]],
    ]);
  });

  it('refuses a day the allocation does not hold; a booking of one run takes the change whole', () => {
    const notHeld = changeWorkAllocation(
      [M],
      M.id,
      1,
      { detachDay: FRI, startsOn: FRI, startsAtMinute: 9 * H },
      ctx(),
    );
    expect(Either.isLeft(notHeld) && notHeld.left._tag).toBe('AllocationTermsRulesBroken');
    const whole = Either.getOrThrow(
      changeWorkAllocation(
        [A],
        A.id,
        1,
        { detachDay: MON, startsOn: TUE, startsAtMinute: 9 * H },
        ctx(),
      ),
    );
    expect(whole.writes.map((w) => [w.allocationId, w.after?.startsOn])).toEqual([[A.id, TUE]]);
  });

  it('a follower resized past the window turns by the clock where it is, not at the evening end before it', () => {
    // B was put at A's end (Mon 17:00) and laid out from Tue 09:00; it follows A.
    const followsA = new WorkAllocation({
      ...B,
      anchor: { date: TUE, minute: 9 * H },
      follows: true,
    });
    const longer = at(
      workGestureOutcomes({
        queue: [A, followsA, C],
        allocation: followsA,
        kind: 'end',
        scale: 'quarter',
        window: { from: TUE, to: TUE },
        ctx: ctx(),
      }),
      1,
    );
    expect(longer).toMatchObject({
      start: { date: TUE, minute: 9 * H },
      end: { date: TUE, minute: 17 * H + 15 },
      byClock: true,
    });
  });

  it('a day the booking has no piece on (a stale view) takes the whole booking', () => {
    const step = startingAt(grab({ day: FRI }), TUE, 9 * H);
    expect(step.estimateMinutes).toBe(20 * H);
    expect(step.shifted).toEqual([]);
  });

  it('a run put back as it was writes nothing', () => {
    const same = Either.getOrThrow(
      changeWorkAllocation(
        [M],
        M.id,
        1,
        { detachDay: TUE, startsOn: TUE, startsAtMinute: 9 * H },
        ctx(),
      ),
    );
    expect(same.writes).toEqual([]);
  });
});
