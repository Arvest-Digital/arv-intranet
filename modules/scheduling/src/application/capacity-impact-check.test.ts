import { CapacityImpactCheck, type EmployeeTerms } from '@arv/org';
import { Effect, Layer } from 'effect';
import { beforeEach, describe, expect, it } from 'vitest';
import { Segment } from '../domain/allocation';
import { CapacityImpactCheckLive } from './capacity-impact-check';
import { makeSchedulingFakes, type SchedulingFakes } from './testing';

const H = 60;

const week = (startsOn: string, endsOn: string, hours: number) =>
  new Segment({ startsOn, endsOn, startsAtMinute: 540, endsAtMinute: 540 + (hours * H) / 5 });

const day = (startsOn: string, endsOn: string, hours: number) =>
  new Segment({ startsOn, endsOn, startsAtMinute: 540, endsAtMinute: 540 + hours * H });

let fakes: SchedulingFakes;

/** Calls the port as org would, through scheduling's Layer on the fakes. */
const check = <A>(use: (port: CapacityImpactCheck['Type']) => Effect.Effect<A>) =>
  Effect.runPromise(
    Effect.flatMap(CapacityImpactCheck, use).pipe(
      Effect.provide(CapacityImpactCheckLive.pipe(Layer.provide(fakes.layer))),
    ),
  );

const planner = () => {
  const actor = fakes.user([]);
  return actor._tag === 'User' ? actor.id : (undefined as never);
};

beforeEach(() => {
  fakes = makeSchedulingFakes(); // today is Wednesday 2026-10-28
});

describe('CapacityImpactCheck.termsChange', () => {
  const termsOf = (contractMinutes: number, workingDays: EmployeeTerms['workingDays']) =>
    ({
      contractMinutes,
      workingDays,
      employmentStart: '2025-01-06',
      employmentEnd: null,
      workingDayStart: 540,
    }) satisfies EmployeeTerms;

  it('lists every coming week 15 contract hours would overbook, and writes nothing (AC-19c)', async () => {
    const resource = fakes.seedResource({ contractMinutes: 40 * H });
    const client = fakes.seedProject();
    const by = planner();
    // 6 h a day (30 of 40 hours) in four coming weeks; the week of 2026-11-30 is already over at
    // 10 h a day (50 hours).
    const fits = fakes.seedAllocation(
      resource.employeeId,
      client.id,
      [day('2026-11-02', '2026-11-29', 6)],
      by,
    );
    const over = fakes.seedAllocation(
      resource.employeeId,
      fakes.seedProject().id,
      [day('2026-11-30', '2026-12-06', 10)],
      by,
    );
    // A week before this one is never reported, overbooked or not.
    fakes.seedAllocation(
      resource.employeeId,
      client.id,
      [week('2026-10-12', '2026-10-18', 40)],
      by,
    );
    const before = fakes.allocations();

    const weeks = await check((port) =>
      port.termsChange(resource.employeeId, termsOf(15 * H, [1, 2, 3])),
    );

    // 6 h on each of three 5-hour days overbooks them (18 of 15 hours); the already overbooked
    // week of 2026-11-30 gets worse (10 → 15 h over), so it is named too (AC-07).
    const days = (monday: string, n: number) =>
      Array.from({ length: n }, (_, i) => {
        const d = new Date(`${monday}T00:00:00Z`);
        d.setUTCDate(d.getUTCDate() + i);
        return d.toISOString().slice(0, 10);
      });
    // Thursday and Friday stop being worked; the 6 h (or 10 h) booked on each lapses (design V3
    // «no longer a working day, 6h booked»).
    const lost = (weekStart: string, bookedMinutes: number) =>
      days(weekStart, 5)
        .slice(3)
        .map((date) => ({ date, reason: 'not_a_working_day', bookedMinutes }));
    expect(weeks).toEqual([
      ...['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23'].map((weekStart) => ({
        employeeId: resource.employeeId,
        weekStart,
        allocatedMinutes: 18 * H,
        capacityMinutes: 15 * H,
        overMinutes: 3 * H,
        overbookedDays: days(weekStart, 3),
        daysOver: days(weekStart, 3).map((date) => ({
          date,
          capacityMinutes: 5 * H,
          allocatedMinutes: 6 * H,
          overMinutes: 1 * H,
        })),
        daysLost: lost(weekStart, 6 * H),
      })),
      {
        employeeId: resource.employeeId,
        weekStart: '2026-11-30',
        allocatedMinutes: 30 * H,
        capacityMinutes: 15 * H,
        overMinutes: 15 * H,
        overbookedDays: days('2026-11-30', 3),
        daysOver: days('2026-11-30', 3).map((date) => ({
          date,
          capacityMinutes: 5 * H,
          allocatedMinutes: 10 * H,
          overMinutes: 5 * H,
        })),
        daysLost: lost('2026-11-30', 10 * H),
      },
    ]);
    expect(fakes.history()).toEqual([]);
    expect(fakes.allocations()).toEqual(before);
    expect(fakes.allocation(fits.allocation.id)?.allocation.version).toBe(1);
    expect(fakes.allocation(over.allocation.id)?.allocation.version).toBe(1);
  });

  it('lists nothing when the new terms keep every week within capacity', async () => {
    const resource = fakes.seedResource({ contractMinutes: 40 * H });
    fakes.seedAllocation(
      resource.employeeId,
      fakes.seedProject().id,
      [week('2026-11-02', '2026-11-29', 32)],
      planner(),
    );

    const more = await check((port) =>
      port.termsChange(resource.employeeId, termsOf(36 * H, [1, 2, 3, 4, 5])),
    );
    const none = await check((port) =>
      port.termsChange(fakes.seedResource().employeeId, termsOf(8 * H, [1])),
    );

    expect(more).toEqual([]);
    expect(none).toEqual([]);
  });

  it('lists nothing for terms that leave the record incomplete (AC-06)', async () => {
    const resource = fakes.seedResource({ contractMinutes: 40 * H });
    fakes.seedAllocation(
      resource.employeeId,
      fakes.seedProject().id,
      [week('2026-11-02', '2026-11-08', 32)],
      planner(),
    );

    const weeks = await check((port) =>
      port.termsChange(resource.employeeId, {
        contractMinutes: null,
        workingDays: [1, 2, 3, 4, 5],
        employmentStart: '2025-01-06',
        employmentEnd: null,
        workingDayStart: 540,
      }),
    );

    expect(weeks).toEqual([]);
  });
});

describe('CapacityImpactCheck.termsChange — per day (schedule-daily-view AC-07)', () => {
  it('names a week that only gains overbooked days, with 0 minutes over of its own', async () => {
    // Four 10-hour days, Monday to Thursday, fully booked: 40 of 40, every day within capacity.
    const resource = fakes.seedResource({ contractMinutes: 40 * H, workingDays: [1, 2, 3, 4] });
    fakes.seedAllocation(
      resource.employeeId,
      fakes.seedProject().id,
      [day('2026-11-02', '2026-11-05', 10)],
      planner(),
    );

    // Five 8-hour days: the week stays 40 of 40, but Monday to Thursday are each 2 hours over.
    const weeks = await check((port) =>
      port.termsChange(resource.employeeId, {
        contractMinutes: 40 * H,
        workingDays: [1, 2, 3, 4, 5],
        employmentStart: '2025-01-06',
        employmentEnd: null,
        workingDayStart: 540,
      }),
    );

    const monToThu = ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05'];
    expect(weeks).toEqual([
      {
        employeeId: resource.employeeId,
        weekStart: '2026-11-02',
        allocatedMinutes: 40 * H,
        capacityMinutes: 40 * H,
        overMinutes: 0,
        overbookedDays: monToThu,
        daysOver: monToThu.map((date) => ({
          date,
          capacityMinutes: 8 * H,
          allocatedMinutes: 10 * H,
          overMinutes: 2 * H,
        })),
        daysLost: [],
      },
    ]);
  });
  it('names a week whose already overbooked day only gets worse (AC-07, AC-08)', async () => {
    // 12 h on Monday and 5 h a day Tuesday to Friday: 32 of 40, Monday 4 hours over its 8.
    const resource = fakes.seedResource({ contractMinutes: 40 * H });
    const project = fakes.seedProject().id;
    fakes.seedAllocation(
      resource.employeeId,
      project,
      [day('2026-11-02', '2026-11-02', 12)],
      planner(),
    );
    fakes.seedAllocation(
      resource.employeeId,
      project,
      [day('2026-11-03', '2026-11-06', 5)],
      planner(),
    );

    // 36 contract hours: 7.2 a day, so Monday goes from 4 to 4.8 hours over. The week stays within
    // its capacity (32 of 36) and gains no overbooked day, yet a day is made worse (AC-08).
    const weeks = await check((port) =>
      port.termsChange(resource.employeeId, {
        contractMinutes: 36 * H,
        workingDays: [1, 2, 3, 4, 5],
        employmentStart: '2025-01-06',
        employmentEnd: null,
        workingDayStart: 540,
      }),
    );

    expect(weeks).toEqual([
      {
        employeeId: resource.employeeId,
        weekStart: '2026-11-02',
        allocatedMinutes: 32 * H,
        capacityMinutes: 36 * H,
        overMinutes: 0,
        overbookedDays: ['2026-11-02'],
        daysOver: [
          {
            date: '2026-11-02',
            capacityMinutes: 7.2 * H,
            allocatedMinutes: 12 * H,
            overMinutes: 4.8 * H,
          },
        ],
        daysLost: [],
      },
    ]);
  });

  it('names nothing when an already overbooked day stays as it was', async () => {
    const resource = fakes.seedResource({ contractMinutes: 40 * H });
    fakes.seedAllocation(
      resource.employeeId,
      fakes.seedProject().id,
      [day('2026-11-02', '2026-11-02', 12)],
      planner(),
    );

    // 48 contract hours: Monday goes from 4 to 2.4 hours over, better rather than worse.
    const weeks = await check((port) =>
      port.termsChange(resource.employeeId, {
        contractMinutes: 48 * H,
        workingDays: [1, 2, 3, 4, 5],
        employmentStart: '2025-01-06',
        employmentEnd: null,
        workingDayStart: 540,
      }),
    );

    expect(weeks).toEqual([]);
  });

  it('never names a day before today in the current week as newly overbooked (AC-09b)', async () => {
    // Today is Wednesday 2026-10-28. Monday 2026-10-26 (already past) holds 8 hours.
    const resource = fakes.seedResource({ contractMinutes: 40 * H });
    fakes.seedAllocation(
      resource.employeeId,
      fakes.seedProject().id,
      [day('2026-10-26', '2026-10-26', 8)],
      planner(),
    );

    // 20 contract hours leave Monday 8 of 4 hours, but that day is behind us; the week (8 of 20)
    // stays within capacity, so nothing from today on gets worse.
    const weeks = await check((port) =>
      port.termsChange(resource.employeeId, {
        contractMinutes: 20 * H,
        workingDays: [1, 2, 3, 4, 5],
        employmentStart: '2025-01-06',
        employmentEnd: null,
        workingDayStart: 540,
      }),
    );

    expect(weeks).toEqual([]);
  });
});

describe('CapacityImpactCheck.holidayAdded', () => {
  it('a Monday holiday overbooks only the full-timer, and writes nothing (AC-27, AC-19c)', async () => {
    const fullTimer = fakes.seedResource({
      fullName: 'Full Timer',
      contractMinutes: 40 * H,
      workingDays: [1, 2, 3, 4, 5],
    });
    const partTimer = fakes.seedResource({
      fullName: 'Part Timer',
      contractMinutes: 24 * H,
      workingDays: [3, 4, 5],
    });
    const client = fakes.seedProject();
    const by = planner();
    // Tuesday to Friday at 10 hours: 40 of 40 hours; with the Monday off, 40 of 32.
    fakes.seedAllocation(
      fullTimer.employeeId,
      client.id,
      [day('2026-11-10', '2026-11-13', 10)],
      by,
    );
    // Wednesday to Friday at 8 hours: the part-timer's whole week, which a Monday doesn't touch.
    fakes.seedAllocation(partTimer.employeeId, client.id, [day('2026-11-11', '2026-11-13', 8)], by);
    const before = fakes.allocations();

    const weeks = await check((port) => port.holidayAdded('2026-11-09'));

    // Already overbooked by day (10 of 8 hours Tuesday to Friday) at 40 of 40; the holiday puts the
    // week 8 hours over its 32, so it gets worse and is named with its days (AC-07).
    const tueToFri = ['2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13'];
    expect(weeks).toEqual([
      {
        employeeId: fullTimer.employeeId,
        weekStart: '2026-11-09',
        allocatedMinutes: 40 * H,
        capacityMinutes: 32 * H,
        overMinutes: 8 * H,
        overbookedDays: tueToFri,
        daysOver: tueToFri.map((date) => ({
          date,
          capacityMinutes: 8 * H,
          allocatedMinutes: 10 * H,
          overMinutes: 2 * H,
        })),
        // Nothing was booked on the Monday, so no day is named as lost.
        daysLost: [],
      },
    ]);
    expect(fakes.history()).toEqual([]);
    expect(fakes.allocations()).toEqual(before);
  });

  it('names the booked day the holiday takes out of the week (design V3)', async () => {
    const resource = fakes.seedResource({ contractMinutes: 40 * H });
    // 4 hours on Monday and 10 a day Tuesday to Friday: 44 of 40. The Monday's 4 hours lapse with
    // its 8 hours of capacity, so the week goes to 40 of 32: 8 hours over instead of 4.
    const project = fakes.seedProject().id;
    fakes.seedAllocation(
      resource.employeeId,
      project,
      [day('2026-11-09', '2026-11-09', 4)],
      planner(),
    );
    fakes.seedAllocation(
      resource.employeeId,
      project,
      [day('2026-11-10', '2026-11-13', 10)],
      planner(),
    );

    const weeks = await check((port) => port.holidayAdded('2026-11-09'));

    expect(weeks).toMatchObject([
      {
        weekStart: '2026-11-09',
        allocatedMinutes: 40 * H,
        capacityMinutes: 32 * H,
        overMinutes: 8 * H,
        daysLost: [{ date: '2026-11-09', reason: 'public_holiday', bookedMinutes: 4 * H }],
      },
    ]);
    expect(weeks[0]?.daysOver).toHaveLength(4);
  });

  it('lists nothing when hours on the holiday drop with the capacity', async () => {
    const resource = fakes.seedResource({ contractMinutes: 40 * H });
    // 36 of 40 hours spread over the week: the Monday takes 7.2 of both, leaving 28.8 of 32.
    fakes.seedAllocation(
      resource.employeeId,
      fakes.seedProject().id,
      [week('2026-11-09', '2026-11-15', 36)],
      planner(),
    );

    expect(await check((port) => port.holidayAdded('2026-11-09'))).toEqual([]);
  });

  it('lists nothing for a holiday before this week', async () => {
    const resource = fakes.seedResource({ contractMinutes: 40 * H });
    fakes.seedAllocation(
      resource.employeeId,
      fakes.seedProject().id,
      [day('2026-10-13', '2026-10-16', 10)],
      planner(),
    );

    expect(await check((port) => port.holidayAdded('2026-10-12'))).toEqual([]);
  });
});
