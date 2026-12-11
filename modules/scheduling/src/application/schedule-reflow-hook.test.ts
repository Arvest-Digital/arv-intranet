import { type EmployeeId, type ProjectId, UnitOfWork, type UserId } from '@arv/kernel';
import { type EmployeeTerms, type ResourceTerms, ScheduleReflowHook } from '@arv/org';
import { Effect, Exit, Layer } from 'effect';
import { beforeEach, describe, expect, it } from 'vitest';
import type { AllocationId } from '../domain/allocation';
import { addDays, isoWeekday } from '../domain/capacity';
import type { LayoutPiece } from '../domain/effort-allocation';
import { ScheduleReflowHookLive } from './schedule-reflow-hook';
import { makeSchedulingFakes, type SchedulingFakes } from './testing';

// Today is Wednesday 2026-10-28. Full-timers' window is 09:00–18:00 (8 h capacity + the reserve
// hour, working-day-lunch ADR-0001), Monday to Friday; their work fills it.
const HOLIDAY = '2026-11-03'; // a Tuesday

/** `from`…`to` on the days `days` work, 09:00–18:00 (or `start` + 9 h). */
const days = (from: string, to: string, start = 540, workdays = [1, 2, 3, 4, 5]) => {
  const pieces: LayoutPiece[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    if (workdays.includes(isoWeekday(d)) && d !== skip.date)
      pieces.push({ date: d, startsAtMinute: start, endsAtMinute: start + 540 });
  }
  return pieces;
};
/** A day `days` leaves out (a stored holiday). */
const skip = { date: '' };
/** One full day of work: the 09:00–18:00 window. */
const DAY = 540;

let fakes: SchedulingFakes;

const withHook = <A, E>(
  use: (hook: ScheduleReflowHook['Type']) => Effect.Effect<A, E, UnitOfWork>,
) =>
  Effect.runPromiseExit(
    Effect.flatMap(ScheduleReflowHook, use).pipe(
      Effect.provide(
        Layer.merge(ScheduleReflowHookLive, fakes.layer).pipe(Layer.provide(fakes.layer)),
      ),
    ),
  );

const userIdOf = (actor: ReturnType<SchedulingFakes['user']>): UserId =>
  actor._tag === 'User' ? actor.id : (undefined as never);

const work = (employeeId: EmployeeId, projectId: ProjectId, pieces: LayoutPiece[], by: UserId) =>
  fakes.seedWorkAllocation(
    {
      employeeId,
      projectId,
      startsOn: pieces[0]?.date ?? '2026-10-28',
      startsAtMinute: pieces[0]?.startsAtMinute ?? 540,
      estimateMinutes: pieces.reduce((sum, p) => sum + p.endsAtMinute - p.startsAtMinute, 0),
      pieces,
    },
    by,
  );

const termsOf = (r: ResourceTerms): EmployeeTerms => ({
  contractMinutes: r.contractMinutes,
  workingDays: r.workingDays,
  employmentStart: r.employmentStart,
  employmentEnd: r.employmentEnd,
  workingDayStart: r.workingDayStart,
});

/**
 * Ada: A runs Mon 26 Oct – Fri 6 Nov (started before today), B right behind it (Mon 9 – Tue 10
 * Nov). Alan works Mon/Wed/Fri: a Tuesday holiday takes nothing from him. Grace's work ended
 * before the holiday.
 */
const setup = () => {
  skip.date = '';
  const planner = userIdOf(fakes.user([]));
  const changer = userIdOf(fakes.user([]));
  const ada = fakes.seedResource({ fullName: 'Ada Lovelace' });
  const alan = fakes.seedResource({
    fullName: 'Alan Turing',
    workingDays: [1, 3, 5],
    contractMinutes: 3 * 480,
  });
  const grace = fakes.seedResource({ fullName: 'Grace Hopper' });
  const atlas = fakes.seedProject({ name: 'Atlas' });
  const a = work(ada.employeeId, atlas.id, days('2026-10-26', '2026-11-06'), planner);
  const b = work(ada.employeeId, atlas.id, days('2026-11-09', '2026-11-10'), planner);
  const alanWork = work(
    alan.employeeId,
    atlas.id,
    days('2026-11-02', '2026-11-13', 540, [1, 3, 5]),
    planner,
  );
  const graceWork = work(grace.employeeId, atlas.id, days('2026-10-26', '2026-10-30'), planner);
  return { planner, changer, ada, alan, grace, atlas, a, b, alanWork, graceWork };
};

/** The work allocation as stored now; `undefined` once removed. */
const stored = (s: { allocation: { id: AllocationId } }) => {
  const a = fakes.effortAllocation(s.allocation.id)?.allocation;
  return a?.kind === 'work' ? a : undefined;
};

beforeEach(() => {
  fakes = makeSchedulingFakes();
});

describe('ScheduleReflowHook: public holidays (AC-07)', () => {
  it('previews «2 allocations of 1 person» for a holiday next Tuesday, writing nothing', async () => {
    const { a, b } = setup();
    const before = fakes.effortAllocations();

    const preview = await withHook((hook) =>
      hook.preview({ kind: 'holiday_added', holidayDate: HOLIDAY }),
    );

    // A, B and B's day part (B, stored over two days, is cut into one per day, D-22).
    expect(preview).toEqual(Exit.succeed({ allocations: 3, people: 1 }));
    expect(fakes.effortAllocations()).toEqual(before);
    expect(fakes.locks()).toEqual([]);
    expect(stored(a)?.version).toBe(1);
    expect(stored(b)?.version).toBe(1);
  });

  it('a holiday added lays the affected work out again from that day; the days before it stay', async () => {
    const { changer, ada, alan, a, b, alanWork, graceWork } = setup();

    const exit = await withHook((hook) =>
      hook.apply({ kind: 'holiday_added', holidayDate: HOLIDAY }, changer),
    );

    expect(exit).toEqual(Exit.succeed({ allocations: 3, people: 1 }));
    // Only people with work on or after the holiday are locked, in id order.
    expect(fakes.locks()).toEqual([ada.employeeId, alan.employeeId].sort());
    skip.date = HOLIDAY;
    expect(stored(a)).toMatchObject({
      version: 2,
      startsOn: '2026-10-26',
      estimateMinutes: 10 * DAY,
      pieces: days('2026-10-26', '2026-11-09'),
    });
    // B is cut into one allocation per day (D-22): it keeps the 10th, a new part takes the 11th.
    expect(stored(b)).toMatchObject({ version: 2, pieces: days('2026-11-10', '2026-11-10') });
    const part = fakes
      .effortAllocations()
      .map((s) => s.allocation)
      .find((x) => x.kind === 'work' && x.splitRoot === b.allocation.id);
    expect(part).toMatchObject({ pieces: days('2026-11-11', '2026-11-11') });
    expect(stored(alanWork)?.version).toBe(1);
    expect(stored(graceWork)?.version).toBe(1);
    expect(
      fakes.termsHistory().map((h) => [h.allocationId, h.entry.changeKind, h.changedBy]),
    ).toEqual([
      [a.allocation.id, 'reflowed', changer],
      [b.allocation.id, 'split', changer],
      [part?.id, 'created', changer],
    ]);
  });

  it('a holiday removed pulls the chain back over the freed day', async () => {
    const { planner, changer, atlas } = setup();
    const kim = fakes.seedResource({ fullName: 'Kim' });
    fakes.seedHoliday(HOLIDAY);
    skip.date = HOLIDAY;
    const c = work(kim.employeeId, atlas.id, days('2026-11-02', '2026-11-06'), planner);
    const d = work(kim.employeeId, atlas.id, days('2026-11-09', '2026-11-09'), planner);

    await withHook((hook) =>
      hook.apply({ kind: 'holiday_removed', holidayDate: HOLIDAY }, changer),
    );

    skip.date = '';
    expect(stored(c)?.pieces).toEqual(days('2026-11-02', '2026-11-05'));
    expect(stored(d)?.pieces).toEqual(days('2026-11-06', '2026-11-06'));
  });

  it('a holiday before today moves nothing (D-08)', async () => {
    const { changer } = setup();
    const before = fakes.effortAllocations();

    const exit = await withHook((hook) =>
      hook.apply({ kind: 'holiday_added', holidayDate: '2026-10-27' }, changer),
    );

    expect(exit).toEqual(Exit.succeed({ allocations: 0, people: 0 }));
    expect(fakes.effortAllocations()).toEqual(before);
  });

  it('saves work pushed past its project’s close date (AC-08: marked on read)', async () => {
    const { planner, changer } = setup();
    const kim = fakes.seedResource({ fullName: 'Kim' });
    const closing = fakes.seedProject({ name: 'Closing', closeDate: '2026-11-06' });
    const c = work(kim.employeeId, closing.id, days('2026-11-02', '2026-11-06'), planner);

    await withHook((hook) => hook.apply({ kind: 'holiday_added', holidayDate: HOLIDAY }, changer));

    skip.date = HOLIDAY;
    expect(stored(c)).toMatchObject({
      estimateMinutes: 5 * DAY,
      pieces: days('2026-11-02', '2026-11-09'),
    });
  });

  it('rolls back with the caller’s unit of work', async () => {
    const { changer } = setup();
    const before = fakes.effortAllocations();

    const exit = await withHook((hook) =>
      Effect.flatMap(UnitOfWork, (uow) =>
        uow.transactional(
          hook
            .apply({ kind: 'holiday_added', holidayDate: HOLIDAY }, changer)
            .pipe(Effect.zipRight(Effect.fail('save failed'))),
        ),
      ),
    );

    expect(exit).toEqual(Exit.fail('save failed'));
    expect(fakes.effortAllocations()).toEqual(before);
    expect(fakes.termsHistory()).toEqual([]);
  });
});

describe('ScheduleReflowHook: employee terms (AC-07, AC-08, D-17)', () => {
  it('a working-day start moved to 08:00 reflows from today; the days before today stay', async () => {
    const { changer, ada, a, b } = setup();
    const before = termsOf(ada);

    const exit = await withHook((hook) =>
      hook.apply(
        {
          kind: 'terms_changed',
          employeeId: ada.employeeId,
          before,
          after: { ...before, workingDayStart: 480 },
        },
        changer,
      ),
    );

    // A, B and B's new day part (D-22).
    expect(exit).toEqual(Exit.succeed({ allocations: 3, people: 1 }));
    expect(fakes.locks()).toEqual([ada.employeeId]);
    expect(stored(a)).toMatchObject({
      startsOn: '2026-10-26',
      startsAtMinute: 540,
      estimateMinutes: 10 * DAY,
      pieces: [...days('2026-10-26', '2026-10-27'), ...days('2026-10-28', '2026-11-06', 480)],
    });
    // B, stored over two days, is cut into one allocation per day (D-22).
    expect(stored(b)?.pieces).toEqual(days('2026-11-09', '2026-11-09', 480));
    const part = fakes
      .effortAllocations()
      .map((s) => s.allocation)
      .find((x) => x.kind === 'work' && x.splitRoot === b.allocation.id);
    expect(part).toMatchObject({ pieces: days('2026-11-10', '2026-11-10', 480) });
    expect(fakes.termsHistory().map((h) => h.entry.changeKind)).toEqual([
      'reflowed',
      'split',
      'created',
    ]);
  });

  it('a new employment end trims the estimate at it and removes the work after it (`trimmed`, `removed`)', async () => {
    const { changer, ada, a, b } = setup();
    const before = termsOf(ada);

    const preview = await withHook((hook) =>
      hook.preview({
        kind: 'terms_changed',
        employeeId: ada.employeeId,
        before,
        after: { ...before, employmentEnd: '2026-11-04' },
      }),
    );
    expect(preview).toEqual(Exit.succeed({ allocations: 2, people: 1 }));

    await withHook((hook) =>
      hook.apply(
        {
          kind: 'terms_changed',
          employeeId: ada.employeeId,
          before,
          after: { ...before, employmentEnd: '2026-11-04' },
        },
        changer,
      ),
    );

    expect(stored(a)).toMatchObject({
      version: 2,
      estimateMinutes: 8 * DAY,
      pieces: days('2026-10-26', '2026-11-04'),
    });
    expect(stored(b)).toBeUndefined();
    const history = fakes.termsHistory();
    expect(history.map((h) => [h.allocationId, h.entry.changeKind, h.changedBy]).sort()).toEqual(
      [
        [a.allocation.id, 'trimmed', changer],
        [b.allocation.id, 'removed', changer],
      ].sort(),
    );
    expect(history.find((h) => h.entry.changeKind === 'trimmed')?.entry.before).toMatchObject({
      estimateMinutes: 10 * DAY,
    });
  });

  it('an employment end before today trims from today only (D-08)', async () => {
    const { changer, ada, a, b } = setup();
    const before = termsOf(ada);

    await withHook((hook) =>
      hook.apply(
        {
          kind: 'terms_changed',
          employeeId: ada.employeeId,
          before,
          after: { ...before, employmentEnd: '2026-10-26' },
        },
        changer,
      ),
    );

    expect(stored(a)?.pieces).toEqual(days('2026-10-26', '2026-10-27'));
    expect(stored(b)).toBeUndefined();
  });

  it('a later employment end trims nothing', async () => {
    const { changer, ada } = setup();
    const before = { ...termsOf(ada), employmentEnd: '2026-11-04' };

    const exit = await withHook((hook) =>
      hook.apply(
        {
          kind: 'terms_changed',
          employeeId: ada.employeeId,
          before,
          after: { ...before, employmentEnd: '2026-12-31' },
        },
        changer,
      ),
    );

    // Nothing is trimmed; B, stored over two days, is cut into one allocation per day on this
    // save in Ada's chain (D-22): B and its new part.
    expect(exit).toEqual(Exit.succeed({ allocations: 2, people: 1 }));
    expect(fakes.termsHistory().map((h) => h.entry.changeKind)).toEqual(['split', 'created']);
  });
});
