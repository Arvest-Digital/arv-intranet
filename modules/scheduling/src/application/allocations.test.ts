import {
  Actor,
  type EmployeeId,
  Permission,
  PermissionDenied,
  type ProjectId,
  Unauthenticated,
  type UserId,
} from '@arv/kernel';
import { Effect, Either, Layer } from 'effect';
import { beforeEach, describe, expect, it } from 'vitest';
import type { AllocationId } from '../domain/allocation';
import type { LayoutPiece, WorkAllocation } from '../domain/effort-allocation';
import { AllocationNotFound, AllocationTermsRulesBroken, ProjectClosed } from '../domain/errors';
import { EDIT_ALLOCATIONS, VIEW_WHOLE_BOARD } from '../permissions';
import {
  type AllocationCreateInput,
  changeAllocation,
  createAllocation,
  removeAllocation,
} from './allocations';
import { AllocationChangedMeanwhile, PastChangeNeedsConfirmation } from './errors';
import { getGestureOutcomes } from './gesture-outcomes';
import { previewLayout } from './layout-preview';
import { bookLeave } from './leave';
import { makeSchedulingFakes, type SchedulingFakes } from './testing';

// Today (fakes) is Wednesday 28 October 2026. The resource works 40 h over Mon–Fri from 09:00,
// so its window is 09:00–18:00 every working day (capacity + the reserve hour, working-day-lunch
// ADR-0001), and a full day of work is 9 h.
const FULL_DAY = 9 * 60;
const MON = '2026-11-02';
const TUE = '2026-11-03';
const WED = '2026-11-04';
const THU = '2026-11-05';
const FRI = '2026-11-06';
const PAST_MON = '2026-10-26';
const H = 60;

const day = (date: string, from = 540, to = 1080): LayoutPiece => ({
  date,
  startsAtMinute: from,
  endsAtMinute: to,
});

let fakes: SchedulingFakes;
let planner: Actor;
let ann: EmployeeId;
let atlas: ProjectId;
let beacon: ProjectId;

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

const create = (input: Partial<AllocationCreateInput> = {}) =>
  createAllocation({
    employeeId: ann,
    projectId: atlas,
    startsOn: MON,
    startsAtMinute: 9 * H,
    estimateMinutes: FULL_DAY,
    title: null,
    byClock: false,
    ...input,
  });

const created = async (input: Partial<AllocationCreateInput> = {}) =>
  right(await run(create(input))).stored.allocation as WorkAllocation;

const stored = (id: AllocationId) => fakes.effortAllocation(id)?.allocation as WorkAllocation;

beforeEach(() => {
  fakes = makeSchedulingFakes();
  planner = fakes.user([EDIT_ALLOCATIONS]);
  ann = fakes.seedResource({ fullName: 'Ann' }).employeeId;
  atlas = fakes.seedProject({ name: 'Atlas' }).id;
  beacon = fakes.seedProject({ name: 'Beacon' }).id;
});

describe('createAllocation (schedule-effort-allocations AC-01, AC-03, AC-04, AC-18)', () => {
  it('lays start + estimate out over working hours, one allocation per day: Mon 10:00 + 20 h ends Wed 12:00 (AC-01, D-22)', async () => {
    const saved = right(
      await run(create({ startsAtMinute: 10 * H, estimateMinutes: 20 * H, title: 'Spec' })),
    );
    const id = saved.stored.allocation.id;
    expect(saved.stored.allocation).toMatchObject({
      kind: 'work',
      employeeId: ann,
      projectId: atlas,
      version: 1,
      startsOn: MON,
      startsAtMinute: 600,
      estimateMinutes: 480,
      title: 'Spec',
      pieces: [day(MON, 600)],
    });
    // The later days are parts of the same split (D-22), with the project and title.
    expect(saved.shifted.map((w) => [w.before, w.history.changeKind, w.history.splitOf])).toEqual([
      [null, 'created', id],
      [null, 'created', id],
    ]);
    expect(saved.shifted.map((w) => w.after)).toMatchObject([
      { projectId: atlas, title: 'Spec', estimateMinutes: 540, pieces: [day(TUE)], splitRoot: id },
      {
        projectId: atlas,
        title: 'Spec',
        estimateMinutes: 180,
        pieces: [day(WED, 540, 720)],
        splitRoot: id,
      },
    ]);
    expect(fakes.termsHistory().map((h) => h.entry.changeKind)).toEqual([
      'created',
      'created',
      'created',
    ]);
    // Saves for one person run under their lock (BRIEF §3 «Concurrency»).
    expect(fakes.locks()).toEqual([ann]);
  });

  it('splits the allocation its start falls inside and moves the rest behind it (AC-03)', async () => {
    // A fills Monday; X (2 h) at 12:00 splits it, and what runs past Monday is its own part (D-22).
    const a = await created({ title: 'Feature' });
    const x = right(
      await run(
        create({
          projectId: beacon,
          startsOn: MON,
          startsAtMinute: 12 * H,
          estimateMinutes: 2 * H,
        }),
      ),
    );

    expect(x.stored.allocation).toMatchObject({ startsOn: MON, pieces: [day(MON, 720, 840)] });
    const a1 = stored(a.id);
    expect(a1).toMatchObject({ estimateMinutes: 3 * H, pieces: [day(MON, 540, 720)], version: 2 });
    const [split, rest, nextDay] = x.shifted;
    expect(split).toMatchObject({ allocationId: a.id, history: { changeKind: 'split' } });
    expect(rest?.after).toMatchObject({
      projectId: atlas,
      title: 'Feature',
      estimateMinutes: 4 * H,
      pieces: [day(MON, 840, 1080)],
    });
    expect(rest?.history).toMatchObject({ changeKind: 'created', splitOf: a.id });
    expect(nextDay?.after).toMatchObject({
      title: 'Feature',
      estimateMinutes: 2 * H,
      pieces: [day(TUE, 540, 660)],
    });
    expect(nextDay?.history).toMatchObject({ changeKind: 'created', splitOf: a.id });
    // The parts keep A's estimate.
    expect(
      x.shifted.reduce(
        (sum, w) => sum + (w.after?.kind === 'work' ? w.after.estimateMinutes : 0),
        0,
      ),
    ).toBe(FULL_DAY);
  });

  it('pushes the contiguous chain later and leaves allocations after a big enough gap (AC-04)', async () => {
    const b = await created({ startsOn: TUE });
    const c = await created({ startsOn: FRI });
    const x = right(await run(create({ projectId: beacon, startsOn: TUE })));

    expect(x.shifted.map((w) => [w.allocationId, w.history.changeKind])).toEqual([
      [b.id, 'shifted'],
    ]);
    expect(stored(b.id)).toMatchObject({ startsOn: WED, pieces: [day(WED)], version: 2 });
    expect(stored(c.id)).toMatchObject({ startsOn: FRI, version: 1 });
  });

  it('never asks to confirm overbooking or a time overlap (AC-18)', async () => {
    await created({ estimateMinutes: 40 * H });
    const saved = right(await run(create({ projectId: beacon, startsOn: MON })));
    expect(saved.stored.allocation).toMatchObject({ startsOn: MON, pieces: [day(MON)] });
  });

  it('asks to confirm a create that touches days before today, then saves it (D-09, AC-06)', async () => {
    const refused = left(await run(create({ startsOn: PAST_MON })));
    expect(refused).toBeInstanceOf(PastChangeNeedsConfirmation);
    expect((refused as PastChangeNeedsConfirmation).affected).toHaveLength(1);
    expect(fakes.effortAllocations()).toEqual([]);
    expect(fakes.termsHistory()).toEqual([]);

    const saved = right(await run(create({ startsOn: PAST_MON, confirmPast: true })));
    expect(saved.stored.allocation).toMatchObject({ startsOn: PAST_MON });
  });

  it('refuses without edit-allocations, a closed project and broken rules', async () => {
    expect(left(await run(create(), fakes.user([VIEW_WHOLE_BOARD])))).toBeInstanceOf(
      PermissionDenied,
    );
    const closed = fakes.seedProject({ closeDate: '2026-10-01' }).id;
    expect(left(await run(create({ projectId: closed })))).toBeInstanceOf(ProjectClosed);
    const sick = fakes.seedProject({ type: 'leave' }).id;
    expect(left(await run(create({ projectId: sick, startsAtMinute: 9 * H + 5 })))).toEqual(
      new AllocationTermsRulesBroken({
        rules: ['start_off_quarter_hour', 'work_on_leave_project'],
        lastBookableDate: null,
      }),
    );
    expect(fakes.effortAllocations()).toEqual([]);
  });
});

describe('changeAllocation (AC-04–AC-06, AC-16, AC-17)', () => {
  it('grows an estimate and pushes the chain behind it, each moved one shifted (AC-04)', async () => {
    const a = await created();
    const b = await created({ startsOn: TUE, projectId: beacon });
    const saved = right(
      await run(changeAllocation(a.id, { version: 1, estimateMinutes: 2 * FULL_DAY })),
    );

    // Monday stays with `a`; the grown day is a new part of it (D-22), and `b` is pushed on.
    expect(saved.stored.allocation).toMatchObject({ version: 2, pieces: [day(MON)] });
    const [part, pushed] = saved.shifted;
    expect(part).toMatchObject({
      before: null,
      after: { estimateMinutes: FULL_DAY, pieces: [day(TUE)] },
      history: { changeKind: 'created', splitOf: a.id },
    });
    expect(pushed?.allocationId).toBe(b.id);
    expect(saved.shifted).toHaveLength(2);
    expect(stored(b.id)).toMatchObject({ startsOn: WED, version: 2 });
    expect(fakes.termsHistory().map((h) => h.entry.changeKind)).toEqual([
      'created',
      'created',
      'changed',
      'created',
      'shifted',
    ]);
  });

  it('changes only the title of a past allocation after the confirmation (AC-06, AC-16)', async () => {
    const a = await created({ startsOn: PAST_MON, confirmPast: true });
    expect(left(await run(changeAllocation(a.id, { version: 1, title: 'Spec' })))).toBeInstanceOf(
      PastChangeNeedsConfirmation,
    );
    const saved = right(
      await run(changeAllocation(a.id, { version: 1, title: 'Spec', confirmPast: true })),
    );
    expect(saved.stored.allocation).toMatchObject({ title: 'Spec', version: 2 });
    expect(saved.shifted).toEqual([]);
  });

  it('lists every allocation a past change moves, the edited one first (D-10, AC-06)', async () => {
    const a = await created({ startsOn: PAST_MON, confirmPast: true });
    const b = await created({
      startsOn: '2026-10-27',
      projectId: beacon,
      confirmPast: true,
    });
    const refused = left(
      await run(changeAllocation(a.id, { version: 1, estimateMinutes: 16 * H })),
    ) as PastChangeNeedsConfirmation;
    // `a` first; its new day part and `b`, pushed past its day and cut too (D-22), follow.
    const ids = refused.affected.map((w) => w.allocationId);
    expect(ids[0]).toBe(a.id);
    expect(ids).toContain(b.id);
    expect(ids).toHaveLength(4);
    expect(stored(b.id)).toMatchObject({ version: 1, startsOn: '2026-10-27' });
  });

  it('refuses a stale version with the current values and who changed them (AC-17)', async () => {
    const a = await created();
    const other = fakes.user([EDIT_ALLOCATIONS]);
    fakes.saveEffortAsOther(a.id, other._tag === 'User' ? other.id : (undefined as never));

    const refused = left(await run(changeAllocation(a.id, { version: 1, estimateMinutes: 4 * H })));
    expect(refused).toBeInstanceOf(AllocationChangedMeanwhile);
    expect((refused as AllocationChangedMeanwhile).current.allocation.version).toBe(2);
    expect(stored(a.id).estimateMinutes).toBe(FULL_DAY);
  });

  it('refuses an end date for work, whose end is computed', async () => {
    const a = await created();
    expect(left(await run(changeAllocation(a.id, { version: 1, endsOn: WED })))).toEqual(
      new AllocationTermsRulesBroken({ rules: ['end_date_on_work'], lastBookableDate: null }),
    );
  });

  it('fails AllocationNotFound for an unknown allocation', async () => {
    const a = await created();
    right(await run(removeAllocation(a.id, 1)));
    expect(left(await run(changeAllocation(a.id, { version: 1, title: 'x' })))).toBeInstanceOf(
      AllocationNotFound,
    );
  });
});

describe('removeAllocation (AC-05, AC-06)', () => {
  it('removes it whole and pulls the contiguous chain back, leaving what follows a gap (AC-05)', async () => {
    // All on Monday: a manual pull never crosses a day (D-22).
    const a = await created({ estimateMinutes: 3 * H });
    const b = await created({ startsAtMinute: 12 * H, estimateMinutes: 2 * H, projectId: beacon });
    const c = await created({ startsAtMinute: 16 * H, estimateMinutes: H });

    const removed = right(await run(removeAllocation(a.id, 1)));
    expect(removed.allocationId).toBe(a.id);
    expect(removed.shifted.map((w) => [w.allocationId, w.history.changeKind])).toEqual([
      [b.id, 'shifted'],
    ]);
    expect(fakes.effortAllocation(a.id)).toBeUndefined();
    expect(stored(b.id)).toMatchObject({ startsOn: MON, pieces: [day(MON, 540, 660)] });
    expect(stored(c.id)).toMatchObject({ startsOn: MON, startsAtMinute: 16 * H, version: 1 });
    expect(fakes.termsHistory().at(-2)?.entry).toMatchObject({
      changeKind: 'removed',
      after: null,
    });
  });

  it('asks to confirm removing an allocation that ran before today (AC-06)', async () => {
    const a = await created({ startsOn: PAST_MON, confirmPast: true });
    expect(left(await run(removeAllocation(a.id, 1)))).toBeInstanceOf(PastChangeNeedsConfirmation);
    expect(fakes.effortAllocation(a.id)).toBeDefined();
    right(await run(removeAllocation(a.id, 1, true)));
    expect(fakes.effortAllocation(a.id)).toBeUndefined();
  });

  it('refuses a stale version (AC-17)', async () => {
    const a = await created();
    expect(left(await run(removeAllocation(a.id, 3)))).toBeInstanceOf(AllocationChangedMeanwhile);
  });
});

describe('owner writes (own-schedule-editing ADR-0001)', () => {
  let owner: Actor;
  let ownerId: UserId;
  let bob: EmployeeId;

  /** Bob's work allocation, booked by the planner. */
  const bobsWork = (input: Partial<AllocationCreateInput> = {}) =>
    created({ employeeId: bob, ...input });

  /** Everything stored: a refused write must leave it as it was. */
  const snapshot = () => ({
    allocations: fakes.effortAllocations(),
    history: fakes.termsHistory(),
  });

  const denied = new PermissionDenied({ permission: EDIT_ALLOCATIONS });

  beforeEach(() => {
    owner = fakes.user([]);
    ownerId = (owner as Extract<Actor, { _tag: 'User' }>).id;
    bob = fakes.seedResource({ fullName: 'Bob', userId: ownerId }).employeeId;
    fakes.seedMember(atlas, bob);
  });

  it('creates their own work on a project they are a member of, stamped with them (AC-03, AC-09)', async () => {
    const saved = right(await run(create({ employeeId: bob }), owner));
    expect(saved.stored.allocation).toMatchObject({ employeeId: bob, projectId: atlas });
    expect(saved.stored.lastChangedBy).toBe(ownerId);
    expect(fakes.termsHistory()).toMatchObject([
      { entry: { changeKind: 'created' }, changedBy: ownerId },
    ]);
  });

  it('refuses a create for someone else or on a project they are no member of; nothing written (AC-04)', async () => {
    expect(left(await run(create({ employeeId: ann }), owner))).toEqual(denied);
    expect(left(await run(create({ employeeId: bob, projectId: beacon }), owner))).toEqual(denied);
    expect(snapshot()).toEqual({ allocations: [], history: [] });
  });

  it('moves, resizes and retitles their own work; only their queue moves (AC-01, AC-02)', async () => {
    const a = await bobsWork();
    const b = await bobsWork({ startsOn: TUE, projectId: beacon });
    const annsWork = await created({ startsOn: TUE });

    const moved = right(await run(changeAllocation(a.id, { version: 1, startsOn: TUE }), owner));
    expect(moved.stored.allocation).toMatchObject({ startsOn: TUE, version: 2 });
    expect(moved.shifted.map((w) => w.allocationId)).toEqual([b.id]);

    const resized = right(
      await run(changeAllocation(a.id, { version: 2, estimateMinutes: 4 * H }), owner),
    );
    expect(resized.stored.allocation).toMatchObject({ estimateMinutes: 4 * H, version: 3 });

    const retitled = right(await run(changeAllocation(a.id, { version: 3, title: 'Spec' }), owner));
    expect(retitled.stored.allocation).toMatchObject({ title: 'Spec', version: 4 });
    expect(retitled.stored.lastChangedBy).toBe(ownerId);
    expect(stored(annsWork.id)).toMatchObject({ startsOn: TUE, version: 1 });
  });

  it('removes their own work and pulls the chain back (AC-05)', async () => {
    const a = await bobsWork({ estimateMinutes: 3 * H });
    const b = await bobsWork({ startsAtMinute: 12 * H, estimateMinutes: 2 * H, projectId: beacon });
    const removed = right(await run(removeAllocation(a.id, 1), owner));
    expect(removed.shifted.map((w) => w.allocationId)).toEqual([b.id]);
    expect(fakes.effortAllocation(a.id)).toBeUndefined();
    expect(stored(b.id)).toMatchObject({ startsOn: MON, startsAtMinute: 9 * H });
  });

  it('keeps changing their own work on a project they are no member of (membership gates creation only)', async () => {
    const a = await bobsWork({ projectId: beacon });
    right(await run(changeAllocation(a.id, { version: 1, title: 'Still mine' }), owner));
    expect(stored(a.id)).toMatchObject({ title: 'Still mine' });
  });

  it('asks the same past confirmation as a planner (AC-06)', async () => {
    const a = await bobsWork({ startsOn: PAST_MON, confirmPast: true });
    const before = snapshot();
    expect(
      left(await run(changeAllocation(a.id, { version: 1, title: 'Spec' }), owner)),
    ).toBeInstanceOf(PastChangeNeedsConfirmation);
    expect(left(await run(removeAllocation(a.id, 1), owner))).toBeInstanceOf(
      PastChangeNeedsConfirmation,
    );
    expect(left(await run(create({ employeeId: bob, startsOn: PAST_MON }), owner))).toBeInstanceOf(
      PastChangeNeedsConfirmation,
    );
    expect(snapshot()).toEqual(before);
    right(
      await run(changeAllocation(a.id, { version: 1, title: 'Spec', confirmPast: true }), owner),
    );
    expect(stored(a.id)).toMatchObject({ title: 'Spec' });
  });

  it('refuses foreign, missing and leave allocations alike, before the version check; nothing written (AC-07, AC-08)', async () => {
    const foreign = await created();
    const gone = await bobsWork({ startsOn: WED });
    right(await run(removeAllocation(gone.id, 1)));
    const sick = fakes.seedProject({ type: 'leave' }).id;
    const leave = fakes.seedLeaveAllocation(
      { employeeId: bob, projectId: sick, startsOn: THU, endsOn: FRI },
      ownerId,
    ).allocation;
    const before = snapshot();

    for (const id of [foreign.id, gone.id, leave.id]) {
      // A wrong version would answer AllocationChangedMeanwhile if the check came later.
      expect(left(await run(changeAllocation(id, { version: 9, startsOn: TUE }), owner))).toEqual(
        denied,
      );
      expect(left(await run(removeAllocation(id, 9), owner))).toEqual(denied);
    }
    expect(
      left(
        await run(
          bookLeave({ employeeId: bob, projectId: sick, startsOn: MON, endsOn: MON }),
          owner,
        ),
      ),
    ).toEqual(denied);
    expect(snapshot()).toEqual(before);
  });

  it('refuses a login linked to no employee, and an anonymous actor', async () => {
    const stranger = fakes.user([]);
    const a = await bobsWork();
    expect(left(await run(create({ employeeId: bob }), stranger))).toEqual(denied);
    expect(left(await run(changeAllocation(a.id, { version: 1, title: 'x' }), stranger))).toEqual(
      denied,
    );
    expect(left(await run(removeAllocation(a.id, 1), Actor.Anonymous()))).toBeInstanceOf(
      Unauthenticated,
    );
    expect(stored(a.id)).toMatchObject({ version: 1, title: null });
  });

  it('leaves planners as they were: anyone, any project, leave included (AC-12)', async () => {
    // Bob is no member of beacon; the planner books him there all the same.
    const a = await bobsWork({ projectId: beacon });
    right(await run(changeAllocation(a.id, { version: 1, title: 'Planned' })));
    const sick = fakes.seedProject({ type: 'leave' }).id;
    right(await run(bookLeave({ employeeId: bob, projectId: sick, startsOn: FRI, endsOn: FRI })));
    right(await run(removeAllocation(a.id, 2)));
  });
});

describe('what an owner sees of their own writes past a hidden employment end (own-schedule-editing AC-10)', () => {
  const MANAGE_EMPLOYEE_RECORDS = Permission.make('org:manage-employee-records');
  let bob: EmployeeId;
  let owner: Actor;
  let ownerWithRecords: Actor;

  /**
   * Bob's employment ends on Tuesday; `a` fills Monday, `b` fills Tuesday and its day part
   * Wednesday (D-22).
   */
  const seed = async () => {
    const a = await created({ employeeId: bob });
    const b = await created({ employeeId: bob, startsOn: TUE, estimateMinutes: 2 * FULL_DAY });
    return { a, b };
  };

  beforeEach(() => {
    owner = fakes.user([]);
    ownerWithRecords = fakes.user([MANAGE_EMPLOYEE_RECORDS]);
    const userId = (owner as Extract<Actor, { _tag: 'User' }>).id;
    bob = fakes.seedResource({ fullName: 'Bob', userId, employmentEnd: TUE }).employeeId;
  });

  it('hides a neighbour the save pushes wholly past the end, and its mark; a planner sees both', async () => {
    const { a, b } = await seed();
    const grow = changeAllocation(a.id, { version: 1, estimateMinutes: 2 * FULL_DAY });
    const seen = right(await run(grow, owner));
    // Only `a`'s new Tuesday part is named (D-22); `b`, pushed wholly past the end, is not.
    expect(
      seen.shifted.map((w) => [w.before, w.after?.kind === 'work' ? w.after.pieces : null]),
    ).toEqual([[null, [day(TUE)]]]);
    expect(stored(b.id)).toMatchObject({ startsOn: WED, version: 2 });

    // The planner's save of the same change on another person, set up the same way.
    const carl = fakes.seedResource({ fullName: 'Carl', employmentEnd: TUE }).employeeId;
    const c = await created({ employeeId: carl });
    const d = await created({ employeeId: carl, startsOn: TUE, estimateMinutes: 2 * FULL_DAY });
    const planned = right(
      await run(changeAllocation(c.id, { version: 1, estimateMinutes: 2 * FULL_DAY })),
    );
    expect(planned.shifted.find((w) => w.allocationId === d.id)).toMatchObject({
      overflow: { pastEmploymentEnd: true },
    });
  });

  it('cuts what moves at the end and marks nothing past it', async () => {
    const { a, b } = await seed();
    const removed = right(await run(removeAllocation(a.id, 1), owner));
    // A manual pull never crosses a day (D-22): `b` stays on Tuesday, nothing past the end shows.
    expect(removed.shifted).toEqual([]);
    expect(stored(b.id)).toMatchObject({ startsOn: TUE, version: 1 });
    for (const w of removed.shifted) {
      expect(w.overflow.pastEmploymentEnd).toBe(false);
      for (const side of [w.before, w.after]) {
        if (side?.kind === 'work') for (const p of side.pieces) expect(p.date <= TUE).toBe(true);
      }
    }
  });

  it('names no last bookable day when a start falls after the end; with the records permission it does', async () => {
    const { a } = await seed();
    const refusal = left(await run(changeAllocation(a.id, { version: 1, startsOn: THU }), owner));
    expect(refusal).toEqual(
      new AllocationTermsRulesBroken({
        rules: ['outside_employment_period'],
        lastBookableDate: null,
      }),
    );
    const userId = (ownerWithRecords as Extract<Actor, { _tag: 'User' }>).id;
    const carl = fakes.seedResource({ fullName: 'Carl', userId, employmentEnd: TUE }).employeeId;
    const c = await created({ employeeId: carl });
    expect(
      left(await run(changeAllocation(c.id, { version: 1, startsOn: THU }), ownerWithRecords)),
    ).toEqual(
      new AllocationTermsRulesBroken({
        rules: ['outside_employment_period'],
        lastBookableDate: TUE,
      }),
    );
  });

  it('previews and lists gesture positions only up to the end, unmarked', async () => {
    const { a, b } = await seed();
    const preview = right(
      await run(
        previewLayout({
          allocationId: a.id,
          startsOn: MON,
          startsAtMinute: 9 * H,
          estimateMinutes: 24 * H,
        }),
        owner,
      ),
    );
    expect(preview.end).toEqual({ date: TUE, minute: 1440 });
    expect(preview.overflow.pastEmploymentEnd).toBe(false);
    // Only `a`'s own Tuesday part is named (D-22); `b` and the parts past the end are not.
    expect(
      preview.shifted.map((w) => [w.before, w.after?.kind === 'work' ? w.after.pieces : null]),
    ).toEqual([[null, [day(TUE)]]]);

    const outcomes = right(
      await run(
        getGestureOutcomes(b.id, { kind: 'move', scale: 'day', from: MON, weeks: 1 }),
        owner,
      ),
    );
    expect(outcomes.positions.length).toBeGreaterThan(0);
    for (const position of outcomes.positions) {
      expect(position.start.date <= TUE, position.start.date).toBe(true);
      expect(position.end.date <= TUE, position.end.date).toBe(true);
      expect(position.overflow.pastEmploymentEnd).toBe(false);
      if (position.refusal?._tag === 'AllocationTermsRulesBroken') {
        expect(position.refusal.lastBookableDate).toBeNull();
      }
    }
    // The planner's table goes on past the end.
    const planned = right(
      await run(getGestureOutcomes(b.id, { kind: 'move', scale: 'day', from: MON, weeks: 1 })),
    );
    expect(planned.positions.some((p) => p.start.date > TUE)).toBe(true);
  });
});

describe('by the clock (overtime D-01–D-03, D-06)', () => {
  const SAT = '2026-11-07';

  it('books the start day by the clock past the window; nothing moves (AC-01)', async () => {
    await created({ estimateMinutes: FULL_DAY });
    const o = right(
      await run(create({ startsAtMinute: 18 * H, estimateMinutes: 3 * H, byClock: true })),
    );
    expect(o.shifted).toEqual([]);
    expect(o.stored.allocation).toMatchObject({
      byClock: true,
      pieces: [day(MON, 18 * H, 21 * H)],
    });
    expect(fakes.termsHistory().at(-1)?.entry.after).toMatchObject({ byClock: true });
  });

  it('lays a shifted day out by the clock, and ordinary work over the window (AC-02, D-08)', async () => {
    const clock = right(
      await run(create({ startsAtMinute: 15 * H, estimateMinutes: 5 * H, byClock: true })),
    );
    expect(clock.stored.allocation).toMatchObject({ pieces: [day(MON, 15 * H, 20 * H)] });
    expect(clock.shifted).toEqual([]);
    const ordinary = await created({
      startsOn: WED,
      startsAtMinute: 15 * H,
      estimateMinutes: 5 * H,
    });
    expect(ordinary.byClock).toBe(false);
    expect(ordinary.pieces).toEqual([day(WED, 15 * H)]);
  });

  it('books a Saturday and a public holiday by the clock (AC-03)', async () => {
    const sat = await created({
      startsOn: SAT,
      startsAtMinute: 10 * H,
      estimateMinutes: 4 * H,
      byClock: true,
    });
    expect(sat.pieces).toEqual([day(SAT, 10 * H, 14 * H)]);
    fakes.seedHoliday(THU);
    const holiday = await created({
      startsOn: THU,
      startsAtMinute: 10 * H,
      estimateMinutes: 4 * H,
      byClock: true,
    });
    expect(holiday.pieces).toEqual([day(THU, 10 * H, 14 * H)]);
  });

  it('runs a by-clock save past 24:00 on from 00:00 of the next day, the preview too (AC-04, D-07, D-09)', async () => {
    const late = { startsAtMinute: 22 * H, estimateMinutes: 3 * H, byClock: true };
    const preview = right(
      await run(previewLayout({ employeeId: ann, projectId: atlas, startsOn: MON, ...late })),
    );
    expect(preview.end).toEqual({ date: TUE, minute: 1 * H });
    const saved = right(await run(create(late)));
    // Tuesday's hour is its own part (D-22).
    expect(saved.stored.allocation).toMatchObject({ pieces: [day(MON, 22 * H, 24 * H)] });
    expect(saved.shifted.map((w) => w.after)).toMatchObject([{ pieces: [day(TUE, 0, 1 * H)] }]);
  });

  it('books and previews a create without a mode by the clock (D-07)', async () => {
    // From the window's end: by the clock it runs on into the evening.
    const terms = { startsOn: MON, startsAtMinute: 18 * H, estimateMinutes: 2 * H };
    const preview = right(
      await run(previewLayout({ employeeId: ann, projectId: atlas, ...terms })),
    );
    expect(preview.end).toEqual({ date: MON, minute: 20 * H });
    const saved = right(
      await run(createAllocation({ employeeId: ann, projectId: atlas, title: null, ...terms })),
    ).stored.allocation as WorkAllocation;
    expect(saved.byClock).toBe(true);
    expect(saved.pieces).toEqual([day(MON, 18 * H, 20 * H)]);
  });

  it('pushes a by-clock allocation by the clock from its new start (AC-05)', async () => {
    const a = await created({ estimateMinutes: FULL_DAY });
    const o = await created({ startsAtMinute: 18 * H, estimateMinutes: 3 * H, byClock: true });
    const saved = right(
      await run(changeAllocation(a.id, { version: 1, estimateMinutes: FULL_DAY + H })),
    );
    // `a`'s extra hour is its own Tuesday part (D-22); O follows it by the clock.
    expect(saved.shifted.map((w) => [w.before === null, w.history.changeKind])).toEqual([
      [true, 'created'],
      [false, 'shifted'],
    ]);
    expect(saved.shifted[1]?.allocationId).toBe(o.id);
    expect(stored(o.id)).toMatchObject({ byClock: true, pieces: [day(TUE, 10 * H, 13 * H)] });
  });

  it('switches the mode on a change, relaid out from its start; history records it', async () => {
    // Ordinary from 18:00 it waits for Tuesday's window; by the clock it takes Monday evening.
    const o = await created({ startsAtMinute: 18 * H, estimateMinutes: 3 * H });
    expect(o.pieces).toEqual([day(TUE, 9 * H, 12 * H)]);
    const saved = right(await run(changeAllocation(o.id, { version: 1, byClock: true })));
    expect(saved.stored.allocation).toMatchObject({
      byClock: true,
      pieces: [day(MON, 18 * H, 21 * H)],
    });
    const entry = fakes.termsHistory().at(-1)?.entry;
    expect(entry).toMatchObject({ changeKind: 'changed', after: { byClock: true } });
    expect(entry?.before).not.toHaveProperty('byClock');
    // Leave takes no mode.
    const leave = fakes.seedProject({ name: 'Vacation', type: 'leave' }).id;
    const booked = right(
      await run(bookLeave({ employeeId: ann, projectId: leave, startsOn: FRI, endsOn: FRI })),
    );
    expect(
      left(
        await run(
          changeAllocation(booked.stored.allocation.id, {
            version: booked.stored.allocation.version,
            byClock: true,
          }),
        ),
      ),
    ).toMatchObject({ rules: ['interval_on_leave'] });
  });

  it('lets an employee book and move their own by-clock work (AC-12)', async () => {
    const owner = fakes.user([]);
    const ownerId = (owner as Extract<Actor, { _tag: 'User' }>).id;
    const bob = fakes.seedResource({ fullName: 'Bob', userId: ownerId }).employeeId;
    fakes.seedMember(atlas, bob);
    const o = right(
      await run(
        create({ employeeId: bob, startsAtMinute: 18 * H, estimateMinutes: 3 * H, byClock: true }),
        owner,
      ),
    ).stored.allocation as WorkAllocation;
    expect(o.pieces).toEqual([day(MON, 18 * H, 21 * H)]);
    const moved = right(
      await run(
        changeAllocation(o.id, { version: 1, startsOn: TUE, startsAtMinute: 19 * H }),
        owner,
      ),
    );
    expect(moved.stored.allocation).toMatchObject({
      byClock: true,
      pieces: [day(TUE, 19 * H, 22 * H)],
    });
    expect(right(await run(removeAllocation(o.id, 2), owner))).toBeDefined();
  });
});
