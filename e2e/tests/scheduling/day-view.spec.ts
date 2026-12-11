import {
  type AllocationSeed,
  makeAllocation,
  makeEmployeeRecord,
  makeProject,
  makePublicHoliday,
  makeTeam,
  seedAllocations,
  seedEmployeeRecords,
  seedProjects,
  seedPublicHolidays,
  seedTeams,
} from '@arv/db/testing';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { withDb } from '../../db';
import { clickToOpen, open } from '../identity/session';
import {
  addDays,
  BOARD_TABLE,
  bookOrdinary,
  DAY_TABLE,
  dayName,
  effortSeed,
  expectNoAxeViolations,
  expectTextStates,
  fullDay,
  MY_DAY_TABLE,
  nextMonday,
  PLANNER_PERMISSIONS,
  resetWithSignedInUser,
  signIn,
  thisMonday,
  VIEW_WHOLE_BOARD,
  weekCell,
  weekName,
  zoomTo,
} from './support';

// Stage 1 of schedule-daily-view end to end: the board's day view (AC-01), a change started from
// selected days over booked time (AC-09), the day view read only for a viewer (AC-11), the
// resource's own day view (AC-12), and the accessibility audit of the day view (sad §10 QS-7).
// Since schedule-effort-allocations work is start + estimate in a queue (`effortSeed`): the
// overbooked-day warning (AC-06) is retired — a save asks no overbooking question and the queue
// makes room (D-16, AC-18, AC-03) — and bars show their estimate and span, not «4h/day» (T22).
// Since working-day-lunch the working window is 09:00–18:00 against 8 h of capacity: a full day
// holds 9 h and reads «Fully booked · 9/8», not overbooked (AC-02, AC-04).
// Dates follow today (UTC, as the web counts them).

const thisWednesday = addDays(thisMonday, 2);
const nextTuesday = addDays(nextMonday, 1);
const nextWednesday = addDays(nextMonday, 2);
const nextThursday = addDays(nextMonday, 3);
const nextFriday = addDays(nextMonday, 4);

/**
 * A signed-in user holding `permissions`, and the plan of AC-01: «Test Resource A» (team «Test Team
 * Core», 40h Monday to Friday, 09:00–18:00) on «Test Project Alpha» for 20 h from this Monday 09:00
 * (Monday and Tuesday 09:00–18:00, Wednesday 09:00–11:00), on annual leave next Thursday, with a public holiday next
 * Monday; «Test Resource B» (team «Test Team Other») free. «Test Project Beta» is open to plan on.
 */
function seedDayView(permissions: ReadonlyArray<string>) {
  return withDb(async (db) => {
    const { userId: by, token } = await resetWithSignedInUser(db, 'Test Planner', permissions);
    const [core, other] = await seedTeams(db, [
      makeTeam({ name: 'Test Team Core' }),
      makeTeam({ name: 'Test Team Other' }),
    ]);
    if (!core || !other) throw new Error('seedDayView: no teams');
    const [a] = await seedEmployeeRecords(db, [
      makeEmployeeRecord({ fullName: 'Test Resource A', teamId: core.id, lastChangedBy: by }),
      makeEmployeeRecord({ fullName: 'Test Resource B', teamId: other.id, lastChangedBy: by }),
    ]);
    const [alpha, beta, leave] = await seedProjects(db, [
      makeProject({ name: 'Test Project Alpha' }),
      makeProject({ name: 'Test Project Beta' }),
      makeProject({ name: 'Annual leave', type: 'leave' }),
    ]);
    if (!a || !alpha || !beta || !leave) throw new Error('seedDayView: no resource or project');
    await seedPublicHolidays(db, [makePublicHoliday({ holidayDate: nextMonday })]);
    await seedAllocations(db, [
      makeAllocation({
        employeeId: a.id,
        projectId: alpha.id,
        ...effortSeed(thisMonday, 20),
        lastChangedBy: by,
      }),
      makeAllocation({
        employeeId: a.id,
        projectId: leave.id,
        segments: [fullDay(nextThursday)],
        lastChangedBy: by,
      }),
    ]);
    return token;
  });
}

/**
 * A planner and «Test Resource A» with 24 h on «Test Project Alpha» from next Monday 09:00 (Monday
 * and Tuesday 9 h each, Wednesday to 15:00); «Test Resource C» free; «Test Project Beta» open to plan on.
 */
function seedPlanner() {
  return withDb(async (db) => {
    const { userId: by, token } = await resetWithSignedInUser(
      db,
      'Test Planner',
      PLANNER_PERMISSIONS,
    );
    const [a] = await seedEmployeeRecords(db, [
      makeEmployeeRecord({ fullName: 'Test Resource A', lastChangedBy: by }),
      makeEmployeeRecord({ fullName: 'Test Resource C', lastChangedBy: by }),
    ]);
    const [alpha] = await seedProjects(db, [
      makeProject({ name: 'Test Project Alpha' }),
      makeProject({ name: 'Test Project Beta' }),
    ]);
    if (!a || !alpha) throw new Error('seedPlanner: no resource or project');
    await seedAllocations(db, [
      makeAllocation({
        employeeId: a.id,
        projectId: alpha.id,
        ...effortSeed(nextMonday, 24),
        lastChangedBy: by,
      }),
    ]);
    return token;
  });
}

/**
 * A resource with no access roles, signed in as themselves: 18 h titled «API work» on «Test Project
 * Alpha» from next Monday 09:00 (Monday–Tuesday, 09:00–18:00), 9 h on «Test Project Beta» right
 * behind it on Wednesday, and annual leave next Thursday.
 */
function seedResource() {
  return withDb(async (db) => {
    const { userId: by, token } = await resetWithSignedInUser(db, 'Test Resource Own');
    const [me] = await seedEmployeeRecords(db, [
      makeEmployeeRecord({ fullName: 'Test Resource Own', userId: by, lastChangedBy: by }),
    ]);
    const [alpha, beta, leave] = await seedProjects(db, [
      makeProject({ name: 'Test Project Alpha' }),
      makeProject({ name: 'Test Project Beta' }),
      makeProject({ name: 'Annual leave', type: 'leave' }),
    ]);
    if (!me || !alpha || !beta || !leave) throw new Error('seedResource: no record or project');
    const allocate = (projectId: string, terms: Partial<AllocationSeed>) =>
      makeAllocation({ employeeId: me.id, projectId, segments: [], ...terms, lastChangedBy: by });
    await seedAllocations(db, [
      allocate(alpha.id, effortSeed(nextMonday, 18, 9 * 60, { title: 'API work' })),
      allocate(beta.id, effortSeed(nextWednesday, 9)),
      allocate(leave.id, { segments: [fullDay(nextThursday)] }),
    ]);
    return token;
  });
}

/** A resource-day on a day grid, by its accessible name «Name, Wed 2 Dec: …». */
const dayCell = (table: Locator, name: string, date: string) =>
  table.getByRole('cell', { name: new RegExp(`^${name}, ${dayName(date)}: `) });

/** The day's state as the cell's content carries it (`data-state`). */
const stateOf = (cell: Locator) => cell.locator('[data-state]').first();

/** The selectable-day button over a cell (editors only). */
const selectDay = (page: Page, name: string, date: string) =>
  page.getByRole('button', { name: `Select ${dayName(date)} for ${name}` });

test('a viewer switches the board to the day view and back, keeping the filters (AC-01)', async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL, await seedDayView([VIEW_WHOLE_BOARD]));

  // The weekly board, narrowed to one team (the board opens on days: T35, S-1).
  await open(page, '/schedule?zoom=week');
  await expect(page.getByRole('table', { name: BOARD_TABLE })).toBeVisible();
  await page.getByRole('button', { name: /^Team / }).click();
  await page.getByRole('menuitemradio', { name: 'Test Team Core' }).click();
  await expect(page).toHaveURL(/[?&]team=/);
  // The filter menu stays open on a choice; close it.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toBeHidden();
  const team = new URL(page.url()).searchParams.get('team');
  await expect(page.getByRole('table', { name: BOARD_TABLE })).not.toContainText('Test Resource B');

  // Days: one week from the first week the board showed (this week), one column per day; the
  // default zoom and window stay out of the URL (AC-02 as amended, T35 S-1).
  await zoomTo(page, 'Days');
  const days = page.getByRole('table', { name: DAY_TABLE });
  await expect(days).toBeVisible();
  await expect(page).not.toHaveURL(/[?&]zoom=/);
  expect(new URL(page.url()).searchParams.get('team')).toBe(team);
  await expect(days.getByRole('columnheader')).toHaveCount(1 + 7);
  // Two weeks, to see next week's holiday and leave too.
  await page
    .getByRole('navigation', { name: 'Number of weeks' })
    .getByRole('link', { name: '2 weeks' })
    .click();
  await expect(page).toHaveURL(/[?&]weeks=2/);
  // The zoom also offers «Day», the one-day timeline (stage 3, AC-21), keeping the filter.
  await expect(
    page
      .getByRole('navigation', { name: 'Zoom level' })
      .getByRole('link', { name: 'Day', exact: true }),
  ).toHaveAttribute('href', new RegExp(`^/schedule/timeline\\?.*team=${team}`));
  const headers = days.getByRole('columnheader');
  await expect(headers).toHaveCount(1 + 14);
  await expect(headers.nth(1)).toHaveAttribute('title', new RegExp(`^${dayName(thisMonday)} `));
  await expect(headers.nth(14)).toHaveAttribute(
    'title',
    new RegExp(`^${dayName(addDays(thisMonday, 13))} `),
  );
  // The team filter keeps applying.
  await expect(days).toContainText('Test Resource A');
  await expect(days).not.toContainText('Test Resource B');

  // Allocated against daily capacity: Monday holds its whole 09:00–18:00 window, 9h of 8h, fully
  // booked and not overbooked (working-day-lunch AC-02, AC-04); the 20 h end Wednesday 11:00, 2h of
  // 8h that day.
  const a = 'Test Resource A';
  const monday = stateOf(dayCell(days, a, thisMonday));
  await expect(monday).toHaveAttribute('data-state', 'fully-booked');
  await expect(monday).toContainText('Fully booked');
  await expect(monday).toContainText('9/8');
  await expect(monday).not.toContainText('over');
  const wednesday = stateOf(dayCell(days, a, addDays(thisMonday, 2)));
  await expect(wednesday).toHaveAttribute('data-state', 'partly-booked');
  await expect(wednesday).toContainText('2/8');
  // The public holiday and the weekend are non-working; the leave day is «away».
  await expect(stateOf(dayCell(days, a, nextMonday))).toHaveAttribute('data-state', 'non-working');
  await expect(stateOf(dayCell(days, a, addDays(thisMonday, 5)))).toHaveAttribute(
    'data-state',
    'non-working',
  );
  const leaveDay = stateOf(dayCell(days, a, nextThursday));
  await expect(leaveDay).toHaveAttribute('data-state', 'away');
  await expect(leaveDay).toContainText('Away');
  // The allocation is one bar on its project row, with its estimate and its span to the hour
  // (schedule-effort-allocations T17); the leave is its own bar on the leave row, «Away» for a
  // viewer who may not see leave types.
  await expect(
    days.getByRole('button', {
      name: new RegExp(
        `^Test Project Alpha 20h estimate, ${dayName(thisMonday)} 09:00 – ${dayName(thisWednesday)} 11:00\\. Open details$`,
      ),
    }),
  ).toBeVisible();
  await expect(days.getByRole('rowheader', { name: `${a} · Test Project Alpha` })).toBeVisible();
  await expect(days.getByRole('rowheader', { name: `${a} · Leave` })).toBeVisible();
  await expect(
    days.getByRole('button', { name: `Away, ${dayName(nextThursday)}. Open details` }),
  ).toBeVisible();
  await expectTextStates(page, DAY_TABLE, 14);

  // Move the window a week on, then back to weeks: the board starts at the day view's first week,
  // with the same filter.
  await page.getByRole('link', { name: 'Next week' }).click();
  await expect(headers.nth(1)).toHaveAttribute('title', new RegExp(`^${dayName(nextMonday)} `));
  await zoomTo(page, 'Weeks');
  const board = page.getByRole('table', { name: BOARD_TABLE });
  await expect(board).toBeVisible();
  expect(new URL(page.url()).searchParams.get('zoom')).toBe('week');
  expect(new URL(page.url()).searchParams.get('team')).toBe(team);
  const firstWeek = board.getByRole('cell', { name: /^Test Resource A, W\d+ \d{4}: / }).first();
  await expect(firstWeek).toHaveAttribute(
    'aria-label',
    new RegExp(`^Test Resource A, ${weekName(nextMonday)}: `),
  );
  await expect(board).not.toContainText('Test Resource B');
});

test('a planner books selected days over booked time: no overbooking question, the queue splits around it (AC-09; schedule-effort-allocations AC-03, AC-18)', async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL, await seedPlanner());
  await open(page, `/schedule?from=${nextMonday}&weeks=2`);
  const days = page.getByRole('table', { name: DAY_TABLE });
  await expect(days).toBeVisible();
  const a = 'Test Resource A';

  // Select Wednesday and Thursday in A's row and start an allocation from them.
  const menu = page.getByRole('dialog', { name: 'Selected days' });
  await clickToOpen(selectDay(page, a, nextWednesday), menu);
  await selectDay(page, a, nextThursday).click({ modifiers: ['Shift'] });
  await expect(menu).toContainText(
    `${a} · ${dayName(nextWednesday)} – ${dayName(nextThursday)} · 2 working days`,
  );
  const dialog = page.getByRole('dialog', { name: 'New allocation' });
  await menu.getByRole('button', { name: 'New allocation' }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Resource')).toContainText(a);
  // Wednesday 09:00 and the two days' capacity (16 h, working-day-lunch open question 4), though
  // Wednesday is booked (AC-13).
  await expect(dialog.getByLabel('Start date', { exact: true })).toHaveValue(nextWednesday);
  await expect(dialog.getByLabel('Start time', { exact: true })).toHaveValue('09:00');
  await expect(dialog.getByLabel('Estimate (hours)', { exact: true })).toHaveValue('16');
  await dialog.getByLabel('Project').click();
  await page.getByRole('option', { name: 'Test Project Beta' }).click();
  await bookOrdinary(dialog);
  await dialog.getByRole('button', { name: 'Create allocation' }).click();

  // Saved with no overbooking question (AC-18): Alpha's Wednesday part moved behind Beta, which
  // runs Wednesday 09:00–18:00 and Thursday to 16:00 over the 09:00–18:00 window.
  const saved = page.getByRole('dialog', { name: 'Allocation created' });
  await expect(saved).toBeVisible();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(saved.getByRole('table', { name: 'Moved allocations' })).toContainText(
    'Test Project Alpha',
  );
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('status').filter({ hasText: `Allocated ${a}` })).toHaveText(
    `Allocated ${a} to Test Project Beta.`,
  );
  await expect(dialog).toBeHidden();

  // Alpha Monday–Tuesday, Beta Wednesday to Thursday 16:00, Alpha's rest (6 h) from Thursday 16:00
  // to Friday 13:00, one allocation per day (schedule-effort-allocations D-22): Monday to Thursday
  // hold their 9 h window, none over (AC-03; working-day-lunch AC-04).
  const at = (date: string, time: string) => `${dayName(date)} ${time}`;
  const bar = (project: string, hours: number, from: string, to: string) =>
    days.getByRole('button', {
      name: `${project} ${hours}h estimate, ${from} – ${to}. Open details`,
    });
  for (const [project, hours, date, from, to] of [
    ['Test Project Alpha', 9, nextMonday, '09:00', '18:00'],
    ['Test Project Alpha', 9, nextTuesday, '09:00', '18:00'],
    ['Test Project Beta', 9, nextWednesday, '09:00', '18:00'],
    ['Test Project Beta', 7, nextThursday, '09:00', '16:00'],
    ['Test Project Alpha', 2, nextThursday, '16:00', '18:00'],
    ['Test Project Alpha', 4, nextFriday, '09:00', '13:00'],
  ] as const) {
    await expect(bar(project, hours, at(date, from), at(date, to))).toBeVisible();
  }
  for (const date of [nextMonday, nextTuesday, nextWednesday, nextThursday]) {
    await expect(stateOf(dayCell(days, a, date))).toContainText('Fully booked');
    await expect(stateOf(dayCell(days, a, date))).toContainText('9/8');
  }
  await expect(stateOf(dayCell(days, a, nextFriday))).toContainText('4/8');
  await expect(days.locator('[data-state="overbooked"]')).toHaveCount(0);
  await expectTextStates(page, DAY_TABLE, 14);

  // The weekly board shows that week as 40/40, fully booked.
  await zoomTo(page, 'Weeks');
  const week = weekCell(page.getByRole('table', { name: BOARD_TABLE }), a, nextMonday);
  await expect(week).toContainText('Fully booked');
  await expect(week).toContainText('40/40');
});

test('a planner selects days to open the allocation form filled in, and saves it (AC-09; schedule-effort-allocations AC-13)', async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL, await seedPlanner());
  await open(page, `/schedule?from=${nextMonday}&weeks=2`);
  const days = page.getByRole('table', { name: DAY_TABLE });
  await expect(days).toBeVisible();
  const c = 'Test Resource C';

  // Tuesday to Thursday next week in C's row: one continuous range.
  const menu = page.getByRole('dialog', { name: 'Selected days' });
  await clickToOpen(selectDay(page, c, nextTuesday), menu);
  await selectDay(page, c, nextThursday).click({ modifiers: ['Shift'] });
  for (const date of [nextTuesday, nextWednesday, nextThursday]) {
    await expect(selectDay(page, c, date)).toHaveAttribute('aria-pressed', 'true');
  }
  await expect(selectDay(page, c, nextMonday)).toHaveAttribute('aria-pressed', 'false');
  await expect(menu).toContainText(
    `${c} · ${dayName(nextTuesday)} – ${dayName(nextThursday)} · 3 working days`,
  );

  // The form opens with that resource, the start at Tuesday's working-day start and the three
  // days' capacity as the estimate (schedule-effort-allocations AC-13; working-day-lunch open
  // question 4: 24 h, not their 27 h window).
  const dialog = page.getByRole('dialog', { name: 'New allocation' });
  await menu.getByRole('button', { name: 'New allocation' }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Filled from your selection');
  await expect(dialog.getByLabel('Resource')).toContainText(c);
  await expect(dialog.getByLabel('Start date', { exact: true })).toHaveValue(nextTuesday);
  await expect(dialog.getByLabel('Start time', { exact: true })).toHaveValue('09:00');
  await expect(dialog.getByLabel('Estimate (hours)', { exact: true })).toHaveValue('24');
  await dialog.getByLabel('Project').click();
  await page.getByRole('option', { name: 'Test Project Beta' }).click();
  await bookOrdinary(dialog);
  await dialog.getByRole('button', { name: 'Create allocation' }).click();

  // Saved: the form shows where it runs, and the bars sit on C's Beta row: 24 h over 09:00–18:00
  // days end Thursday 15:00, one allocation per day (schedule-effort-allocations D-22).
  await expect(page.getByRole('dialog', { name: 'Allocation created' })).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('status').filter({ hasText: `Allocated ${c}` })).toHaveText(
    `Allocated ${c} to Test Project Beta.`,
  );
  for (const [hours, date, to] of [
    [9, nextTuesday, '18:00'],
    [9, nextWednesday, '18:00'],
    [6, nextThursday, '15:00'],
  ] as const) {
    await expect(
      days.getByRole('button', {
        name: `Test Project Beta ${hours}h estimate, ${dayName(date)} 09:00 – ${dayName(date)} ${to}. Open details`,
      }),
    ).toBeVisible();
  }
  await expect(days.getByRole('rowheader', { name: `${c} · Test Project Beta` })).toBeVisible();
  for (const date of [nextTuesday, nextWednesday]) {
    await expect(stateOf(dayCell(days, c, date))).toContainText('9/8');
  }
  await expect(stateOf(dayCell(days, c, nextThursday))).toContainText('6/8');
  await expect(stateOf(dayCell(days, c, nextMonday))).toContainText('0/8');
  await expect(stateOf(dayCell(days, c, addDays(nextMonday, 4)))).toContainText('0/8');
});

test('a viewer without edit-allocations gets the day view read only (AC-11)', async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL, await seedDayView([VIEW_WHOLE_BOARD]));
  await open(page, `/schedule?from=${thisMonday}&weeks=2`);
  const days = page.getByRole('table', { name: DAY_TABLE });
  await expect(days).toBeVisible();
  const a = 'Test Resource A';

  // No way to start a change: no selectable days, no «New allocation» or «Book leave».
  await expect(days.locator('[data-day-select]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'New allocation' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Book leave' })).toHaveCount(0);

  // Clicking and dragging across days opens nothing.
  const tuesday = dayCell(days, a, nextTuesday);
  await tuesday.click();
  await tuesday.dragTo(dayCell(days, a, nextWednesday));
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Clicking the bar shows its details read only: start, end, estimate — no edit, no remove.
  const bar = days.getByRole('button', {
    name: `Test Project Alpha 20h estimate, ${dayName(thisMonday)} 09:00 – ${dayName(thisWednesday)} 11:00. Open details`,
  });
  const details = page.getByRole('dialog', { name: 'Test Project Alpha' });
  await clickToOpen(bar, details);
  await expect(details).toContainText(`Start${dayName(thisMonday)}, 09:00`);
  await expect(details).toContainText(`End${dayName(thisWednesday)}, 11:00`);
  await expect(details).toContainText('Estimate20h');
  await expect(details.getByRole('button', { name: 'Edit' })).toHaveCount(0);
  await expect(details.getByRole('button', { name: 'Remove' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(details).toBeHidden();

  // Trying to drag the bar moves nothing: after a reload the plan is the same.
  await bar.dragTo(dayCell(days, a, addDays(nextMonday, 4)));
  await expect(page.getByRole('dialog', { name: /allocation/i })).toHaveCount(0);
  await open(page, `/schedule?from=${thisMonday}&weeks=2`);
  await expect(bar).toBeVisible();
  await expect(stateOf(dayCell(days, a, addDays(thisMonday, 2)))).toContainText('2/8');
});

test('a resource sees their own day view in project rows with titles and their leave type, and may edit their own work (AC-12; schedule-effort-allocations AC-15, AC-16; own-schedule-editing AC-01, AC-14)', async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL, await seedResource());
  await open(page, '/schedule/mine');
  await zoomTo(page, 'Days');
  const days = page.getByRole('table', { name: MY_DAY_TABLE });
  await expect(days).toBeVisible();
  await expect(page).toHaveURL(/[?&]zoom=day/);

  // One week by default, day by day, on every device (AC-12 as amended 2026-12-09); the default
  // stays out of the URL. Two weeks, to see next week's work and leave.
  await expect(days.getByRole('columnheader')).toHaveCount(1 + 7);
  await expect(page).not.toHaveURL(/[?&]weeks=/);
  await page
    .getByRole('navigation', { name: 'Zoom: number of week columns' })
    .getByRole('link', { name: '2 weeks' })
    .click();
  await expect(page).toHaveURL(/[?&]weeks=2/);
  await expect(days.getByRole('columnheader')).toHaveCount(1 + 14);
  const me = 'Test Resource Own';
  // Their days full, their own leave type, and one row per project with the bars' titles and
  // estimates (AC-15, AC-16).
  for (const date of [nextMonday, nextTuesday, nextWednesday]) {
    await expect(stateOf(dayCell(days, me, date))).toContainText('9/8');
  }
  await expect(stateOf(dayCell(days, me, nextThursday))).toHaveAttribute('data-state', 'away');
  await expect(days.locator('[data-bar="leave"]')).toContainText('Annual leave');
  // Own work bars open their details (own-schedule-editing T08), so they are buttons.
  const api = days.getByRole('button', {
    name: `API work 18h estimate, Test Project Alpha, ${dayName(nextMonday)} 09:00 – ${dayName(nextTuesday)} 18:00. Open details`,
  });
  await expect(api).toContainText('API work');
  await expect(api).toContainText('18h');
  await expect(
    days.getByRole('button', {
      name: `Test Project Beta 9h estimate, ${dayName(nextWednesday)} 09:00 – ${dayName(nextWednesday)} 18:00. Open details`,
    }),
  ).toBeVisible();
  // The editable rows are the board's person rows (own-schedule-editing T08): headers read
  // «<person> · <project>».
  for (const row of ['Test Project Alpha', 'Test Project Beta', 'Leave']) {
    await expect(days.getByRole('rowheader', { name: `${me} · ${row}`, exact: true })).toHaveCount(
      1,
    );
  }
  await expectTextStates(page, MY_DAY_TABLE, 14);

  // Their own work is editable on a desktop (own-schedule-editing AC-01, AC-03, AC-08, AC-14):
  // days can be selected, «New allocation» is offered, leave can't be booked here, and the
  // read-only note is gone.
  await expect(selectDay(page, me, nextMonday)).toBeVisible();
  await expect(page.getByRole('button', { name: 'New allocation', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Book leave/ })).toHaveCount(0);
  await expect(page.getByText('Your schedule is read-only.')).toHaveCount(0);

  // The window: one to four weeks.
  await page.getByRole('link', { name: '4 weeks' }).click();
  await expect(days.getByRole('columnheader')).toHaveCount(1 + 28);
  await expectNoAxeViolations(page);

  // The own weeks show the same project rows, editable as well (AC-15; own-schedule-editing AC-01).
  await zoomTo(page, 'Weeks');
  const weeks = page.getByRole('table', { name: 'My schedule, one column per week' });
  await expect(weeks).toBeVisible();
  await expect(
    weeks.getByRole('button', { name: /^API work 18h estimate, Test Project Alpha, / }),
  ).toBeVisible();
  await expect(
    weeks.getByRole('button', { name: /^Test Project Beta 9h estimate, .*\. Open details$/ }),
  ).toBeVisible();
  await expect(
    weeks.getByRole('button', { name: /^New allocation for Test Resource Own from W/ }).first(),
  ).toBeVisible();
  await expectNoAxeViolations(page);
});

test('the day view passes the accessibility audit in light and dark (QS-7)', async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL, await seedDayView(PLANNER_PERMISSIONS));
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await open(page, `/schedule?from=${thisMonday}&weeks=2`);
    const days = page.getByRole('table', { name: DAY_TABLE });
    await expect(days).toBeVisible();
    // Audited with the states the day view draws in colour: full, partly booked, free,
    // non-working and away (overbooked and booked twice no longer arise from a save, AC-18).
    const a = 'Test Resource A';
    await expect(stateOf(dayCell(days, a, thisMonday))).toHaveAttribute(
      'data-state',
      'fully-booked',
    );
    await expect(stateOf(dayCell(days, a, thisWednesday))).toHaveAttribute(
      'data-state',
      'partly-booked',
    );
    await expect(stateOf(dayCell(days, a, nextThursday))).toHaveAttribute('data-state', 'away');
    if (colorScheme === 'dark') await expect(page.locator('html')).toHaveClass(/\bdark\b/);
    else await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
    await expectNoAxeViolations(page);
  }
  // And with a selection and its menu open, and grouped by project.
  const menu = page.getByRole('dialog', { name: 'Selected days' });
  await clickToOpen(selectDay(page, 'Test Resource B', nextTuesday), menu);
  await expectNoAxeViolations(page);
  await open(page, `/schedule?from=${thisMonday}&weeks=2&view=project`);
  await expect(
    page.getByRole('table', { name: 'Schedule by project, one column per day' }),
  ).toBeVisible();
  await expectNoAxeViolations(page);
});
