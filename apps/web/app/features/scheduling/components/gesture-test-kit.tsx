import type { GestureStepOutcome, GestureStepTable } from '@arv/contracts/scheduling';
import { fireEvent, render, screen } from '@testing-library/react';
import { createRoutesStub, data } from 'react-router';
import { vi } from 'vitest';
import { PATHS } from '~/shared/paths';
import { ALLOCATION_MESSAGE } from '../allocation';
import { dayColumnsScale, type Instant } from '../gesture';
import { ATLAS, COBALT } from '../test-data';
import { type AllocationEditing, AllocationEditingContext } from './allocation-popover';
import { GestureBar, GestureScope, type GestureTarget } from './gesture-island';

// Test kit for the shared gesture layer (schedule-effort-allocations T15): a stub time scale — 100 px
// per day from x = 0, Mon 16 Nov to Sun 29 Nov — and two bars of one person, no grid. Atlas runs
// Mon 16 09:00 – Tue 17 17:00 (16 h); Cobalt follows it, Wed 18 09:00–17:00 (8 h).

export const TODAY = '2026-11-16';
export const DAY_PX = 100;
export const DAYS = Array.from({ length: 14 }, (_, i) =>
  new Date(Date.UTC(2026, 10, 16 + i)).toISOString().slice(0, 10),
);
export const at = (date: string, minute: number): Instant => ({ date, minute });
const NO_OVERFLOW = { pastEmploymentEnd: false, pastProjectClose: false };

export const stubScale = dayColumnsScale({
  scale: 'week',
  days: DAYS,
  weeks: 2,
  columns: () => ({ left: 0, width: DAY_PX }),
});

/** The same columns at the hour step: the views with hours (planner-tracker D-11). */
export const hourScale = dayColumnsScale({
  scale: 'day',
  days: DAYS,
  weeks: 2,
  columns: () => ({ left: 0, width: DAY_PX }),
});

export const atlas: GestureTarget = {
  allocationId: '01933b8e-0000-7000-8000-000000000701',
  version: 2,
  leave: false,
  origin: { startsAt: at('2026-11-16', 540), endsAt: at('2026-11-17', 1020) },
  estimateMinutes: 960,
  projectName: ATLAS.name,
  personName: 'Olena Kovalenko',
  endInWindow: true,
};

export const cobalt: GestureTarget = {
  ...atlas,
  allocationId: '01933b8e-0000-7000-8000-000000000702',
  origin: { startsAt: at('2026-11-18', 540), endsAt: at('2026-11-18', 1020) },
  estimateMinutes: 480,
  projectName: COBALT.name,
};

/** Cobalt pushed to the day after `date` by Atlas's step (D-05). */
export const cobaltAfter = (date: string) => ({
  allocationId: cobalt.allocationId,
  kind: 'shifted' as const,
  project: COBALT,
  title: null,
  before: { startsAt: at('2026-11-18', 540), endsAt: at('2026-11-18', 1020) } as never,
  after: { startsAt: at(date, 540), endsAt: at(date, 1020) } as never,
  touchesPast: false,
  overflow: NO_OVERFLOW,
});

export const step = (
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

/** Atlas moved by working days; from +2 on it pushes Cobalt (+2: Thu 19, +3: Fri 20). */
export const moveTable = (extra: Partial<GestureStepTable> = {}): GestureStepTable => ({
  allocationId: atlas.allocationId,
  version: 2,
  kind: 'move',
  scale: 'week',
  from: '2026-11-16' as never,
  to: '2026-11-29' as never,
  positions: [
    step(1, at('2026-11-17', 540), at('2026-11-18', 1020), {
      shifted: [cobaltAfter('2026-11-19')],
    }),
    step(2, at('2026-11-18', 540), at('2026-11-19', 1020), {
      shifted: [cobaltAfter('2026-11-20')],
    }),
    step(3, at('2026-11-19', 540), at('2026-11-20', 1020), {
      shifted: [cobaltAfter('2026-11-23')],
    }),
  ],
  ...extra,
});

/** Atlas's right edge by working days: the estimate grows or shrinks by 8 h a step (AC-10). */
export const endTable = (): GestureStepTable => ({
  ...moveTable(),
  kind: 'end',
  positions: [
    step(-1, at('2026-11-16', 540), at('2026-11-16', 1020), { estimateMinutes: 480 }),
    step(1, at('2026-11-16', 540), at('2026-11-18', 1020), {
      estimateMinutes: 1440,
      shifted: [cobaltAfter('2026-11-19')],
    }),
  ],
});

export type Answer = { body: unknown; status?: number };

export function setupLayer({
  tables = { move: moveTable(), end: endTable() } as Record<string, GestureStepTable>,
  tableStatus = 200,
  answers = [
    { body: { ok: true, intent: 'change', allocationId: atlas.allocationId } },
  ] as Answer[],
  editing = {} as Partial<AllocationEditing>,
  targets = [atlas, cobalt],
  scale = stubScale,
} = {}) {
  const fetchTable = vi.fn(async (href: string) => {
    const kind = new URL(href, 'http://web.test').searchParams.get('gesture') ?? '';
    return Response.json(
      tableStatus === 200
        ? { ok: true, table: tables[kind] }
        : { ok: false, text: ALLOCATION_MESSAGE.forbidden },
      { status: tableStatus },
    );
  });
  vi.stubGlobal('fetch', fetchTable);
  const sent: Array<Record<string, FormDataEntryValue>> = [];
  const report = vi.fn();
  const opened = vi.fn();
  const value: AllocationEditing = {
    canEdit: true,
    today: TODAY,
    open: vi.fn(),
    openHistory: vi.fn(),
    startFromDays: vi.fn(),
    gestures: { report },
    ...editing,
  };
  const Stub = createRoutesStub([
    {
      path: '/schedule',
      Component: () => (
        <AllocationEditingContext.Provider value={value}>
          <GestureScope scale={scale}>
            {targets.map((target) => (
              <GestureBar key={target.allocationId} target={target}>
                {(keys) => (
                  <button
                    {...keys}
                    type="button"
                    aria-label={`${target.projectName}. Edit allocation`}
                    onClick={() => opened(target.allocationId)}
                  >
                    {target.projectName}
                  </button>
                )}
              </GestureBar>
            ))}
          </GestureScope>
        </AllocationEditingContext.Provider>
      ),
    },
    {
      path: PATHS.allocations,
      action: async ({ request }) => {
        sent.push(Object.fromEntries(await request.formData()));
        const answer = answers.shift() ?? answers[answers.length - 1];
        return data(answer?.body ?? null, { status: answer?.status ?? 200 });
      },
    },
  ]);
  render(<Stub initialEntries={['/schedule']} />);
  const barOf = (name: string) => {
    const button = screen.getByRole('button', { name: `${name}. Edit allocation` });
    const bar = button.closest<HTMLElement>('[data-gesture-bar]');
    if (!bar) throw new Error(`no gesture layer on ${name}`);
    return { button, bar };
  };
  const { button, bar } = barOf(ATLAS.name);
  return { button, bar, neighbour: barOf(COBALT.name).bar, fetchTable, sent, report, opened };
}

/** The middle of a day column, counted from Mon 16 Nov. */
export const x = (day: number) => day * DAY_PX + DAY_PX / 2;

export const press = (el: Element, day: number, extra: PointerEventInit = {}) =>
  fireEvent.pointerDown(el, {
    clientX: x(day),
    pointerId: 1,
    button: 0,
    isPrimary: true,
    ...extra,
  });
export const moveTo = (el: Element, day: number, extra: PointerEventInit = {}) =>
  fireEvent.pointerMove(el, { clientX: x(day), pointerId: 1, ...extra });
export const release = (el: Element, day: number) =>
  fireEvent.pointerUp(el, { clientX: x(day), pointerId: 1 });

export const preview = () => screen.getByRole('region', { name: 'Change preview' });

/** jsdom has no layout: pointer capture is stubbed, and every bar root is 100 px wide. */
export function stubLayout() {
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => true);
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get() {
      return this instanceof HTMLElement && this.hasAttribute('data-gesture-bar') ? DAY_PX : 0;
    },
  });
}
