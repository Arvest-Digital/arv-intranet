import {
  makeAllocation,
  makeEmployeeRecord,
  makeProject,
  makeTeam,
  type SegmentSeed,
  seedAllocations,
  seedEmployeeRecords,
  seedProjects,
  seedTeams,
} from '@arv/db/testing';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { withDb } from '../../db';
import { clickToOpen, open } from '../identity/session';
import {
  addDays,
  BOARD_TABLE,
  DAY_TABLE,
  dayName,
  expectNoAxeViolations,
  fullDay,
  hoursPerDay,
  MY_DAY_TABLE,
  nextMonday,
  PLANNER_PERMISSIONS,
  resetWithSignedInUser,
  signIn,
  VIEW_WHOLE_BOARD,
  weekCell,
  zoomTo,
} from './support';

// Stage 3 of schedule-daily-view end to end: the board's one-day timeline (AC-21), a booking with
// a time that overlaps another, warned and confirmed, then marked (AC-25), a working-day start
// change moving the working hours on the timeline (AC-27), the resource's own timeline (AC-30),
// and the accessibility audit of both timelines (sad §10 QS-7). The 390 px check of the own
// timeline stays manual (QS-8); the vertical list is only asserted to be what a phone gets.

const MANAGE_EMPLOYEE_RECORDS = 'org:manage-employee-records';

const nextTuesday = addDays(nextMonday, 1);
const nextWednesday = addDays(nextMonday, 2);
const nextFriday = addDays(nextMonday, 4);

/** «Tue 1 Dec 2026», as the timeline names its day. */
const timelineDay = (date: string) => `${dayName(date)} ${date.slice(0, 4)}`;

/** The board's timeline table for `date`. */
const timelineTable = (page: Page, date: string) =>
  page.getByRole('table', { name: `Timeline for ${timelineDay(date)}, one row per person` });

/** A person's row on a timeline, by the row header that names them. */
const personRow = (table: Locator, name: string | RegExp) =>
  table.getByRole('row').filter({ has: table.page().getByRole('rowheader', { name }) });

/** A block on the timeline, by its accessible name «Project, 4h, 09:00–13:00…. Open details». */
const block = (table: Locator, label: string) =>
  table.getByRole('button', { name: `${label}. Open details` });

/** The day's figure cell at the row end, «Name, Tue 1 Dec 2026: …». */
const figureCell = (table: Locator, name: string, date: string) =>
  table.getByRole('cell', { name: new RegExp(`^${name}, ${timelineDay(date)}: `) });

/**
 * The «Booked twice HH:MM–HH:MM» note under a row's track (the figure cell carries the bare mark,
 * named for screen readers only).
 */
const overlapNote = (row: Locator) =>
  row.locator('[data-mark="booked-twice"]').filter({ hasText: /Booked twice \d/ });

/** A resource-day on a day grid, by its accessible name «Name, Wed 2 Dec: …». */
const dayCell = (table: Locator, name: string, date: string) =>
  table.getByRole('cell', { name: new RegExp(`^${name}, ${dayName(date)}: `) });

/** The day header link that opens a day on the timeline (board and own day view). */
const openTimeline = (page: Page, date: string) =>
  page.getByRole('link', { name: `${dayName(date)}, open the timeline` });

/**
 * A viewer and the plan of AC-21 next Tuesday: «Test Resource A» (team «Test Team Core», 40h Monday
 * to Friday from 09:00) on «Test Project Alpha» 09:00–13:00 and «Test Project Beta» 14:00–16:00, on
 * annual leave next Wednesday; «Test Resource B» (team «Test Team Other») on «Test Project Beta»
 * 17:00–19:00 next Tuesday, outside their working hours, which widens the axis to 19:00.
 * `overlap` adds «Test Project Gamma» 12:00–13:00 for A, booked twice with Alpha (for the audit).
 */
function seedTimeline(
  permissions: ReadonlyArray<string>,
  { overlap = false }: { overlap?: boolean } = {},
) {
  return withDb(async (db) => {
    const { userId: by, token } = await resetWithSignedInUser(db, 'Test Viewer', permissions);
    const [core, other] = await seedTeams(db, [
      makeTeam({ name: 'Test Team Core' }),
      makeTeam({ name: 'Test Team Other' }),
    ]);
    if (!core || !other) throw new Error('seedTimeline: no teams');
    const [a, b] = await seedEmployeeRecords(db, [
      makeEmployeeRecord({ fullName: 'Test Resource A', teamId: core.id, lastChangedBy: by }),
      makeEmployeeRecord({ fullName: 'Test Resource B', teamId: other.id, lastChangedBy: by }),
    ]);
    const [alpha, beta, gamma, leave] = await seedProjects(db, [
      makeProject({ name: 'Test Project Alpha' }),
      makeProject({ name: 'Test Project Beta' }),
      makeProject({ name: 'Test Project Gamma' }),
      makeProject({ name: 'Annual leave', type: 'leave' }),
    ]);
    if (!a || !b || !alpha || !beta || !gamma || !leave) {
      throw new Error('seedTimeline: no resource or project');
    }
    const allocate = (employeeId: string, projectId: string, segment: SegmentSeed) =>
      makeAllocation({ employeeId, projectId, segments: [segment], lastChangedBy: by });
    await seedAllocations(db, [
      allocate(a.id, alpha.id, hoursPerDay(4, nextTuesday, nextTuesday)),
      allocate(a.id, beta.id, hoursPerDay(2, nextTuesday, nextTuesday, 14 * 60)),
      allocate(a.id, leave.id, fullDay(nextWednesday)),
      allocate(b.id, beta.id, hoursPerDay(2, nextTuesday, nextTuesday, 17 * 60)),
      ...(overlap
        ? [allocate(a.id, gamma.id, hoursPerDay(1, nextTuesday, nextTuesday, 12 * 60))]
        : []),
    ]);
    return token;
  });
}

/** A planner and «Test Resource A» on «Test Project Alpha» 09:00–13:00 every working day next week. */
function seedPlanner() {
  return withDb(async (db) => {
    const { userId: by, token } = await resetWithSignedInUser(
      db,
      'Test Planner',
      PLANNER_PERMISSIONS,
    );
    const [a] = await seedEmployeeRecords(db, [
      makeEmployeeRecord({ fullName: 'Test Resource A', lastChangedBy: by }),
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
        segments: [hoursPerDay(4, nextMonday, nextFriday)],
        lastChangedBy: by,
      }),
    ]);
    return token;
  });
}

/**
 * Someone who manages employee records and views the board; «Test Resource A» (40h Monday to
 * Friday, working day from 09:00) on «Test Project Alpha» 09:00–13:00 next Tuesday.
 */
function seedRecordManager() {
  return withDb(async (db) => {
    const { userId: by, token } = await resetWithSignedInUser(db, 'Test Manager', [
      VIEW_WHOLE_BOARD,
      MANAGE_EMPLOYEE_RECORDS,
    ]);
    const [a] = await seedEmployeeRecords(db, [
      makeEmployeeRecord({ fullName: 'Test Resource A', lastChangedBy: by }),
    ]);
    const [alpha] = await seedProjects(db, [makeProject({ name: 'Test Project Alpha' })]);
    if (!a || !alpha) throw new Error('seedRecordManager: no resource or project');
    await seedAllocations(db, [
      makeAllocation({
        employeeId: a.id,
        projectId: alpha.id,
        segments: [hoursPerDay(4, nextTuesday, nextTuesday)],
        lastChangedBy: by,
      }),
    ]);
    return token;
  });
}

/**
 * A resource with no access roles, signed in as themselves: next Tuesday «Test Project Alpha»
 * 09:00–13:00 and «Test Project Beta» 12:00–14:00 (booked twice 12:00–13:00), and annual leave
 * next Wednesday.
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
    const allocate = (projectId: string, segment: SegmentSeed) =>
      makeAllocation({ employeeId: me.id, projectId, segments: [segment], lastChangedBy: by });
    await seedAllocations(db, [
      allocate(alpha.id, hoursPerDay(4, nextTuesday, nextTuesday)),
      allocate(beta.id, hoursPerDay(2, nextTuesday, nextTuesday, 12 * 60)),
      allocate(leave.id, fullDay(nextWednesday)),
    ]);
    return token;
  });
}

test('a viewer opens a day on the timeline from the day view, steps a day and filters (AC-21)', async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL, await seedTimeline([VIEW_WHOLE_BOARD]));

  // From the day view, the day's header opens it on the timeline.
  await open(page, `/schedule?zoom=day&from=${nextMonday}`);
  await expect(page.getByRole('table', { name: DAY_TABLE })).toBeVisible();
  await openTimeline(page, nextTuesday).click();
  await expect(page).toHaveURL(new RegExp(`/schedule/timeline\\?date=${nextTuesday}$`));
  const timeline = timelineTable(page, nextTuesday);
  await expect(timeline).toBeVisible();
  await expect(
    page
      .getByRole('navigation', { name: 'Zoom level' })
      .getByRole('link', { name: 'Day', exact: true }),
  ).toHaveAttribute('aria-current', 'true');

  // A's row: working hours 09:00–17:00, the two blocks at their times with project and hours,
  // «6/8», and free time 13:00–14:00 and 16:00–17:00.
  const a = personRow(timeline, /^Test Resource A/);
  await expect(a.locator('[data-mark="working-hours"]')).toHaveText('Working hours09:00–17:00');
  await expect(block(a, 'Test Project Alpha, 4h, 09:00–13:00')).toBeVisible();
  await expect(block(a, 'Test Project Alpha, 4h, 09:00–13:00')).toContainText('Test Project Alpha');
  await expect(block(a, 'Test Project Beta, 2h, 14:00–16:00')).toBeVisible();
  await expect(figureCell(timeline, 'Test Resource A', nextTuesday)).toContainText('6/8');
  const free = a.locator('[data-mark="free"]');
  await expect(free).toHaveCount(2);
  await expect(free.nth(0)).toHaveAttribute('title', 'Free 13:00–14:00');
  await expect(free.nth(1)).toHaveAttribute('title', 'Free 16:00–17:00');
  // B's work after hours is drawn at its time, marked, and widens the axis past 18:00.
  const b = personRow(timeline, /^Test Resource B/);
  await expect(block(b, 'Test Project Beta, 2h, 17:00–19:00, outside working hours')).toBeVisible();
  await expect(
    timeline.getByRole('columnheader', { name: 'Time of day 08:00–19:00' }),
  ).toBeVisible();

  // The block opens its details read only.
  const details = page.getByRole('dialog', { name: 'Test Project Alpha' });
  await clickToOpen(block(a, 'Test Project Alpha, 4h, 09:00–13:00'), details);
  await expect(details).toContainText('The timeline is view only.');
  await expect(details.getByRole('button', { name: /Edit|Remove/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(details).toBeHidden();

  // One day on: A is away (no leave type without see-leave-reasons); and back.
  await page.getByRole('link', { name: 'Next day' }).click();
  await expect(page).toHaveURL(new RegExp(`date=${nextWednesday}`));
  const wednesday = timelineTable(page, nextWednesday);
  await expect(
    block(personRow(wednesday, /^Test Resource A/), 'Away, 8h, 09:00–17:00'),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Previous day' }).click();
  await expect(timeline).toBeVisible();

  // The team filter applies: only Core, and the axis is back to 08:00–18:00.
  await page.getByRole('button', { name: /^Team / }).click();
  await page.getByRole('menuitemradio', { name: 'Test Team Core' }).click();
  await expect(page).toHaveURL(/[?&]team=/);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toBeHidden();
  await expect(timeline).not.toContainText('Test Resource B');
  await expect(timeline).toContainText('Test Resource A');
  await expect(
    timeline.getByRole('columnheader', { name: 'Time of day 08:00–18:00' }),
  ).toBeVisible();

  // Back to the day view: the filter still applies there.
  await page
    .getByRole('navigation', { name: 'Zoom level' })
    .getByRole('link', { name: 'Days' })
    .click();
  const days = page.getByRole('table', { name: DAY_TABLE });
  await expect(days).toBeVisible();
  await expect(page).toHaveURL(/[?&]team=/);
  await expect(days).not.toContainText('Test Resource B');

  // A day past the limits of AC-02, asked for by link, is not shown, with the explanation.
  await open(page, `/schedule/timeline?date=${addDays(nextMonday, 7 * 60)}`);
  await expect(page.getByText('This view can’t be shown')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open today’s timeline' })).toBeVisible();
});

test('a planner books a time that overlaps, is warned, confirms, and the overlap is marked (AC-25)', async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL, await seedPlanner());
  await open(page, `/schedule?zoom=day&from=${nextMonday}`);
  const days = page.getByRole('table', { name: DAY_TABLE });
  await expect(days).toBeVisible();
  const a = 'Test Resource A';

  // Next Tuesday 11:00–12:00 on Beta: within the day's 8h, but over Alpha's 09:00–13:00.
  const menu = page.getByRole('dialog', { name: 'Selected days' });
  await clickToOpen(
    page.getByRole('button', { name: `Select ${dayName(nextTuesday)} for ${a}` }),
    menu,
  );
  const dialog = page.getByRole('dialog', { name: 'New allocation' });
  await menu.getByRole('button', { name: 'New allocation' }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Start', { exact: true })).toHaveValue(nextTuesday);
  await expect(dialog.getByLabel('End', { exact: true })).toHaveValue(nextTuesday);
  await dialog.getByLabel('Project').click();
  await page.getByRole('option', { name: 'Test Project Beta' }).click();
  await dialog.getByLabel('Start time', { exact: true }).fill('11:00');
  await dialog.getByLabel('End time', { exact: true }).fill('12:00');
  await expect(dialog).toContainText('1h per day · 1 weekday · 1h in total');
  await dialog.getByRole('button', { name: 'Create allocation' }).click();

  // Warned: booked twice on Tuesday 11:00–12:00, both projects named; nothing saved yet.
  const confirm = page.getByRole('alertdialog', { name: 'Test will be booked twice' });
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText('Test will be booked twice on 1 day.');
  await expect(confirm.getByRole('table', { name: 'Overbooked days' })).toHaveCount(0);
  const overlaps = confirm.getByRole('table', { name: 'Booked twice' }).getByRole('row');
  await expect(overlaps).toHaveCount(1 + 1);
  const [weekday, day, month] = dayName(nextTuesday).split(' ');
  await expect(overlaps.nth(1)).toContainText(`${weekday} ${day} ${month}`);
  await expect(overlaps.nth(1)).toContainText('11:00–12:00');
  await expect(overlaps.nth(1)).toContainText('Test Project Alpha');
  await expect(overlaps.nth(1)).toContainText('Test Project Beta');
  await confirm.getByRole('button', { name: 'Save anyway' }).click();

  await expect(page.getByRole('status').filter({ hasText: `Allocated ${a}` })).toHaveText(
    `Allocated ${a} to Test Project Beta.`,
  );
  await expect(dialog).toBeHidden();

  // The day view marks Tuesday booked twice, and no other day; 5/8, not overbooked.
  const tuesday = dayCell(days, a, nextTuesday);
  await expect(tuesday.locator('[data-mark="booked-twice"]')).toHaveCount(1);
  await expect(tuesday.locator('[data-state]').first()).toContainText('5/8');
  await expect(tuesday.locator('[data-state]').first()).toHaveAttribute(
    'data-state',
    'partly-booked',
  );
  for (const date of [nextMonday, nextWednesday]) {
    await expect(dayCell(days, a, date).locator('[data-mark="booked-twice"]')).toHaveCount(0);
  }

  // The timeline marks the overlap at its time, on both blocks.
  await openTimeline(page, nextTuesday).click();
  const timeline = timelineTable(page, nextTuesday);
  await expect(timeline).toBeVisible();
  const row = personRow(timeline, /^Test Resource A/);
  await expect(overlapNote(row)).toHaveText('Booked twice 11:00–12:00');
  await expect(
    figureCell(timeline, a, nextTuesday).locator('[data-mark="booked-twice"]'),
  ).toHaveCount(1);
  await expect(block(row, 'Test Project Alpha, 4h, 09:00–13:00, booked twice')).toBeVisible();
  await expect(block(row, 'Test Project Beta, 1h, 11:00–12:00, booked twice')).toBeVisible();
  await expect(figureCell(timeline, a, nextTuesday)).toContainText('5/8');

  // The weekly board does not change: 21h of 40h, not overbooked.
  await page
    .getByRole('navigation', { name: 'Zoom level' })
    .getByRole('link', { name: 'Weeks' })
    .click();
  const week = weekCell(page.getByRole('table', { name: BOARD_TABLE }), a, nextMonday);
  await expect(week).toContainText('21/40');
  await expect(week).not.toContainText('Overbooked');
});

test('moving the working-day start to 08:00 moves the working hours on the timeline, not the allocations (AC-27)', async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL, await seedRecordManager());
  const a = 'Test Resource A';

  await open(page, `/schedule/timeline?date=${nextTuesday}`);
  const timeline = timelineTable(page, nextTuesday);
  const row = personRow(timeline, /^Test Resource A/);
  await expect(row.locator('[data-mark="working-hours"]')).toContainText('09:00–17:00');

  // Edit the record: 08:00, and the capacity line follows.
  await open(page, '/schedule/people');
  const dialog = page.getByRole('dialog', { name: 'Edit employee record' });
  await page.getByRole('button', { name: `Edit ${a}` }).click();
  await expect(dialog).toBeVisible();
  const start = dialog.getByLabel('Working day starts');
  await expect(start).toContainText('09:00');
  await expect(dialog).toContainText(/working hours\s*09:00–17:00/);
  await start.click();
  await page.getByRole('option', { name: '08:00', exact: true }).click();
  await expect(start).toContainText('08:00');
  await expect(dialog).toContainText('Work from today on moves to the new hours.');
  // Capacity unchanged, working hours from the new start.
  await expect(dialog).toContainText(
    /8h\s*per working day ·\s*40h\s*per full week · working hours\s*08:00–16:00/,
  );
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Employee record saved' })).toBeVisible();
  await expect(dialog).toBeHidden();

  // A new record starts at 09:00 unless set otherwise.
  await page.getByRole('button', { name: 'New employee record' }).click();
  const created = page.getByRole('dialog', { name: 'New employee record' });
  await expect(created.getByLabel('Working day starts')).toContainText('09:00');
  await page.keyboard.press('Escape');
  await expect(created).toBeHidden();

  // On the timeline: 08:00–16:00; the allocation still 09:00–13:00, the day still 4/8.
  await open(page, `/schedule/timeline?date=${nextTuesday}`);
  await expect(row.locator('[data-mark="working-hours"]')).toContainText('08:00–16:00');
  await expect(block(row, 'Test Project Alpha, 4h, 09:00–13:00')).toBeVisible();
  await expect(figureCell(timeline, a, nextTuesday)).toContainText('4/8');
  const free = row.locator('[data-mark="free"]');
  await expect(free).toHaveCount(2);
  await expect(free.nth(0)).toHaveAttribute('title', 'Free 08:00–09:00');
  await expect(free.nth(1)).toHaveAttribute('title', 'Free 13:00–16:00');
});

test('a resource opens a day of their own schedule on the timeline, read only (AC-30)', async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL, await seedResource());
  const me = 'Test Resource Own';

  // The own day view marks the overlap on Tuesday; its header opens the own timeline.
  await open(page, '/schedule/mine');
  await zoomTo(page, 'Days');
  const days = page.getByRole('table', { name: MY_DAY_TABLE });
  await expect(days).toBeVisible();
  await expect(dayCell(days, me, nextTuesday).locator('[data-mark="booked-twice"]')).toHaveCount(1);
  await expect(dayCell(days, me, nextWednesday).locator('[data-mark="booked-twice"]')).toHaveCount(
    0,
  );
  await openTimeline(page, nextTuesday).click();
  await expect(page).toHaveURL(new RegExp(`/schedule/mine\\?zoom=timeline&date=${nextTuesday}$`));

  const timeline = page.getByRole('table', { name: `My timeline for ${timelineDay(nextTuesday)}` });
  await expect(timeline).toBeVisible();
  const row = personRow(timeline, /^Test Resource Own/);
  await expect(row.locator('[data-mark="working-hours"]')).toContainText('09:00–17:00');
  await expect(block(row, 'Test Project Alpha, 4h, 09:00–13:00, booked twice')).toBeVisible();
  await expect(block(row, 'Test Project Beta, 2h, 12:00–14:00, booked twice')).toBeVisible();
  await expect(overlapNote(row)).toHaveText('Booked twice 12:00–13:00');
  await expect(figureCell(timeline, me, nextTuesday)).toContainText('6/8');

  // Nothing to change: the details are read only, and there is no edit control on the page.
  const details = page.getByRole('dialog', { name: 'Test Project Beta' });
  await clickToOpen(block(row, 'Test Project Beta, 2h, 12:00–14:00, booked twice'), details);
  await expect(details).toContainText('Booked twice 12:00–13:00, with Test Project Alpha.');
  await expect(details).toContainText('The timeline is view only.');
  await page.keyboard.press('Escape');
  await expect(details).toBeHidden();
  await expect(
    page.getByRole('button', { name: /Edit|Remove|New allocation|Book leave/ }),
  ).toHaveCount(0);

  // Their own leave, with its type.
  await page.getByRole('link', { name: 'Next day' }).click();
  const wednesday = page.getByRole('table', {
    name: `My timeline for ${timelineDay(nextWednesday)}`,
  });
  await expect(
    block(personRow(wednesday, /^Test Resource Own/), 'Annual leave, 8h, 09:00–17:00'),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Previous day' }).click();
  await expect(timeline).toBeVisible();

  // On a phone the day is a vertical list of time blocks instead (QS-8 stays a manual check).
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(timeline).toBeHidden();
  const list = page.getByRole('list', { name: `${timelineDay(nextTuesday)}, by time of day` });
  await expect(list).toBeVisible();
  await expect(
    list.getByRole('listitem', { name: '09:00–13:00: Test Project Alpha, 4h, booked twice' }),
  ).toBeVisible();
  await expect(
    list.getByRole('listitem', {
      name: /^12:00–13:00: Booked twice, Test Project (Alpha|Beta) and/,
    }),
  ).toBeVisible();
  await expect(list.getByRole('listitem', { name: '14:00–17:00: Free' })).toBeVisible();
});

test('the board and own timelines pass the accessibility audit in light and dark (QS-7)', async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL, await seedTimeline([VIEW_WHOLE_BOARD], { overlap: true }));
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await open(page, `/schedule/timeline?date=${nextTuesday}`);
    const timeline = timelineTable(page, nextTuesday);
    await expect(timeline).toBeVisible();
    // Audited with what the timeline draws: an overlap, work outside hours, free time.
    await expect(overlapNote(personRow(timeline, /^Test Resource A/))).toBeVisible();
    if (colorScheme === 'dark') await expect(page.locator('html')).toHaveClass(/\bdark\b/);
    else await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
    await expectNoAxeViolations(page);
    // And the leave day.
    await open(page, `/schedule/timeline?date=${nextWednesday}`);
    await expect(timelineTable(page, nextWednesday)).toBeVisible();
    await expectNoAxeViolations(page);
  }

  // The own timeline, desktop and phone.
  await signIn(page, baseURL, await seedResource());
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width: 1280, height: 800 });
    await open(page, `/schedule/mine?zoom=timeline&date=${nextTuesday}`);
    await expect(
      page.getByRole('table', { name: `My timeline for ${timelineDay(nextTuesday)}` }),
    ).toBeVisible();
    await expectNoAxeViolations(page);
    // Opened at phone width, not resized into it: the shell's sidebar would still be fading out.
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, `/schedule/mine?zoom=timeline&date=${nextTuesday}`);
    await expect(
      page.getByRole('list', { name: `${timelineDay(nextTuesday)}, by time of day` }),
    ).toBeVisible();
    await expectNoAxeViolations(page);
  }
});
