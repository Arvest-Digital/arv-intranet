import type { AllocationBar } from '@arv/contracts/scheduling';
import { describe, expect, it } from 'vitest';
import { flatAllocations } from './person-rows';

// A bar as the allocation shape the details, the form and the 1-week detail cell take (T12).

const ATLAS = {
  id: '01933b8e-0000-7000-8000-000000000501',
  name: 'Atlas CRM',
  type: 'client' as const,
};
const changed = {
  version: 1,
  lastChangedBy: { id: '01933b8e-0000-7000-8000-000000000201', name: 'Test User' },
  lastChangedAt: new Date('2026-11-10T09:00:00Z'),
};
const piece = (date: string, startMinute: number, endMinute: number) => ({
  date,
  startMinute,
  endMinute,
  needsAttention: null,
});
// Thu 10:00 + 20 h: Thu 10–17, Fri 9–17, Mon 9–14.
const bar: AllocationBar = {
  id: '01933b8e-0000-7000-8000-000000000601',
  project: ATLAS,
  title: 'Checkout',
  startsAt: { date: '2026-11-19', minute: 600 },
  endsAt: { date: '2026-11-23', minute: 840 },
  estimateMinutes: 1200,
  pieces: [
    piece('2026-11-19', 600, 1020),
    piece('2026-11-20', 540, 1020),
    piece('2026-11-23', 540, 840),
  ],
  minutesPerWeek: [],
  needsAttention: false,
  ...changed,
};

describe('person rows as allocations', () => {
  it('turns pieces into segments, joining back-to-back days at the same time', () => {
    const twoDays = {
      ...bar,
      pieces: [piece('2026-11-19', 540, 780), piece('2026-11-20', 540, 780)],
    };
    const [joined] = flatAllocations({
      projects: [{ project: ATLAS, allocations: [twoDays] }],
      leave: [],
    });
    expect(joined?.segments).toEqual([
      { startsOn: '2026-11-19', endsOn: '2026-11-20', startsAtMinute: 540, endsAtMinute: 780 },
    ]);
    const [split] = flatAllocations({
      projects: [{ project: ATLAS, allocations: [bar] }],
      leave: [],
    });
    expect(split?.segments.map((s) => [s.startsOn, s.endsOn])).toEqual([
      ['2026-11-19', '2026-11-19'],
      ['2026-11-20', '2026-11-20'],
      ['2026-11-23', '2026-11-23'],
    ]);
  });
});
