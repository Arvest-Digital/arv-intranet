import type { GestureOutcome, GestureOutcomeTable } from '@arv/contracts/scheduling';
import { describe, expect, it } from 'vitest';
import { ALLOCATION_MESSAGE } from './allocation';
import {
  type Gesture,
  type GestureState,
  gestureReducer,
  IDLE,
  previewOf,
  refusalText,
  resolveAim,
} from './gesture';

// schedule-daily-view T31: the gesture state machine pointer input drives (and T32's keys will):
// a step is a lookup in the outcome table fetched once at gesture start (ADR-0004, ADR-0006).

const ID = '01933b8e-0000-7000-8000-000000000601';
const H = 60;

/** Mon 30 Nov – Wed 2 Dec 2026, 4h a day; the resource works Mon–Fri. */
const ORIGIN = { startsOn: '2026-11-30', endsOn: '2026-12-02' };

const position = (
  steps: number,
  startsOn: string,
  endsOn: string,
  extra: Partial<GestureOutcome> = {},
): GestureOutcome => ({
  steps,
  startsOn: startsOn as never,
  endsOn: endsOn as never,
  weeks: [
    {
      weekStart: '2026-11-30' as never,
      state: 'partly-booked',
      allocatedMinutes: 12 * H,
      capacityMinutes: 40 * H,
      leaveDays: 0,
    },
  ],
  minutesPerWeek: [{ weekStart: '2026-11-30' as never, minutes: 12 * H }],
  impact: { overbookedDays: [], overbookedWeeks: [], workOnLeaveDays: [], timeOverlaps: [] },
  refusal: null,
  ...extra,
});

const moveTable = (): GestureOutcomeTable => ({
  allocationId: ID,
  version: 3,
  kind: 'move',
  from: '2026-11-30' as never,
  to: '2026-12-13' as never,
  positions: [
    position(1, '2026-12-01', '2026-12-03'),
    // Two working days later: Wed 2 – Fri 4 Dec (AC-13).
    position(2, '2026-12-02', '2026-12-04', {
      weeks: [
        {
          weekStart: '2026-11-30' as never,
          state: 'overbooked',
          allocatedMinutes: 44 * H,
          capacityMinutes: 40 * H,
          leaveDays: 0,
          overbookedDays: ['2026-12-04' as never],
        },
      ],
      impact: {
        overbookedDays: [
          {
            date: '2026-12-04' as never,
            capacityMinutes: 8 * H,
            allocatedMinutes: 12 * H,
            overMinutes: 4 * H,
          },
        ],
        overbookedWeeks: [],
        workOnLeaveDays: [],
        timeOverlaps: [],
      },
    }),
    // Three steps skip the weekend: Thu 3 – Mon 7 Dec.
    position(3, '2026-12-03', '2026-12-07'),
  ],
});

const gesture = (extra: Partial<Gesture> = {}): Gesture => ({
  allocationId: ID,
  version: 4,
  kind: 'move',
  origin: ORIGIN,
  grab: '2026-11-30',
  projectName: 'Atlas CRM',
  projectId: null,
  personName: 'Olena Kovalenko',
  time: '09:00–13:00 (4h/day)',
  ...extra,
});

const stepping = (aim: string): GestureState => {
  const loading = gestureReducer(IDLE, {
    type: 'start',
    gesture: gesture(),
    aim: { by: 'date', date: '2026-11-30' },
  });
  const loaded = gestureReducer(loading, { type: 'loaded', table: moveTable() });
  return gestureReducer(loaded, { type: 'aim', aim: { by: 'date', date: aim } });
};

describe('resolveAim: input to a position of the table', () => {
  it('moves by the calendar days the pointer travelled, landing on the nearest position', () => {
    // Grabbed on Mon, pointer two columns right: Wed 2 – Fri 4 Dec.
    expect(resolveAim(moveTable(), gesture(), { by: 'date', date: '2026-12-02' })?.steps).toBe(2);
    // Over the weekend the nearest position is kept: Sat 5 → start Thu 3 (+3 steps).
    expect(resolveAim(moveTable(), gesture(), { by: 'date', date: '2026-12-05' })?.steps).toBe(3);
    // Back on the grabbed day: the current position, which is not in the table.
    expect(resolveAim(moveTable(), gesture(), { by: 'date', date: '2026-11-30' })).toBeNull();
  });

  it('follows the dragged edge to the day under the pointer', () => {
    const table: GestureOutcomeTable = {
      ...moveTable(),
      kind: 'end-edge',
      positions: [
        position(-1, '2026-11-30', '2026-12-01'),
        position(1, '2026-11-30', '2026-12-03'),
        position(2, '2026-11-30', '2026-12-04'),
      ],
    };
    const edge = gesture({ kind: 'end-edge', grab: null });
    expect(resolveAim(table, edge, { by: 'date', date: '2026-12-04' })?.endsOn).toBe('2026-12-04');
    expect(resolveAim(table, edge, { by: 'date', date: '2026-12-01' })?.steps).toBe(-1);
    expect(resolveAim(table, edge, { by: 'date', date: '2026-12-02' })).toBeNull();
  });

  it('steps by working days and stops at the last reachable position (keyboard, T32)', () => {
    expect(resolveAim(moveTable(), gesture(), { by: 'steps', steps: 2 })?.startsOn).toBe(
      '2026-12-02',
    );
    expect(resolveAim(moveTable(), gesture(), { by: 'steps', steps: 9 })?.steps).toBe(3);
    expect(resolveAim(moveTable(), gesture(), { by: 'steps', steps: 0 })).toBeNull();
  });
});

describe('gestureReducer', () => {
  it('waits for the table, keeping the latest aim, then looks it up (ADR-0004)', () => {
    let state = gestureReducer(IDLE, {
      type: 'start',
      gesture: gesture(),
      aim: { by: 'date', date: '2026-11-30' },
    });
    expect(state.phase).toBe('loading');
    state = gestureReducer(state, { type: 'aim', aim: { by: 'date', date: '2026-12-02' } });
    state = gestureReducer(state, { type: 'loaded', table: moveTable() });
    expect(state).toMatchObject({ phase: 'stepping', outcome: { steps: 2 } });
  });

  it('ignores a second start while a gesture runs (one gesture at a time)', () => {
    const state = stepping('2026-12-02');
    expect(
      gestureReducer(state, {
        type: 'start',
        gesture: gesture({ allocationId: 'other' }),
        aim: { by: 'date', date: '2026-11-30' },
      }),
    ).toBe(state);
  });

  it('ignores a table for another gesture', () => {
    const loading = gestureReducer(IDLE, {
      type: 'start',
      gesture: gesture(),
      aim: { by: 'date', date: '2026-11-30' },
    });
    expect(
      gestureReducer(loading, { type: 'loaded', table: { ...moveTable(), kind: 'end-edge' } }),
    ).toBe(loading);
  });

  it('drops into a save at the table’s version', () => {
    const state = gestureReducer(stepping('2026-12-02'), { type: 'drop' });
    expect(state).toMatchObject({
      phase: 'saving',
      confirm: false,
      outcome: { startsOn: '2026-12-02', endsOn: '2026-12-04' },
      table: { version: 3 },
    });
  });

  it('a drop where it started sends nothing', () => {
    expect(gestureReducer(stepping('2026-11-30'), { type: 'drop' })).toEqual(IDLE);
  });

  it('a drop on a refused position sends nothing and says why (AC-14)', () => {
    const table: GestureOutcomeTable = {
      ...moveTable(),
      positions: moveTable().positions.map((p) => ({
        ...p,
        weeks: [],
        minutesPerWeek: [],
        impact: null,
        refusal: {
          code: 'scheduling.past_not_rewritable',
          rules: ['starts_before_today'],
          lastBookableDate: null,
        },
      })),
    };
    let state = gestureReducer(IDLE, {
      type: 'start',
      gesture: gesture(),
      aim: { by: 'date', date: '2026-12-01' },
    });
    state = gestureReducer(state, { type: 'loaded', table });
    expect(gestureReducer(state, { type: 'drop' })).toEqual({
      phase: 'idle',
      notice: { tone: 'refused', text: ALLOCATION_MESSAGE.rules.starts_before_today },
    });
  });

  it('a drop before the table arrives is saved once it does', () => {
    let state = gestureReducer(IDLE, {
      type: 'start',
      gesture: gesture(),
      aim: { by: 'date', date: '2026-12-02' },
    });
    state = gestureReducer(state, { type: 'drop' });
    expect(state.phase).toBe('loading');
    state = gestureReducer(state, { type: 'loaded', table: moveTable() });
    expect(state).toMatchObject({ phase: 'saving', outcome: { steps: 2 } });
  });

  it('asks to confirm, then saves with confirm or puts it back (AC-15)', () => {
    const saving = gestureReducer(stepping('2026-12-02'), { type: 'drop' });
    const impact = {
      ok: false as const,
      kind: 'confirm' as const,
      days: [],
      weeks: [],
      onLeave: [],
      overlaps: [],
    };
    const confirming = gestureReducer(saving, { type: 'confirm-required', impact });
    expect(confirming).toMatchObject({ phase: 'confirming', impact });
    expect(gestureReducer(confirming, { type: 'confirm' })).toMatchObject({
      phase: 'saving',
      confirm: true,
      outcome: { steps: 2 },
    });
    expect(gestureReducer(confirming, { type: 'cancel' })).toEqual(IDLE);
  });

  it('settles a save with its notice, and cancels from any running phase', () => {
    const saving = gestureReducer(stepping('2026-12-02'), { type: 'drop' });
    const notice = { tone: 'refused' as const, text: 'Changed meanwhile' };
    expect(gestureReducer(saving, { type: 'settled', notice })).toEqual({ phase: 'idle', notice });
    expect(gestureReducer(stepping('2026-12-02'), { type: 'cancel' })).toEqual(IDLE);
    // A save in flight is not cancelled: the server decides.
    expect(gestureReducer(saving, { type: 'cancel' })).toBe(saving);
  });

  it('a failed table read puts it back with the reason (AC-18)', () => {
    const loading = gestureReducer(IDLE, {
      type: 'start',
      gesture: gesture(),
      aim: { by: 'date', date: '2026-11-30' },
    });
    expect(gestureReducer(loading, { type: 'failed', text: ALLOCATION_MESSAGE.forbidden })).toEqual(
      { phase: 'idle', notice: { tone: 'refused', text: ALLOCATION_MESSAGE.forbidden } },
    );
  });
});

describe('previewOf: what a step shows', () => {
  it('shows the dates, each week against capacity and the days made worse (AC-13)', () => {
    const outcome = moveTable().positions[1]!;
    const preview = previewOf(gesture(), outcome);
    expect(preview.dates).toBe('Wed 2 Dec – Fri 4 Dec');
    expect(preview.weeks).toEqual([
      {
        weekStart: '2026-11-30',
        name: 'W49',
        figure: '44/40',
        label: 'Overbooked',
        note: '+4h over',
        own: '12',
      },
    ]);
    expect(preview.worseDays).toEqual(['Fri 4 Dec +4h']);
    expect(preview.refusal).toBeNull();
    expect(preview.announcement).toBe(
      'Wed 2 Dec – Fri 4 Dec. W49: 44 of 40 hours, overbooked. This change makes 1 day worse.',
    );
  });

  it('shows where it is when back at the start', () => {
    expect(previewOf(gesture(), null)).toMatchObject({
      dates: 'Mon 30 Nov – Wed 2 Dec',
      unchanged: true,
      weeks: [],
    });
  });

  it('names the refusal instead of figures (AC-14, AC-16)', () => {
    const outcome = position(1, '2026-12-01', '2026-12-03', {
      weeks: [],
      minutesPerWeek: [],
      impact: null,
      refusal: {
        code: 'scheduling.outside_employment_period',
        rules: ['outside_employment_period'],
        lastBookableDate: '2026-12-02' as never,
      },
    });
    const preview = previewOf(gesture(), outcome);
    expect(preview.refusal).toBe(ALLOCATION_MESSAGE.outsideEmployment('2026-12-02'));
    expect(preview.announcement).toBe(
      `Tue 1 Dec – Thu 3 Dec. ${ALLOCATION_MESSAGE.outsideEmployment('2026-12-02')}`,
    );
  });
});

describe('refusalText', () => {
  it('says a closed project accepts no changes (AC-16)', () => {
    expect(
      refusalText(
        { code: 'scheduling.project_closed', rules: [], lastBookableDate: null },
        'Atlas CRM',
      ),
    ).toBe(ALLOCATION_MESSAGE.closed('Atlas CRM'));
  });
});
