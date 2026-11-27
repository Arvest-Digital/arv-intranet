import {
  BoardCell as BoardCellDto,
  AllocationImpact as ImpactDto,
} from '@arv/contracts/scheduling';
import { Option, Schema } from 'effect';
import { describe, expect, it } from 'vitest';
import type { BoardCell } from '../application/board';
import type { Refs } from '../application/refs';
import { OverbookingConfirmationRequired } from '../domain/errors';
import { hoursToTicks } from '../domain/ticks';
import { cellDto, overbookingConfirmationRequired } from './presenter';

// design V3 (T34): the hours behind overbooked days reach the contract — the availability chart's
// split of each week, and the hours over of each day of a week cell.

const h = hoursToTicks;
const refs = {} as Refs;
const MON = '2026-11-30';
const WED = '2026-12-02';

const impactOf = (error: OverbookingConfirmationRequired) =>
  Schema.decodeUnknownSync(ImpactDto)(
    overbookingConfirmationRequired({ value: error, refs }).details,
  );

describe('overbookingConfirmationRequired (design V3 availability chart)', () => {
  it('a week over by its total: existing and this change apart, summing to allocated', () => {
    const impact = impactOf(
      new OverbookingConfirmationRequired({
        overbookedDays: [],
        overbookedWeeks: [
          {
            weekStart: MON,
            capacity: h(40),
            allocated: h(48),
            over: h(8),
            overbookedDays: [],
            change: h(16),
          },
        ],
        workOnLeaveDays: [],
      }),
    );
    expect(impact.overbookedWeeks).toEqual([
      {
        weekStart: MON,
        capacityMinutes: 2400,
        allocatedMinutes: 2880,
        overMinutes: 480,
        overbookedDays: [],
        existingMinutes: 1920,
        changeMinutes: 960,
      },
    ]);
  });

  it('a week over by one day only: 40/40 with Wednesday named, no hours over of its own', () => {
    const impact = impactOf(
      new OverbookingConfirmationRequired({
        overbookedDays: [{ date: WED, capacity: h(8), allocated: h(16), over: h(8) }],
        overbookedWeeks: [
          {
            weekStart: MON,
            capacity: h(40),
            allocated: h(40),
            over: h(0),
            overbookedDays: [WED],
            change: h(16),
          },
        ],
        workOnLeaveDays: [],
      }),
    );
    expect(impact.overbookedDays).toEqual([
      { date: WED, capacityMinutes: 480, allocatedMinutes: 960, overMinutes: 480 },
    ]);
    expect(impact.overbookedWeeks).toEqual([
      {
        weekStart: MON,
        capacityMinutes: 2400,
        allocatedMinutes: 2400,
        overMinutes: 0,
        overbookedDays: [WED],
        existingMinutes: 1440,
        changeMinutes: 960,
      },
    ]);
  });
});

const cell = (overrides: Partial<BoardCell>): BoardCell => ({
  weekStart: MON,
  from: MON,
  to: '2026-12-06',
  capacity: Option.some(h(40)),
  allocated: h(40),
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
