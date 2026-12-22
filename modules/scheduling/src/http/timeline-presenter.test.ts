import { TimelineByPerson } from '@arv/contracts/scheduling';
import { EmployeeId, ProjectId, UserId } from '@arv/kernel';
import { Option, Schema } from 'effect';
import { describe, expect, it } from 'vitest';
import type { AllocationBar } from '../application/board';
import type { Refs } from '../application/refs';
import type { TimelineRow } from '../application/timeline';
import { AllocationId } from '../domain/allocation';
import { minutesToTicks } from '../domain/ticks';
import { presentTimeline } from './day-view-presenter';

// The timeline DTO (`getTimeline`, schedule-effort-allocations AC-14): the day's figure as a day
// cell, working hours and free time as the summary, then project rows with their bars (exact
// minutes, title, per-piece marks) and the leave row.

type ProjectInfo = AllocationBar['project'];

const TUE = '2026-12-01';
const ONE: ProjectInfo = {
  id: ProjectId.make('01933b8e-0000-7000-8000-000000000501'),
  name: 'Test Project 1',
  type: 'client',
  closeDate: null,
};
const FIRST = AllocationId.make('01933b8e-0000-7000-8000-000000000601');
const LEAVE = AllocationId.make('01933b8e-0000-7000-8000-000000000605');
const BY = UserId.make('01933b8e-0000-7000-8000-000000000102');
const AT = new Date('2026-11-28T09:00:00.000Z');
const refs = {
  team: () => null,
  user: (id: UserId) => ({ id, name: null }),
} as unknown as Refs;

const row: TimelineRow = {
  employeeId: EmployeeId.make('01933b8e-0000-7000-8000-000000000301'),
  fullName: 'Test User 1',
  teamId: null,
  employmentEnd: null,
  incomplete: false,
  day: {
    date: TUE,
    capacity: Option.some(minutesToTicks(384)),
    allocated: minutesToTicks(240),
    reserve: minutesToTicks(60),
    away: false,
    needsAttention: false,
    state: 'partly-booked',
    overbooked: false,
    timeOverlap: false,
    workingHours: { startMinute: 540, endMinute: 924 },
  },
  workingHours: { startMinute: 540, endMinute: 924 },
  freeTime: [{ startMinute: 780, endMinute: 924 }],
  dayWork: [{ startMinute: 540, endMinute: 780, project: ONE }],
  projects: [
    {
      project: ONE,
      allocations: [
        {
          id: FIRST,
          project: ONE,
          title: 'Checkout redesign',
          startsAt: { date: '2026-11-30', minute: 600 },
          endsAt: { date: TUE, minute: 780 },
          estimateMinutes: 832.5,
          byClock: false,
          pieces: [{ date: TUE, startMinute: 540, endMinute: 780, needsAttention: true }],
          allocatedPerWeek: [{ weekStart: '2026-11-30', allocated: minutesToTicks(240) }],
          needsAttention: true,
          version: 3,
          lastChangedBy: BY,
          lastChangedAt: AT,
        },
      ],
    },
  ],
  leave: [
    {
      id: LEAVE,
      project: null,
      startsOn: '2026-12-02',
      endsOn: '2026-12-04',
      allocatedPerWeek: [],
      needsAttention: null,
      version: 1,
      lastChangedBy: BY,
      lastChangedAt: AT,
    },
  ],
};

describe('presentTimeline', () => {
  it('sends the summary, then project rows with exact bars and the leave row', () => {
    const dto = Schema.decodeUnknownSync(TimelineByPerson)(
      presentTimeline({ value: { date: TUE, rows: [row] }, refs }),
    );
    const projectRef = { id: ONE.id, name: ONE.name, type: 'client' };
    expect(dto.rows[0]).toEqual({
      employee: { id: row.employeeId, fullName: 'Test User 1', team: null },
      employmentEnd: null,
      incomplete: false,
      day: {
        date: TUE,
        state: 'partly-booked',
        allocatedMinutes: 240,
        capacityMinutes: 384,
        away: false,
        timeOverlap: false,
        workingHours: { startMinute: 540, endMinute: 924 },
      },
      workingHours: { startMinute: 540, endMinute: 924 },
      freeTime: [{ startMinute: 780, endMinute: 924 }],
      dayWork: [{ startMinute: 540, endMinute: 780, project: projectRef }],
      projects: [
        {
          project: projectRef,
          allocations: [
            {
              id: FIRST,
              project: projectRef,
              title: 'Checkout redesign',
              startsAt: { date: '2026-11-30', minute: 600 },
              endsAt: { date: TUE, minute: 780 },
              estimateMinutes: 832.5,
              byClock: false,
              pieces: [{ date: TUE, startMinute: 540, endMinute: 780, needsAttention: true }],
              minutesPerWeek: [{ weekStart: '2026-11-30', minutes: 240 }],
              needsAttention: true,
              version: 3,
              lastChangedBy: { id: BY, name: 'Former user' },
              lastChangedAt: AT,
            },
          ],
        },
      ],
      leave: [
        {
          id: LEAVE,
          project: null,
          startsOn: '2026-12-02',
          endsOn: '2026-12-04',
          minutesPerWeek: [],
          needsAttention: null,
          version: 1,
          lastChangedBy: { id: BY, name: 'Former user' },
          lastChangedAt: AT,
        },
      ],
    });
  });
});
