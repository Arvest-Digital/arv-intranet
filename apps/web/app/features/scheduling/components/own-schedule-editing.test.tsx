import type { GestureStepTable, MyDayViewByPerson, ProjectOption } from '@arv/contracts/scheduling';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRoutesStub, data } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PATHS } from '~/shared/paths';
import { ALLOCATION_MESSAGE } from '../allocation';
import MyScheduleRoute from '../routes/my-schedule';
import {
  ATLAS,
  COBALT,
  mySchedule,
  myTimelineByPerson,
  WEEK_ATLAS,
  WEEK_LEAVE,
  weekDayView,
} from '../test-data';
import { at, step, stubLayout } from './gesture-test-kit';
import { MyDayCards, PHONE_NOTE, READ_ONLY_NOTE } from './my-schedule';
import { MyTimelineList } from './my-timeline-list';

// own-schedule-editing T08: My Schedule's weeks and day view edit the employee's own work with the
// board's gesture layer, details popover and form (AC-01–AC-03, AC-05, AC-06, AC-08, AC-14).

const TODAY = '2026-11-16';
const OLENA_ID = '01933b8e-0000-7000-8000-000000000301';

/** Atlas open; Cobalt closes after Tue 17 Nov (what the read offers, AC-03). */
const OPTIONS: ReadonlyArray<ProjectOption> = [
  { ...ATLAS, closeDate: null },
  { ...COBALT, closeDate: '2026-11-17' as never },
];

/** Olena's own week by day (Atlas «CRM discovery» Mon–Tue, Cobalt Thu, annual leave Fri). */
function ownDays(
  editing: Pick<MyDayViewByPerson, 'canEdit' | 'projectOptions'> = {
    canEdit: true,
    projectOptions: OPTIONS,
  },
): MyDayViewByPerson {
  const { rows, ...window } = weekDayView();
  const row = rows[0];
  if (!row) throw new Error('fixture row missing');
  return { ...window, row, ...editing };
}

const pageData = (today: string, view: MyDayViewByPerson) => ({
  kind: 'days' as const,
  params: { from: null, weeks: null },
  weeks: 1,
  today,
  view,
});

// The outcome tables, at the hour step as on the day view (ADR-0003, T17).
const table = (
  kind: GestureStepTable['kind'],
  positions: GestureStepTable['positions'],
): GestureStepTable => ({
  allocationId: WEEK_ATLAS,
  version: 3,
  kind,
  scale: 'day',
  from: '2026-11-16' as never,
  to: '2026-11-22' as never,
  positions,
});
const TABLES: Record<string, GestureStepTable> = {
  move: table('move', [
    step(1, at('2026-11-16', 600), at('2026-11-17', 900), { estimateMinutes: 780 }),
  ]),
  end: table('end', [
    step(1, at('2026-11-16', 540), at('2026-11-17', 900), { estimateMinutes: 840 }),
  ]),
  // Tuesday's 5 h detached an hour later (planner-tracker D-03): Monday stays as the head.
  detach: table('detach', [
    step(1, at('2026-11-17', 600), at('2026-11-17', 900), {
      estimateMinutes: 300,
      shifted: [
        {
          allocationId: WEEK_ATLAS,
          kind: 'split',
          project: ATLAS,
          title: 'CRM discovery' as never,
          before: { startsAt: at('2026-11-16', 540), endsAt: at('2026-11-17', 840) } as never,
          after: { startsAt: at('2026-11-16', 540), endsAt: at('2026-11-16', 1020) } as never,
          touchesPast: false,
          overflow: { pastEmploymentEnd: false, pastProjectClose: false },
        },
      ],
    }),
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
  render(<Stub initialEntries={[PATHS.mySchedule]} />);
  return { sent };
}

const workBar = () => screen.getByRole('button', { name: /^CRM discovery .*\. Open details$/ });
const leaveBar = () => screen.getByRole('button', { name: /^Annual leave, .*\. Open details$/ });
const gestureBarOf = (id: string) =>
  document.querySelector<HTMLElement>(`[data-gesture-bar][data-allocation-id="${id}"]`);

// jsdom has no layout: the first day header is 100 px wide from x = 0 (a day = 100 px, an 8 h cell
// 12.5 px an hour); bar roots are 100 px wide.
const realRect = HTMLElement.prototype.getBoundingClientRect;
beforeEach(() => {
  stubLayout();
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    return this.matches('th[scope="col"]')
      ? ({ left: 0, width: 100, top: 0, height: 56, right: 100, bottom: 56 } as DOMRect)
      : realRect.call(this);
  };
  // Gesture tables by kind; the form's end preview gets none.
  vi.stubGlobal(
    'fetch',
    vi.fn(async (href: string) => {
      const kind = new URL(href, 'http://web.test').searchParams.get('gesture');
      return Response.json(kind ? { ok: true, table: TABLES[kind] } : { ok: false });
    }),
  );
});
afterEach(() => {
  cleanup();
  HTMLElement.prototype.getBoundingClientRect = realRect;
  vi.unstubAllGlobals();
});

/** The pointer at `minute` of day `day` (from Mon 16 Nov) of an 09:00–17:00 cell. */
const xAt = (day: number, minute: number) => day * 100 + ((minute - 540) / 480) * 100;
const pointer = { pointerId: 1, button: 0, isPrimary: true };

describe('own day view with canEdit (AC-01, AC-02, AC-08)', () => {
  it('draws the own work bar in the gesture layer, draggable and resizable; the leave bar static', () => {
    renderPage(pageData(TODAY, ownDays()));
    const work = gestureBarOf(WEEK_ATLAS);
    expect(work).not.toBeNull();
    expect(work?.querySelectorAll('[data-gesture-handle="end"]')).toHaveLength(1);
    // A booking over several days: D detaches a day (planner-tracker D-03).
    expect(workBar().getAttribute('aria-keyshortcuts')).toBe('M E D');
    // Leave stays as it is (AC-08): no layer, no handle, no keys.
    expect(gestureBarOf(WEEK_LEAVE)).toBeNull();
    expect(leaveBar().hasAttribute('aria-keyshortcuts')).toBe(false);
    // The read-only note is gone from the desktop (AC-14).
    expect(screen.queryByText(READ_ONLY_NOTE)).toBeNull();
  });

  it('moves the own bar by the hour through the board’s allocation action (AC-01)', async () => {
    const { sent } = renderPage(pageData(TODAY, ownDays()), [
      { body: { ok: true, intent: 'change', allocationId: WEEK_ATLAS } },
    ]);
    const bar = gestureBarOf(WEEK_ATLAS);
    if (!bar) throw new Error('no gesture layer');
    fireEvent.pointerDown(bar, { ...pointer, clientX: xAt(0, 720) });
    fireEvent.pointerMove(bar, { ...pointer, clientX: xAt(0, 780) });
    await waitFor(() =>
      expect(screen.getByRole('region', { name: 'Change preview' }).textContent).toContain(
        'Mon 16 Nov 10:00 – Tue 17 Nov 15:00',
      ),
    );
    fireEvent.pointerUp(bar, { ...pointer, clientX: xAt(0, 780) });
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      intent: 'gesture',
      kind: 'move',
      allocationId: WEEK_ATLAS,
      version: '3',
      startsOn: '2026-11-16',
      startsAtMinute: '600',
    });
    // How it ended shows above the grid, as on the board.
    await waitFor(() =>
      expect(
        screen
          .getAllByRole('status')
          .some((el) => el.textContent?.startsWith('Atlas CRM for Olena Kovalenko now runs')),
      ).toBe(true),
    );
  });

  it('drags the right edge to change the estimate (AC-02)', async () => {
    const { sent } = renderPage(pageData(TODAY, ownDays()), [
      { body: { ok: true, intent: 'change', allocationId: WEEK_ATLAS } },
    ]);
    const bar = gestureBarOf(WEEK_ATLAS);
    const handle = bar?.querySelector('[data-gesture-handle="end"]');
    if (!bar || !handle) throw new Error('no right-edge handle');
    fireEvent.pointerDown(handle, { ...pointer, clientX: xAt(1, 840) });
    fireEvent.pointerMove(bar, { ...pointer, clientX: xAt(1, 900) });
    await waitFor(() =>
      expect(screen.getByRole('region', { name: 'Change preview' }).textContent).toContain(
        'Estimate 13h → 14h',
      ),
    );
    fireEvent.pointerUp(bar, { ...pointer, clientX: xAt(1, 900) });
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ kind: 'end', estimateMinutes: '840' });
  });

  it('asks to confirm a drop that touches the past, as on the board (AC-06)', async () => {
    const affected = [
      {
        allocationId: WEEK_ATLAS,
        kind: 'changed',
        projectId: ATLAS.id,
        projectName: ATLAS.name,
        title: 'CRM discovery',
        before: {
          startsOn: '2026-11-16',
          startsAtMinute: 540,
          endsOn: '2026-11-17',
          endsAtMinute: 840,
        },
        after: {
          startsOn: '2026-11-16',
          startsAtMinute: 600,
          endsOn: '2026-11-17',
          endsAtMinute: 900,
        },
        touchesPast: true,
      },
    ];
    const { sent } = renderPage(pageData('2026-11-19', ownDays()), [
      { body: { ok: false, kind: 'confirm-past', affected }, status: 409 },
      { body: { ok: true, intent: 'change', allocationId: WEEK_ATLAS } },
    ]);
    const bar = gestureBarOf(WEEK_ATLAS);
    if (!bar) throw new Error('no gesture layer');
    fireEvent.pointerDown(bar, { ...pointer, clientX: xAt(0, 720) });
    fireEvent.pointerMove(bar, { ...pointer, clientX: xAt(0, 780) });
    await waitFor(() => screen.getByRole('region', { name: 'Change preview' }));
    await waitFor(() =>
      expect(screen.getByRole('region', { name: 'Change preview' }).textContent).toContain(
        'Mon 16 Nov 10:00',
      ),
    );
    fireEvent.pointerUp(bar, { ...pointer, clientX: xAt(0, 780) });
    const confirm = await screen.findByRole('alertdialog', { name: 'Change time before today?' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Save change' }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toMatchObject({ confirm: 'true' });
  });

  it('shows a refusal as the board does and puts the bar back (403)', async () => {
    renderPage(pageData(TODAY, ownDays()), [
      { body: { ok: false, kind: 'error', error: ALLOCATION_MESSAGE.forbidden }, status: 403 },
    ]);
    const bar = gestureBarOf(WEEK_ATLAS);
    if (!bar) throw new Error('no gesture layer');
    fireEvent.pointerDown(bar, { ...pointer, clientX: xAt(0, 720) });
    fireEvent.pointerMove(bar, { ...pointer, clientX: xAt(0, 780) });
    await waitFor(() =>
      expect(screen.getByRole('region', { name: 'Change preview' }).textContent).toContain(
        'Mon 16 Nov 10:00',
      ),
    );
    fireEvent.pointerUp(bar, { ...pointer, clientX: xAt(0, 780) });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(ALLOCATION_MESSAGE.forbidden);
  });
});

// planner-tracker T03, T04 (D-03, AC-04, AC-08, AC-09): detach a day of a booking over several
// days, and the step's outlines on the grid. Atlas runs Mon 16 09:00 – Tue 17 14:00.
describe('detach a day (planner-tracker D-03, AC-08, AC-09)', () => {
  const previewText = () => screen.getByRole('region', { name: 'Change preview' }).textContent;
  const tableHref = () => {
    const calls = vi.mocked(fetch).mock.calls.map(([href]) => new URL(String(href), 'http://w'));
    return calls.find((url) => url.searchParams.has('gesture'));
  };

  it('Alt-drags the Tuesday piece: a detach of that day, outlined on the row, dropped with its day', async () => {
    const { sent } = renderPage(pageData(TODAY, ownDays()), [
      { body: { ok: true, intent: 'change', allocationId: WEEK_ATLAS } },
    ]);
    const bar = gestureBarOf(WEEK_ATLAS);
    if (!bar) throw new Error('no gesture layer');
    fireEvent.pointerDown(bar, { ...pointer, altKey: true, clientX: xAt(1, 600) });
    fireEvent.pointerMove(bar, { ...pointer, clientX: xAt(1, 660) });
    await waitFor(() => expect(previewText()).toContain('Tue 17 Nov 10:00 – Tue 17 Nov 15:00'));
    expect(previewText()).toContain('Detaching Tue 17 Nov of Atlas CRM');
    expect(Object.fromEntries(tableHref()?.searchParams ?? [])).toMatchObject({
      gesture: 'detach',
      date: '2026-11-17',
    });
    // The bar stays, dimmed; the grid outlines the detached day and the head that stays (AC-09).
    const row = document.querySelector('[data-row="Olena Kovalenko · Atlas CRM"]');
    const outlines = [...(row?.querySelectorAll('[data-step-outline]') ?? [])];
    expect(outlines.map((o) => o.textContent)).toEqual(['+1h', '']);
    expect(bar.querySelector('.opacity-50')).not.toBeNull();
    fireEvent.pointerUp(bar, { ...pointer, clientX: xAt(1, 660) });
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      kind: 'detach',
      detachDay: '2026-11-17',
      startsOn: '2026-11-17',
      startsAtMinute: '600',
    });
    await waitFor(() => expect(row?.querySelector('[data-step-outline]')).toBeNull());
  });

  it('a plain drag of the Tuesday piece moves the whole booking (AC-04)', async () => {
    renderPage(pageData(TODAY, ownDays()));
    const bar = gestureBarOf(WEEK_ATLAS);
    if (!bar) throw new Error('no gesture layer');
    fireEvent.pointerDown(bar, { ...pointer, clientX: xAt(1, 600) });
    fireEvent.pointerMove(bar, { ...pointer, clientX: xAt(1, 660) });
    await waitFor(() => expect(previewText()).toContain('Moving Atlas CRM'));
    expect(tableHref()?.searchParams.get('gesture')).toBe('move');
    expect(tableHref()?.searchParams.has('date')).toBe(false);
  });

  it('«Detach a day» in the details starts a keyboard detach of that day (AC-08)', async () => {
    const { sent } = renderPage(pageData(TODAY, ownDays()), [
      { body: { ok: true, intent: 'change', allocationId: WEEK_ATLAS } },
    ]);
    const user = userEvent.setup();
    workBar().focus();
    await user.keyboard('{Enter}');
    const popover = await screen.findByRole('dialog', { name: 'Atlas CRM' });
    const days = within(popover).getByRole('group', { name: 'Detach a day' });
    expect(
      within(days)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Mon 16', 'Tue 17']);
    await user.click(within(days).getByRole('button', { name: 'Detach Tue 17 Nov' }));
    await waitFor(() => expect(previewText()).toContain('Detaching Tue 17 Nov of Atlas CRM'));
    await waitFor(() => expect(previewText()).not.toContain('Calculating'));
    await waitFor(() => expect(document.activeElement).toBe(workBar()));
    await user.keyboard('{ArrowRight}');
    expect(previewText()).toContain('Tue 17 Nov 10:00 – Tue 17 Nov 15:00');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ kind: 'detach', detachDay: '2026-11-17' });
  });

  it('offers no detach on a booking of one day', async () => {
    renderPage(pageData(TODAY, ownDays()));
    const user = userEvent.setup();
    screen.getByRole('button', { name: /^Cobalt billing .*\. Open details$/ }).focus();
    await user.keyboard('{Enter}');
    const popover = await screen.findByRole('dialog', { name: 'Cobalt billing' });
    expect(within(popover).queryByRole('group', { name: 'Detach a day' })).toBeNull();
    expect(within(popover).queryByRole('button', { name: /^Detach/ })).toBeNull();
  });
});

describe('own details popover (AC-05, AC-08, AC-09)', () => {
  it('offers Edit, Remove and History on own work', async () => {
    renderPage(pageData(TODAY, ownDays()));
    const user = userEvent.setup();
    // A bar in the gesture layer opens its details on its own click; the keyboard reaches it too.
    workBar().focus();
    await user.keyboard('{Enter}');
    const popover = await screen.findByRole('dialog', { name: 'Atlas CRM' });
    for (const name of ['Edit', 'History', 'Remove']) {
      within(popover).getByRole('button', { name });
    }
    await user.click(within(popover).getByRole('button', { name: 'Remove' }));
    await screen.findByRole('dialog', { name: /Remove/ });
  });

  it('offers only History on own leave', async () => {
    renderPage(pageData(TODAY, ownDays()));
    const user = userEvent.setup();
    await user.click(leaveBar());
    const popover = await screen.findByRole('dialog', { name: 'Annual leave' });
    within(popover).getByRole('button', { name: 'History' });
    expect(within(popover).queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(within(popover).queryByRole('button', { name: 'Remove' })).toBeNull();
  });

  it('edits work on a project the read no longer offers, its project shown as it is', async () => {
    renderPage(pageData(TODAY, ownDays({ canEdit: true, projectOptions: [] })));
    const user = userEvent.setup();
    // A bar in the gesture layer opens its details on its own click; the keyboard reaches it too.
    workBar().focus();
    await user.keyboard('{Enter}');
    const popover = await screen.findByRole('dialog', { name: 'Atlas CRM' });
    await user.click(within(popover).getByRole('button', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit allocation' });
    expect(within(dialog).getByText('Atlas CRM')).toBeTruthy();
    expect(within(dialog).queryByLabelText('Project')).toBeNull();
    expect(
      within(dialog).getByRole('button', { name: 'Save changes' }).hasAttribute('disabled'),
    ).toBe(false);
  });
});

describe('own «New allocation» (AC-03)', () => {
  it('opens the form with the person fixed and only the offered projects open on the start date', async () => {
    const { sent } = renderPage(pageData(TODAY, ownDays()), [
      { body: { ok: true, intent: 'create', allocationId: WEEK_ATLAS } },
    ]);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'New allocation' }));
    const dialog = await screen.findByRole('dialog', { name: 'New allocation' });
    // The person is fixed: shown, not picked.
    expect(within(dialog).queryByLabelText('Resource')).toBeNull();
    expect(within(dialog).getByText('Olena Kovalenko')).toBeTruthy();

    // From today both are open; from Wed 18 Nov Cobalt has closed.
    await user.click(within(dialog).getByLabelText('Project'));
    await screen.findByRole('option', { name: 'Atlas CRM' });
    screen.getByRole('option', { name: 'Cobalt billing' });
    await user.keyboard('{Escape}');
    const start = within(dialog).getByLabelText('Start date');
    await user.clear(start);
    await user.type(start, '2026-11-18');
    await user.click(within(dialog).getByLabelText('Project'));
    await user.click(await screen.findByRole('option', { name: 'Atlas CRM' }));
    expect(screen.queryByRole('option', { name: 'Cobalt billing' })).toBeNull();

    await user.type(within(dialog).getByLabelText('Start time'), '09:00');
    await user.type(within(dialog).getByLabelText('Estimate (hours)'), '8');
    await user.click(within(dialog).getByRole('button', { name: 'Create allocation' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      intent: 'create',
      employeeId: OLENA_ID,
      projectId: ATLAS.id,
      startsOn: '2026-11-18',
    });
  });

  it('opens the form from selected days, with no «Book leave» (AC-03, AC-08)', async () => {
    renderPage(pageData(TODAY, ownDays()));
    const user = userEvent.setup();
    const days = screen.getAllByRole('button', { name: /^Select .* for Olena Kovalenko$/ });
    await user.click(days[2] as HTMLElement);
    const menu = await screen.findByRole('dialog', { name: 'Selected days' });
    expect(within(menu).queryByRole('button', { name: 'Book leave' })).toBeNull();
    await user.click(within(menu).getByRole('button', { name: 'New allocation' }));
    const dialog = await screen.findByRole('dialog', { name: 'New allocation' });
    within(dialog).getByText('Filled from your selection');
    expect((within(dialog).getByLabelText('Start date') as HTMLInputElement).value).toBe(
      '2026-11-18',
    );
  });
});

describe('own weeks with canEdit (AC-01, AC-03, AC-08)', () => {
  it('draws own work in the gesture layer, leave static, and opens «New allocation» from a week', async () => {
    renderPage({
      kind: 'schedule',
      weeks: 2,
      today: TODAY,
      schedule: { ...mySchedule(), canEdit: true, projectOptions: OPTIONS },
    });
    const work = screen.getByRole('button', { name: /^CRM discovery .*\. Open details$/ });
    expect(work.closest('[data-gesture-bar]')?.querySelector('[data-gesture-handle]')).toBeTruthy();
    const leave = screen.getByRole('button', { name: /^Sick leave, .*\. Open details$/ });
    expect(leave.closest('[data-gesture-bar]')).toBeNull();
    expect(screen.queryByText(READ_ONLY_NOTE)).toBeNull();

    const user = userEvent.setup();
    await user.click(
      screen.getByRole('button', { name: /^New allocation for Olena Kovalenko from W48/ }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'New allocation' });
    expect((within(dialog).getByLabelText('Start date') as HTMLInputElement).value).toBe(
      '2026-11-23',
    );
  });
});

describe('without canEdit the page stays read only (AC-13)', () => {
  it('draws no gesture layer, no edit control and keeps the read-only note', () => {
    renderPage(pageData(TODAY, ownDays({ canEdit: false, projectOptions: [] })));
    expect(document.querySelector('[data-gesture-bar]')).toBeNull();
    expect(
      screen.queryByRole('button', { name: /Open details|New allocation|^Select / }),
    ).toBeNull();
    // Under the desktop table and the phone cards, as before.
    expect(screen.getAllByText(READ_ONLY_NOTE)).toHaveLength(2);
  });
});

describe('phone views stay read only (AC-14)', () => {
  const renderAt = (element: React.ReactNode) => {
    const Stub = createRoutesStub([{ path: PATHS.mySchedule, Component: () => element }]);
    render(<Stub initialEntries={[PATHS.mySchedule]} />);
  };

  it('says on the day cards that changes are made on a larger screen', () => {
    renderAt(<MyDayCards view={ownDays()} today={TODAY} />);
    screen.getByText(PHONE_NOTE);
    expect(screen.queryByText(READ_ONLY_NOTE)).toBeNull();
    expect(screen.queryAllByRole('button')).toEqual([]);
  });

  it('says it under the phone timeline list too, and keeps the read-only note without canEdit', () => {
    const timeline = myTimelineByPerson();
    renderAt(<MyTimelineList data={{ ...timeline, canEdit: true }} />);
    screen.getByText(PHONE_NOTE);
    cleanup();
    renderAt(<MyTimelineList data={{ ...timeline, canEdit: false }} />);
    screen.getByText(READ_ONLY_NOTE);
  });
});
