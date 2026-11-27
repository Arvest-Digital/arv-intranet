import { Actor, PermissionDenied, Unauthenticated } from '@arv/kernel';
import { Effect, Either, Layer, Option } from 'effect';
import { beforeEach, describe, expect, it } from 'vitest';
import { Segment } from '../domain/allocation';
import { DayWindowOutOfRange, NotSetUpAsResource } from '../domain/errors';
import { TICKS_PER_HOUR } from '../domain/ticks';
import { EDIT_ALLOCATIONS, SEE_LEAVE_REASONS, VIEW_WHOLE_BOARD } from '../permissions';
import { getDayView } from './day-view';
import { getMyDayView, getMyTimeline } from './my-schedule';
import { makeSchedulingFakes, type SchedulingFakes } from './testing';
import { getTimeline, type Timeline, type TimelineRow } from './timeline';

// Today (fakes) is Wednesday 28 October 2026. «Next Tuesday» is 3 November, «next Wednesday» 4
// November. The limits are those of the day view: from the week of 27 October 2025 to the week
// ending 31 October 2027.
const NEXT_TUESDAY = '2026-11-03';
const NEXT_WEDNESDAY = '2026-11-04';

const at = (startsOn: string, endsOn: string, start: number, end: number) =>
  new Segment({ startsOn, endsOn, startsAtMinute: start, endsAtMinute: end });
const leave = (startsOn: string, endsOn: string) =>
  new Segment({ startsOn, endsOn, startsAtMinute: null, endsAtMinute: null });
const span = (startMinute: number, endMinute: number) => ({ startMinute, endMinute });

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

const rowOf = (timeline: Timeline, name: string): TimelineRow => {
  const row = timeline.rows.find((r) => r.fullName === name);
  if (row === undefined) throw new Error(`no row for ${name}`);
  return row;
};

/** [project name | null, away, span, hours, outside working hours] per block. */
const blocksOf = (row: TimelineRow) =>
  row.blocks.map((b) => [
    b.project?.name ?? null,
    b.away,
    b.span,
    b.allocated / TICKS_PER_HOUR,
    b.outsideWorkingHours,
  ]);

/** «6/8»: the day's allocated and capacity hours, and its state. */
const figureOf = (row: TimelineRow) => [
  row.day.allocated / TICKS_PER_HOUR,
  Option.match(row.day.capacity, { onNone: () => null, onSome: (c) => c / TICKS_PER_HOUR }),
  row.day.state,
];

beforeEach(() => {
  fakes = makeSchedulingFakes();
  viewer = fakes.user([VIEW_WHOLE_BOARD]);
});

describe('getTimeline — one day at its times (AC-21)', () => {
  it('shows working hours, the blocks labelled with project and hours, «6/8» and the free time', async () => {
    const author = fakes.user([EDIT_ALLOCATIONS]);
    const ada = fakes.seedResource({ fullName: 'Ada' });
    const one = fakes.seedProject({ name: 'One' });
    const two = fakes.seedProject({ name: 'Two' });
    fakes.seedAllocation(
      ada.employeeId,
      one.id,
      [at(NEXT_TUESDAY, NEXT_TUESDAY, 540, 780)],
      idOf(author),
    );
    fakes.seedAllocation(
      ada.employeeId,
      two.id,
      [at(NEXT_TUESDAY, NEXT_TUESDAY, 840, 960)],
      idOf(author),
    );

    const timeline = right(await run(getTimeline({ date: NEXT_TUESDAY })));

    expect(timeline.date).toBe(NEXT_TUESDAY);
    const row = rowOf(timeline, 'Ada');
    expect(row.employmentEnd).toBeNull();
    expect(row.incomplete).toBe(false);
    expect(row.workingHours).toEqual(span(540, 1020));
    expect(blocksOf(row)).toEqual([
      ['One', false, span(540, 780), 4, false],
      ['Two', false, span(840, 960), 2, false],
    ]);
    expect(figureOf(row)).toEqual([6, 8, 'partly-booked']);
    expect(row.day.date).toBe(NEXT_TUESDAY);
    expect(row.day.timeOverlap).toBe(false);
    expect(row.freeTime).toEqual([span(780, 840), span(960, 1020)]);
    expect(row.overlaps).toEqual([]);
  });

  it('works out the working hours from the working-day start, exactly for a part-timer (AC-27, AC-27b)', async () => {
    fakes.seedResource({ fullName: 'Early', workingDayStart: 480 });
    fakes.seedResource({ fullName: 'Part-timer', contractMinutes: 32 * 60 });

    const timeline = right(await run(getTimeline({ date: NEXT_TUESDAY })));

    expect(rowOf(timeline, 'Early').workingHours).toEqual(span(480, 960));
    expect(rowOf(timeline, 'Part-timer').workingHours).toEqual(span(540, 924));
    expect(rowOf(timeline, 'Part-timer').freeTime).toEqual([span(540, 924)]);
  });

  it('marks a block reaching outside working hours, without any other mark (AC-26)', async () => {
    const author = fakes.user([EDIT_ALLOCATIONS]);
    const ada = fakes.seedResource({ fullName: 'Ada' });
    const client = fakes.seedProject({ name: 'Client' });
    fakes.seedAllocation(
      ada.employeeId,
      client.id,
      [at(NEXT_TUESDAY, NEXT_TUESDAY, 1020, 1140)],
      idOf(author),
    );

    const row = rowOf(right(await run(getTimeline({ date: NEXT_TUESDAY }))), 'Ada');

    expect(blocksOf(row)).toEqual([['Client', false, span(1020, 1140), 2, true]]);
    expect(row.overlaps).toEqual([]);
    expect(row.freeTime).toEqual([span(540, 1020)]);
  });

  it('shows an incomplete record without working hours (AC-06)', async () => {
    fakes.seedResource({ fullName: 'Incomplete', contractMinutes: null });

    const row = rowOf(right(await run(getTimeline({ date: NEXT_TUESDAY }))), 'Incomplete');

    expect(row.incomplete).toBe(true);
    expect(row.workingHours).toBeNull();
    expect(row.freeTime).toEqual([]);
    expect(row.day.state).toBe('incomplete-record');
  });

  it('keeps the team and project filters of the board (AC-21)', async () => {
    const author = fakes.user([EDIT_ALLOCATIONS]);
    const team = fakes.seedTeam('Platform');
    fakes.seedResource({ fullName: 'In team', teamId: team.id });
    const out = fakes.seedResource({ fullName: 'Out of team' });
    const client = fakes.seedProject();
    fakes.seedAllocation(
      out.employeeId,
      client.id,
      [at(NEXT_TUESDAY, NEXT_TUESDAY, 540, 600)],
      idOf(author),
    );

    const byTeam = right(await run(getTimeline({ date: NEXT_TUESDAY, teamId: team.id })));
    expect(byTeam.rows.map((r) => r.fullName)).toEqual(['In team']);
    const byProject = right(await run(getTimeline({ date: NEXT_TUESDAY, projectId: client.id })));
    expect(byProject.rows.map((r) => r.fullName)).toEqual(['Out of team']);
    // On another day the project books nobody.
    const dayAfter = right(await run(getTimeline({ date: NEXT_WEDNESDAY, projectId: client.id })));
    expect(dayAfter.rows).toEqual([]);
  });
});

describe('getTimeline — the date limits and access (AC-21, AC-29)', () => {
  it('opens any day from 12 months back to 52 weeks ahead, the day-view limits', async () => {
    for (const date of ['2025-10-27', '2027-10-31']) {
      expect(right(await run(getTimeline({ date }))).date).toBe(date);
    }
  });

  it('refuses a date outside the limits with the day-view explanation', async () => {
    for (const date of ['2025-10-26', '2027-11-01']) {
      const error = left(await run(getTimeline({ date })));
      expect(error).toBeInstanceOf(DayWindowOutOfRange);
      expect(error).toMatchObject({ earliestFrom: '2025-10-27', latestTo: '2027-10-31' });
    }
  });

  it('refuses a user with neither view-whole-board nor edit-allocations, and lets an editor in', async () => {
    const error = left(
      await run(getTimeline({ date: NEXT_TUESDAY }), fakes.user([SEE_LEAVE_REASONS])),
    );
    expect(error).toBeInstanceOf(PermissionDenied);
    const editor = fakes.user([EDIT_ALLOCATIONS]);
    expect(Either.isRight(await run(getTimeline({ date: NEXT_TUESDAY }), editor))).toBe(true);
  });

  it('refuses an anonymous actor', async () => {
    expect(left(await run(getTimeline({ date: NEXT_TUESDAY }), Actor.Anonymous()))).toBeInstanceOf(
      Unauthenticated,
    );
  });
});

describe('getTimeline — leave and public holidays (AC-22)', () => {
  const seedLeaveWeek = (workingDayStart = 540) => {
    const author = fakes.user([EDIT_ALLOCATIONS]);
    const ada = fakes.seedResource({ fullName: 'Ada', workingDayStart });
    const client = fakes.seedProject({ name: 'Client' });
    const annual = fakes.seedProject({ type: 'leave', name: 'Annual leave' });
    fakes.seedHoliday(NEXT_WEDNESDAY);
    fakes.seedAllocation(
      ada.employeeId,
      annual.id,
      [leave(NEXT_TUESDAY, NEXT_TUESDAY)],
      idOf(author),
    );
    fakes.seedAllocation(
      ada.employeeId,
      client.id,
      [at(NEXT_TUESDAY, NEXT_WEDNESDAY, 600, 720)],
      idOf(author),
    );
  };

  it('fills the working hours with leave as «away», draws the work over it as overbooked, never as an overlap', async () => {
    seedLeaveWeek();

    const row = rowOf(right(await run(getTimeline({ date: NEXT_TUESDAY }))), 'Ada');

    expect(row.workingHours).toEqual(span(540, 1020));
    expect(blocksOf(row)).toEqual([
      [null, true, span(540, 1020), 8, false],
      ['Client', false, span(600, 720), 2, false],
    ]);
    expect(row.day).toMatchObject({ away: true, overbooked: true, timeOverlap: false });
    expect(figureOf(row)).toEqual([10, 8, 'overbooked']);
    expect(row.freeTime).toEqual([]);
    expect(row.overlaps).toEqual([]);
  });

  it('moves the leave with the working-day start', async () => {
    seedLeaveWeek(480);
    const row = rowOf(right(await run(getTimeline({ date: NEXT_TUESDAY }))), 'Ada');
    expect(row.blocks.find((b) => b.away)?.span).toEqual(span(480, 960));
  });

  it('names the leave type to a viewer allowed to see it (AC-05)', async () => {
    seedLeaveWeek();
    const reader = fakes.user([VIEW_WHOLE_BOARD, SEE_LEAVE_REASONS]);
    const row = rowOf(right(await run(getTimeline({ date: NEXT_TUESDAY }), reader)), 'Ada');
    expect(row.blocks.find((b) => b.away)?.project?.name).toBe('Annual leave');
  });

  it('shows the resource as non-working all day on a public holiday', async () => {
    seedLeaveWeek();
    const row = rowOf(right(await run(getTimeline({ date: NEXT_WEDNESDAY }))), 'Ada');
    expect(row.workingHours).toBeNull();
    expect(row.blocks).toEqual([]);
    expect(row.freeTime).toEqual([]);
    expect(figureOf(row)).toEqual([0, 0, 'non-working']);
  });
});

describe('time overlaps on the timeline and both day views (AC-25)', () => {
  const seedOverlap = (userId: Actor | null = null) => {
    const author = fakes.user([EDIT_ALLOCATIONS]);
    const ada = fakes.seedResource({
      fullName: 'Ada',
      userId: userId === null ? null : idOf(userId),
    });
    const one = fakes.seedProject({ name: 'One' });
    const two = fakes.seedProject({ name: 'Two' });
    const week = fakes.seedAllocation(
      ada.employeeId,
      one.id,
      [at('2026-11-02', '2026-11-06', 540, 780)],
      idOf(author),
    );
    const tuesday = fakes.seedAllocation(
      ada.employeeId,
      two.id,
      [at(NEXT_TUESDAY, NEXT_TUESDAY, 660, 720)],
      idOf(author),
    );
    return { week, tuesday };
  };

  it('names the overlap with both allocations and marks the day on the timeline', async () => {
    const { week, tuesday } = seedOverlap();

    const row = rowOf(right(await run(getTimeline({ date: NEXT_TUESDAY }))), 'Ada');

    expect(row.overlaps).toHaveLength(1);
    const [overlap] = row.overlaps;
    expect(overlap).toMatchObject({ date: NEXT_TUESDAY, startMinute: 660, endMinute: 720 });
    expect(overlap?.allocations.map((a) => [a.allocationId, a.project.name])).toEqual([
      [week.allocation.id, 'One'],
      [tuesday.allocation.id, 'Two'],
    ]);
    expect(row.day.timeOverlap).toBe(true);
    // Free time is what no block covers.
    expect(row.freeTime).toEqual([span(780, 1020)]);
  });

  it('marks only the overlapping day on the day view and the own day view', async () => {
    const me = fakes.user([]);
    seedOverlap(me);
    const flagged = (days: ReadonlyArray<{ date: string; timeOverlap: boolean }>) =>
      days.filter((d) => d.timeOverlap).map((d) => d.date);

    const view = right(await run(getDayView({ from: '2026-11-02', weeks: 1 })));
    expect(flagged(view.rows[0]?.days ?? [])).toEqual([NEXT_TUESDAY]);
    const mine = right(await run(getMyDayView({ from: '2026-11-02', weeks: 1 }), me));
    expect(flagged(mine.row.days)).toEqual([NEXT_TUESDAY]);
  });

  it('does not count touching intervals as an overlap', async () => {
    const author = fakes.user([EDIT_ALLOCATIONS]);
    const ada = fakes.seedResource({ fullName: 'Ada' });
    const one = fakes.seedProject({ name: 'One' });
    fakes.seedAllocation(
      ada.employeeId,
      one.id,
      [at(NEXT_TUESDAY, NEXT_TUESDAY, 540, 780)],
      idOf(author),
    );
    fakes.seedAllocation(
      ada.employeeId,
      one.id,
      [at(NEXT_TUESDAY, NEXT_TUESDAY, 780, 840)],
      idOf(author),
    );
    const row = rowOf(right(await run(getTimeline({ date: NEXT_TUESDAY }))), 'Ada');
    expect(row.overlaps).toEqual([]);
    expect(row.day.timeOverlap).toBe(false);
  });
});

describe('getTimeline — redaction before the DTO (AC-29, QG-2)', () => {
  const AFTER_END = '2026-11-05';
  const seedLeaver = (userId: Actor | null = null) => {
    const author = fakes.user([EDIT_ALLOCATIONS]);
    const leaver = fakes.seedResource({
      fullName: 'Leaver',
      employmentEnd: NEXT_WEDNESDAY,
      userId: userId === null ? null : idOf(userId),
    });
    const one = fakes.seedProject({ name: 'One' });
    const two = fakes.seedProject({ name: 'Two' });
    const sick = fakes.seedProject({ type: 'leave', name: 'Sick leave' });
    fakes.seedAllocation(
      leaver.employeeId,
      sick.id,
      [leave(NEXT_TUESDAY, NEXT_TUESDAY)],
      idOf(author),
    );
    fakes.seedAllocation(
      leaver.employeeId,
      one.id,
      [at(NEXT_WEDNESDAY, '2026-11-06', 540, 780)],
      idOf(author),
    );
    fakes.seedAllocation(
      leaver.employeeId,
      two.id,
      [at(AFTER_END, AFTER_END, 600, 660)],
      idOf(author),
    );
  };

  it('hides the end date and the leave type from an unentitled viewer, up to the end', async () => {
    seedLeaver();

    const tuesday = rowOf(right(await run(getTimeline({ date: NEXT_TUESDAY }))), 'Leaver');
    expect(tuesday.employmentEnd).toBeNull();
    expect(blocksOf(tuesday)).toEqual([[null, true, span(540, 1020), 8, false]]);
    const lastDay = rowOf(right(await run(getTimeline({ date: NEXT_WEDNESDAY }))), 'Leaver');
    expect(lastDay.workingHours).toEqual(span(540, 1020));
    expect(blocksOf(lastDay)).toEqual([['One', false, span(540, 780), 4, false]]);
  });

  it('shows the end date to an entitled viewer', async () => {
    seedLeaver();
    const editor = fakes.user([EDIT_ALLOCATIONS, SEE_LEAVE_REASONS]);
    const row = rowOf(right(await run(getTimeline({ date: NEXT_TUESDAY }), editor)), 'Leaver');
    expect(row.employmentEnd).toBe(NEXT_WEDNESDAY);
    expect(row.blocks[0]?.project?.name).toBe('Sick leave');
  });

  it('leaves the resource off the timeline after the end, as the board leaves them off its weeks', async () => {
    seedLeaver();
    for (const actor of [viewer, fakes.user([EDIT_ALLOCATIONS])]) {
      const timeline = right(await run(getTimeline({ date: AFTER_END }), actor));
      expect(timeline.rows.map((r) => r.fullName)).not.toContain('Leaver');
    }
  });

  it('shows the resource themselves no blocks, no working hours and no overlap after a hidden end', async () => {
    const me = fakes.user([]);
    seedLeaver(me);

    const { row } = right(await run(getMyTimeline({ date: AFTER_END }), me));

    expect(row).toMatchObject({
      employmentEnd: null,
      workingHours: null,
      blocks: [],
      freeTime: [],
      overlaps: [],
    });
    expect(row.day).toMatchObject({ away: false, overbooked: false, timeOverlap: false });
    expect(figureOf(row)).toEqual([0, 0, 'non-working']);
  });

  it('shows an entitled resource the blocks after their end, outside any working hours', async () => {
    const me = fakes.user([EDIT_ALLOCATIONS]);
    seedLeaver(me);

    const { row } = right(await run(getMyTimeline({ date: AFTER_END }), me));

    expect(row.employmentEnd).toBe(NEXT_WEDNESDAY);
    expect(row.workingHours).toBeNull();
    expect(blocksOf(row)).toEqual([
      ['One', false, span(540, 780), 4, true],
      ['Two', false, span(600, 660), 1, true],
    ]);
    expect(row.overlaps.map((o) => [o.startMinute, o.endMinute])).toEqual([[600, 660]]);
    expect(row.day).toMatchObject({ state: 'needs-attention', timeOverlap: true });
  });
});

describe('getMyTimeline — the own day at its times (AC-29, AC-30)', () => {
  it('shows a resource without view-whole-board their own day, own leave type and overlaps included', async () => {
    const me = fakes.user([]);
    const author = fakes.user([EDIT_ALLOCATIONS]);
    const mine = fakes.seedResource({ fullName: 'Me', userId: idOf(me) });
    const other = fakes.seedResource({ fullName: 'Other' });
    const one = fakes.seedProject({ name: 'One' });
    const two = fakes.seedProject({ name: 'Two' });
    const sick = fakes.seedProject({ type: 'leave', name: 'Sick leave' });
    fakes.seedAllocation(
      mine.employeeId,
      sick.id,
      [leave(NEXT_TUESDAY, NEXT_TUESDAY)],
      idOf(author),
    );
    fakes.seedAllocation(
      mine.employeeId,
      one.id,
      [at(NEXT_WEDNESDAY, NEXT_WEDNESDAY, 540, 780)],
      idOf(author),
    );
    fakes.seedAllocation(
      mine.employeeId,
      two.id,
      [at(NEXT_WEDNESDAY, NEXT_WEDNESDAY, 720, 840)],
      idOf(author),
    );
    fakes.seedAllocation(
      other.employeeId,
      one.id,
      [at(NEXT_TUESDAY, NEXT_TUESDAY, 540, 600)],
      idOf(author),
    );

    const tuesday = right(await run(getMyTimeline({ date: NEXT_TUESDAY }), me));
    expect(tuesday.date).toBe(NEXT_TUESDAY);
    expect(tuesday.row.fullName).toBe('Me');
    expect(blocksOf(tuesday.row)).toEqual([['Sick leave', true, span(540, 1020), 8, false]]);

    const wednesday = right(await run(getMyTimeline({ date: NEXT_WEDNESDAY }), me));
    expect(wednesday.row.overlaps.map((o) => [o.startMinute, o.endMinute])).toEqual([[720, 780]]);
    expect(wednesday.row.day.timeOverlap).toBe(true);

    // The whole-board timeline stays closed to them (AC-29 → AC-04).
    expect(left(await run(getTimeline({ date: NEXT_TUESDAY }), me))).toBeInstanceOf(
      PermissionDenied,
    );
  });

  it('hides their own end date and the blocks after it, as on the board (AC-05, AC-22)', async () => {
    const me = fakes.user([]);
    const author = fakes.user([EDIT_ALLOCATIONS]);
    const mine = fakes.seedResource({ userId: idOf(me), employmentEnd: NEXT_TUESDAY });
    const client = fakes.seedProject();
    fakes.seedAllocation(
      mine.employeeId,
      client.id,
      [at(NEXT_TUESDAY, '2026-11-06', 540, 780)],
      idOf(author),
    );

    const view = right(await run(getMyTimeline({ date: NEXT_WEDNESDAY }), me));
    expect(view.row).toMatchObject({ employmentEnd: null, workingHours: null, blocks: [] });
  });

  it('says a login with no employee record is not set up as a resource', async () => {
    const me = fakes.user([]);
    expect(left(await run(getMyTimeline({ date: NEXT_TUESDAY }), me))).toEqual(
      new NotSetUpAsResource({ userId: idOf(me) }),
    );
  });

  it('refuses an anonymous actor', async () => {
    expect(
      left(await run(getMyTimeline({ date: NEXT_TUESDAY }), Actor.Anonymous())),
    ).toBeInstanceOf(Unauthenticated);
  });

  it('keeps the timeline date limits', async () => {
    const me = fakes.user([]);
    fakes.seedResource({ userId: idOf(me) });
    expect(left(await run(getMyTimeline({ date: '2027-11-01' }), me))).toBeInstanceOf(
      DayWindowOutOfRange,
    );
  });
});
