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
    const week = { employeeName: 'Olena Kovalenko', weekStart: '2026-12-21', overMinutes: 480 };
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
});
