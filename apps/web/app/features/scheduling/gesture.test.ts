import type { GestureStepOutcome, GestureStepTable } from '@arv/contracts/scheduling';
import { describe, expect, it } from 'vitest';
import { ALLOCATION_MESSAGE, type MoveValues } from './allocation';
import {
  dayColumnsScale,
  dropFields,
  type Gesture,
  type GestureState,
  gestureReducer,
  IDLE,
  type Instant,
  previewOf,
  resolveAim,
  savedText,
  spanName,
} from './gesture';
import { ATLAS, COBALT } from './test-data';

// schedule-effort-allocations T15: the shared gesture layer's model (ADR-0003). Dates: Mon 16 Nov
// 2026 starts the window; Atlas runs Mon 16 Nov 09:00 – Tue 17 Nov 17:00, 16 h.

const at = (date: string, minute: number): Instant => ({ date, minute });
const NO_OVERFLOW = { pastEmploymentEnd: false, pastProjectClose: false };

const position = (
  steps: number,
  start: Instant,
  end: Instant,
  extra: Partial<GestureStepOutcome> = {},
): GestureStepOutcome => ({
  steps,
  startsAt: start as never,
  endsAt: end as never,
  estimateMinutes: 960,
  shifted: [],
  touchesPast: false,
  overflow: NO_OVERFLOW,
  refusal: null,
  ...extra,
});

const cobaltMove = (from: [Instant, Instant], to: [Instant, Instant]) => ({
  allocationId: 'a-cobalt',
  kind: 'shifted' as const,
  project: COBALT,
  title: null,
  before: { startsAt: from[0], endsAt: from[1] } as never,
  after: { startsAt: to[0], endsAt: to[1] } as never,
  touchesPast: false,
  overflow: NO_OVERFLOW,
});

/** `week` scale: one working day per step; Fri 20 is +4, Mon 23 is +5 (the weekend skipped). */
const weekTable = (): GestureStepTable => ({
  allocationId: 'a-atlas',
  version: 3,
  kind: 'move',
  scale: 'week',
  from: '2026-11-16' as never,
  to: '2026-11-29' as never,
  positions: [
    position(1, at('2026-11-17', 540), at('2026-11-18', 1020), {
      shifted: [
        cobaltMove(
          [at('2026-11-18', 540), at('2026-11-18', 1020)],
          [at('2026-11-19', 540), at('2026-11-19', 1020)],
        ),
      ],
    }),
    position(2, at('2026-11-18', 540), at('2026-11-19', 1020)),
    position(4, at('2026-11-20', 540), at('2026-11-23', 1020)),
    position(5, at('2026-11-23', 540), at('2026-11-24', 1020), { touchesPast: true }),
  ],
});

const gesture = (extra: Partial<Gesture> = {}): Gesture => ({
  allocationId: 'a-atlas',
  version: 2,
  kind: 'move',
  leave: false,
  origin: { startsAt: at('2026-11-16', 540), endsAt: at('2026-11-17', 1020) },
  estimateMinutes: 960,
  grab: at('2026-11-16', 720),
  scale: 'week',
  projectName: ATLAS.name,
  personName: 'Olena Kovalenko',
  ...extra,
});

describe('resolveAim', () => {
  it('moves by the calendar days between the grabbed day and the pointer on a day step', () => {
    const table = weekTable();
    // Grabbed Monday noon, pointer Wednesday early morning: two days later.
    expect(resolveAim(table, gesture(), { by: 'point', at: at('2026-11-18', 60) })?.steps).toBe(2);
    // Back on Monday: the starting position.
    expect(resolveAim(table, gesture(), { by: 'point', at: at('2026-11-16', 1300) })).toBeNull();
  });

  it('lands a weekend on the closer working day', () => {
    const table = weekTable();
    expect(resolveAim(table, gesture(), { by: 'point', at: at('2026-11-21', 0) })?.steps).toBe(4);
    expect(resolveAim(table, gesture(), { by: 'point', at: at('2026-11-22', 0) })?.steps).toBe(5);
  });

  it('follows the pointer with the end on an end gesture', () => {
    const table: GestureStepTable = {
      ...weekTable(),
      kind: 'end',
      positions: [
        position(1, at('2026-11-16', 540), at('2026-11-18', 1020), { estimateMinutes: 1440 }),
        position(-1, at('2026-11-16', 540), at('2026-11-16', 1020), { estimateMinutes: 480 }),
      ],
    };
    const end = gesture({ kind: 'end', grab: null });
    expect(resolveAim(table, end, { by: 'point', at: at('2026-11-18', 300) })?.steps).toBe(1);
    expect(resolveAim(table, end, { by: 'point', at: at('2026-11-16', 1200) })?.steps).toBe(-1);
    expect(resolveAim(table, end, { by: 'point', at: at('2026-11-17', 100) })).toBeNull();
  });

  it('counts minutes on the hour and 15-minute steps', () => {
    const table: GestureStepTable = {
      ...weekTable(),
      scale: 'quarter',
      positions: [
        position(1, at('2026-11-16', 555), at('2026-11-17', 1035)),
        position(2, at('2026-11-16', 570), at('2026-11-17', 1050)),
        position(4, at('2026-11-16', 600), at('2026-11-17', 1080)),
      ],
    };
    const g = gesture({ scale: 'quarter', grab: at('2026-11-16', 600) });
    // 28 minutes right of the grab: the 30-minute position is the nearest.
    expect(resolveAim(table, g, { by: 'point', at: at('2026-11-16', 628) })?.steps).toBe(2);
    expect(resolveAim(table, g, { by: 'point', at: at('2026-11-16', 700) })?.steps).toBe(4);
  });

  it('aims by steps at that position, or the last one reachable that way', () => {
    const table = weekTable();
    expect(resolveAim(table, gesture(), { by: 'steps', steps: 2 })?.steps).toBe(2);
    expect(resolveAim(table, gesture(), { by: 'steps', steps: 3 })?.steps).toBe(2);
    expect(resolveAim(table, gesture(), { by: 'steps', steps: 9 })?.steps).toBe(5);
    expect(resolveAim(table, gesture(), { by: 'steps', steps: -1 })).toBeNull();
    expect(resolveAim(table, gesture(), { by: 'steps', steps: 0 })).toBeNull();
  });
});

describe('gestureReducer', () => {
  const start = (state: GestureState = IDLE) =>
    gestureReducer(state, {
      type: 'start',
      gesture: gesture(),
      aim: { by: 'point', at: at('2026-11-16', 720) },
    });

  it('runs idle → loading → stepping → saving → idle', () => {
    let state = start();
    expect(state.phase).toBe('loading');
    state = gestureReducer(state, { type: 'aim', aim: { by: 'steps', steps: 1 } });
    state = gestureReducer(state, { type: 'loaded', table: weekTable() });
    expect(state).toMatchObject({ phase: 'stepping', outcome: { steps: 1 } });
    state = gestureReducer(state, { type: 'aim', aim: { by: 'steps', steps: 2 } });
    state = gestureReducer(state, { type: 'drop' });
    expect(state).toMatchObject({ phase: 'saving', confirm: false, outcome: { steps: 2 } });
    state = gestureReducer(state, {
      type: 'settled',
      notice: { tone: 'done', text: 'Saved' },
    });
    expect(state).toEqual({ phase: 'idle', notice: { tone: 'done', text: 'Saved' } });
  });

  it('keeps a release while the table loads and drops when it arrives (AC-11)', () => {
    let state = start();
    state = gestureReducer(state, { type: 'aim', aim: { by: 'point', at: at('2026-11-18', 0) } });
    state = gestureReducer(state, { type: 'drop' });
    expect(state).toMatchObject({ phase: 'loading', dropped: true });
    state = gestureReducer(state, { type: 'loaded', table: weekTable() });
    expect(state).toMatchObject({ phase: 'saving', outcome: { steps: 2 } });
  });

  it('ignores a table for another allocation or kind', () => {
    const state = start();
    expect(gestureReducer(state, { type: 'loaded', table: { ...weekTable(), kind: 'end' } })).toBe(
      state,
    );
  });

  it('puts the bar back with the reason on a refused position', () => {
    const table: GestureStepTable = {
      ...weekTable(),
      positions: [
        position(1, at('2026-11-17', 540), at('2026-11-18', 1020), {
          refusal: { code: 'scheduling.project_closed', rules: [], lastBookableDate: null },
        }),
      ],
    };
    let state = gestureReducer(start(), { type: 'loaded', table });
    state = gestureReducer(state, { type: 'aim', aim: { by: 'steps', steps: 1 } });
    expect(gestureReducer(state, { type: 'drop' })).toEqual({
      phase: 'idle',
      notice: { tone: 'refused', text: ALLOCATION_MESSAGE.closed(ATLAS.name) },
    });
  });

  it('confirms a past drop, keeping what it lists until the answer (AC-06)', () => {
    const affected: ReadonlyArray<MoveValues> = [];
    let state = gestureReducer(start(), { type: 'loaded', table: weekTable() });
    state = gestureReducer(state, { type: 'aim', aim: { by: 'steps', steps: 5 } });
    state = gestureReducer(state, { type: 'drop' });
    state = gestureReducer(state, { type: 'confirm-past', affected });
    expect(state).toMatchObject({ phase: 'confirming', affected });
    const confirmed = gestureReducer(state, { type: 'confirm' });
    expect(confirmed).toMatchObject({ phase: 'saving', confirm: true, attempt: 2, affected });
    // A second past answer to the confirmed send is not asked again.
    expect(gestureReducer(confirmed, { type: 'confirm-past', affected })).toBe(confirmed);
    // Cancelling the confirmation changes nothing.
    expect(gestureReducer(state, { type: 'cancel' })).toEqual(IDLE);
  });

  it('cancels with a notice when one is given, and never cancels a save', () => {
    const notice = { tone: 'refused' as const, text: 'Put back' };
    expect(gestureReducer(start(), { type: 'cancel', notice })).toEqual({ phase: 'idle', notice });
    let saving = gestureReducer(start(), { type: 'loaded', table: weekTable() });
    saving = gestureReducer(saving, { type: 'aim', aim: { by: 'steps', steps: 1 } });
    saving = gestureReducer(saving, { type: 'drop' });
    expect(gestureReducer(saving, { type: 'cancel' })).toBe(saving);
  });
});

describe('dropFields', () => {
  const outcome = position(2, at('2026-11-18', 600), at('2026-11-19', 1080), {
    estimateMinutes: 1200,
  });

  it('sends a work move as the new start and time with the version the bar showed (AC-09, AC-17)', () => {
    expect(dropFields(gesture(), outcome)).toEqual({
      intent: 'gesture',
      kind: 'move',
      allocationId: 'a-atlas',
      version: '2',
      projectName: ATLAS.name,
      startsOn: '2026-11-18',
      startsAtMinute: '600',
    });
  });

  it('sends a work end as the new estimate (AC-10)', () => {
    expect(dropFields(gesture({ kind: 'end' }), outcome)).toMatchObject({
      kind: 'end',
      estimateMinutes: '1200',
    });
    expect(dropFields(gesture({ kind: 'end' }), outcome)).not.toHaveProperty('startsOn');
  });

  it('sends leave as whole days: both on a move, the last on an end (D-11)', () => {
    const leave = gesture({ leave: true, estimateMinutes: null });
    expect(dropFields(leave, outcome)).toMatchObject({
      leave: 'true',
      startsOn: '2026-11-18',
      endsOn: '2026-11-19',
    });
    expect(dropFields({ ...leave, kind: 'end' }, outcome)).toMatchObject({
      leave: 'true',
      endsOn: '2026-11-19',
    });
    expect(dropFields({ ...leave, kind: 'end' }, outcome)).not.toHaveProperty('startsOn');
  });
});

describe('previewOf', () => {
  it('names the new days, the estimate and every allocation that moves (D-16)', () => {
    const preview = previewOf(gesture(), weekTable().positions[0]!);
    expect(preview.dates).toBe('Tue 17 Nov – Wed 18 Nov');
    expect(preview.estimate).toBe('Estimate 16h');
    expect(preview.shifted).toEqual([{ key: 'a-cobalt', name: COBALT.name, to: 'Thu 19 Nov' }]);
    expect(preview.announcement).toBe(
      'Tue 17 Nov – Wed 18 Nov. Estimate 16h. 1 other allocation moves.',
    );
  });

  it('shows times on finer steps and the estimate change of an end (AC-10)', () => {
    const end = gesture({ kind: 'end', scale: 'day', grab: null });
    const preview = previewOf(
      end,
      position(3, at('2026-11-16', 540), at('2026-11-18', 660), { estimateMinutes: 1140 }),
    );
    expect(preview.dates).toBe('Mon 16 Nov 09:00 – Wed 18 Nov 11:00');
    expect(preview.estimate).toBe('Estimate 16h → 19h');
  });

  it('warns of a past change, an overflow, and states a refusal instead', () => {
    const past = previewOf(gesture(), weekTable().positions[3]!);
    expect(past.touchesPast).toBe(true);
    expect(past.announcement).toContain('you will be asked to confirm');
    const over = previewOf(
      gesture(),
      position(1, at('2026-11-17', 540), at('2026-11-18', 1020), {
        overflow: { pastEmploymentEnd: true, pastProjectClose: true },
      }),
    );
    expect(over.overflow).toBe(
      'Runs past the employment end and the project close date: it will be saved and marked needs attention.',
    );
    const refused = previewOf(
      gesture(),
      position(1, at('2026-11-17', 540), at('2026-11-18', 1020), {
        refusal: {
          code: 'scheduling.outside_employment_period',
          rules: ['outside_employment_period'],
          lastBookableDate: '2026-11-17' as never,
        },
      }),
    );
    expect(refused.refusal).toContain('outside the employment period');
    expect(refused.announcement).not.toContain('Estimate');
  });

  it('says nothing changes at the starting position', () => {
    expect(previewOf(gesture(), null)).toMatchObject({
      unchanged: true,
      dates: 'Mon 16 Nov – Tue 17 Nov',
    });
  });

  it('names leave by its days, with no estimate', () => {
    const leave = gesture({
      leave: true,
      estimateMinutes: null,
      scale: 'quarter',
      origin: { startsAt: at('2026-11-16', 0), endsAt: at('2026-11-17', 1440) },
    });
    expect(previewOf(leave, null)).toMatchObject({
      dates: 'Mon 16 Nov – Tue 17 Nov',
      estimate: null,
    });
    expect(savedText(leave, position(1, at('2026-11-17', 0), at('2026-11-18', 1440)))).toBe(
      `${ATLAS.name} for Olena Kovalenko now runs Tue 17 Nov – Wed 18 Nov.`,
    );
  });
});

describe('spanName', () => {
  it('reads a span ending at midnight on the day it started', () => {
    const span = { startsAt: at('2026-11-16', 540), endsAt: at('2026-11-16', 1020) };
    expect(spanName(span, 'week', false)).toBe('Mon 16 Nov');
    expect(spanName(span, 'quarter', false)).toBe('Mon 16 Nov 09:00 – Mon 16 Nov 17:00');
  });
});

describe('dayColumnsScale', () => {
  const days = ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19'];
  const scale = dayColumnsScale({
    scale: 'week',
    days,
    weeks: 1,
    columns: () => ({ left: 100, width: 80 }),
  });

  it('maps a pointer to the day under it and its minute, past the left edge to days before', () => {
    expect(scale.at(100)).toEqual(at('2026-11-16', 0));
    expect(scale.at(220)).toEqual(at('2026-11-17', 720));
    // Left of the window it counts on (open questions housekeeping, 2026-12-03): 90 px before
    // Monday is 7/8 into the Saturday before.
    expect(scale.at(10)).toEqual(at('2026-11-14', 1260));
    // Kept inside the window on the right.
    expect(scale.at(10_000)?.date).toBe('2026-11-19');
  });

  it('draws a span over the whole days it covers, clipped to the window', () => {
    expect(
      scale.extent({ startsAt: at('2026-11-17', 540), endsAt: at('2026-11-18', 780) }),
    ).toEqual({ left: 180, right: 340 });
    expect(
      scale.extent({ startsAt: at('2026-11-10', 540), endsAt: at('2026-11-30', 780) }),
    ).toEqual({ left: 100, right: 420 });
    // Leave ends at midnight after its last day.
    expect(scale.extent({ startsAt: at('2026-11-16', 0), endsAt: at('2026-11-17', 1440) })).toEqual(
      { left: 100, right: 260 },
    );
  });

  it('knows nothing before layout', () => {
    const none = dayColumnsScale({ scale: 'week', days, weeks: 1, columns: () => null });
    expect(none.at(200)).toBeNull();
    expect(none.extent({ startsAt: at('2026-11-16', 0), endsAt: at('2026-11-16', 60) })).toBeNull();
  });
});
