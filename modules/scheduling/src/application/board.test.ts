import { Actor, PermissionDenied, Unauthenticated } from '@arv/kernel';
import { TeamId } from '@arv/org';
import { Effect, Either, Layer, Option } from 'effect';
import { beforeEach, describe, expect, it } from 'vitest';
import { Segment } from '../domain/allocation';
import { BoardWindowOutOfRange } from '../domain/errors';
import { TICKS_PER_HOUR } from '../domain/ticks';
import { EDIT_ALLOCATIONS, SEE_LEAVE_REASONS, VIEW_WHOLE_BOARD } from '../permissions';
import { type Board, type BoardRow, getBoard } from './board';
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

const idOf = (actor: Actor) => (actor._tag === 'User' ? actor.id : (undefined as never));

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

const rowOf = (board: Board, name: string): BoardRow => {
  const row = board.rows.find((r) => r.fullName === name);
  if (row === undefined) throw new Error(`no row for ${name}`);
  return row;
};
const cell = (row: BoardRow, weekStart: string) => {
  const found = row.cells.find((c) => c.weekStart === weekStart);
  if (found === undefined) throw new Error(`no cell for ${weekStart}`);
  return found;
};

beforeEach(() => {
  fakes = makeSchedulingFakes();
  viewer = fakes.user([VIEW_WHOLE_BOARD]);
});

describe('getBoard — window (AC-01, ADR-0002)', () => {
  it('defaults to the current week and the 11 following', async () => {
    const board = right(await run(getBoard()));
    expect(board.from).toBe('2026-10-26');
    expect(board.to).toBe('2027-01-17');
    expect(board.weeks).toHaveLength(12);
    expect(board.weeks[0]).toBe('2026-10-26');
    expect(board.weeks[11]).toBe('2027-01-11');
  });

  it('starts on the Monday of the week of `from`', async () => {
    const board = right(await run(getBoard({ from: '2026-12-03', weeks: 2 })));
    expect(board.from).toBe('2026-11-30');
    expect(board.to).toBe('2026-12-13');
    expect(board.weeks).toEqual(['2026-11-30', '2026-12-07']);
  });

  it('scrolls back up to 12 months and forward up to 52 weeks', async () => {
    // 12 months before 28 Oct 2026 is 28 Oct 2025, in the week of Monday 27 Oct 2025.
    expect(Either.isRight(await run(getBoard({ from: '2025-10-27', weeks: 1 })))).toBe(true);
    // The last week may start 52 weeks after the current week: Monday 25 Oct 2027.
    expect(Either.isRight(await run(getBoard({ from: '2027-10-25', weeks: 1 })))).toBe(true);
    expect(Either.isRight(await run(getBoard({ from: '2027-08-09', weeks: 12 })))).toBe(true);

    for (const query of [
      { from: '2025-10-26', weeks: 1 },
      { from: '2027-11-01', weeks: 1 },
      { from: '2027-08-16', weeks: 12 },
      { weeks: 13 },
      { weeks: 0 },
      { weeks: 1.5 },
    ]) {
      const error = left(await run(getBoard(query)));
      expect(error).toBeInstanceOf(BoardWindowOutOfRange);
      expect(error).toMatchObject({
        earliestFrom: '2025-10-27',
        latestTo: '2027-10-31',
        maxWeeks: 12,
      });
    }
  });
});

describe('getBoard — rows and cells (AC-01, AC-06)', () => {
  it('one row per resource employed in the window, by full name, each cell in one state', async () => {
    const author = fakes.user([EDIT_ALLOCATIONS]);
    const authorId = author._tag === 'User' ? author.id : (undefined as never);
    const bea = fakes.seedResource({ fullName: 'Bea' });
    const ada = fakes.seedResource({ fullName: 'Ada' });
    // Starts in the third week: capacity zero and nothing allocated before (non-working).
    fakes.seedResource({ fullName: 'Cy', employmentStart: '2026-11-09' });
    fakes.seedResource({ fullName: 'Gone', employmentEnd: '2026-10-25' });
    fakes.seedResource({ fullName: 'Later', employmentStart: '2027-01-18' });
    const client = fakes.seedProject({ name: 'Client' });
    const other = fakes.seedProject({ name: 'Other' });
    const annual = fakes.seedProject({ type: 'leave', name: 'Annual leave' });

    fakes.seedAllocation(
      ada.employeeId,
      client.id,
      [week('2026-10-26', '2026-11-08', 20)],
      authorId,
    );
    // 40 + 40 in the second week: overbooked; 40 alone in the third: partly booked («40/40»).
    fakes.seedAllocation(
      bea.employeeId,
      client.id,
      [week('2026-11-02', '2026-11-15', 40)],
      authorId,
    );
    fakes.seedAllocation(
      bea.employeeId,
      other.id,
      [week('2026-11-02', '2026-11-08', 40)],
      authorId,
    );
    // Friday 30 October off.
    fakes.seedAllocation(ada.employeeId, annual.id, [leave('2026-10-30', '2026-10-30')], authorId);

    const board = right(await run(getBoard()));

    expect(board.rows.map((r) => r.fullName)).toEqual(['Ada', 'Bea', 'Cy']);
    const adaRow = rowOf(board, 'Ada');
    // 28 of 40, but Friday's 4 h of work on the leave day put it over: overbooked (AC-07).
    expect(cell(adaRow, '2026-10-26')).toMatchObject({
      state: 'overbooked',
      allocated: hours(20 + 8),
      capacity: Option.some(hours(40)),
      leaveDays: 1,
      overbookedDays: ['2026-10-30'],
    });
    expect(cell(adaRow, '2026-11-02')).toMatchObject({
      state: 'partly-booked',
      leaveDays: 0,
      overbookedDays: [],
    });
    expect(cell(adaRow, '2026-11-09')).toMatchObject({ state: 'free', allocated: 0 });

    const beaRow = rowOf(board, 'Bea');
    expect(cell(beaRow, '2026-10-26').state).toBe('free');
    expect(cell(beaRow, '2026-11-02')).toMatchObject({
      state: 'overbooked',
      allocated: hours(80),
      overbookedDays: ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06'],
    });
    expect(cell(beaRow, '2026-11-09')).toMatchObject({
      state: 'partly-booked',
      allocated: hours(40),
      capacity: Option.some(hours(40)),
    });

    const cyRow = rowOf(board, 'Cy');
    expect(cell(cyRow, '2026-10-26').state).toBe('non-working');
    expect(cell(cyRow, '2026-11-09').state).toBe('free');
    expect(cyRow.incomplete).toBe(false);

    expect(adaRow.projects.map((r) => r.project)).toEqual([client]);
    const work = adaRow.projects[0]?.allocations[0];
    const away = adaRow.leave[0];
    expect(work).toMatchObject({
      project: client,
      // A view-whole-board viewer may not see needing-attention marks (AC-22).
      needsAttention: null,
      version: 1,
      lastChangedBy: authorId,
    });
    expect(work?.allocatedPerWeek.slice(0, 3)).toEqual([
      { weekStart: '2026-10-26', allocated: hours(20) },
      { weekStart: '2026-11-02', allocated: hours(20) },
      { weekStart: '2026-11-09', allocated: 0 },
    ]);
    expect(away).toMatchObject({ project: null });
  });

  it('marks an incomplete record and keeps its row (AC-06)', async () => {
    fakes.seedResource({ fullName: 'Ivy', contractMinutes: null });
    fakes.seedResource({ fullName: 'Jo', employmentStart: null });
    const board = right(await run(getBoard({ weeks: 1 })));
    for (const name of ['Ivy', 'Jo']) {
      const row = rowOf(board, name);
      expect(row.incomplete).toBe(true);
      expect(row.cells.map((c) => [c.state, c.capacity])).toEqual([
        ['incomplete-record', Option.none()],
      ]);
    }
  });
});

describe('getBoard — per-day overbooking (schedule-daily-view AC-07)', () => {
  it('shows a «40/40» week with a 16-hour Wednesday as overbooked, naming Wednesday', async () => {
    const by = idOf(fakes.user([EDIT_ALLOCATIONS]));
    const ada = fakes.seedResource({ fullName: 'Ada' });
    const client = fakes.seedProject();
    // 8, 8, 16, 8 and 0 hours from Monday to Friday: 40 of 40, over by 8 on Wednesday.
    fakes.seedAllocation(ada.employeeId, client.id, [daily('2026-11-02', '2026-11-05', 8)], by);
    fakes.seedAllocation(
      ada.employeeId,
      fakes.seedProject().id,
      [daily('2026-11-04', '2026-11-04', 8)],
      by,
    );

    const row = rowOf(right(await run(getBoard({ weeks: 3 }))), 'Ada');

    expect(cell(row, '2026-11-02')).toMatchObject({
      state: 'overbooked',
      allocated: hours(40),
      capacity: Option.some(hours(40)),
      overbookedDays: ['2026-11-04'],
    });
    expect(cell(row, '2026-10-26')).toMatchObject({ state: 'free', overbookedDays: [] });
  });

  it('names no day in a week needing attention or of an incomplete record (AC-06, AC-21b)', async () => {
    viewer = fakes.user([EDIT_ALLOCATIONS]);
    const by = idOf(viewer);
    const leaving = fakes.seedResource({ fullName: 'Leaving', employmentEnd: '2026-11-04' });
    const unknown = fakes.seedResource({ fullName: 'Unknown', contractMinutes: null });
    const client = fakes.seedProject();
    for (const r of [leaving, unknown]) {
      fakes.seedAllocation(r.employeeId, client.id, [daily('2026-11-02', '2026-11-06', 16)], by);
    }

    const board = right(await run(getBoard({ weeks: 2 })));

    expect(cell(rowOf(board, 'Leaving'), '2026-11-02')).toMatchObject({
      state: 'needs-attention',
      overbookedDays: [],
    });
    expect(cell(rowOf(board, 'Unknown'), '2026-11-02')).toMatchObject({
      state: 'incomplete-record',
      overbookedDays: [],
    });
  });
});

describe('getBoard — filters (AC-02)', () => {
  it('narrows to one team', async () => {
    const platform = TeamId.make('00000000-0000-7000-8000-0000000000aa');
    fakes.seedResource({ fullName: 'Ada', teamId: platform });
    fakes.seedResource({ fullName: 'Bea' });
    const board = right(await run(getBoard({ teamId: platform })));
    expect(board.rows.map((r) => r.fullName)).toEqual(['Ada']);
  });

  it('keeps every resource on a project filter, each with only that project’s row and all their figures (planner-tracker D-15)', async () => {
    const author = fakes.user([EDIT_ALLOCATIONS]);
    const authorId = author._tag === 'User' ? author.id : (undefined as never);
    const ada = fakes.seedResource({ fullName: 'Ada' });
    const bea = fakes.seedResource({ fullName: 'Bea' });
    const cy = fakes.seedResource({ fullName: 'Cy' });
    const client = fakes.seedProject();
    const other = fakes.seedProject();
    fakes.seedAllocation(
      ada.employeeId,
      client.id,
      [week('2026-10-26', '2026-11-01', 10)],
      authorId,
    );
    fakes.seedAllocation(
      ada.employeeId,
      other.id,
      [week('2026-10-26', '2026-11-01', 10)],
      authorId,
    );
    fakes.seedAllocation(
      bea.employeeId,
      other.id,
      [week('2026-10-26', '2026-11-01', 10)],
      authorId,
    );
    // On the project, but after the window.
    fakes.seedAllocation(
      cy.employeeId,
      client.id,
      [week('2027-02-01', '2027-02-07', 10)],
      authorId,
    );

    const board = right(await run(getBoard({ projectId: client.id })));
    // Nobody is hidden: the filter narrows the rows under each person, not the people.
    expect(board.rows.map((r) => r.fullName)).toEqual(['Ada', 'Bea', 'Cy']);
    const adaRow = rowOf(board, 'Ada');
    // The figures stay over all the person's work: 10h on the client and 10h on the other.
    expect(cell(adaRow, '2026-10-26').allocated).toBe(hours(20));
    expect(adaRow.projects.map((r) => r.project.id)).toEqual([client.id]);
    expect(adaRow.leave).toEqual([]);
    // Bea works on the other project only: her figures, no project row.
    const beaRow = rowOf(board, 'Bea');
    expect(cell(beaRow, '2026-10-26').allocated).toBe(hours(10));
    expect(beaRow.projects).toEqual([]);
  });
});

describe('getBoard — authorization (AC-03, AC-12b)', () => {
  it('refuses a viewer with neither view-whole-board nor edit-allocations', async () => {
    fakes.seedResource();
    const error = left(await run(getBoard(), fakes.user([SEE_LEAVE_REASONS])));
    expect(error).toEqual(new PermissionDenied({ permission: VIEW_WHOLE_BOARD }));
    expect(left(await run(getBoard(), Actor.Anonymous()))).toBeInstanceOf(Unauthenticated);
  });

  it('refuses before validating the window', async () => {
    const error = left(await run(getBoard({ weeks: 99 }), fakes.user([])));
    expect(error).toBeInstanceOf(PermissionDenied);
  });

  it('shows edit-allocations holders the board as view-whole-board holders see it', async () => {
    fakes.seedResource({ fullName: 'Ada' });
    const board = right(await run(getBoard(), fakes.user([EDIT_ALLOCATIONS])));
    expect(board.rows.map((r) => r.fullName)).toEqual(['Ada']);
  });
});

describe('getBoard — employment end (AC-21, AC-22)', () => {
  // Employment ends Wednesday 4 November; an allocation of 40 h/week runs to 15 November.
  const seed = () => {
    const author = fakes.user([EDIT_ALLOCATIONS]);
    const authorId = author._tag === 'User' ? author.id : (undefined as never);
    const leaver = fakes.seedResource({ fullName: 'Leaver', employmentEnd: '2026-11-04' });
    const client = fakes.seedProject();
    fakes.seedAllocation(
      leaver.employeeId,
      client.id,
      [week('2026-10-26', '2026-11-15', 40)],
      authorId,
    );
    // Starts after the end date: hidden altogether from viewers who may not see it.
    const late = fakes.seedProject();
    fakes.seedAllocation(
      leaver.employeeId,
      late.id,
      [week('2026-11-09', '2026-11-15', 8)],
      authorId,
    );
    return { late };
  };

  it('shows the end date and needing-attention marks to edit-allocations holders', async () => {
    seed();
    const board = right(await run(getBoard({ weeks: 3 }), fakes.user([EDIT_ALLOCATIONS])));
    const row = rowOf(board, 'Leaver');
    expect(row.employmentEnd).toBe('2026-11-04');
    expect(row.cells.map((c) => c.state)).toEqual([
      'partly-booked',
      'needs-attention',
      'needs-attention',
    ]);
    expect(row.projects.flatMap((r) => r.allocations.map((a) => a.needsAttention))).toEqual([
      true,
      true,
    ]);
  });

  it('hides the end date, later allocations and marks from other viewers: only zero capacity', async () => {
    const { late } = seed();
    const board = right(await run(getBoard({ weeks: 3 })));
    const row = rowOf(board, 'Leaver');
    expect(row.employmentEnd).toBeNull();
    // Mon–Wed of the second week: 24 h of 24 h capacity; then nothing.
    expect(row.cells.map((c) => [c.state, c.allocated, c.capacity])).toEqual([
      ['partly-booked', hours(40), Option.some(hours(40))],
      ['partly-booked', hours(24), Option.some(hours(24))],
      ['non-working', 0, Option.some(0)],
    ]);
    expect(row.projects).toHaveLength(1);
    const only = row.projects[0]?.allocations[0];
    expect(row.projects[0]?.allocations).toHaveLength(1);
    expect(only?.needsAttention).toBeNull();
    // A date range row shows a piece per working day up to the hidden end, and no further.
    expect(only?.pieces.map((p) => p.date)).toEqual([
      '2026-10-26',
      '2026-10-27',
      '2026-10-28',
      '2026-10-29',
      '2026-10-30',
      '2026-11-02',
      '2026-11-03',
      '2026-11-04',
    ]);
    expect(only?.endsAt.date).toBe('2026-11-04');
    expect(only?.pieces.every((p) => p.needsAttention === null)).toBe(true);
    expect(only?.allocatedPerWeek.map((w) => w.allocated)).toEqual([hours(40), hours(24), 0]);

    // On a project-filtered board the allocation after the end stays hidden too: no row for it.
    const filtered = right(await run(getBoard({ weeks: 3, projectId: late.id })));
    expect(filtered.rows.map((r) => r.fullName)).toEqual(['Leaver']);
    expect(rowOf(filtered, 'Leaver').projects).toEqual([]);
    const forEditor = right(
      await run(getBoard({ weeks: 3, projectId: late.id }), fakes.user([EDIT_ALLOCATIONS])),
    );
    expect(rowOf(forEditor, 'Leaver').projects.map((r) => r.project.id)).toEqual([late.id]);
  });
});

describe('getBoard — leave type (AC-29)', () => {
  const seed = () => {
    const author = fakes.user([EDIT_ALLOCATIONS]);
    const authorId = author._tag === 'User' ? author.id : (undefined as never);
    const sickLogin = fakes.user([VIEW_WHOLE_BOARD]);
    const sickUserId = sickLogin._tag === 'User' ? sickLogin.id : (undefined as never);
    const resource = fakes.seedResource({ fullName: 'Sick', userId: sickUserId });
    const sick = fakes.seedProject({ type: 'leave', name: 'Sick leave' });
    fakes.seedAllocation(
      resource.employeeId,
      sick.id,
      [leave('2026-11-02', '2026-11-06')],
      authorId,
    );
    return { sick, sickLogin };
  };

  it('shows «away» without the leave project to viewers without see-leave-reasons', async () => {
    seed();
    const board = right(await run(getBoard({ weeks: 2 }), fakes.user([EDIT_ALLOCATIONS])));
    const row = rowOf(board, 'Sick');
    expect(row.projects).toEqual([]);
    expect(row.leave.map((a) => a.project)).toEqual([null]);
    expect(cell(row, '2026-11-02').leaveDays).toBe(5);
  });

  it('shows the leave type to see-leave-reasons holders and to the resource themselves', async () => {
    const { sick, sickLogin } = seed();
    for (const actor of [fakes.user([VIEW_WHOLE_BOARD, SEE_LEAVE_REASONS]), sickLogin]) {
      const board = right(await run(getBoard({ weeks: 2 }), actor));
      expect(rowOf(board, 'Sick').leave.map((a) => a.project)).toEqual([sick]);
    }
  });

  it('does not narrow by a leave project for viewers without see-leave-reasons', async () => {
    const { sick, sickLogin } = seed();
    // Not even the resource: the filter lists projects across all resources.
    for (const actor of [viewer, sickLogin]) {
      expect(right(await run(getBoard({ projectId: sick.id }), actor)).rows).toEqual([]);
    }
    const holder = fakes.user([VIEW_WHOLE_BOARD, SEE_LEAVE_REASONS]);
    const board = right(await run(getBoard({ projectId: sick.id }), holder));
    expect(board.rows.map((r) => r.fullName)).toEqual(['Sick']);
  });
});

describe('getBoard — project rows (schedule-effort-allocations D-15, AC-14, AC-16, AC-08)', () => {
  // Mon 2 Nov 10:00 + 20 h on «Alpha» (Mon 10–17, Tue 9–17, Wed 9–14), then Wed 14:00 + 8 h on
  // «Beta» (Wed 14–17, Thu 9–14), then Fri 6 Nov 9:00 + 4 h on «Alpha» again.
  const seed = (
    resource: { employmentEnd?: string | null } = {},
    closeBeta: string | null = null,
  ) => {
    const author = fakes.user([EDIT_ALLOCATIONS]);
    const ada = fakes.seedResource({ fullName: 'Ada', ...resource });
    const alpha = fakes.seedProject({ name: 'Alpha' });
    const beta = fakes.seedProject({ name: 'Beta', closeDate: closeBeta });
    const first = fakes.seedWorkAllocation(
      {
        employeeId: ada.employeeId,
        projectId: alpha.id,
        startsOn: '2026-11-02',
        startsAtMinute: 600,
        estimateMinutes: 20 * H,
        title: 'Checkout redesign',
        pieces: [
          { date: '2026-11-02', startsAtMinute: 600, endsAtMinute: 1020 },
          { date: '2026-11-03', startsAtMinute: 540, endsAtMinute: 1020 },
          { date: '2026-11-04', startsAtMinute: 540, endsAtMinute: 840 },
        ],
      },
      idOf(author),
    );
    const second = fakes.seedWorkAllocation(
      {
        employeeId: ada.employeeId,
        projectId: beta.id,
        startsOn: '2026-11-04',
        startsAtMinute: 840,
        estimateMinutes: 8 * H,
        pieces: [
          { date: '2026-11-04', startsAtMinute: 840, endsAtMinute: 1020 },
          { date: '2026-11-05', startsAtMinute: 540, endsAtMinute: 840 },
        ],
      },
      idOf(author),
    );
    const third = fakes.seedWorkAllocation(
      {
        employeeId: ada.employeeId,
        projectId: alpha.id,
        startsOn: '2026-11-06',
        startsAtMinute: 540,
        estimateMinutes: 4 * H,
        title: 'Checkout redesign',
        pieces: [{ date: '2026-11-06', startsAtMinute: 540, endsAtMinute: 780 }],
      },
      idOf(author),
    );
    return { alpha, beta, first, second, third };
  };

  it('puts each project on its own row, bars by start, with start, end, estimate and title', async () => {
    const { alpha, beta, first, second, third } = seed();
    const row = rowOf(right(await run(getBoard({ weeks: 2 }))), 'Ada');
    expect(row.projects.map((r) => r.project.name)).toEqual(['Alpha', 'Beta']);
    expect(row.projects[0]?.project).toEqual(alpha);
    expect(row.projects[0]?.allocations.map((b) => b.id)).toEqual([
      first.allocation.id,
      third.allocation.id,
    ]);
    expect(row.projects[1]?.project).toEqual(beta);
    expect(row.projects[1]?.allocations.map((b) => b.id)).toEqual([second.allocation.id]);
    expect(row.projects[0]?.allocations[0]).toMatchObject({
      title: 'Checkout redesign',
      startsAt: { date: '2026-11-02', minute: 600 },
      endsAt: { date: '2026-11-04', minute: 840 },
      estimateMinutes: 20 * H,
      pieces: [
        { date: '2026-11-02', startMinute: 600, endMinute: 1020, needsAttention: null },
        { date: '2026-11-03', startMinute: 540, endMinute: 1020, needsAttention: null },
        { date: '2026-11-04', startMinute: 540, endMinute: 840, needsAttention: null },
      ],
      allocatedPerWeek: [
        { weekStart: '2026-10-26', allocated: 0 },
        { weekStart: '2026-11-02', allocated: hours(20) },
      ],
    });
    expect(row.projects[1]?.allocations[0]?.title).toBeNull();
    // The summary still sums every bar: 32 h of 40.
    expect(cell(row, '2026-11-02')).toMatchObject({ allocated: hours(32), state: 'partly-booked' });
  });

  it('shows a project row only while it has a bar in the window', async () => {
    seed();
    const row = rowOf(right(await run(getBoard({ from: '2026-11-02', weeks: 1 }))), 'Ada');
    expect(row.projects).toHaveLength(2);
    const later = rowOf(right(await run(getBoard({ from: '2026-11-09', weeks: 1 }))), 'Ada');
    expect(later.projects).toEqual([]);
  });

  it('marks the part past the employment end, and the bar, for viewers who may see it (AC-08)', async () => {
    seed({ employmentEnd: '2026-11-03' });
    const row = rowOf(
      right(await run(getBoard({ weeks: 2 }), fakes.user([EDIT_ALLOCATIONS]))),
      'Ada',
    );
    const bar = row.projects[0]?.allocations[0];
    expect(bar?.needsAttention).toBe(true);
    expect(bar?.pieces.map((p) => p.needsAttention)).toEqual([false, false, true]);
    expect(row.projects[1]?.allocations[0]?.pieces.map((p) => p.needsAttention)).toEqual([
      true,
      true,
    ]);
  });

  it('marks the part past the project close date (AC-08, ADR-0001 ruling 1)', async () => {
    seed({}, '2026-11-04');
    const row = rowOf(
      right(await run(getBoard({ weeks: 2 }), fakes.user([EDIT_ALLOCATIONS]))),
      'Ada',
    );
    const beta = row.projects[1]?.allocations[0];
    expect(beta?.needsAttention).toBe(true);
    expect(beta?.pieces.map((p) => p.needsAttention)).toEqual([false, true]);
    expect(row.projects[0]?.allocations.map((b) => b.needsAttention)).toEqual([false, false]);
  });

  it('cuts span, estimate and pieces at an employment end hidden from the viewer (AC-21)', async () => {
    seed({ employmentEnd: '2026-11-03' });
    const row = rowOf(right(await run(getBoard({ weeks: 2 }))), 'Ada');
    expect(row.employmentEnd).toBeNull();
    // Only the first bar starts before the end; Beta and the second Alpha bar are hidden.
    expect(row.projects.map((r) => r.project.name)).toEqual(['Alpha']);
    expect(row.projects[0]?.allocations).toHaveLength(1);
    expect(row.projects[0]?.allocations[0]).toMatchObject({
      title: 'Checkout redesign',
      endsAt: { date: '2026-11-03', minute: 1020 },
      estimateMinutes: 15 * H,
      needsAttention: null,
    });
    expect(row.projects[0]?.allocations[0]?.pieces.map((p) => [p.date, p.needsAttention])).toEqual([
      ['2026-11-02', null],
      ['2026-11-03', null],
    ]);
  });
});
