import { Actor, PermissionDenied, Unauthenticated } from '@arv/kernel';
import { Effect, Either, Layer, Option } from 'effect';
import { beforeEach, describe, expect, it } from 'vitest';
import { Segment } from '../domain/allocation';
import { BoardWindowOutOfRange, NotSetUpAsResource } from '../domain/errors';
import { TICKS_PER_HOUR } from '../domain/ticks';
import { EDIT_ALLOCATIONS } from '../permissions';
import { getBoard } from './board';
import { getMyDayView, getMySchedule, getMyTimeline, type OwnEditing } from './my-schedule';
import { makeSchedulingFakes, type SchedulingFakes } from './testing';

// Today (fakes) is Wednesday 28 October 2026; the current week starts Monday 26 October.
const H = 60;
const hours = (n: number) => n * TICKS_PER_HOUR;
const week = (startsOn: string, endsOn: string, perWeek: number) =>
  new Segment({ startsOn, endsOn, startsAtMinute: 540, endsAtMinute: 540 + (perWeek * H) / 5 });
const leave = (startsOn: string, endsOn: string) =>
  new Segment({ startsOn, endsOn, startsAtMinute: null, endsAtMinute: null });
const daily = (startsOn: string, endsOn: string, perDay: number) =>
  new Segment({ startsOn, endsOn, startsAtMinute: 540, endsAtMinute: 540 + perDay * H });

let fakes: SchedulingFakes;

const run = <A, E, R>(effect: Effect.Effect<A, E, R>, actor: Actor) =>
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

const idOf = (actor: Actor) => (actor._tag === 'User' ? actor.id : (undefined as never));

beforeEach(() => {
  fakes = makeSchedulingFakes();
});

describe('getMySchedule — own schedule (AC-17, AC-29)', () => {
  it('shows a resource without view-whole-board their own weeks, own leave type included', async () => {
    const me = fakes.user([]);
    const author = fakes.user([EDIT_ALLOCATIONS]);
    const mine = fakes.seedResource({ fullName: 'Me', userId: idOf(me) });
    const other = fakes.seedResource({ fullName: 'Other' });
    const client = fakes.seedProject({ name: 'Client' });
    const sick = fakes.seedProject({ type: 'leave', name: 'Sick leave' });
    fakes.seedAllocation(
      mine.employeeId,
      client.id,
      [week('2026-10-26', '2026-11-08', 20)],
      idOf(author),
    );
    fakes.seedAllocation(
      mine.employeeId,
      sick.id,
      [leave('2026-11-02', '2026-11-03')],
      idOf(author),
    );
    fakes.seedAllocation(
      other.employeeId,
      client.id,
      [week('2026-10-26', '2026-11-08', 40)],
      idOf(author),
    );

    const schedule = right(await run(getMySchedule({ weeks: 2 }), me));

    expect(schedule).toMatchObject({
      from: '2026-10-26',
      to: '2026-11-08',
      weeks: ['2026-10-26', '2026-11-02'],
      employeeId: mine.employeeId,
      fullName: 'Me',
      employmentEnd: null,
      incomplete: false,
    });
    expect(schedule.cells.map((c) => [c.weekStart, c.allocated, c.capacity, c.leaveDays])).toEqual([
      ['2026-10-26', hours(20), Option.some(hours(40)), 0],
      ['2026-11-02', hours(20 + 16), Option.some(hours(40)), 2],
    ]);
    // The same project rows and leave row as the board (AC-15), own leave type shown.
    expect(schedule.projects.map((r) => r.project)).toEqual([client]);
    expect(schedule.leave.map((a) => a.project)).toEqual([sick]);

    // Read only: the same user may not open the board, let alone edit.
    expect(left(await run(getBoard(), me))).toBeInstanceOf(PermissionDenied);
  });

  it('hides their own employment end and allocations after it, as on the board (AC-22)', async () => {
    const me = fakes.user([]);
    const author = fakes.user([EDIT_ALLOCATIONS]);
    const mine = fakes.seedResource({ userId: idOf(me), employmentEnd: '2026-11-04' });
    const client = fakes.seedProject();
    fakes.seedAllocation(
      mine.employeeId,
      client.id,
      [week('2026-10-26', '2026-11-15', 40)],
      idOf(author),
    );

    const schedule = right(await run(getMySchedule({ weeks: 3 }), me));
    expect(schedule.employmentEnd).toBeNull();
    expect(schedule.cells.map((c) => c.allocated)).toEqual([hours(40), hours(24), 0]);
    expect(schedule.projects[0]?.allocations[0]?.needsAttention).toBeNull();
    expect(schedule.projects[0]?.allocations[0]?.endsAt.date).toBe('2026-11-04');
  });
});

describe('getMySchedule — per-day overbooking (schedule-daily-view AC-07)', () => {
  it('shows their own «40/40» week with a 16-hour Wednesday as overbooked, naming Wednesday', async () => {
    const me = fakes.user([]);
    const by = idOf(fakes.user([EDIT_ALLOCATIONS]));
    const mine = fakes.seedResource({ fullName: 'Me', userId: idOf(me) });
    fakes.seedAllocation(
      mine.employeeId,
      fakes.seedProject().id,
      [daily('2026-11-02', '2026-11-05', 8)],
      by,
    );
    fakes.seedAllocation(
      mine.employeeId,
      fakes.seedProject().id,
      [daily('2026-11-04', '2026-11-04', 8)],
      by,
    );

    const schedule = right(await run(getMySchedule({ weeks: 2 }), me));

    expect(
      schedule.cells.map((c) => [c.weekStart, c.state, c.allocated, c.overbookedDays]),
    ).toEqual([
      ['2026-10-26', 'free', 0, []],
      ['2026-11-02', 'overbooked', hours(40), ['2026-11-04']],
    ]);
  });
});

describe('getMySchedule — not a resource (AC-18)', () => {
  it('says the login is not set up as a resource', async () => {
    fakes.seedResource({ fullName: 'Someone else' });
    const me = fakes.user([]);
    const error = left(await run(getMySchedule(), me));
    expect(error).toEqual(new NotSetUpAsResource({ userId: idOf(me) }));
  });

  it('refuses an anonymous actor', async () => {
    expect(left(await run(getMySchedule(), Actor.Anonymous()))).toBeInstanceOf(Unauthenticated);
  });

  it('keeps the board window limits', async () => {
    const me = fakes.user([]);
    fakes.seedResource({ userId: idOf(me) });
    expect(left(await run(getMySchedule({ weeks: 13 }), me))).toBeInstanceOf(BoardWindowOutOfRange);
  });
});

describe('own reads — editing context (own-schedule-editing AC-03, AC-12, AC-13)', () => {
  const seedProjects = () => ({
    zeus: fakes.seedProject({ name: 'Zeus' }),
    atlas: fakes.seedProject({ name: 'Atlas', type: 'internal' }),
    closed: fakes.seedProject({ name: 'Closed', closeDate: '2026-10-27' }),
    closingLater: fakes.seedProject({ name: 'Bravo', closeDate: '2026-11-30' }),
    sick: fakes.seedProject({ name: 'Sick leave', type: 'leave' }),
  });
  // Each own read, seen only through its editing context (the requirements are the same three).
  type Read = () => Effect.Effect<
    OwnEditing,
    unknown,
    Effect.Effect.Context<ReturnType<typeof getMySchedule>>
  >;
  const reads: ReadonlyArray<readonly [string, Read]> = [
    ['my schedule', () => getMySchedule({ weeks: 2 })],
    ['my day view', () => getMyDayView({ weeks: 1 })],
    ['my timeline', () => getMyTimeline({ date: '2026-10-28' })],
  ];

  it.each(reads)(
    '%s: a planner may edit, offered every open work project by name',
    async (_, read) => {
      const planner = fakes.user([EDIT_ALLOCATIONS]);
      fakes.seedResource({ userId: idOf(planner) });
      const { atlas, closingLater, zeus } = seedProjects();

      const answer = right(await run(read(), planner));

      expect(answer.canEdit).toBe(true);
      expect(answer.projectOptions).toEqual([atlas, closingLater, zeus]);
    },
  );

  it.each(reads)(
    '%s: an employee may edit, offered only their open work member projects',
    async (_, read) => {
      const me = fakes.user([]);
      const mine = fakes.seedResource({ userId: idOf(me) });
      const other = fakes.seedResource({});
      const { atlas, closed, sick, zeus } = seedProjects();
      for (const p of [atlas, closed, sick]) fakes.seedMember(p.id, mine.employeeId);
      fakes.seedMember(zeus.id, other.employeeId);

      const answer = right(await run(read(), me));

      expect(answer.canEdit).toBe(true);
      expect(answer.projectOptions).toEqual([atlas]);
    },
  );

  it.each(reads)(
    '%s: an employee who is a member of nothing is offered no project',
    async (_, read) => {
      const me = fakes.user([]);
      fakes.seedResource({ userId: idOf(me) });
      seedProjects();

      expect(right(await run(read(), me)).projectOptions).toEqual([]);
    },
  );

  it.each(reads)(
    '%s: a login linked to no employee stays «not set up» (AC-13)',
    async (_, read) => {
      const me = fakes.user([EDIT_ALLOCATIONS]);
      expect(left(await run(read(), me))).toBeInstanceOf(NotSetUpAsResource);
    },
  );
});
