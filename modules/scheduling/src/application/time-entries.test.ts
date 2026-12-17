import type { Actor, EmployeeId, ProjectId } from '@arv/kernel';
import { Effect, Either, Layer } from 'effect';
import { beforeEach, describe, expect, it } from 'vitest';
import type { WorkAllocation } from '../domain/effort-allocation';
import { EDIT_ALLOCATIONS } from '../permissions';
import { createAllocation, removeAllocation } from './allocations';
import { makeSchedulingFakes, type SchedulingFakes, TODAY } from './testing';
import {
  changeTimeEntry,
  listTimeEntries,
  logTime,
  logTimeUntilNow,
  removeTimeEntry,
  startTimer,
  stopTimer,
} from './time-entries';

// Planner-tracker D-09 (stage 5): logged time kept apart from the plan. Today is 28 Oct 2026; the
// fake clock says noon unless a test moves it.

const H = 60;
const at = (minute: number, date = TODAY) => ({ date, minute });

let fakes: SchedulingFakes;
let planner: Actor;
let ann: EmployeeId;
let atlas: ProjectId;

const run = <A, E, R>(effect: Effect.Effect<A, E, R>, actor: Actor = planner) =>
  Effect.runPromise(
    Effect.either(
      effect.pipe(Effect.provide(Layer.merge(fakes.layer, fakes.as(actor)))) as Effect.Effect<
        A,
        E,
        never
      >,
    ),
  );
const right = <A, E>(result: Either.Either<A, E>): A => {
  if (Either.isLeft(result)) throw new Error(`expected success, got ${String(result.left)}`);
  return result.right;
};
const left = <A, E>(result: Either.Either<A, E>): E => {
  if (Either.isRight(result)) throw new Error('expected a failure');
  return result.left;
};

const booked = async (startsAtMinute = 9 * H) =>
  right(
    await run(
      createAllocation({
        employeeId: ann,
        projectId: atlas,
        startsOn: TODAY,
        startsAtMinute,
        estimateMinutes: 3 * H,
        title: null,
        byClock: true,
        confirmPast: true,
      }),
    ),
  ).stored.allocation as WorkAllocation;

beforeEach(() => {
  fakes = makeSchedulingFakes();
  planner = fakes.user([EDIT_ALLOCATIONS]);
  ann = fakes.seedResource({ fullName: 'Ann' }).employeeId;
  atlas = fakes.seedProject({ name: 'Atlas' }).id;
});

describe('logged time (planner-tracker D-09)', () => {
  it('starts a timer at now and stops it later: the minutes are logged, the plan untouched', async () => {
    const a = await booked(11 * H);
    const started = right(await run(startTimer(a.id)));
    expect(started).toMatchObject({ loggedMinutes: 0, runningSince: at(12 * H) });
    fakes.clock.minute = 13 * H + 40;
    const stopped = right(await run(stopTimer(a.id)));
    expect(stopped).toMatchObject({ loggedMinutes: 100, runningSince: null });
    expect(stopped.entries).toHaveLength(1);
    // The plan stays the baseline.
    expect(fakes.effortAllocation(a.id)?.allocation).toMatchObject({ estimateMinutes: 3 * H });
  });

  it('starting a timer on other work stops the running one there', async () => {
    const a = await booked(9 * H);
    const b = await booked(12 * H);
    right(await run(startTimer(a.id)));
    fakes.clock.minute = 12 * H + 30;
    right(await run(startTimer(b.id)));
    expect(right(await run(listTimeEntries(a.id)))).toMatchObject({
      loggedMinutes: 30,
      runningSince: null,
    });
    expect(right(await run(listTimeEntries(b.id)))).toMatchObject({
      runningSince: at(12 * H + 30),
    });
  });

  it('logs a span, and refuses one in the future or sharing time', async () => {
    const a = await booked();
    right(await run(logTime(a.id, { start: at(9 * H), end: at(10 * H) })));
    expect(left(await run(logTime(a.id, { start: at(11 * H), end: at(13 * H) })))).toMatchObject({
      _tag: 'TimeEntryRulesBroken',
      rules: ['in_the_future'],
    });
    expect(
      left(await run(logTime(a.id, { start: at(9 * H + 30), end: at(11 * H) }))),
    ).toMatchObject({ rules: ['overlaps_logged_time'] });
  });

  it('«+30m» once time is logged: half an hour ending now, the running timer stopped before it', async () => {
    const a = await booked();
    right(await run(startTimer(a.id)));
    fakes.clock.minute = 13 * H;
    const log = right(await run(logTimeUntilNow(a.id, 30)));
    expect(log).toMatchObject({ loggedMinutes: 60, runningSince: null });
    expect(log.entries.map((e) => [e.entry.start.minute, e.entry.end?.minute])).toEqual([
      [12 * H, 12 * H + 30],
      [12 * H + 30, 13 * H],
    ]);
  });

  it('changes and removes an entry at its version', async () => {
    const a = await booked();
    const log = right(await run(logTime(a.id, { start: at(9 * H), end: at(10 * H) })));
    const [entry] = log.entries;
    if (!entry) throw new Error('no entry');
    const changed = right(
      await run(
        changeTimeEntry(entry.entry.id, { version: 1, start: at(9 * H), end: at(10 * H + 30) }),
      ),
    );
    expect(changed.loggedMinutes).toBe(90);
    expect(left(await run(removeTimeEntry(entry.entry.id, 1)))).toMatchObject({
      _tag: 'TimeEntryVersionConflict',
    });
    expect(right(await run(removeTimeEntry(entry.entry.id, 2))).loggedMinutes).toBe(0);
  });

  it('moves logged time to the part that stays when parts of a split join (D-02)', async () => {
    // A 08:00–11:00 by the clock; B at 09:00 splits it: A1 08–09, B 09–12, A2 12–14.
    const a = await booked(8 * H);
    const b = right(
      await run(
        createAllocation({
          employeeId: ann,
          projectId: atlas,
          startsOn: TODAY,
          startsAtMinute: 9 * H,
          estimateMinutes: 3 * H,
          title: null,
          byClock: true,
          confirmPast: true,
        }),
      ),
    );
    const a2 = b.shifted.find((w) => w.before === null)?.allocationId;
    if (a2 === undefined) throw new Error('no second part');
    fakes.clock.minute = 15 * H;
    right(await run(logTime(a2, { start: at(12 * H), end: at(12 * H + 30) })));
    // B goes: A2 takes its place, meets A1 and joins it; its half hour stays logged, on A1.
    right(await run(removeAllocation(b.stored.allocation.id, 1, true)));
    expect(right(await run(listTimeEntries(a.id))).loggedMinutes).toBe(30);
  });

  it('removes work with its logged time, a running timer too', async () => {
    const a = await booked();
    const other = await booked(13 * H);
    right(await run(logTime(a.id, { start: at(9 * H), end: at(10 * H) })));
    right(await run(logTime(other.id, { start: at(10 * H), end: at(11 * H) })));
    right(await run(startTimer(a.id)));
    right(await run(removeAllocation(a.id, a.version, true)));
    // Its 09:00–10:00 is free again: one person's logged time never overlaps.
    right(await run(logTime(other.id, { start: at(9 * H), end: at(10 * H) })));
    const log = right(await run(listTimeEntries(other.id)));
    expect(log).toMatchObject({ loggedMinutes: 120, runningSince: null });
  });
});
