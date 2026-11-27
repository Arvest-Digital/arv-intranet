import { PermissionDenied, type UserId } from '@arv/kernel';
import { Effect, Either, Layer } from 'effect';
import { beforeEach, describe, expect, it } from 'vitest';
import { type AllocationId, Segment } from '../domain/allocation';
import {
  AllocationNotFound,
  AllocationRulesBroken,
  EmployeeRecordNotFound,
  OverbookingConfirmationRequired,
  ProjectClosed,
} from '../domain/errors';
import { TICKS_PER_HOUR } from '../domain/ticks';
import { EDIT_ALLOCATIONS, VIEW_WHOLE_BOARD } from '../permissions';
import { changeAllocation, createAllocation, removeAllocation } from './allocations';
import { AllocationChangedMeanwhile } from './errors';
import { makeSchedulingFakes, type SchedulingFakes } from './testing';

const H = 60;

/** A weekly rate before stage 3, as its daily interval over five working days. */
const weekly = (hours: number) => ({ startsAtMinute: 540, endsAtMinute: 540 + (hours * H) / 5 });

/** A daily interval from 09:00 of `hours` a day. */
const perDay = (hours: number) => ({ startsAtMinute: 540, endsAtMinute: 540 + hours * H });

const week = (startsOn: string, endsOn: string, hours: number, workingDays = 5) =>
  new Segment({
    startsOn,
    endsOn,
    startsAtMinute: 540,
    endsAtMinute: 540 + (hours * H) / workingDays,
  });

let fakes: SchedulingFakes;
let planner: ReturnType<SchedulingFakes['user']>;
let plannerId: UserId;

/** Runs `effect` as `actor` and returns its result or failure. */
const run = <A, E>(effect: Effect.Effect<A, E, never>) => Effect.runPromise(Effect.either(effect));

const as = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
  actor = planner,
): Promise<Either.Either<A, E>> =>
  run(
    effect.pipe(Effect.provide(Layer.merge(fakes.layer, fakes.as(actor)))) as Effect.Effect<
      A,
      E,
      never
    >,
  );

const left = <A, E>(result: Either.Either<A, E>): E => {
  if (Either.isRight(result))
    throw new Error(`expected a failure, got ${JSON.stringify(result.right)}`);
  return result.left;
};

const right = <A, E>(result: Either.Either<A, E>): A => {
  if (Either.isLeft(result))
    throw new Error(`expected success, got ${JSON.stringify(result.left)}`);
  return result.right;
};

beforeEach(() => {
  fakes = makeSchedulingFakes();
  planner = fakes.user([EDIT_ALLOCATIONS]);
  plannerId = planner._tag === 'User' ? planner.id : (undefined as never);
});

describe('createAllocation', () => {
  it('saves the allocation with last changed by and a created history entry (AC-07)', async () => {
    const resource = fakes.seedResource();
    const project = fakes.seedProject();

    const saved = right(
      await as(
        createAllocation({
          employeeId: resource.employeeId,
          projectId: project.id,
          startsOn: '2026-11-02',
          endsOn: '2026-11-27',
          ...weekly(20),
        }),
      ),
    );

    expect(saved.allocation.version).toBe(1);
    expect(saved.allocation.segments).toEqual([week('2026-11-02', '2026-11-27', 20)]);
    expect(saved.lastChangedBy).toBe(plannerId);
    expect(saved.lastChangedAt).toBeInstanceOf(Date);
    expect(fakes.allocation(saved.allocation.id)).toEqual(saved);
    expect(fakes.history()).toMatchObject([
      {
        allocationId: saved.allocation.id,
        employeeId: resource.employeeId,
        projectId: project.id,
        changedBy: plannerId,
        entry: { changeKind: 'created', effectiveFrom: null, before: null },
      },
    ]);
  });

  it('names every broken AC-09 rule and saves nothing', async () => {
    const resource = fakes.seedResource();
    const project = fakes.seedProject();

    const error = left(
      await as(
        createAllocation({
          employeeId: resource.employeeId,
          projectId: project.id,
          startsOn: '2026-11-10',
          endsOn: '2026-11-02',
          startsAtMinute: 540,
          endsAtMinute: 540 + 10,
        }),
      ),
    );

    expect(error).toBeInstanceOf(AllocationRulesBroken);
    expect((error as AllocationRulesBroken).rules).toEqual([
      'end_before_start',
      'interval_off_quarter_hour',
    ]);
    expect(fakes.allocations()).toEqual([]);
    expect(fakes.history()).toEqual([]);
  });

  it('refuses a start before today: past plans are not rewritten (AC-09b)', async () => {
    const resource = fakes.seedResource();
    const project = fakes.seedProject();

    const error = left(
      await as(
        createAllocation({
          employeeId: resource.employeeId,
          projectId: project.id,
          startsOn: '2026-10-26',
          endsOn: '2026-11-06',
          ...weekly(20),
        }),
      ),
    );

    expect((error as AllocationRulesBroken).rules).toEqual(['starts_before_today']);
    expect(fakes.allocations()).toEqual([]);
  });

  it('warns with every overbooked week, then saves on confirm (AC-10)', async () => {
    // 32 hours of capacity: 8 hours a day, Monday to Thursday.
    const resource = fakes.seedResource({ contractMinutes: 32 * H, workingDays: [1, 2, 3, 4] });
    const other = fakes.seedProject();
    const project = fakes.seedProject();
    fakes.seedAllocation(
      resource.employeeId,
      other.id,
      [week('2026-11-02', '2026-11-08', 24, 4)],
      plannerId,
    );
    const input = {
      employeeId: resource.employeeId,
      projectId: project.id,
      startsOn: '2026-11-02',
      endsOn: '2026-11-15',
      startsAtMinute: 540,
      endsAtMinute: 540 + (16 * H) / 4,
    };

    const warning = left(await as(createAllocation(input)));
    expect(warning).toBeInstanceOf(OverbookingConfirmationRequired);
    const monToThu = ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05'];
    expect((warning as OverbookingConfirmationRequired).overbookedWeeks).toEqual([
      {
        weekStart: '2026-11-02',
        capacity: 32 * TICKS_PER_HOUR,
        allocated: 40 * TICKS_PER_HOUR,
        over: 8 * TICKS_PER_HOUR,
        overbookedDays: monToThu,
        // 24 h existing + 16 h of this allocation (design V3 availability chart).
        change: 16 * TICKS_PER_HOUR,
      },
    ]);
    // 10 hours on each of the 4 working days against 8 (schedule-daily-view AC-06).
    expect((warning as OverbookingConfirmationRequired).overbookedDays).toEqual(
      monToThu.map((date) => ({
        date,
        capacity: 8 * TICKS_PER_HOUR,
        allocated: 10 * TICKS_PER_HOUR,
        over: 2 * TICKS_PER_HOUR,
      })),
    );
    expect(fakes.allocations()).toHaveLength(1);
    expect(fakes.history()).toEqual([]);

    const saved = right(await as(createAllocation({ ...input, confirm: true })));
    expect(fakes.allocation(saved.allocation.id)).toBeDefined();
    expect(fakes.history()).toHaveLength(1);
  });

  it('saves without asking when the week stays within capacity', async () => {
    const resource = fakes.seedResource();
    const project = fakes.seedProject();

    right(
      await as(
        createAllocation({
          employeeId: resource.employeeId,
          projectId: project.id,
          startsOn: '2026-11-02',
          endsOn: '2026-11-06',
          ...weekly(40),
        }),
      ),
    );
  });

  it('refuses a closed project (AC-11)', async () => {
    const resource = fakes.seedResource();
    const project = fakes.seedProject({ closeDate: '2026-10-20' });

    const error = left(
      await as(
        createAllocation({
          employeeId: resource.employeeId,
          projectId: project.id,
          startsOn: '2026-11-02',
          endsOn: '2026-11-06',
          ...weekly(8),
        }),
      ),
    );

    expect(error).toBeInstanceOf(ProjectClosed);
    expect(fakes.allocations()).toEqual([]);
  });

  it('refuses a range past the employment end, naming the last bookable date (AC-13)', async () => {
    const resource = fakes.seedResource({ employmentEnd: '2026-11-15' });
    const project = fakes.seedProject();

    const error = left(
      await as(
        createAllocation({
          employeeId: resource.employeeId,
          projectId: project.id,
          startsOn: '2026-11-02',
          endsOn: '2026-11-30',
          ...weekly(20),
        }),
      ),
    );

    expect(error).toBeInstanceOf(AllocationRulesBroken);
    expect(error).toMatchObject({
      rules: ['outside_employment_period'],
      lastBookableDate: '2026-11-15',
    });
    expect(fakes.allocations()).toEqual([]);
  });

  it('fails for an unknown resource', async () => {
    const project = fakes.seedProject();
    const resource = fakes.seedResource();

    const error = left(
      await as(
        createAllocation({
          employeeId: project.id as never,
          projectId: project.id,
          startsOn: '2026-11-02',
          endsOn: '2026-11-06',
          ...weekly(8),
        }),
      ),
    );

    expect(error).toBeInstanceOf(EmployeeRecordNotFound);
    expect(resource).toBeDefined();
  });
});

describe('changeAllocation', () => {
  it('applies a change only from today and records it effective today (AC-09b)', async () => {
    const resource = fakes.seedResource();
    const project = fakes.seedProject();
    const { allocation } = fakes.seedAllocation(
      resource.employeeId,
      project.id,
      [week('2026-10-01', '2026-11-30', 20)],
      plannerId,
    );
    const editor = fakes.user([EDIT_ALLOCATIONS]);

    const saved = right(
      await as(changeAllocation(allocation.id, { version: 1, time: weekly(10) }), editor),
    );

    expect(saved.allocation.version).toBe(2);
    expect(saved.allocation.segments).toEqual([
      week('2026-10-01', '2026-10-27', 20),
      week('2026-10-28', '2026-11-30', 10),
    ]);
    expect(saved.lastChangedBy).toBe(editor._tag === 'User' ? editor.id : undefined);
    expect(fakes.history()).toMatchObject([
      {
        allocationId: allocation.id,
        entry: { changeKind: 'changed', effectiveFrom: '2026-10-28' },
      },
    ]);
  });

  it('refuses moving the start of a running allocation (AC-09b)', async () => {
    const resource = fakes.seedResource();
    const project = fakes.seedProject();
    const { allocation } = fakes.seedAllocation(
      resource.employeeId,
      project.id,
      [week('2026-10-01', '2026-11-30', 20)],
      plannerId,
    );

    const error = left(
      await as(changeAllocation(allocation.id, { version: 1, startsOn: '2026-10-05' })),
    );

    expect((error as AllocationRulesBroken).rules).toContain('starts_before_today');
    expect(fakes.allocation(allocation.id)?.allocation.version).toBe(1);
  });

  it('keeps the first change and refuses the second with the current values (AC-07b)', async () => {
    const resource = fakes.seedResource();
    const project = fakes.seedProject();
    const { allocation } = fakes.seedAllocation(
      resource.employeeId,
      project.id,
      [week('2026-11-02', '2026-11-27', 20)],
      plannerId,
    );
    const first = fakes.user([EDIT_ALLOCATIONS]);
    const second = fakes.user([EDIT_ALLOCATIONS]);

    right(await as(changeAllocation(allocation.id, { version: 1, time: weekly(10) }), first));
    const error = left(
      await as(changeAllocation(allocation.id, { version: 1, time: weekly(30) }), second),
    );

    expect(error).toBeInstanceOf(AllocationChangedMeanwhile);
    const { current, expectedVersion } = error as AllocationChangedMeanwhile;
    expect(expectedVersion).toBe(1);
    expect(current.allocation.version).toBe(2);
    expect(current.allocation.segments).toEqual([week('2026-11-02', '2026-11-27', 10)]);
    expect(current.lastChangedBy).toBe(first._tag === 'User' ? first.id : undefined);
    expect(fakes.history()).toHaveLength(1);
  });

  it('refuses with the current values when another save lands between read and write (AC-07b)', async () => {
    const resource = fakes.seedResource();
    const project = fakes.seedProject();
    const { allocation } = fakes.seedAllocation(
      resource.employeeId,
      project.id,
      [week('2026-11-02', '2026-11-27', 20)],
      plannerId,
    );
    const other = fakes.user([EDIT_ALLOCATIONS]);
    const otherId = other._tag === 'User' ? other.id : (undefined as never);
    let once = true;
    fakes.hooks.beforeWrite = () => {
      if (once) fakes.saveAsOther(allocation.id, otherId);
      once = false;
    };

    const error = left(await as(changeAllocation(allocation.id, { version: 1, time: weekly(10) })));

    expect(error).toBeInstanceOf(AllocationChangedMeanwhile);
    expect((error as AllocationChangedMeanwhile).current.lastChangedBy).toBe(otherId);
    expect(fakes.history()).toEqual([]);
  });

  it('warns when growing hours overbook, then saves on confirm (AC-10)', async () => {
    const resource = fakes.seedResource();
    const project = fakes.seedProject();
    const other = fakes.seedProject();
    fakes.seedAllocation(
      resource.employeeId,
      other.id,
      [week('2026-11-02', '2026-11-08', 30)],
      plannerId,
    );
    const { allocation } = fakes.seedAllocation(
      resource.employeeId,
      project.id,
      [week('2026-11-02', '2026-11-08', 10)],
      plannerId,
    );

    const warning = left(
      await as(changeAllocation(allocation.id, { version: 1, time: weekly(20) })),
    );
    expect((warning as OverbookingConfirmationRequired).overbookedWeeks).toEqual([
      {
        weekStart: '2026-11-02',
        capacity: 40 * TICKS_PER_HOUR,
        allocated: 50 * TICKS_PER_HOUR,
        over: 10 * TICKS_PER_HOUR,
        overbookedDays: ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06'],
        // The changed allocation's new 20 h; the other 30 h are existing.
        change: 20 * TICKS_PER_HOUR,
      },
    ]);
    expect((warning as OverbookingConfirmationRequired).overbookedDays).toHaveLength(5);
    expect(fakes.allocation(allocation.id)?.allocation.version).toBe(1);

    right(
      await as(changeAllocation(allocation.id, { version: 1, time: weekly(20), confirm: true })),
    );
    expect(fakes.allocation(allocation.id)?.allocation.version).toBe(2);
  });

  it('does not ask when shrinking hours in an already overbooked week', async () => {
    const resource = fakes.seedResource();
    const project = fakes.seedProject();
    const other = fakes.seedProject();
    fakes.seedAllocation(
      resource.employeeId,
      other.id,
      [week('2026-11-02', '2026-11-08', 40)],
      plannerId,
    );
    const { allocation } = fakes.seedAllocation(
      resource.employeeId,
      project.id,
      [week('2026-11-02', '2026-11-08', 20)],
      plannerId,
    );

    right(await as(changeAllocation(allocation.id, { version: 1, time: weekly(10) })));
  });

  it('refuses changes to an allocation of a closed project (AC-11)', async () => {
    const resource = fakes.seedResource();
    const project = fakes.seedProject();
    const { allocation } = fakes.seedAllocation(
      resource.employeeId,
      project.id,
      [week('2026-10-01', '2026-11-30', 20)],
      plannerId,
    );
    fakes.setCloseDate(project.id, '2026-10-27');

    const error = left(await as(changeAllocation(allocation.id, { version: 1, time: weekly(10) })));

    expect(error).toBeInstanceOf(ProjectClosed);
    expect(fakes.allocation(allocation.id)?.allocation.version).toBe(1);
  });

  describe('an allocation needing attention past the employment end (AC-21b)', () => {
    const setUp = () => {
      const resource = fakes.seedResource({ employmentEnd: '2026-11-15' });
      const project = fakes.seedProject();
      return fakes.seedAllocation(
        resource.employeeId,
        project.id,
        [week('2026-11-02', '2026-11-30', 20)],
        plannerId,
      ).allocation;
    };

    it('saves a shortening to the end date', async () => {
      const allocation = setUp();
      const saved = right(
        await as(changeAllocation(allocation.id, { version: 1, endsOn: '2026-11-15' })),
      );
      expect(saved.allocation.segments).toEqual([week('2026-11-02', '2026-11-15', 20)]);
    });

    it('refuses a change that leaves it running past the end date (AC-13)', async () => {
      const allocation = setUp();
      const error = left(
        await as(changeAllocation(allocation.id, { version: 1, time: weekly(10) })),
      );
      expect(error).toMatchObject({
        _tag: 'AllocationRulesBroken',
        rules: ['outside_employment_period'],
        lastBookableDate: '2026-11-15',
      });
      expect(fakes.allocation(allocation.id)?.allocation.version).toBe(1);
    });

    it('saves a removal', async () => {
      const allocation = setUp();
      right(await as(removeAllocation(allocation.id, 1)));
      expect(fakes.allocation(allocation.id)).toBeUndefined();
    });
  });

  it('fails for an unknown allocation', async () => {
    const error = left(
      await as(
        changeAllocation('00000000-0000-7000-8000-999999999999' as AllocationId, { version: 1 }),
      ),
    );
    expect(error).toBeInstanceOf(AllocationNotFound);
  });
});

describe('removeAllocation', () => {
  it('deletes a future allocation and keeps its history with the remover (AC-07a)', async () => {
    const resource = fakes.seedResource();
    const project = fakes.seedProject();
    const { allocation } = fakes.seedAllocation(
      resource.employeeId,
      project.id,
      [week('2026-11-02', '2026-11-27', 20)],
      plannerId,
    );
    const remover = fakes.user([EDIT_ALLOCATIONS]);

    const removed = right(await as(removeAllocation(allocation.id, 1), remover));

    expect(removed).toEqual({ allocationId: allocation.id, outcome: 'deleted', endsOn: null });
    expect(fakes.allocation(allocation.id)).toBeUndefined();
    expect(fakes.history()).toMatchObject([
      {
        allocationId: allocation.id,
        changedBy: remover._tag === 'User' ? remover.id : undefined,
        entry: { changeKind: 'removed', effectiveFrom: '2026-10-28', after: null },
      },
    ]);
  });

  it('ends a running allocation yesterday, keeping the past booked (AC-09b)', async () => {
    const resource = fakes.seedResource();
    const project = fakes.seedProject();
    const { allocation } = fakes.seedAllocation(
      resource.employeeId,
      project.id,
      [week('2026-10-01', '2026-11-30', 20)],
      plannerId,
    );

    const removed = right(await as(removeAllocation(allocation.id, 1)));

    expect(removed).toEqual({
      allocationId: allocation.id,
      outcome: 'ended',
      endsOn: '2026-10-27',
    });
    expect(fakes.allocation(allocation.id)?.allocation.segments).toEqual([
      week('2026-10-01', '2026-10-27', 20),
    ]);
  });

  it('refuses a stale version with the current values (AC-07b)', async () => {
    const resource = fakes.seedResource();
    const project = fakes.seedProject();
    const { allocation } = fakes.seedAllocation(
      resource.employeeId,
      project.id,
      [week('2026-11-02', '2026-11-27', 20)],
      plannerId,
      3,
    );

    const error = left(await as(removeAllocation(allocation.id, 2)));

    expect(error).toBeInstanceOf(AllocationChangedMeanwhile);
    expect((error as AllocationChangedMeanwhile).current.allocation.version).toBe(3);
    expect(fakes.allocation(allocation.id)).toBeDefined();
  });

  it('refuses removing an allocation of a closed project (AC-11)', async () => {
    const resource = fakes.seedResource();
    const project = fakes.seedProject();
    const { allocation } = fakes.seedAllocation(
      resource.employeeId,
      project.id,
      [week('2026-10-01', '2026-10-20', 20)],
      plannerId,
    );
    fakes.setCloseDate(project.id, '2026-10-20');

    const error = left(await as(removeAllocation(allocation.id, 1)));

    expect(error).toBeInstanceOf(ProjectClosed);
    expect(fakes.allocation(allocation.id)).toBeDefined();
  });
});

describe('permissions (AC-12, AC-14)', () => {
  it('refuses every command without edit-allocations and leaves the plan unchanged', async () => {
    const resource = fakes.seedResource();
    const project = fakes.seedProject();
    const { allocation } = fakes.seedAllocation(
      resource.employeeId,
      project.id,
      [week('2026-11-02', '2026-11-27', 20)],
      plannerId,
    );
    const viewer = fakes.user([VIEW_WHOLE_BOARD]);
    const before = fakes.allocations();

    const results: ReadonlyArray<Either.Either<unknown, unknown>> = [
      await as(
        createAllocation({
          employeeId: resource.employeeId,
          projectId: project.id,
          startsOn: '2026-11-02',
          endsOn: '2026-11-06',
          ...weekly(8),
        }),
        viewer,
      ),
      await as(changeAllocation(allocation.id, { version: 1, time: weekly(10) }), viewer),
      await as(removeAllocation(allocation.id, 1), viewer),
    ];

    for (const result of results) {
      expect(left(result)).toEqual(new PermissionDenied({ permission: EDIT_ALLOCATIONS }));
    }
    expect(fakes.allocations()).toEqual(before);
    expect(fakes.history()).toEqual([]);
  });

  it('reads the permission from the actor of each call: a revoked grant refuses the next save', async () => {
    const resource = fakes.seedResource();
    const project = fakes.seedProject();
    const input = {
      employeeId: resource.employeeId,
      projectId: project.id,
      startsOn: '2026-11-02',
      endsOn: '2026-11-06',
      ...weekly(10),
    };

    const saved = right(await as(createAllocation(input), planner));
    // Same user, same session; the role lost edit-allocations in the meantime.
    const revoked = fakes.user([VIEW_WHOLE_BOARD], plannerId);
    const error = left(
      await as(changeAllocation(saved.allocation.id, { version: 1, time: weekly(4) }), revoked),
    );

    expect(error).toBeInstanceOf(PermissionDenied);
    expect(fakes.allocation(saved.allocation.id)?.allocation.version).toBe(1);
  });
});

describe('per-day overbooking on saves (schedule-daily-view AC-06, AC-08)', () => {
  const MON = '2026-11-02';
  const WED = '2026-11-04';
  const THU = '2026-11-05';
  const FRI = '2026-11-06';
  const daily = (startsOn: string, endsOn: string, hours: number) =>
    new Segment({ startsOn, endsOn, startsAtMinute: 540, endsAtMinute: 540 + hours * H });

  /** 8 h a day Monday to Wednesday: the week is at 24 of 40. */
  const seedMonToWed = () => {
    const resource = fakes.seedResource();
    const other = fakes.seedProject();
    const project = fakes.seedProject();
    fakes.seedAllocation(resource.employeeId, other.id, [daily(MON, WED, 8)], plannerId);
    return { resource, other, project };
  };

  it('warns that Wednesday goes 8 h over in a 40/40 week, then saves on confirm (AC-06)', async () => {
    const { resource, project } = seedMonToWed();
    const input = {
      employeeId: resource.employeeId,
      projectId: project.id,
      startsOn: WED,
      endsOn: THU,
      startsAtMinute: 540,
      endsAtMinute: 540 + 8 * H,
    };

    const warning = left(await as(createAllocation(input)));
    expect(warning).toBeInstanceOf(OverbookingConfirmationRequired);
    expect(warning as OverbookingConfirmationRequired).toMatchObject({
      overbookedDays: [
        {
          date: WED,
          capacity: 8 * TICKS_PER_HOUR,
          allocated: 16 * TICKS_PER_HOUR,
          over: 8 * TICKS_PER_HOUR,
        },
      ],
      overbookedWeeks: [
        {
          weekStart: MON,
          capacity: 40 * TICKS_PER_HOUR,
          allocated: 40 * TICKS_PER_HOUR,
          over: 0,
          overbookedDays: [WED],
        },
      ],
      workOnLeaveDays: [],
    });
    expect(fakes.allocations()).toHaveLength(1);

    right(await as(createAllocation({ ...input, confirm: true })));
    expect(fakes.allocations()).toHaveLength(2);
  });

  it('saves 2 h on Friday next to an overbooked Wednesday without asking (AC-08)', async () => {
    const { resource, other, project } = seedMonToWed();
    fakes.seedAllocation(resource.employeeId, other.id, [daily(WED, WED, 8)], plannerId);

    right(
      await as(
        createAllocation({
          employeeId: resource.employeeId,
          projectId: project.id,
          startsOn: FRI,
          endsOn: FRI,
          startsAtMinute: 540,
          endsAtMinute: 540 + 2 * H,
        }),
      ),
    );
    expect(fakes.allocations()).toHaveLength(3);
  });

  it('moves an allocation off the overbooked Wednesday without asking (AC-08)', async () => {
    const { resource, project } = seedMonToWed();
    const { allocation } = fakes.seedAllocation(
      resource.employeeId,
      project.id,
      [daily(WED, THU, 8)],
      plannerId,
    );

    right(await as(changeAllocation(allocation.id, { version: 1, startsOn: THU, endsOn: FRI })));
    expect(fakes.allocation(allocation.id)?.allocation.version).toBe(2);
  });

  it('asks when only a day is made worse while its week stays within capacity (AC-06, AC-08)', async () => {
    // Wednesday already 8 h over (32/40); growing it to +10 h leaves the week at 34/40.
    const { resource, project } = seedMonToWed();
    const { allocation } = fakes.seedAllocation(
      resource.employeeId,
      project.id,
      [daily(WED, WED, 8)],
      plannerId,
    );

    const warning = left(
      await as(changeAllocation(allocation.id, { version: 1, time: perDay(10) })),
    );
    expect(warning).toBeInstanceOf(OverbookingConfirmationRequired);
    expect(warning as OverbookingConfirmationRequired).toMatchObject({
      overbookedDays: [
        {
          date: WED,
          capacity: 8 * TICKS_PER_HOUR,
          allocated: 18 * TICKS_PER_HOUR,
          over: 10 * TICKS_PER_HOUR,
        },
      ],
      overbookedWeeks: [],
      workOnLeaveDays: [],
    });
    expect(fakes.allocation(allocation.id)?.allocation.version).toBe(1);

    right(
      await as(changeAllocation(allocation.id, { version: 1, time: perDay(10), confirm: true })),
    );
    expect(fakes.allocation(allocation.id)?.allocation.version).toBe(2);
  });
});

describe('time interval on saves (schedule-daily-view AC-23 – AC-26)', () => {
  const MON = '2026-11-02';
  const TUE = '2026-11-03';
  const FRI = '2026-11-06';
  const at = (startsOn: string, endsOn: string, from: number, to: number) =>
    new Segment({ startsOn, endsOn, startsAtMinute: from * H, endsAtMinute: to * H });

  /** AC-25: 09:00–13:00 every working day next week on one project. */
  const seedMornings = () => {
    const resource = fakes.seedResource();
    const mornings = fakes.seedProject({ name: 'Atlas' });
    const project = fakes.seedProject({ name: 'Beacon' });
    const { allocation } = fakes.seedAllocation(
      resource.employeeId,
      mornings.id,
      [at(MON, FRI, 9, 13)],
      plannerId,
    );
    return { resource, mornings, project, existing: allocation };
  };

  it('warns of Tuesday booked twice 11:00–12:00 naming both, then saves on confirm (AC-25)', async () => {
    const { resource, mornings, project, existing } = seedMornings();
    const input = {
      employeeId: resource.employeeId,
      projectId: project.id,
      startsOn: TUE,
      endsOn: TUE,
      startsAtMinute: 11 * H,
      endsAtMinute: 12 * H,
    };

    const warning = left(await as(createAllocation(input)));
    expect(warning).toBeInstanceOf(OverbookingConfirmationRequired);
    expect(warning as OverbookingConfirmationRequired).toMatchObject({
      overbookedDays: [],
      overbookedWeeks: [],
      workOnLeaveDays: [],
      timeOverlaps: [
        {
          date: TUE,
          startMinute: 11 * H,
          endMinute: 12 * H,
          allocations: [
            { allocationId: existing.id, projectId: mornings.id },
            { allocationId: null, projectId: project.id },
          ],
        },
      ],
    });
    expect(fakes.allocations()).toHaveLength(1);

    right(await as(createAllocation({ ...input, confirm: true })));
    expect(fakes.allocations()).toHaveLength(2);
  });

  it('saves 17:00–19:00 outside working hours without a warning (AC-26)', async () => {
    const { resource, project } = seedMornings();
    right(
      await as(
        createAllocation({
          employeeId: resource.employeeId,
          projectId: project.id,
          startsOn: TUE,
          endsOn: TUE,
          startsAtMinute: 17 * H,
          endsAtMinute: 19 * H,
        }),
      ),
    );
    expect(fakes.allocations()).toHaveLength(2);
  });

  it('warns when a change lengthens an overlap, naming the allocation by its id', async () => {
    const { resource, project, existing } = seedMornings();
    const { allocation } = fakes.seedAllocation(
      resource.employeeId,
      project.id,
      [at(TUE, TUE, 13, 14)],
      plannerId,
    );
    const warning = left(
      await as(
        changeAllocation(allocation.id, {
          version: 1,
          time: { startsAtMinute: 12 * H, endsAtMinute: 14 * H },
        }),
      ),
    );
    expect((warning as OverbookingConfirmationRequired).timeOverlaps).toEqual([
      {
        date: TUE,
        startMinute: 12 * H,
        endMinute: 13 * H,
        allocations: [
          { allocationId: existing.id, projectId: existing.projectId },
          { allocationId: allocation.id, projectId: project.id },
        ],
      },
    ]);
  });

  it('refuses a daily interval on a leave-type project (interval_on_leave)', async () => {
    const resource = fakes.seedResource();
    const sick = fakes.seedProject({ type: 'leave' });
    const error = left(
      await as(
        createAllocation({
          employeeId: resource.employeeId,
          projectId: sick.id,
          startsOn: TUE,
          endsOn: TUE,
          startsAtMinute: 9 * H,
          endsAtMinute: 13 * H,
        }),
      ),
    );
    expect(error).toEqual(
      new AllocationRulesBroken({ rules: ['interval_on_leave'], lastBookableDate: null }),
    );
    expect(fakes.allocations()).toHaveLength(0);
  });

  it('refuses a daily interval for leave on a change (interval_on_leave)', async () => {
    const resource = fakes.seedResource();
    const sick = fakes.seedProject({ type: 'leave' });
    const leave = new Segment({
      startsOn: TUE,
      endsOn: TUE,
      startsAtMinute: null,
      endsAtMinute: null,
    });
    const { allocation } = fakes.seedAllocation(resource.employeeId, sick.id, [leave], plannerId);
    const error = left(
      await as(
        changeAllocation(allocation.id, {
          version: 1,
          time: { startsAtMinute: 9 * H, endsAtMinute: 13 * H },
        }),
      ),
    );
    expect(error).toEqual(
      new AllocationRulesBroken({ rules: ['interval_on_leave'], lastBookableDate: null }),
    );
    expect(fakes.allocation(allocation.id)?.allocation.version).toBe(1);
  });
});
