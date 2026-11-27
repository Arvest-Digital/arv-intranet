import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CapacityImpactTable } from './capacity-impact-table';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('CapacityImpactTable', () => {
  it('keeps two employees with the same name apart in the same week', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const week = {
      employeeName: 'Olena Kovalenko',
      weekStart: '2026-12-21',
      allocatedMinutes: 2400,
      capacityMinutes: 1920,
      overMinutes: 480,
      overbookedDays: [],
      daysOver: [],
      daysLost: [],
    };
    render(
      <CapacityImpactTable
        weeks={[
          { ...week, employeeId: 'e1' },
          { ...week, employeeId: 'e2' },
        ]}
      />,
    );
    expect(screen.getAllByRole('row')).toHaveLength(3);
    expect(error.mock.calls.flat().join(' ')).not.toMatch(/same key/);
  });

  it('shows allocated of capacity and a note per day (design V3 EmployeeImpactDay)', () => {
    render(
      <CapacityImpactTable
        weeks={[
          {
            employeeId: 'e1',
            employeeName: 'Olena Kovalenko',
            weekStart: '2026-11-23',
            allocatedMinutes: 1920,
            capacityMinutes: 1920,
            overMinutes: 0,
            overbookedDays: ['2026-11-25'],
            daysOver: [
              { date: '2026-11-25', capacityMinutes: 480, allocatedMinutes: 960, overMinutes: 480 },
            ],
            daysLost: [{ date: '2026-11-27', reason: 'not_a_working_day', bookedMinutes: 480 }],
          },
        ]}
      />,
    );
    expect(screen.getByRole('columnheader', { name: 'Allocated / capacity' })).toBeTruthy();
    const row = screen.getAllByRole('row')[1];
    expect(row?.textContent).toBe(
      'Olena KovalenkoW48 · 23 Nov32/32—Wed 25 Nov (+8h)Fri 27 Nov — no longer a working day, 8h booked',
    );
  });
});
