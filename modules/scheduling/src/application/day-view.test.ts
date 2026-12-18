import { Actor, PermissionDenied, Unauthenticated } from '@arv/kernel';
import { Effect, Either, Layer, Option } from 'effect';
import { beforeEach, describe, expect, it } from 'vitest';
import { Segment } from '../domain/allocation';
import { DayWindowOutOfRange, NotSetUpAsResource } from '../domain/errors';
import { TICKS_PER_HOUR } from '../domain/ticks';
import { EDIT_ALLOCATIONS, SEE_LEAVE_REASONS, VIEW_WHOLE_BOARD } from '../permissions';
import { type DayView, type DayViewRow, getDayView } from './day-view';
import { getMyDayView } from './my-schedule';
import { makeSchedulingFakes, type SchedulingFakes } from './testing';

// Today (fakes) is Wednesday 28 October 2026; the current week starts Monday 26 October, the next
// one Monday 2 November.
const H = 60;
const hours = (n: number) => n * TICKS_PER_HOUR;

const perWeek = (startsOn: string, endsOn: string, n: number) =>
  new Segment({ startsOn, endsOn, startsAtMinute: 540, endsAtMinute: 540 + (n * H) / 5 });
const perDay = (startsOn: string, endsOn: string, n: number) =>
  new Segment({ startsOn, endsOn, startsAtMinute: 540, endsAtMinute: 540 + n * H });
const leave = (startsOn: string, endsOn: string) =>
  new Segment({ startsOn, endsOn, startsAtMinute: null, endsAtMinute: null });

let fakes: SchedulingFakes;
let viewer: Actor;

const run = <A, E, R>(effect: Effect.Effect<A, E, R>, actor: Actor = viewer) =>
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

const rowOf = (view: DayView, name: string): DayViewRow => {
  const row = view.rows.find((r) => r.fullName === name);
  if (row === undefined) throw new Error(`no row for ${name}`);
  return row;
};

/** The row's one leave allocation and its one work allocation, whatever their order. */
const leaveOf = (row: DayViewRow) => {
  const found = row.leave[0];
  if (found === undefined) throw new Error('no leave allocation');
  return found;
};
const workOf = (row: DayViewRow) => {
  const found = row.projects[0]?.allocations[0];
  if (found === undefined) throw new Error('no work allocation');
  return found;
};

/** [date, state, allocated h, capacity h | null, away, overbooked] per day. */
const daysOf = (row: DayViewRow) =>
  row.days.map((d) => [
    d.date,
    d.state,
    d.allocated / TICKS_PER_HOUR,
    Option.match(d.capacity, { onNone: () => null, onSome: (c) => c / TICKS_PER_HOUR }),
    d.away,
    d.overbooked,
  ]);

beforeEach(() => {
  fakes = makeSchedulingFakes();
  viewer = fakes.user([VIEW_WHOLE_BOARD]);
});

describe('getDayView — window (AC-02, AC-03)', () => {
  it('defaults to two weeks from the current week, one column per day', async () => {
    const view = right(await run(getDayView()));
    expect(view.from).toBe('2026-10-26');
    expect(view.to).toBe('2026-11-08');
    expect(view.weeks).toEqual(['2026-10-26', '2026-11-02']);
    expect(view.days).toHaveLength(14);
    expect(view.days[0]).toBe('2026-10-26');
    expect(view.days[13]).toBe('2026-11-08');
  });

  it('shows one to four weeks starting on the Monday of `from`', async () => {
    for (const weeks of [1, 2, 3, 4]) {
      const view = right(await run(getDayView({ from: '2026-12-03', weeks })));
      expect(view.from).toBe('2026-11-30');
      expect(view.weeks).toHaveLength(weeks);
      expect(view.days).toHaveLength(7 * weeks);
    }
  });

  it('moves back up to 12 months and forward up to 52 weeks, as the board', async () => {
    expect(Either.isRight(await run(getDayView({ from: '2025-10-27', weeks: 4 })))).toBe(true);
    expect(Either.isRight(await run(getDayView({ from: '2027-10-04', weeks: 4 })))).toBe(true);
    expect(Either.isRight(await run(getDayView({ from: '2027-10-25', weeks: 1 })))).toBe(true);
  });

  it('refuses more than four weeks, or a window outside the limits', async () => {
    for (const query of [
      { weeks: 5 },
      { weeks: 12 },
      { weeks: 0 },
      { weeks: -1 },
      { weeks: 1.5 },
      { from: '2025-10-26', weeks: 1 },
      { from: '2027-10-25', weeks: 2 },
      { from: '2027-11-01', weeks: 1 },
    ]) {
      const error = left(await run(getDayView(query)));
      expect(error).toBeInstanceOf(DayWindowOutOfRange);
      expect(error).toMatchObject({
        earliestFrom: '2025-10-27',
        latestTo: '2027-10-31',
        maxWeeks: 4,
      });
    }
  });
});

describe('getDayView — access (AC-04)', () => {
  it('refuses a user with neither view-whole-board nor edit-allocations', async () => {
    const error = left(await run(getDayView(), fakes.user([SEE_LEAVE_REASONS])));
    expect(error).toBeInstanceOf(PermissionDenied);
  });

  it('lets edit-allocations alone open it (AC-12b)', async () => {
    expect(Either.isRight(await run(getDayView(), fakes.user([EDIT_ALLOCATIONS])))).toBe(true);
  });

  it('refuses an anonymous actor', async () => {
    expect(left(await run(getDayView(), Actor.Anonymous()))).toBeInstanceOf(Unauthenticated);
  });
});

describe('getDayView — cells and allocations (AC-01)', () => {
  it('shows per-day figures, away, holidays and weekends as non-working, week figures as the board', async () => {
    const author = fakes.user([EDIT_ALLOCATIONS]);
    const ada = fakes.seedResource({ fullName: 'Ada' });
    const client = fakes.seedProject({ name: 'Client' });
    const annual = fakes.seedProject({ type: 'leave', name: 'Annual leave' });
    fakes.seedHoliday('2026-11-02');
    fakes.seedAllocation(
      ada.employeeId,
      client.id,
      [perWeek('2026-10-26', '2026-11-04', 20)],
      idOf(author),
    );
    fakes.seedAllocation(
      ada.employeeId,
      annual.id,
      [leave('2026-11-05', '2026-11-05')],
      idOf(author),
    );

    const row = rowOf(right(await run(getDayView())), 'Ada');

    expect(daysOf(row)).toEqual([
      ['2026-10-26', 'partly-booked', 4, 8, false, false],
      ['2026-10-27', 'partly-booked', 4, 8, false, false],
      ['2026-10-28', 'partly-booked', 4, 8, false, false],
      ['2026-10-29', 'partly-booked', 4, 8, false, false],
      ['2026-10-30', 'partly-booked', 4, 8, false, false],
      ['2026-10-31', 'non-working', 0, 0, false, false],
      ['2026-11-01', 'non-working', 0, 0, false, false],
      ['2026-11-02', 'non-working', 0, 0, false, false],
      ['2026-11-03', 'partly-booked', 4, 8, false, false],
      ['2026-11-04', 'partly-booked', 4, 8, false, false],
      ['2026-11-05', 'partly-booked', 8, 8, true, false],
      ['2026-11-06', 'free', 0, 8, false, false],
      ['2026-11-07', 'non-working', 0, 0, false, false],
      ['2026-11-08', 'non-working', 0, 0, false, false],
    ]);
    expect(
      row.weeks.map((w) => [
        w.weekStart,
        w.state,
        w.allocated,
        w.capacity,
        w.leaveDays,
        w.overbookedDays,
      ]),
    ).toEqual([
      ['2026-10-26', 'partly-booked', hours(20), Option.some(hours(40)), 0, []],
      ['2026-11-02', 'partly-booked', hours(16), Option.some(hours(32)), 1, []],
    ]);
    // The viewer may not see leave types: the leave is «away» with no project.
    expect(row.projects.map((r) => r.project.name)).toEqual(['Client']);
    expect(row.leave.map((a) => a.project)).toEqual([null]);
    // Each day carries its window, 09:00–18:00 (working-day-lunch ADR-0001 D1); a leave day keeps
    // it, a weekend or holiday has none.
    const window = { startMinute: 540, endMinute: 1080 };
    const none = new Set(['2026-10-31', '2026-11-01', '2026-11-02', '2026-11-07', '2026-11-08']);
    expect(row.days.map((d) => [d.date, d.workingHours])).toEqual(
      row.days.map((d) => [d.date, none.has(d.date) ? null : window]),
    );
  });

  it('marks an overbooked day and its week, even when the week stays within capacity (AC-06, AC-07)', async () => {
    const author = fakes.user([EDIT_ALLOCATIONS]);
    const ada = fakes.seedResource({ fullName: 'Ada' });
    const one = fakes.seedProject({ name: 'One' });
    const two = fakes.seedProject({ name: 'Two' });
    fakes.seedAllocation(
      ada.employeeId,
      one.id,
      [perDay('2026-11-02', '2026-11-04', 8)],
      idOf(author),
    );
    fakes.seedAllocation(
      ada.employeeId,
      two.id,
      [perDay('2026-11-04', '2026-11-05', 8)],
      idOf(author),
    );

    const row = rowOf(right(await run(getDayView({ from: '2026-11-02', weeks: 1 }))), 'Ada');

    expect(row.days.filter((d) => d.overbooked).map((d) => [d.date, d.state])).toEqual([
      ['2026-11-04', 'overbooked'],
    ]);
    expect(row.weeks).toHaveLength(1);
    expect(row.weeks[0]).toMatchObject({
      state: 'overbooked',
      allocated: hours(40),
      capacity: Option.some(hours(40)),
      overbookedDays: ['2026-11-04'],
    });
  });

  it('shows a leave day that also carries work as away and overbooked (AC-01)', async () => {
    const author = fakes.user([EDIT_ALLOCATIONS]);
    const ada = fakes.seedResource({ fullName: 'Ada' });
    const client = fakes.seedProject();
    const annual = fakes.seedProject({ type: 'leave' });
    fakes.seedAllocation(
      ada.employeeId,
      annual.id,
      [leave('2026-11-05', '2026-11-05')],
      idOf(author),
    );
    fakes.seedAllocation(
      ada.employeeId,
      client.id,
      [perDay('2026-11-05', '2026-11-05', 2)],
      idOf(author),
    );

    const row = rowOf(right(await run(getDayView({ from: '2026-11-02', weeks: 1 }))), 'Ada');
    const thursday = row.days.find((d) => d.date === '2026-11-05');
    expect(thursday).toMatchObject({ away: true, overbooked: true, allocated: hours(10) });
  });

  it('keeps the team and project filters of the board (AC-01, AC-02)', async () => {
    const author = fakes.user([EDIT_ALLOCATIONS]);
    const team = fakes.seedTeam('Platform');
    fakes.seedResource({ fullName: 'In team', teamId: team.id });
    const out = fakes.seedResource({ fullName: 'Out of team' });
    const client = fakes.seedProject();
    fakes.seedAllocation(
      out.employeeId,
      client.id,
      [perDay('2026-10-26', '2026-10-27', 4)],
      idOf(author),
    );

    const byTeam = right(await run(getDayView({ teamId: team.id })));
    expect(byTeam.rows.map((r) => r.fullName)).toEqual(['In team']);
    // A project filter keeps everyone and narrows their project rows (planner-tracker D-15).
    const byProject = right(await run(getDayView({ projectId: client.id })));
    expect(byProject.rows.map((r) => r.fullName)).toEqual(['In team', 'Out of team']);
    expect(
      byProject.rows.find((r) => r.fullName === 'Out of team')?.projects.map((p) => p.project.id),
    ).toEqual([client.id]);
    expect(byProject.rows.find((r) => r.fullName === 'In team')?.projects).toEqual([]);
  });
});

describe('getDayView — redaction before the DTO (AC-05, QG-2)', () => {
  const seedLeaver = () => {
    const author = fakes.user([EDIT_ALLOCATIONS]);
    const leaver = fakes.seedResource({ fullName: 'Leaver', employmentEnd: '2026-11-04' });
    const client = fakes.seedProject({ name: 'Client' });
    const sick = fakes.seedProject({ type: 'leave', name: 'Sick leave' });
    fakes.seedAllocation(
      leaver.employeeId,
      sick.id,
      [leave('2026-11-02', '2026-11-02')],
      idOf(author),
    );
    fakes.seedAllocation(
      leaver.employeeId,
      client.id,
      [perDay('2026-11-03', '2026-11-13', 8)],
      idOf(author),
    );
  };

  it('hides the leave type, the end date and everything after it from an unentitled viewer', async () => {
    seedLeaver();
    const row = rowOf(right(await run(getDayView({ from: '2026-11-02', weeks: 2 }))), 'Leaver');

    expect(row.employmentEnd).toBeNull();
    const monday = row.days.find((d) => d.date === '2026-11-02');
    expect(monday).toMatchObject({ away: true });
    for (const day of row.days.filter((d) => d.date > '2026-11-04')) {
      expect(day).toMatchObject({
        allocated: 0,
        capacity: Option.some(0),
        away: false,
        overbooked: false,
        needsAttention: false,
        state: 'non-working',
        // No window after the hidden end, as the timeline's working hours (AC-29).
        workingHours: null,
      });
    }
    expect(row.weeks.map((w) => [w.allocated, w.state, w.overbookedDays])).toEqual([
      [hours(24), 'partly-booked', []],
      [0, 'non-working', []],
    ]);
    expect(leaveOf(row)).toMatchObject({ project: null, needsAttention: null });
    expect(workOf(row)).toMatchObject({ needsAttention: null });
    expect(workOf(row).project?.name).toBe('Client');
    // Cut at the hidden end date: nothing after it.
    expect(workOf(row).endsAt.date).toBe('2026-11-04');
    expect(workOf(row).pieces.at(-1)?.date).toBe('2026-11-04');
  });

  it('shows the type, the end date and the hours after it to an entitled viewer', async () => {
    seedLeaver();
    const entitled = fakes.user([EDIT_ALLOCATIONS, SEE_LEAVE_REASONS]);
    const row = rowOf(
      right(await run(getDayView({ from: '2026-11-02', weeks: 2 }), entitled)),
      'Leaver',
    );

    expect(row.employmentEnd).toBe('2026-11-04');
    expect(leaveOf(row).project?.name).toBe('Sick leave');
    expect(workOf(row).endsAt.date).toBe('2026-11-13');
    expect(workOf(row).pieces.at(-1)).toMatchObject({ date: '2026-11-13', needsAttention: true });
    expect(workOf(row).needsAttention).toBe(true);
    expect(row.days.find((d) => d.date === '2026-11-05')).toMatchObject({
      allocated: hours(8),
      needsAttention: true,
      state: 'needs-attention',
    });
  });
});

describe('getMyDayView — own schedule by day (AC-04, AC-12)', () => {
  it('shows a resource without view-whole-board their own days, own leave type included', async () => {
    const me = fakes.user([]);
    const author = fakes.user([EDIT_ALLOCATIONS]);
    const mine = fakes.seedResource({ fullName: 'Me', userId: idOf(me) });
    const other = fakes.seedResource({ fullName: 'Other' });
    const client = fakes.seedProject({ name: 'Client' });
    const sick = fakes.seedProject({ type: 'leave', name: 'Sick leave' });
    fakes.seedAllocation(
      mine.employeeId,
      sick.id,
      [leave('2026-11-02', '2026-11-02')],
      idOf(author),
    );
    fakes.seedAllocation(
      mine.employeeId,
      client.id,
      [perDay('2026-11-03', '2026-11-03', 10)],
      idOf(author),
    );
    fakes.seedAllocation(
      other.employeeId,
      client.id,
      [perDay('2026-11-03', '2026-11-03', 4)],
      idOf(author),
    );

    const view = right(await run(getMyDayView(), me));

    expect(view.from).toBe('2026-10-26');
    expect(view.weeks).toEqual(['2026-10-26', '2026-11-02']);
    expect(view.days).toHaveLength(14);
    expect(view.row.fullName).toBe('Me');
    expect(leaveOf(view.row).project?.name).toBe('Sick leave');
    expect(workOf(view.row).project?.name).toBe('Client');
    expect(view.row.days.find((d) => d.date === '2026-11-03')).toMatchObject({
      overbooked: true,
      allocated: hours(10),
    });
    expect(view.row.weeks[1]?.overbookedDays).toEqual(['2026-11-03']);

    // The whole-board day view stays closed to them (AC-04).
    expect(left(await run(getDayView(), me))).toBeInstanceOf(PermissionDenied);
  });

  it('hides their own end date and the days after it, as on the board (AC-05, AC-22)', async () => {
    const me = fakes.user([]);
    const author = fakes.user([EDIT_ALLOCATIONS]);
    const mine = fakes.seedResource({ userId: idOf(me), employmentEnd: '2026-11-04' });
    const client = fakes.seedProject();
    fakes.seedAllocation(
      mine.employeeId,
      client.id,
      [perDay('2026-11-02', '2026-11-06', 8)],
      idOf(author),
    );

    const view = right(await run(getMyDayView({ from: '2026-11-02', weeks: 1 }), me));
    expect(view.row.employmentEnd).toBeNull();
    expect(view.row.days.map((d) => d.allocated / TICKS_PER_HOUR)).toEqual([8, 8, 8, 0, 0, 0, 0]);
    expect(view.row.projects[0]?.allocations[0]?.needsAttention).toBeNull();
  });

  it('says a login with no employee record is not set up as a resource', async () => {
    const me = fakes.user([]);
    expect(left(await run(getMyDayView(), me))).toEqual(
      new NotSetUpAsResource({ userId: idOf(me) }),
    );
  });

  it('refuses an anonymous actor', async () => {
    expect(left(await run(getMyDayView(), Actor.Anonymous()))).toBeInstanceOf(Unauthenticated);
  });

  it('keeps the day-view window limits', async () => {
    const me = fakes.user([]);
    fakes.seedResource({ userId: idOf(me) });
    for (const query of [{ weeks: 5 }, { from: '2025-10-01', weeks: 1 }]) {
      expect(left(await run(getMyDayView(query), me))).toBeInstanceOf(DayWindowOutOfRange);
    }
  });
});
