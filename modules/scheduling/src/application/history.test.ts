import {
  Actor,
  type EmployeeId,
  PermissionDenied,
  type ProjectId,
  Unauthenticated,
} from '@arv/kernel';
import { Effect, Either, Layer } from 'effect';
import { beforeEach, describe, expect, it } from 'vitest';
import { AllocationId, Segment } from '../domain/allocation';
import {
  type AllocationTerms,
  type ChangeKind,
  HistoryEntry,
  type LayoutPiece,
} from '../domain/effort-allocation';
import { EDIT_ALLOCATIONS, SEE_LEAVE_REASONS, VIEW_WHOLE_BOARD } from '../permissions';
import { getAllocationHistory } from './history';
import { makeSchedulingFakes, type SchedulingFakes } from './testing';

// Today (fakes) is Wednesday 28 October 2026: history reaches back to 28 October 2025.
const PIECE_END = 1020;
const piece = (date: string, endsAtMinute = PIECE_END): LayoutPiece => ({
  date,
  startsAtMinute: 540,
  endsAtMinute,
});
const segment = (p: LayoutPiece) =>
  new Segment({
    startsOn: p.date,
    endsOn: p.date,
    startsAtMinute: p.startsAtMinute,
    endsAtMinute: p.endsAtMinute,
  });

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

const work = (
  projectId: ProjectId,
  pieces: ReadonlyArray<LayoutPiece>,
  title: string | null = null,
): AllocationTerms => ({
  kind: 'work',
  projectId,
  startsOn: pieces[0]?.date ?? '2026-11-02',
  startsAtMinute: 540,
  estimateMinutes: pieces.reduce((sum, p) => sum + p.endsAtMinute - p.startsAtMinute, 0),
  title,
  pieces,
});

const record = (
  allocationId: AllocationId,
  employeeId: EmployeeId,
  projectId: ProjectId,
  by: Actor,
  at: string,
  changeKind: ChangeKind,
  before: AllocationTerms | null,
  after: AllocationTerms | null,
  splitOf: AllocationId | null = null,
) =>
  fakes.seedTermsHistory(
    {
      allocationId,
      employeeId,
      projectId,
      changedBy: idOf(by),
      entry: new HistoryEntry({ changeKind, before, after, splitOf }),
    },
    new Date(at),
  );

const allocationId = AllocationId.make('00000000-0000-7000-8000-00000000a110');

beforeEach(() => {
  fakes = makeSchedulingFakes();
  viewer = fakes.user([VIEW_WHOLE_BOARD]);
});

describe('getAllocationHistory — order and attribution (AC-16; schedule-effort-allocations)', () => {
  it('lists every change of the last 12 months oldest first, as laid-out days, by whoever caused it', async () => {
    const creator = fakes.user([EDIT_ALLOCATIONS]);
    const mover = fakes.user([EDIT_ALLOCATIONS]);
    const ada = fakes.seedResource({ fullName: 'Ada' });
    const client = fakes.seedProject({ name: 'Client' });
    const created = work(client.id, [piece('2026-11-02'), piece('2026-11-03')]);
    const shifted = work(client.id, [piece('2026-11-03'), piece('2026-11-04')]);
    // Recorded out of order: the use case orders by when each change was made.
    record(
      allocationId,
      ada.employeeId,
      client.id,
      mover,
      '2026-10-20T10:00:00Z',
      'shifted',
      created,
      shifted,
    );
    record(
      allocationId,
      ada.employeeId,
      client.id,
      creator,
      '2026-10-01T09:00:00Z',
      'created',
      null,
      created,
    );
    // Another allocation's entry is not listed.
    record(
      AllocationId.make('00000000-0000-7000-8000-00000000b220'),
      ada.employeeId,
      client.id,
      creator,
      '2026-10-02T09:00:00Z',
      'created',
      null,
      created,
    );

    const items = right(await run(getAllocationHistory(allocationId)));

    expect(items.map((i) => [i.changeKind, i.changedBy])).toEqual([
      ['created', idOf(creator)],
      ['shifted', idOf(mover)],
    ]);
    expect(items[1]).toMatchObject({
      employeeId: ada.employeeId,
      project: client,
      away: false,
      effectiveFrom: null,
      before: [segment(piece('2026-11-02')), segment(piece('2026-11-03'))],
      after: [segment(piece('2026-11-03')), segment(piece('2026-11-04'))],
    });
    // Start, end, estimate and title before and after (T21, AC-16); none before a creation.
    expect(items[0]?.beforeSpan).toBeNull();
    expect(items[1]?.beforeSpan).toEqual({
      startsAt: { date: '2026-11-02', minute: 540 },
      endsAt: { date: '2026-11-03', minute: PIECE_END },
      estimateMinutes: created.kind === 'work' ? created.estimateMinutes : 0,
      title: null,
    });
    expect(items[1]?.afterSpan).toMatchObject({
      startsAt: { date: '2026-11-03', minute: 540 },
      endsAt: { date: '2026-11-04', minute: PIECE_END },
    });
  });

  it('shows split, reflowed and removed entries and leaves out entries older than 12 months', async () => {
    const ada = fakes.seedResource();
    const client = fakes.seedProject();
    const by = fakes.user([EDIT_ALLOCATIONS]);
    const whole = work(client.id, [piece('2026-11-02'), piece('2026-11-03')]);
    const first = work(client.id, [piece('2026-11-02')]);
    record(
      allocationId,
      ada.employeeId,
      client.id,
      by,
      '2025-09-01T09:00:00Z',
      'created',
      null,
      whole,
    );
    record(
      allocationId,
      ada.employeeId,
      client.id,
      by,
      '2026-10-02T09:00:00Z',
      'split',
      whole,
      first,
    );
    record(
      allocationId,
      ada.employeeId,
      client.id,
      by,
      '2026-10-03T09:00:00Z',
      'reflowed',
      first,
      first,
    );
    record(
      allocationId,
      ada.employeeId,
      client.id,
      by,
      '2026-10-04T09:00:00Z',
      'removed',
      first,
      null,
    );

    const items = right(await run(getAllocationHistory(allocationId)));
    expect(items.map((i) => i.changeKind)).toEqual(['split', 'reflowed', 'removed']);
    expect(items[2]).toMatchObject({ after: null });
  });

  it('names the allocation a split part was split off from on its creation (D-06)', async () => {
    const ada = fakes.seedResource();
    const client = fakes.seedProject();
    const by = fakes.user([EDIT_ALLOCATIONS]);
    const origin = AllocationId.make('00000000-0000-7000-8000-00000000a111');
    const tail = work(client.id, [piece('2026-11-04')], 'Spec');
    record(
      allocationId,
      ada.employeeId,
      client.id,
      by,
      '2026-10-02T09:00:00Z',
      'created',
      null,
      tail,
      origin,
    );
    record(
      allocationId,
      ada.employeeId,
      client.id,
      by,
      '2026-10-03T09:00:00Z',
      'shifted',
      tail,
      work(client.id, [piece('2026-11-05')], 'Spec'),
    );

    const items = right(await run(getAllocationHistory(allocationId)));
    expect(items.map((i) => [i.changeKind, i.splitOf])).toEqual([
      ['created', origin],
      ['shifted', null],
    ]);
    expect(items[0]?.afterSpan?.title).toBe('Spec');
  });

  it('gives no entries for an unknown allocation', async () => {
    expect(right(await run(getAllocationHistory(allocationId)))).toEqual([]);
  });
});

describe('getAllocationHistory — authorization (AC-03, AC-12b)', () => {
  it('lets edit-allocations holders read history as view-whole-board holders do', async () => {
    const ada = fakes.seedResource();
    const client = fakes.seedProject();
    record(
      allocationId,
      ada.employeeId,
      client.id,
      viewer,
      '2026-10-01T09:00:00Z',
      'created',
      null,
      work(client.id, [piece('2026-11-02')]),
    );
    expect(
      right(await run(getAllocationHistory(allocationId), fakes.user([EDIT_ALLOCATIONS]))),
    ).toHaveLength(1);
  });

  it('refuses a viewer with neither view-whole-board nor edit-allocations', async () => {
    expect(left(await run(getAllocationHistory(allocationId), fakes.user([])))).toBeInstanceOf(
      PermissionDenied,
    );
    expect(left(await run(getAllocationHistory(allocationId), Actor.Anonymous()))).toBeInstanceOf(
      Unauthenticated,
    );
  });
});

describe('getAllocationHistory — leave type (AC-29)', () => {
  const seedLeave = () => {
    const resource = fakes.seedResource({ userId: idOf(fakes.user([])) });
    const sick = fakes.seedProject({ type: 'leave', name: 'Sick leave' });
    record(
      allocationId,
      resource.employeeId,
      sick.id,
      viewer,
      '2026-10-01T09:00:00Z',
      'created',
      null,
      {
        kind: 'leave',
        projectId: sick.id,
        startsOn: '2026-11-09',
        endsOn: '2026-11-13',
      },
    );
    return { resource, sick };
  };

  it('shows «away» without the leave project, as one whole-day segment', async () => {
    seedLeave();
    const [item] = right(
      await run(getAllocationHistory(allocationId), fakes.user([EDIT_ALLOCATIONS])),
    );
    expect(item).toMatchObject({
      project: null,
      away: true,
      after: [
        new Segment({
          startsOn: '2026-11-09',
          endsOn: '2026-11-13',
          startsAtMinute: null,
          endsAtMinute: null,
        }),
      ],
    });
  });

  it('shows the leave type to see-leave-reasons holders', async () => {
    const { sick } = seedLeave();
    const [item] = right(
      await run(
        getAllocationHistory(allocationId),
        fakes.user([VIEW_WHOLE_BOARD, SEE_LEAVE_REASONS]),
      ),
    );
    expect(item).toMatchObject({ project: sick, away: true });
  });
});

describe('getAllocationHistory — employment end (AC-22)', () => {
  it('cuts values at an end the viewer may not see and leaves out changes only after it', async () => {
    const ada = fakes.seedResource({ employmentEnd: '2026-11-03' });
    const client = fakes.seedProject();
    const created = work(client.id, [
      piece('2026-11-02'),
      piece('2026-11-03'),
      piece('2026-11-04'),
    ]);
    const grown = work(client.id, [
      piece('2026-11-02'),
      piece('2026-11-03'),
      piece('2026-11-04'),
      piece('2026-11-05'),
    ]);
    const retitled = work(client.id, created.kind === 'work' ? created.pieces : [], 'Spec');
    const by = fakes.user([EDIT_ALLOCATIONS]);
    record(
      allocationId,
      ada.employeeId,
      client.id,
      by,
      '2026-10-01T09:00:00Z',
      'created',
      null,
      created,
    );
    record(
      allocationId,
      ada.employeeId,
      client.id,
      by,
      '2026-10-02T09:00:00Z',
      'changed',
      created,
      grown,
    );
    record(
      allocationId,
      ada.employeeId,
      client.id,
      by,
      '2026-10-03T09:00:00Z',
      'changed',
      created,
      retitled,
    );

    const hidden = right(await run(getAllocationHistory(allocationId)));
    // The growth only touched days after the end: left out. The new title keeps the layout: shown.
    expect(hidden.map((i) => i.changeKind)).toEqual(['created', 'changed']);
    expect(hidden[0]?.after).toEqual([segment(piece('2026-11-02')), segment(piece('2026-11-03'))]);
    // The span stops at the end too: its end and estimate, not the hidden third day.
    expect(hidden[0]?.afterSpan).toEqual({
      startsAt: { date: '2026-11-02', minute: 540 },
      endsAt: { date: '2026-11-03', minute: PIECE_END },
      estimateMinutes: 2 * (PIECE_END - 540),
      title: null,
    });
    expect(hidden[1]?.afterSpan?.title).toBe('Spec');

    const planner = right(
      await run(getAllocationHistory(allocationId), fakes.user([EDIT_ALLOCATIONS])),
    );
    expect(planner).toHaveLength(3);
  });
});

describe('getAllocationHistory for the owner (own-schedule-editing AC-09)', () => {
  it('lists the history of their own allocation, naming them as the changer', async () => {
    const owner = fakes.user([]);
    const own = fakes.seedResource({ userId: idOf(owner) });
    const client = fakes.seedProject();
    record(
      allocationId,
      own.employeeId,
      client.id,
      owner,
      '2026-10-01T09:00:00Z',
      'created',
      null,
      work(client.id, [piece('2026-11-02')]),
    );
    expect(right(await run(getAllocationHistory(allocationId), owner))).toMatchObject([
      { changeKind: 'created', changedBy: idOf(owner) },
    ]);
  });

  it('refuses foreign and unknown allocations alike', async () => {
    const owner = fakes.user([]);
    fakes.seedResource({ userId: idOf(owner) });
    const other = fakes.seedResource();
    const client = fakes.seedProject();
    record(
      allocationId,
      other.employeeId,
      client.id,
      viewer,
      '2026-10-01T09:00:00Z',
      'created',
      null,
      work(client.id, [piece('2026-11-02')]),
    );
    const denied = new PermissionDenied({ permission: VIEW_WHOLE_BOARD });
    expect(left(await run(getAllocationHistory(allocationId), owner))).toEqual(denied);
    const unknown = AllocationId.make('018f0000-0000-7000-8000-0000000000ff');
    expect(left(await run(getAllocationHistory(unknown), owner))).toEqual(denied);
  });
});
