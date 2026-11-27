import { Timeline as TimelineDto } from '@arv/contracts/scheduling';
import { EmployeeId, ProjectId } from '@arv/kernel';
import { Option, Schema } from 'effect';
import { describe, expect, it } from 'vitest';
import type { Refs } from '../application/refs';
import type { TimelineOverlapSide, TimelineRow } from '../application/timeline';
import { AllocationId } from '../domain/allocation';
import { minutesToTicks } from '../domain/ticks';
import { presentTimeline } from './day-view-presenter';

// The timeline DTO (schedule-daily-view S3, `getTimeline`): exact minutes out of ticks, the day's
// figure as a day cell with its overlap mark, overlaps naming both projects.

type ProjectInfo = TimelineOverlapSide['project'];

const TUE = '2026-12-01';
const ONE: ProjectInfo = {
  id: ProjectId.make('01933b8e-0000-7000-8000-000000000501'),
  name: 'Test Project 1',
  type: 'client',
  closeDate: null,
};
const TWO: ProjectInfo = { ...ONE, id: ProjectId.make('01933b8e-0000-7000-8000-000000000503') };
const FIRST = AllocationId.make('01933b8e-0000-7000-8000-000000000601');
const SECOND = AllocationId.make('01933b8e-0000-7000-8000-000000000603');
const refs = { team: () => null } as unknown as Refs;

const row: TimelineRow = {
  employeeId: EmployeeId.make('01933b8e-0000-7000-8000-000000000301'),
  fullName: 'Test User 1',
  teamId: null,
  employmentEnd: null,
  incomplete: false,
  day: {
    date: TUE,
    capacity: Option.some(minutesToTicks(384)),
    allocated: minutesToTicks(300),
    away: false,
    needsAttention: false,
    state: 'partly-booked',
    overbooked: false,
    timeOverlap: true,
  },
  workingHours: { startMinute: 540, endMinute: 924 },
  blocks: [
    {
      allocationId: FIRST,
      project: ONE,
      away: false,
      span: { startMinute: 540, endMinute: 780 },
      allocated: minutesToTicks(240),
      outsideWorkingHours: false,
    },
    {
      allocationId: SECOND,
      project: TWO,
      away: false,
      span: { startMinute: 720, endMinute: 780 },
      allocated: minutesToTicks(60),
      outsideWorkingHours: false,
    },
  ],
  freeTime: [{ startMinute: 780, endMinute: 924 }],
  overlaps: [
    {
      date: TUE,
      startMinute: 720,
      endMinute: 780,
      allocations: [
        { allocationId: FIRST, project: ONE },
        { allocationId: SECOND, project: TWO },
      ],
    },
  ],
};

describe('presentTimeline', () => {
  it('sends exact minutes, the day cell with its overlap mark and both projects of an overlap', () => {
    const dto = Schema.decodeUnknownSync(TimelineDto)(
      presentTimeline({ value: { date: TUE, rows: [row] }, refs }),
    );
    expect(dto.rows[0]).toEqual({
      employee: { id: row.employeeId, fullName: 'Test User 1', team: null },
      employmentEnd: null,
      incomplete: false,
      day: {
        date: TUE,
        state: 'partly-booked',
        allocatedMinutes: 300,
        capacityMinutes: 384,
        away: false,
        timeOverlap: true,
      },
      workingHours: { startMinute: 540, endMinute: 924 },
      blocks: [
        {
          allocationId: FIRST,
          project: { id: ONE.id, name: ONE.name, type: 'client' },
          away: false,
          span: { startMinute: 540, endMinute: 780 },
          minutes: 240,
          outsideWorkingHours: false,
        },
        {
          allocationId: SECOND,
          project: { id: TWO.id, name: TWO.name, type: 'client' },
          away: false,
          span: { startMinute: 720, endMinute: 780 },
          minutes: 60,
          outsideWorkingHours: false,
        },
      ],
      freeTime: [{ startMinute: 780, endMinute: 924 }],
      overlaps: [
        {
          date: TUE,
          startMinute: 720,
          endMinute: 780,
          allocations: [
            { allocationId: FIRST, project: { id: ONE.id, name: ONE.name, type: 'client' } },
            { allocationId: SECOND, project: { id: TWO.id, name: TWO.name, type: 'client' } },
          ],
        },
      ],
    });
  });
});
