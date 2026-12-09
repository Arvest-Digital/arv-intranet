import { type EmployeeId, type ProjectId, UnitOfWork, type UserId } from '@arv/kernel';
import { ProjectClosingHook } from '@arv/projects';
import { Effect, Exit, Layer } from 'effect';
import { beforeEach, describe, expect, it } from 'vitest';
import { addDays, isoWeekday } from '../domain/capacity';
import type { LayoutPiece } from '../domain/effort-allocation';
import { ProjectClosingHookLive } from './project-closing-hook';
import { makeSchedulingFakes, type SchedulingFakes } from './testing';

const CLOSE_DATE = '2026-11-13'; // a Friday; today is Wednesday 2026-10-28

/** `minutes` from 09:00 on every weekday from `from` to `to`. */
const weekdays = (from: string, to: string, minutes = 480): LayoutPiece[] => {
  const pieces: LayoutPiece[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    if (isoWeekday(d) <= 5)
      pieces.push({ date: d, startsAtMinute: 540, endsAtMinute: 540 + minutes });
  }
  return pieces;
};

let fakes: SchedulingFakes;

/** Runs `use` with the port as projects would get it: scheduling's Layer on the fakes. */
const withHook = <A, E>(
  use: (hook: ProjectClosingHook['Type']) => Effect.Effect<A, E, UnitOfWork>,
) =>
  Effect.runPromiseExit(
    Effect.flatMap(ProjectClosingHook, use).pipe(
      Effect.provide(
        Layer.merge(ProjectClosingHookLive, fakes.layer).pipe(Layer.provide(fakes.layer)),
      ),
    ),
  );

const userIdOf = (actor: ReturnType<SchedulingFakes['user']>): UserId =>
  actor._tag === 'User' ? actor.id : (undefined as never);

const work = (
  employeeId: EmployeeId,
  projectId: ProjectId,
  pieces: LayoutPiece[],
  changedBy: UserId,
) =>
  fakes.seedWorkAllocation(
    {
      employeeId,
      projectId,
      startsOn: pieces[0]?.date ?? CLOSE_DATE,
      startsAtMinute: 540,
      estimateMinutes: pieces.reduce((sum, p) => sum + p.endsAtMinute - p.startsAtMinute, 0),
      pieces,
    },
    changedBy,
  );

/**
 * AC-25, D-17: Atlas work running past the close date (one started in the past, two inside the
 * window), two starting after it, one ending on it, and other-project work that must stay.
 */
const setup = () => {
  const planner = userIdOf(fakes.user([]));
  const closer = userIdOf(fakes.user([]));
  const platform = fakes.seedTeam('Platform');
  const ada = fakes.seedResource({ fullName: 'Ada Lovelace', teamId: platform.id });
  const alan = fakes.seedResource({ fullName: 'Alan Turing' });
  const grace = fakes.seedResource({ fullName: 'Grace Hopper' });
  const atlas = fakes.seedProject({ name: 'Atlas' });
  const other = fakes.seedProject({ name: 'Other' });

  const running = work(
    ada.employeeId,
    atlas.id,
    weekdays('2026-10-26', '2026-11-18', 240),
    planner,
  );
  const inside = work(alan.employeeId, atlas.id, weekdays('2026-11-02', '2026-11-16'), planner);
  const later = work(alan.employeeId, atlas.id, weekdays('2026-11-17', '2026-11-20'), planner);
  const muchLater = work(grace.employeeId, atlas.id, weekdays('2026-12-01', '2026-12-04'), planner);
  const endsOnClose = work(grace.employeeId, atlas.id, weekdays('2026-11-09', CLOSE_DATE), planner);
  const otherProject = work(
    ada.employeeId,
    other.id,
    weekdays('2026-10-26', '2026-12-31', 240).map((p) => ({
      ...p,
      startsAtMinute: 780,
      endsAtMinute: 1020,
    })),
    planner,
  );
  return {
    closer,
    platform,
    people: { ada, alan, grace },
    atlas,
    allocations: { running, inside, later, muchLater, endsOnClose, otherProject },
  };
};

beforeEach(() => {
  fakes = makeSchedulingFakes();
});

describe('ProjectClosingHook.preview', () => {
  it('lists the allocations cut at the close date and the later ones removed, writing nothing (AC-25)', async () => {
    const { atlas, platform, people, allocations } = setup();
    const before = fakes.effortAllocations();

    const impact = await withHook((hook) => hook.preview(atlas.id, CLOSE_DATE));

    const ada = { id: people.ada.employeeId, fullName: 'Ada Lovelace', team: platform };
    const alan = { id: people.alan.employeeId, fullName: 'Alan Turing', team: null };
    const grace = { id: people.grace.employeeId, fullName: 'Grace Hopper', team: null };
    const ending = [
      {
        allocationId: allocations.running.allocation.id,
        employee: ada,
        startsOn: '2026-10-26',
        endsOn: '2026-11-18',
      },
      {
        allocationId: allocations.inside.allocation.id,
        employee: alan,
        startsOn: '2026-11-02',
        endsOn: '2026-11-16',
      },
    ];
    expect(impact).toEqual(
      Exit.succeed({
        endingAtCloseDate: ending,
        removed: [
          {
            allocationId: allocations.later.allocation.id,
            employee: alan,
            startsOn: '2026-11-17',
            endsOn: '2026-11-20',
          },
          {
            allocationId: allocations.muchLater.allocation.id,
            employee: grace,
            startsOn: '2026-12-01',
            endsOn: '2026-12-04',
          },
        ],
      }),
    );
    expect(fakes.effortAllocations()).toEqual(before);
    expect(fakes.termsHistory()).toEqual([]);
    expect(fakes.locks()).toEqual([]);
  });

  it('lists nothing for a project with no work past the close date', async () => {
    const { allocations } = setup();
    const quiet = fakes.seedProject();

    const impact = await withHook((hook) =>
      hook.preview(allocations.otherProject.allocation.projectId, '2026-12-31'),
    );
    const empty = await withHook((hook) => hook.preview(quiet.id, CLOSE_DATE));

    expect(impact).toEqual(Exit.succeed({ endingAtCloseDate: [], removed: [] }));
    expect(empty).toEqual(Exit.succeed({ endingAtCloseDate: [], removed: [] }));
  });
});

describe('ProjectClosingHook.apply', () => {
  it('cuts estimates at the close date and removes later work under the people’s locks, `trimmed` / `removed` by the closer (D-17)', async () => {
    const { atlas, closer, people, allocations } = setup();
    const untouched = [allocations.endsOnClose, allocations.otherProject];

    const exit = await withHook((hook) => hook.apply(atlas.id, CLOSE_DATE, closer));

    expect(Exit.isSuccess(exit)).toBe(true);
    expect(fakes.locks()).toEqual(
      [people.ada.employeeId, people.alan.employeeId, people.grace.employeeId].sort(),
    );
    const stored = (a: typeof allocations.running) => fakes.effortAllocation(a.allocation.id);
    // 2026-10-26 … 11-13 is 15 weekdays of 4 h.
    expect(stored(allocations.running)).toMatchObject({
      allocation: {
        version: 2,
        estimateMinutes: 15 * 240,
        pieces: weekdays('2026-10-26', CLOSE_DATE, 240),
      },
      lastChangedBy: closer,
    });
    expect(stored(allocations.inside)?.allocation).toMatchObject({
      estimateMinutes: 10 * 480,
      pieces: weekdays('2026-11-02', CLOSE_DATE),
    });
    expect(stored(allocations.later)).toBeUndefined();
    expect(stored(allocations.muchLater)).toBeUndefined();
    for (const a of untouched) expect(stored(a)).toEqual(a);

    const history = fakes.termsHistory();
    expect(history.map((h) => [h.allocationId, h.entry.changeKind, h.changedBy]).sort()).toEqual(
      [
        [allocations.running.allocation.id, 'trimmed', closer],
        [allocations.inside.allocation.id, 'trimmed', closer],
        [allocations.later.allocation.id, 'removed', closer],
        [allocations.muchLater.allocation.id, 'removed', closer],
      ].sort(),
    );
    expect(history.find((h) => h.allocationId === allocations.running.allocation.id)).toMatchObject(
      {
        employeeId: people.ada.employeeId,
        projectId: atlas.id,
        entry: { before: { estimateMinutes: 18 * 240 }, after: { estimateMinutes: 15 * 240 } },
      },
    );
  });

  it('rolls back with the caller’s unit of work (ADR-0006)', async () => {
    const { atlas, closer } = setup();
    const before = fakes.effortAllocations();

    const exit = await withHook((hook) =>
      Effect.flatMap(UnitOfWork, (uow) =>
        uow.transactional(
          hook
            .apply(atlas.id, CLOSE_DATE, closer)
            .pipe(Effect.zipRight(Effect.fail('close failed'))),
        ),
      ),
    );

    expect(exit).toEqual(Exit.fail('close failed'));
    expect(fakes.effortAllocations()).toEqual(before);
    expect(fakes.termsHistory()).toEqual([]);
  });
});
