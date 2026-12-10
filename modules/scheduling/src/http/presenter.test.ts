import {
  AllocationTermsRemovalQuery,
  BoardCell as BoardCellDto,
  PastChangeNeedsConfirmation as PastChangeDto,
} from '@arv/contracts/scheduling';
import { EmployeeId, ProjectId } from '@arv/kernel';
import { Option, Schema } from 'effect';
import { describe, expect, it } from 'vitest';
import type { BoardCell } from '../application/board';
import { PastChangeNeedsConfirmation } from '../application/errors';
import type { Refs } from '../application/refs';
import { AllocationId } from '../domain/allocation';
import { type AllocationWrite, HistoryEntry, WorkAllocation } from '../domain/effort-allocation';
import { AllocationTermsRulesBroken } from '../domain/errors';
import { hoursToTicks } from '../domain/ticks';
import {
  cellDto,
  pastChangeNeedsConfirmation,
  presentSplitParts,
  removalScopeFrom,
  toSchedulingContractError,
} from './presenter';

const h = hoursToTicks;
const MON = '2026-11-30';
const WED = '2026-12-02';

const cell = (overrides: Partial<BoardCell>): BoardCell => ({
  weekStart: MON,
  from: MON,
  to: '2026-12-06',
  capacity: Option.some(h(40)),
  allocated: h(40),
  reserve: h(5),
  leaveDays: 0,
  needsAttention: false,
  state: 'overbooked',
  overbookedDays: [],
  daysOver: [],
  ...overrides,
});

describe('cellDto (design V3 «Wed +8h»)', () => {
  it('a week over by one day only names that day with its hours over', () => {
    const dto = Schema.decodeUnknownSync(BoardCellDto)(
      cellDto(
        cell({
          overbookedDays: [WED],
          daysOver: [{ date: WED, capacity: h(8), allocated: h(16), over: h(8) }],
        }),
      ),
    );
    expect(dto).toMatchObject({
      allocatedMinutes: 2400,
      capacityMinutes: 2400,
      overbookedDays: [WED],
      daysOver: [{ date: WED, capacityMinutes: 480, allocatedMinutes: 960, overMinutes: 480 }],
    });
  });

  it('a week over by its total with no day over carries no days', () => {
    const dto = cellDto(cell({ allocated: h(48) }));
    expect(dto).toMatchObject({ allocatedMinutes: 2880, overbookedDays: [], daysOver: [] });
  });
});

describe('pastChangeNeedsConfirmation (schedule-effort-allocations D-09, AC-06)', () => {
  const ATLAS = ProjectId.make('01933b8e-0000-7000-8000-000000000501');
  const ANN = EmployeeId.make('01933b8e-0000-7000-8000-000000000701');
  const refs = {
    project: (id: string) => ({ id, name: 'Atlas', type: 'client', closeDate: null }),
  } as unknown as Refs;
  const work = (id: string, version: number, startsOn: string, pieces: WorkAllocation['pieces']) =>
    new WorkAllocation({
      id: AllocationId.make(id),
      employeeId: ANN,
      projectId: ATLAS,
      version,
      startsOn,
      startsAtMinute: pieces[0]?.startsAtMinute ?? 540,
      estimateMinutes: 480,
      title: 'Spec',
      pieces,
    });
  const before = work('01933b8e-0000-7000-8000-000000000601', 1, '2026-11-23', [
    { date: '2026-11-23', startsAtMinute: 540, endsAtMinute: 1020 },
  ]);
  const after = work('01933b8e-0000-7000-8000-000000000601', 2, '2026-11-24', [
    { date: '2026-11-24', startsAtMinute: 540, endsAtMinute: 1020 },
  ]);
  const write: AllocationWrite = {
    allocationId: before.id,
    before,
    after,
    history: new HistoryEntry({ changeKind: 'shifted', before: null, after: null, splitOf: null }),
    touchesPast: true,
    overflow: { pastEmploymentEnd: false, pastProjectClose: false },
  };

  it('lists each allocation the save would move, with its old and new span and project', () => {
    const error = pastChangeNeedsConfirmation({
      value: new PastChangeNeedsConfirmation({ affected: [write] }),
      refs,
    });
    expect(error).toMatchObject({
      _tag: 'ConfirmationRequired',
      code: 'scheduling.past_change_needs_confirmation',
    });
    expect(Schema.decodeUnknownSync(PastChangeDto)(error.details)).toEqual({
      affected: [
        {
          allocationId: before.id,
          kind: 'shifted',
          project: { id: ATLAS, name: 'Atlas', type: 'client' },
          title: 'Spec',
          before: {
            startsAt: { date: '2026-11-23', minute: 540 },
            endsAt: { date: '2026-11-23', minute: 1020 },
          },
          after: {
            startsAt: { date: '2026-11-24', minute: 540 },
            endsAt: { date: '2026-11-24', minute: 1020 },
          },
          touchesPast: true,
          overflow: { pastEmploymentEnd: false, pastProjectClose: false },
        },
      ],
    });
  });

  it('lists a join (D-20, AC-23): the kept part `joined`, the part it took `removed`', () => {
    const later = work('01933b8e-0000-7000-8000-000000000602', 1, '2026-11-25', [
      { date: '2026-11-25', startsAtMinute: 540, endsAtMinute: 1020 },
    ]);
    const joined: AllocationWrite = {
      ...write,
      history: new HistoryEntry({ changeKind: 'joined', before: null, after: null, splitOf: null }),
    };
    const removed: AllocationWrite = {
      allocationId: later.id,
      before: later,
      after: null,
      history: new HistoryEntry({
        changeKind: 'removed',
        before: null,
        after: null,
        splitOf: null,
        joinedInto: before.id,
      }),
      touchesPast: true,
      overflow: { pastEmploymentEnd: false, pastProjectClose: false },
    };
    const error = pastChangeNeedsConfirmation({
      value: new PastChangeNeedsConfirmation({ affected: [joined, removed] }),
      refs,
    });
    const details = Schema.decodeUnknownSync(PastChangeDto)(error.details);
    expect(details.affected.map((m) => [m.allocationId, m.kind, m.after])).toEqual([
      [before.id, 'joined', expect.anything()],
      [later.id, 'removed', null],
    ]);
  });
});

describe('AllocationTermsRulesBroken (schedule-effort-allocations ADR-0001)', () => {
  const answer = (error: AllocationTermsRulesBroken) =>
    toSchedulingContractError(error) as { code: string; details: unknown };

  it('names every broken rule under invalid_allocation for the steps', () => {
    expect(
      answer(
        new AllocationTermsRulesBroken({
          rules: ['start_off_quarter_hour', 'estimate_off_quarter_hour'],
          lastBookableDate: null,
        }),
      ),
    ).toMatchObject({
      code: 'scheduling.invalid_allocation',
      details: { rules: ['start_off_quarter_hour', 'estimate_off_quarter_hour'] },
    });
  });

  it('maps work on a leave-type project to invalid_allocation (T05 notes)', () => {
    expect(
      answer(
        new AllocationTermsRulesBroken({
          rules: ['work_on_leave_project'],
          lastBookableDate: null,
        }),
      ),
    ).toMatchObject({
      code: 'scheduling.invalid_allocation',
      details: { rules: ['work_on_leave_project'] },
    });
  });

  it('refuses a by-clock allocation past 24:00 under invalid_allocation (overtime AC-04)', () => {
    expect(
      answer(
        new AllocationTermsRulesBroken({ rules: ['ends_after_midnight'], lastBookableDate: null }),
      ),
    ).toMatchObject({
      code: 'scheduling.invalid_allocation',
      message: 'An allocation booked by the clock must end by 24:00',
      details: { rules: ['ends_after_midnight'] },
    });
  });

  it('answers a start outside the employment period with the last bookable date', () => {
    expect(
      answer(
        new AllocationTermsRulesBroken({
          rules: ['outside_employment_period'],
          lastBookableDate: '2026-12-31',
        }),
      ),
    ).toMatchObject({
      code: 'scheduling.outside_employment_period',
      details: { rules: ['outside_employment_period'], lastBookableDate: '2026-12-31' },
    });
  });
});

describe('presentSplitParts (schedule-effort-allocations D-21, AC-24)', () => {
  const part = (id: string, version: number, pieces: WorkAllocation['pieces']) =>
    new WorkAllocation({
      id: AllocationId.make(id),
      employeeId: EmployeeId.make('01933b8e-0000-7000-8000-000000000701'),
      projectId: ProjectId.make('01933b8e-0000-7000-8000-000000000501'),
      version,
      startsOn: pieces[0]?.date ?? '2026-12-07',
      startsAtMinute: pieces[0]?.startsAtMinute ?? 540,
      estimateMinutes: 480,
      title: 'Spec',
      pieces,
    });

  it('lists each part by id, version, start, computed end and estimate, in the given order', () => {
    const a1 = part('01933b8e-0000-7000-8000-000000000610', 2, [
      { date: '2026-12-07', startsAtMinute: 540, endsAtMinute: 1020 },
    ]);
    const a2 = part('01933b8e-0000-7000-8000-000000000611', 1, [
      { date: '2026-12-08', startsAtMinute: 780, endsAtMinute: 1080 },
      { date: '2026-12-09', startsAtMinute: 540, endsAtMinute: 720 },
    ]);
    expect(presentSplitParts({ allocationId: a2.id, parts: [a1, a2] })).toEqual({
      allocationId: a2.id,
      parts: [
        {
          allocationId: a1.id,
          version: 2,
          startsAt: { date: '2026-12-07', minute: 540 },
          endsAt: { date: '2026-12-07', minute: 1020 },
          estimateMinutes: 480,
        },
        {
          allocationId: a2.id,
          version: 1,
          startsAt: { date: '2026-12-08', minute: 780 },
          endsAt: { date: '2026-12-09', minute: 720 },
          estimateMinutes: 480,
        },
      ],
    });
  });

  it('answers no parts for leave', () => {
    const id = AllocationId.make('01933b8e-0000-7000-8000-000000000612');
    expect(presentSplitParts({ allocationId: id, parts: [] })).toEqual({
      allocationId: id,
      parts: [],
    });
  });
});

describe('removalScopeFrom (schedule-effort-allocations D-21, ruling 2026-12-09)', () => {
  const decode = Schema.decodeUnknownSync(AllocationTermsRemovalQuery);
  const p1 = '01933b8e-0000-7000-8000-000000000601';
  const p2 = '01933b8e-0000-7000-8000-000000000602';

  it('scope=split carries the listed parts with their versions, in the order sent', () => {
    expect(
      removalScopeFrom(decode({ version: '2', scope: 'split', parts: `${p2}:4,${p1}:2` })),
    ).toEqual({
      kind: 'split',
      parts: [
        { id: AllocationId.make(p2), version: 4 },
        { id: AllocationId.make(p1), version: 2 },
      ],
    });
  });

  it('no scope, or scope=allocation, removes the one allocation', () => {
    expect(removalScopeFrom(decode({ version: '2' }))).toEqual({ kind: 'allocation' });
    expect(removalScopeFrom(decode({ version: '2', scope: 'allocation' }))).toEqual({
      kind: 'allocation',
    });
  });
});
