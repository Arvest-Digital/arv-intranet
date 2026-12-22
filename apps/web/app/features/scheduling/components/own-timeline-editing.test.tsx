import type {
  GestureStepTable,
  MyTimelineByPerson,
  ProjectOption,
  TimelineByPerson,
} from '@arv/contracts/scheduling';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRoutesStub, data } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PATHS } from '~/shared/paths';
import { Toaster } from '~/shared/ui/toast';
import MyScheduleRoute from '../routes/my-schedule';
import {
  ANNUAL,
  ATLAS,
  COBALT,
  DAY_ATLAS,
  DAY_COBALT,
  effortTimeline,
  TIMELINE_DAY,
} from '../test-data';
import { at, step, stubLayout } from './gesture-test-kit';
import { PHONE_NOTE, READ_ONLY_NOTE } from './my-schedule';

// own-schedule-editing T09: the own desktop timeline edits the employee's own work with the board
// timeline's gesture layer at 15 minutes, time-range selection, details popover and form (AC-01–
// AC-03, AC-06, AC-08, AC-14); the phone list stays read only.

const TODAY = '2026-11-16';
const OLENA_ID = '01933b8e-0000-7000-8000-000000000301';
const LEAVE_ID = '01933b8e-0000-7000-8000-000000001399';

const OPTIONS: ReadonlyArray<ProjectOption> = [
  { ...ATLAS, closeDate: null },
  { ...COBALT, closeDate: null },
];

/**
 * Olena's own timeline on Tue 24 Nov (the board's effort timeline row): «CRM discovery» ends 12:00,
 * Cobalt billing from 13:00 continues to Wednesday; `leave` adds annual leave that day.
 */
function ownTimeline(
  editing: Pick<MyTimelineByPerson, 'canEdit' | 'projectOptions'> = {
    canEdit: true,
    projectOptions: OPTIONS,
  },
  { leave = false } = {},
): MyTimelineByPerson {
  const [row] = effortTimeline().rows;
  if (!row) throw new Error('fixture row missing');
  const withLeave = leave
    ? {
        ...row,
        leave: [
          {
            id: LEAVE_ID,
            project: ANNUAL,
            startsOn: TIMELINE_DAY,
            endsOn: TIMELINE_DAY,
            minutesPerWeek: [],
            needsAttention: null,
            version: 4,
            lastChangedBy: { id: '01933b8e-0000-7000-8000-000000000201', name: 'Marko Ivanov' },
            lastChangedAt: new Date('2026-11-10T09:00:00Z'),
          },
        ],
      }
    : row;
  return {
    date: TIMELINE_DAY,
    row: withLeave as TimelineByPerson['rows'][number],
    ...editing,
  } as MyTimelineByPerson;
}

const pageData = (timeline: MyTimelineByPerson, today = TODAY) => ({
  kind: 'timeline' as const,
  today,
  timeline,
});

const quarterTable = (
  allocationId: string,
  kind: 'move' | 'end',
  positions: GestureStepTable['positions'],
): GestureStepTable => ({
  allocationId,
  version: 1,
  kind,
  scale: 'quarter',
  from: TIMELINE_DAY as never,
  to: TIMELINE_DAY as never,
  positions,
});

const TABLES: Record<string, GestureStepTable> = {
  [`${DAY_COBALT}:move`]: quarterTable(DAY_COBALT, 'move', [
    step(1, at(TIMELINE_DAY, 795), at('2026-11-25', 675), { estimateMinutes: 360 }),
  ]),
  // The run of the day shown, Tue 09:00–12:00 (planner-tracker D-11), an hour longer.
  [`${DAY_ATLAS}:end`]: quarterTable(DAY_ATLAS, 'end', [
    step(4, at(TIMELINE_DAY, 540), at(TIMELINE_DAY, 780), { estimateMinutes: 240 }),
  ]),
};

type Answer = { body: unknown; status?: number };

/** The page on /schedule/mine, with the board's allocation action answering `answers` in turn. */
function renderPage(loaderData: unknown, answers: Answer[] = []) {
  const sent: Array<Record<string, FormDataEntryValue>> = [];
  type PageProps = React.ComponentProps<typeof MyScheduleRoute>;
  const props = { loaderData, params: {}, matches: [] } as unknown as PageProps;
  const Stub = createRoutesStub([
    { path: PATHS.mySchedule, Component: () => <MyScheduleRoute {...props} /> },
    {
      path: PATHS.allocations,
      action: async ({ request }) => {
        sent.push(Object.fromEntries(await request.formData()));
        const answer = answers.shift() ?? answers[answers.length - 1];
        return data(answer?.body ?? null, { status: answer?.status ?? 200 });
      },
    },
  ]);
  // How a change ended shows as a toast (owner, 2026-12-19): the root layout's toaster.
  render(
    <>
      <Stub initialEntries={[PATHS.mySchedule]} />
      <Toaster />
    </>,
  );
  return { sent };
}

/** 100 px an hour from 00:00 at x = 0: the axis is 00:00–24:00. */
const HOUR_PX = 100;
const xAt = (hour: number, minute = 0) => (hour * 60 + minute) * (HOUR_PX / 60);

beforeEach(() => {
  stubLayout();
  // jsdom has no layout: the axis header and every track span the axis at 100 px an hour.
  const real = Element.prototype.getBoundingClientRect;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.matches('[data-track], th[data-axis]')) {
      const width = 24 * HOUR_PX;
      return {
        left: 0,
        right: width,
        width,
        top: 0,
        bottom: 28,
        height: 28,
        x: 0,
        y: 0,
      } as DOMRect;
    }
    return real.call(this);
  });
  // Gesture tables by allocation and kind; the form's end preview gets none.
  vi.stubGlobal(
    'fetch',
    vi.fn(async (href: string) => {
      const query = new URL(href, 'http://web.test').searchParams;
      const kind = query.get('gesture');
      if (!kind) return Response.json({ ok: false });
      expect(query.get('scale')).toBe('quarter');
      return Response.json({ ok: true, table: TABLES[`${query.get('allocationId')}:${kind}`] });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const barRoot = (name: RegExp) =>
  screen.getByRole('button', { name }).closest('[data-gesture-bar]') as HTMLElement | null;
const gestureBarOf = (id: string) =>
  document.querySelector<HTMLElement>(`[data-gesture-bar][data-allocation-id="${id}"]`);
const summaryTrack = () =>
  screen
    .getByRole('rowheader', { name: /^Olena Kovalenko(?! ·)/ })
    .closest('tr')
    ?.querySelector('[data-track]') as HTMLElement;
const projectTrack = (label: string) =>
  screen
    .getByRole('rowheader', { name: label })
    .closest('tr')
    ?.querySelector('[data-track]') as HTMLElement;

const pointer = (type: 'down' | 'move' | 'up', el: Element, clientX: number) => {
  const init = { clientX, pointerId: 1, button: 0, isPrimary: true };
  if (type === 'down') fireEvent.pointerDown(el, init);
  else if (type === 'move') fireEvent.pointerMove(el, init);
  else fireEvent.pointerUp(el, init);
};

describe('own timeline with canEdit (AC-01, AC-02, AC-08, AC-14)', () => {
  it('draws own work in the gesture layer, leave static, and drops the read-only note', () => {
    renderPage(pageData(ownTimeline(undefined, { leave: true })));
    expect(gestureBarOf(DAY_COBALT)).not.toBeNull();
    expect(gestureBarOf(DAY_ATLAS)?.querySelector('[data-gesture-handle="end"]')).not.toBeNull();
    // Leave stays as it is (AC-08): no layer, no keys.
    expect(gestureBarOf(LEAVE_ID)).toBeNull();
    const leave = screen.getByRole('button', { name: /^Annual leave.*\. Open details$/ });
    expect(leave.hasAttribute('aria-keyshortcuts')).toBe(false);
    // AC-14: no read-only note on the desktop; the bars take the focus, not the region.
    expect(screen.queryByText(READ_ONLY_NOTE)).toBeNull();
    // Out of the tab order: the scroll area would make it a tab stop of its own.
    expect(screen.getByRole('region', { name: 'My timeline' }).getAttribute('tabindex')).toBe('-1');
  });

  it('moves a bar by 15 minutes through the board’s allocation action (AC-01)', async () => {
    const { sent } = renderPage(pageData(ownTimeline()), [
      { body: { ok: true, intent: 'change', allocationId: DAY_COBALT } },
    ]);
    const bar = barRoot(/^Cobalt billing, 4h/);
    if (!bar) throw new Error('no gesture layer');
    pointer('down', bar, xAt(14));
    pointer('move', bar, xAt(14, 10));
    pointer('move', bar, xAt(14, 15));
    await screen.findByRole('region', { name: 'Change preview' });
    pointer('up', bar, xAt(14, 15));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      intent: 'gesture',
      kind: 'move',
      allocationId: DAY_COBALT,
      startsOn: TIMELINE_DAY,
      startsAtMinute: '795',
    });
    // How it ended shows as a toast, as on the board.
    await waitFor(() =>
      expect(
        [...document.querySelectorAll('[data-slot="toast"]')].some((el) =>
          el.textContent?.includes('Olena Kovalenko'),
        ),
      ).toBe(true),
    );
  });

  it('drags the right edge of the day shown to change its estimate at 15 minutes (AC-02, planner-tracker D-11)', async () => {
    const { sent } = renderPage(pageData(ownTimeline()), [
      { body: { ok: true, intent: 'change', allocationId: DAY_ATLAS } },
    ]);
    const bar = barRoot(/^CRM discovery/);
    const handle = bar?.querySelector('[data-gesture-handle="end"]');
    if (!handle) throw new Error('no right-edge handle');
    pointer('down', handle, xAt(12));
    pointer('move', handle, xAt(12, 30));
    pointer('move', handle, xAt(13));
    const preview = await screen.findByRole('region', { name: 'Change preview' });
    await waitFor(() => expect(preview.textContent).toContain('Estimate 3h → 4h'));
    pointer('up', handle, xAt(13));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      kind: 'end',
      allocationId: DAY_ATLAS,
      detachDay: TIMELINE_DAY,
      startsOn: TIMELINE_DAY,
      startsAtMinute: '540',
      estimateMinutes: '240',
      byClock: 'false',
    });
  });

  it('asks to confirm a change that touches the past, as on the board (AC-06)', async () => {
    const affected = [
      {
        allocationId: DAY_COBALT,
        kind: 'changed',
        projectId: COBALT.id,
        projectName: COBALT.name,
        title: null,
        before: {
          startsOn: TIMELINE_DAY,
          startsAtMinute: 780,
          endsOn: '2026-11-25',
          endsAtMinute: 660,
        },
        after: {
          startsOn: TIMELINE_DAY,
          startsAtMinute: 795,
          endsOn: '2026-11-25',
          endsAtMinute: 675,
        },
        touchesPast: true,
      },
    ];
    const { sent } = renderPage(pageData(ownTimeline(), '2026-11-25'), [
      { body: { ok: false, kind: 'confirm-past', affected }, status: 409 },
      { body: { ok: true, intent: 'change', allocationId: DAY_COBALT } },
    ]);
    const bar = barRoot(/^Cobalt billing, 4h/);
    if (!bar) throw new Error('no gesture layer');
    pointer('down', bar, xAt(14));
    pointer('move', bar, xAt(14, 10));
    pointer('move', bar, xAt(14, 15));
    await screen.findByRole('region', { name: 'Change preview' });
    pointer('up', bar, xAt(14, 15));
    const confirm = await screen.findByRole('alertdialog', { name: 'Change time before today?' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Save change' }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toMatchObject({ confirm: 'true' });
  });
});

describe('own timeline selection (AC-03)', () => {
  it('opens «New allocation» from a range on a project row, person fixed, estimate from it', async () => {
    const { sent } = renderPage(pageData(ownTimeline()), [
      { body: { ok: true, intent: 'create', allocationId: DAY_ATLAS } },
    ]);
    // Not on the summary row: it is the day's status only (owner, 2026-12-18).
    expect(summaryTrack().className).not.toContain('cursor-cell');
    const track = projectTrack('Olena Kovalenko · Cobalt billing');
    expect(track.className).toContain('cursor-cell');
    pointer('down', track, xAt(13, 2));
    pointer('move', track, xAt(16, 28));
    expect(track.querySelector('[data-selection]')?.textContent).toBe('13:00–16:30');
    pointer('up', track, xAt(16, 28));
    const dialog = await screen.findByRole('dialog', { name: 'New allocation' });
    within(dialog).getByText('Filled from your selection');
    // The person is fixed: shown, not picked.
    expect(within(dialog).queryByLabelText('Resource')).toBeNull();
    within(dialog).getByText('Olena Kovalenko');
    expect((within(dialog).getByLabelText('Start date') as HTMLInputElement).value).toBe(
      TIMELINE_DAY,
    );
    expect((within(dialog).getByLabelText('Start time') as HTMLInputElement).value).toBe('13:00');
    expect((within(dialog).getByLabelText('Estimate (hours)') as HTMLInputElement).value).toBe(
      '3.5',
    );

    const user = userEvent.setup();
    await user.click(within(dialog).getByLabelText('Project'));
    await user.click(await screen.findByRole('option', { name: 'Atlas CRM' }));
    await user.click(within(dialog).getByRole('button', { name: 'Create allocation' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      intent: 'create',
      employeeId: OLENA_ID,
      projectId: ATLAS.id,
      startsOn: TIMELINE_DAY,
    });
  });

  it('keeps a project row’s project when the read offers it', async () => {
    renderPage(pageData(ownTimeline()));
    const track = projectTrack('Olena Kovalenko · Atlas CRM');
    pointer('down', track, xAt(16));
    pointer('move', track, xAt(14));
    pointer('up', track, xAt(14));
    const dialog = await screen.findByRole('dialog', { name: 'New allocation' });
    expect(within(dialog).getByLabelText('Project').textContent).toContain('Atlas CRM');
    expect((within(dialog).getByLabelText('Start time') as HTMLInputElement).value).toBe('14:00');
  });

  it('opens «New allocation» from the toolbar on the timeline’s day', async () => {
    renderPage(pageData(ownTimeline()));
    await userEvent.click(screen.getByRole('button', { name: 'New allocation' }));
    const dialog = await screen.findByRole('dialog', { name: 'New allocation' });
    expect((within(dialog).getByLabelText('Start date') as HTMLInputElement).value).toBe(
      TIMELINE_DAY,
    );
  });
});

describe('own timeline details popover (AC-05, AC-08, AC-09)', () => {
  it('offers Edit, Remove and History on own work', async () => {
    renderPage(pageData(ownTimeline()));
    const user = userEvent.setup();
    screen.getByRole('button', { name: /^Cobalt billing, 4h.*\. Open details$/ }).focus();
    await user.keyboard('{Enter}');
    const popover = await screen.findByRole('dialog', { name: 'Cobalt billing' });
    for (const name of ['Edit', 'History', 'Remove']) {
      within(popover).getByRole('button', { name });
    }
  });

  it('offers only History on own leave', async () => {
    renderPage(pageData(ownTimeline(undefined, { leave: true })));
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /^Annual leave.*\. Open details$/ }));
    const popover = await screen.findByRole('dialog', { name: 'Annual leave' });
    within(popover).getByRole('button', { name: 'History' });
    expect(within(popover).queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(within(popover).queryByRole('button', { name: 'Remove' })).toBeNull();
  });
});

describe('without canEdit the own timeline stays read only (AC-13)', () => {
  it('draws no gesture layer, no selection, no «New allocation», and keeps the read-only note', () => {
    renderPage(pageData(ownTimeline({ canEdit: false, projectOptions: [] })));
    expect(document.querySelector('[data-gesture-bar]')).toBeNull();
    expect(screen.queryByRole('button', { name: 'New allocation' })).toBeNull();
    const track = summaryTrack();
    expect(track.className).not.toContain('cursor-cell');
    pointer('down', track, xAt(13));
    pointer('move', track, xAt(16));
    expect(track.querySelector('[data-selection]')).toBeNull();
    // Under the desktop timeline and the phone list, as before; the region is the tab stop.
    expect(screen.getAllByText(READ_ONLY_NOTE)).toHaveLength(2);
    expect(screen.getByRole('region', { name: 'My timeline' }).getAttribute('tabindex')).toBe('0');
  });
});

describe('the phone list stays read only (AC-14)', () => {
  it('keeps the phone note and no edit control under the list', () => {
    renderPage(pageData(ownTimeline()));
    const note = screen.getByText(PHONE_NOTE);
    const phone = note.closest('.sm\\:hidden') as HTMLElement;
    expect(phone).not.toBeNull();
    expect(phone.querySelector('[data-gesture-bar], [data-track]')).toBeNull();
    expect(within(phone).queryByRole('button', { name: /New allocation|Edit|Remove/ })).toBeNull();
  });
});
