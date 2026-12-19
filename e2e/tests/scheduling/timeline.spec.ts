import {
  type AllocationSeed,
  makeAllocation,
  makeEmployeeRecord,
  makeProject,
  makeTeam,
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
  bookOrdinary,
  DAY_TABLE,
  dayName,
  effortSeed,
  expectNoAxeViolations,
  fullDay,
  MY_DAY_TABLE,
  nextMonday,
  PLANNER_PERMISSIONS,
  resetWithSignedInUser,
  signIn,
  VIEW_WHOLE_BOARD,
} from './support';

// Stage 3 of schedule-daily-view end to end: the board's one-day timeline (AC-21), a time range
// selected on it to book work (schedule-effort-allocations AC-12), a working-day start change
// moving the work with it (AC-27, now schedule-effort-allocations AC-07), the resource's own
// timeline (AC-30), and the accessibility audit of both timelines (sad §10 QS-7). The 390 px
// check of the own timeline stays manual (QS-8); the vertical list is only asserted to be what a
// phone gets. Since schedule-effort-allocations work is start + estimate laid out over working
// hours (`effortSeed`): the «booked twice» confirmation (AC-25) is retired (D-16, AC-18), and work
// can no longer be booked outside working hours or over other work (D-02, D-04), so those marks no
// longer arise from a save (T22). Since working-day-lunch the working hours are 09:00–18:00 for a
// 40 h / 5 week (8 h of capacity plus the reserve hour, ADR-0001): leave fills the window and free
// time runs to 18:00 (AC-01, AC-05), and a 09:00–18:00 selection offers 9h (AC-07).

const MANAGE_EMPLOYEE_RECORDS = 'org:manage-employee-records';

const nextTuesday = addDays(nextMonday, 1);
const nextWednesday = addDays(nextMonday, 2);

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

/** The day header link that opens a day on the timeline (board and own day view). */
const openTimeline = (page: Page, date: string) =>
  page.getByRole('link', { name: `${dayName(date)}, open the timeline` });

/** Work in `seedAllocations`' shape, for one person. */
const work = (employeeId: string, projectId: string, by: string, terms: Partial<AllocationSeed>) =>
  makeAllocation({ employeeId, projectId, segments: [], ...terms, lastChangedBy: by });

/**
 * A viewer and the plan of AC-21 next Tuesday: «Test Resource A» (team «Test Team Core», 40h Monday
 * to Friday from 09:00) with 4 h on «Test Project Alpha» from 09:00 and 2 h on «Test Project Beta»
 * from 14:00, on annual leave next Wednesday; «Test Resource B» (team «Test Team Other», working
 * day from 11:00, so 11:00–20:00) with 2 h on «Test Project Beta» from 17:00 next Tuesday; B's
 * working hours widen the axis to 20:00.
 */
function seedTimeline(permissions: ReadonlyArray<string>) {
  return withDb(async (db) => {
    const { userId: by, token } = await resetWithSignedInUser(db, 'Test Viewer', permissions);
    const [core, other] = await seedTeams(db, [
      makeTeam({ name: 'Test Team Core' }),
      makeTeam({ name: 'Test Team Other' }),
    ]);
    if (!core || !other) throw new Error('seedTimeline: no teams');
    const [a, b] = await seedEmployeeRecords(db, [
      makeEmployeeRecord({ fullName: 'Test Resource A', teamId: core.id, lastChangedBy: by }),
      makeEmployeeRecord({
        fullName: 'Test Resource B',
        teamId: other.id,
        workingDayStartMinute: 11 * 60,
        lastChangedBy: by,
      }),
    ]);
    const [alpha, beta, leave] = await seedProjects(db, [
      makeProject({ name: 'Test Project Alpha' }),
      makeProject({ name: 'Test Project Beta' }),
      makeProject({ name: 'Annual leave', type: 'leave' }),
    ]);
    if (!a || !b || !alpha || !beta || !leave) {
      throw new Error('seedTimeline: no resource or project');
    }
    await seedAllocations(db, [
      work(a.id, alpha.id, by, effortSeed(nextTuesday, 4)),
      work(a.id, beta.id, by, effortSeed(nextTuesday, 2, 14 * 60)),
      work(a.id, leave.id, by, { segments: [fullDay(nextWednesday)] }),
      // B works 11:00–20:00: two hours from 17:00 lie inside them.
      work(b.id, beta.id, by, {
        startsOn: nextTuesday,
        startsAtMinute: 17 * 60,
        estimateMinutes: 2 * 60,
        segments: [
          {
            startsOn: nextTuesday,
            endsOn: nextTuesday,
            startsAtMinute: 17 * 60,
            endsAtMinute: 19 * 60,
          },
        ],
      }),
    ]);
    return token;
  });
}

/** A planner and «Test Resource A» with 4 h on «Test Project Alpha» from next Tuesday 09:00. */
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
    await seedAllocations(db, [work(a.id, alpha.id, by, effortSeed(nextTuesday, 4))]);
    return token;
  });
}

/**
 * Someone who manages employee records and views the board; «Test Resource A» (40h Monday to
 * Friday, working day from 09:00, so 09:00–18:00) with 9 h on «Test Project Alpha» from next
 * Tuesday 09:00: the whole day.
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
    await seedAllocations(db, [work(a.id, alpha.id, by, effortSeed(nextTuesday, 9))]);
    return token;
  });
}

/**
 * A resource with no access roles, signed in as themselves: next Tuesday 4 h on «Test Project
 * Alpha» from 09:00 and 2 h on «Test Project Beta» right behind it (13:00–15:00), and annual leave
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
    await seedAllocations(db, [
      work(me.id, alpha.id, by, effortSeed(nextTuesday, 4)),
      work(me.id, beta.id, by, effortSeed(nextTuesday, 2, 13 * 60)),
      work(me.id, leave.id, by, { segments: [fullDay(nextWednesday)] }),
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
  await open(page, `/schedule?from=${nextMonday}`);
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

  // A's rows: working hours 09:00–18:00 (working-day-lunch AC-01), the two blocks at their times
  // with project and hours, «6/8», and free time 13:00–14:00 and 16:00–18:00.
  const a = personRow(timeline, /^Test Resource A/);
  await expect(a.locator('[data-mark="working-hours"]')).toHaveText('Working hours09:00–18:00');
  await expect(block(timeline, 'Test Project Alpha, 4h, 09:00–13:00')).toBeVisible();
  await expect(block(timeline, 'Test Project Alpha, 4h, 09:00–13:00')).toContainText(
    'Test Project Alpha',
  );
  await expect(block(timeline, 'Test Project Beta, 2h, 14:00–16:00')).toBeVisible();
  await expect(figureCell(timeline, 'Test Resource A', nextTuesday)).toContainText('6/8');
  const free = a.locator('[data-mark="free"]');
  await expect(free).toHaveCount(2);
  await expect(free.nth(0)).toHaveAttribute('title', 'Free 13:00–14:00');
  await expect(free.nth(1)).toHaveAttribute('title', 'Free 16:00–18:00');
  // B works 11:00–20:00: the work from 17:00 is drawn at its time. The axis is the whole day,
  // 00:00–24:00, opened with 08:00 at its left edge (AC-21 as amended, T35 S-3): at 1280px the
  // day is wider than the screen, so the 08:00 tick sits right beside the sticky name column.
  await expect(block(timeline, 'Test Project Beta, 2h, 17:00–19:00')).toBeVisible();
  const axis = timeline.getByRole('columnheader', { name: 'Time of day 00:00–24:00' });
  await expect(axis).toBeVisible();
  const names = await timeline.getByRole('columnheader').first().boundingBox();
  const eight = await axis.getByText('08:00', { exact: true }).boundingBox();
  if (!names || !eight) throw new Error('no timeline geometry');
  expect(Math.abs(eight.x - (names.x + names.width))).toBeLessThan(8);

  // The block opens its details with History, as on the weeks board, and nothing to change (owner
  // ruling 2026-12-03 on open question 6).
  const details = page.getByRole('dialog', { name: 'Test Project Alpha' });
  await clickToOpen(block(timeline, 'Test Project Alpha, 4h, 09:00–13:00'), details);
  await expect(details.getByRole('button', { name: 'History' })).toBeVisible();
  await expect(details.getByRole('button', { name: /Edit|Remove/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(details).toBeHidden();

  // One day on: A is away (no leave type without see-leave-reasons), one block over the whole
  // 09:00–18:00 window (working-day-lunch AC-05). The block names its wall-clock length, 9h, as
  // every block does; the day still counts its 8h of capacity (`working-window.spec.ts`). And back.
  await page.getByRole('link', { name: 'Next day' }).click();
  await expect(page).toHaveURL(new RegExp(`date=${nextWednesday}`));
  const wednesday = timelineTable(page, nextWednesday);
  await expect(block(wednesday, 'Away, 9h, 09:00–18:00')).toBeVisible();
  await page.getByRole('link', { name: 'Previous day' }).click();
  await expect(timeline).toBeVisible();

  // The team filter applies: only Core, and the axis is still the whole day.
  await page.getByRole('button', { name: /^Team / }).click();
  await page.getByRole('menuitemradio', { name: 'Test Team Core' }).click();
  await expect(page).toHaveURL(/[?&]team=/);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toBeHidden();
  await expect(timeline).not.toContainText('Test Resource B');
  await expect(timeline).toContainText('Test Resource A');
  await expect(
    timeline.getByRole('columnheader', { name: 'Time of day 00:00–24:00' }),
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

test('a planner selects a time range in a project row to open the form filled in, and saves it (schedule-effort-allocations AC-12, AC-18)', async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL, await seedPlanner());
  await open(page, `/schedule/timeline?date=${nextTuesday}`);
  const timeline = timelineTable(page, nextTuesday);
  await expect(timeline).toBeVisible();
  const a = 'Test Resource A';

  // Press on empty space in A's Alpha row at 14:00 and let go at 16:00.
  const axis = timeline.locator('thead th[data-axis]');
  const axisBox = await axis.boundingBox();
  const track = personRow(timeline, `${a} · Test Project Alpha`).locator('[data-track]').first();
  const trackBox = await track.boundingBox();
  if (!axisBox || !trackBox) throw new Error('no timeline geometry');
  const range = /(\d{2}):00–(\d{2}):00/.exec((await axis.textContent()) ?? '');
  const [start, end] = [Number(range?.[1]) * 60, Number(range?.[2]) * 60];
  const xAt = (minute: number) => axisBox.x + ((minute - start) / (end - start)) * axisBox.width;
  const y = trackBox.y + trackBox.height / 2;
  await page.mouse.move(xAt(14 * 60), y);
  await page.mouse.down();
  await page.mouse.move(xAt(15 * 60), y, { steps: 4 });
  await page.mouse.move(xAt(16 * 60), y, { steps: 4 });
  await page.mouse.up();

  // The form: the person, the row's project, the day, the start and the selection's length.
  const dialog = page.getByRole('dialog', { name: 'New allocation' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Filled from your selection');
  await expect(dialog.getByLabel('Resource')).toContainText(a);
  await expect(dialog.getByLabel('Project')).toContainText('Test Project Alpha');
  await expect(dialog.getByLabel('Start date', { exact: true })).toHaveValue(nextTuesday);
  await expect(dialog.getByLabel('Start time', { exact: true })).toHaveValue('14:00');
  await expect(dialog.getByLabel('Estimate (hours)', { exact: true })).toHaveValue('2');
  await bookOrdinary(dialog);
  await dialog.getByRole('button', { name: 'Create allocation' }).click();

  // Saved with no question; the new block sits on A's Alpha row at its time.
  await expect(page.getByRole('dialog', { name: 'Allocation created' })).toBeVisible();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Done' }).click();
  const row = personRow(timeline, `${a} · Test Project Alpha`);
  await expect(block(row, 'Test Project Alpha, 2h, 14:00–16:00')).toBeVisible();
  await expect(block(row, 'Test Project Alpha, 4h, 09:00–13:00')).toBeVisible();
  await expect(figureCell(timeline, a, nextTuesday)).toContainText('6/8');
});

test('a planner drags leave past the end of the day to the next working day, and back with the keys (schedule-effort-allocations AC-20; open question 5)', async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL, await seedTimeline(PLANNER_PERMISSIONS));
  await open(page, `/schedule/timeline?date=${nextWednesday}`);
  const timeline = timelineTable(page, nextWednesday);
  await expect(timeline).toBeVisible();
  const leaveBlock = (table: Locator) =>
    table.getByRole('button', { name: /^(Annual leave|Away), 9h, 09:00–18:00/ });
  const away = leaveBlock(timeline);
  await expect(away).toBeVisible();

  // The axis is the whole day and opens at 08:00 (schedule-daily-view T35, S-3): scroll the
  // timeline to its end, so the day's end and the day figures past it are on screen.
  await timeline.locator('xpath=..').evaluate((scroller) => {
    scroller.scrollLeft = scroller.scrollWidth;
  });
  // Pressed near its end, the part not under the sticky name column once scrolled to 24:00 (an
  // hour is 80px, so the block's middle is out of view), dragged past the day's end (over the day
  // figures), let go.
  const box = await away.boundingBox();
  const axisBox = await timeline.locator('thead th[data-axis]').boundingBox();
  if (!box || !axisBox) throw new Error('no timeline geometry');
  const y = box.y + box.height / 2;
  const grabX = box.x + box.width - 40;
  await page.mouse.move(grabX, y);
  await page.mouse.down();
  await page.mouse.move(grabX + 40, y, { steps: 4 });
  await page.mouse.move(axisBox.x + axisBox.width + 30, y, { steps: 6 });
  const preview = page.getByRole('region', { name: 'Change preview' });
  await expect(preview).toContainText(dayName(addDays(nextWednesday, 1)));
  await page.mouse.up();
  await expect(page.getByText(/now runs/)).toBeVisible();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(leaveBlock(timeline)).toHaveCount(0);

  // On Thursday now; M, ← and Enter put it back on Wednesday.
  await page.getByRole('link', { name: 'Next day' }).click();
  const thursday = timelineTable(page, addDays(nextWednesday, 1));
  await expect(leaveBlock(thursday)).toBeVisible();
  await leaveBlock(thursday).focus();
  await page.keyboard.press('m');
  await page.keyboard.press('ArrowLeft');
  await expect(preview).toContainText(dayName(nextWednesday));
  await page.keyboard.press('Enter');
  await expect(page.getByText(/now runs/)).toBeVisible();
  await expect(leaveBlock(thursday)).toHaveCount(0);
  await open(page, `/schedule/timeline?date=${nextWednesday}`);
  await expect(leaveBlock(timelineTable(page, nextWednesday))).toBeVisible();
});

test('moving the working-day start to 08:00 says what will move and moves the work with the working hours (AC-27; schedule-effort-allocations AC-07)', async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL, await seedRecordManager());
  const a = 'Test Resource A';

  await open(page, `/schedule/timeline?date=${nextTuesday}`);
  const timeline = timelineTable(page, nextTuesday);
  const row = personRow(timeline, /^Test Resource A/);
  await expect(row.locator('[data-mark="working-hours"]')).toContainText('09:00–18:00');

  // Edit the record: 08:00, and the capacity line follows (working hours = start + 8h + the reserve
  // hour, working-day-lunch AC-01).
  await open(page, '/schedule/people');
  const dialog = page.getByRole('dialog', { name: 'Edit employee record' });
  await page.getByRole('button', { name: `Edit ${a}` }).click();
  await expect(dialog).toBeVisible();
  const start = dialog.getByLabel('Working day starts');
  await expect(start).toContainText('09:00');
  await expect(dialog).toContainText(/working hours\s*09:00–18:00/);
  await start.click();
  await page.getByRole('option', { name: '08:00', exact: true }).click();
  await expect(start).toContainText('08:00');
  await expect(dialog).toContainText(
    'Work from today on is laid out again over the new hours. Start times stay.',
  );
  // Capacity unchanged, working hours from the new start.
  await expect(dialog).toContainText(
    /8h\s*per working day ·\s*40h\s*per full week · working hours\s*08:00–17:00/,
  );
  await dialog.getByRole('button', { name: 'Save changes' }).click();

  // What will move, before anything is saved (T21): the one allocation, estimates kept. Its start
  // (09:00, still working time) stays: the queue is laid out again from it, so only its end moves
  // (ADR-0001 reflow; an allocation after a gap keeps its start).
  const confirm = page.getByRole('dialog', { name: 'Saving moves scheduled work' });
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText('1 allocation of 1 person will move');
  await expect(confirm).toContainText('Estimates stay the same');
  await confirm.getByRole('button', { name: 'Save and move' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Employee record saved' })).toBeVisible();
  await expect(confirm).toBeHidden();

  // A new record starts at 09:00 unless set otherwise.
  await page.getByRole('button', { name: 'New employee record' }).click();
  const created = page.getByRole('dialog', { name: 'New employee record' });
  await expect(created.getByLabel('Working day starts')).toContainText('09:00');
  await page.keyboard.press('Escape');
  await expect(created).toBeHidden();

  // On the timeline: 08:00–17:00; the 9 h from 09:00 now run to 17:00 and the last hour continues
  // on Wednesday at 08:00.
  await open(page, `/schedule/timeline?date=${nextTuesday}`);
  await expect(row.locator('[data-mark="working-hours"]')).toContainText('08:00–17:00');
  await expect(
    block(timeline, `Test Project Alpha, 8h, 09:00–17:00, continues to ${dayName(nextWednesday)}`),
  ).toBeVisible();
  await expect(figureCell(timeline, a, nextTuesday)).toContainText('8/8');
  const free = row.locator('[data-mark="free"]');
  await expect(free).toHaveCount(1);
  await expect(free.nth(0)).toHaveAttribute('title', 'Free 08:00–09:00');
  await page.getByRole('link', { name: 'Next day' }).click();
  await expect(
    block(
      timelineTable(page, nextWednesday),
      `Test Project Alpha, 1h, 08:00–09:00, continues from ${dayName(nextTuesday)}`,
    ),
  ).toBeVisible();
});

test('a resource opens a day of their own schedule on the timeline and may edit their own work (AC-30; own-schedule-editing AC-01, AC-14)', async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL, await seedResource());
  const me = 'Test Resource Own';

  // The own day view's header opens the own timeline. Two weeks pinned in the URL, so next week's
  // days are on it (the own day view opens on one week by default).
  await open(page, '/schedule/mine?zoom=day&weeks=2');
  await expect(page.getByRole('table', { name: MY_DAY_TABLE })).toBeVisible();
  await openTimeline(page, nextTuesday).click();
  await expect(page).toHaveURL(new RegExp(`/schedule/mine\\?zoom=timeline&date=${nextTuesday}$`));

  const timeline = page.getByRole('table', { name: `My timeline for ${timelineDay(nextTuesday)}` });
  await expect(timeline).toBeVisible();
  const row = personRow(timeline, /^Test Resource Own/);
  await expect(row.locator('[data-mark="working-hours"]')).toContainText('09:00–18:00');
  await expect(block(timeline, 'Test Project Alpha, 4h, 09:00–13:00')).toBeVisible();
  await expect(block(timeline, 'Test Project Beta, 2h, 13:00–15:00')).toBeVisible();
  await expect(figureCell(timeline, me, nextTuesday)).toContainText('6/8');

  // Their own work is editable on a desktop (own-schedule-editing T09): the details offer Edit,
  // History and Remove, and «New allocation» is on the page; leave can't be booked here.
  const details = page.getByRole('dialog', { name: 'Test Project Beta' });
  await clickToOpen(block(timeline, 'Test Project Beta, 2h, 13:00–15:00'), details);
  for (const action of ['Edit', 'History', 'Remove']) {
    await expect(details.getByRole('button', { name: action, exact: true })).toBeVisible();
  }
  await expect(details).not.toContainText('The timeline is view only.');
  await page.keyboard.press('Escape');
  await expect(details).toBeHidden();
  await expect(page.getByRole('button', { name: 'New allocation', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Book leave/ })).toHaveCount(0);

  // Their own leave, with its type.
  await page.getByRole('link', { name: 'Next day' }).click();
  const wednesday = page.getByRole('table', {
    name: `My timeline for ${timelineDay(nextWednesday)}`,
  });
  await expect(block(wednesday, 'Annual leave, 9h, 09:00–18:00')).toBeVisible();
  await page.getByRole('link', { name: 'Previous day' }).click();
  await expect(timeline).toBeVisible();

  // On a phone the day is a vertical list by project instead (T20; QS-8 stays a manual check).
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(timeline).toBeHidden();
  const list = page.getByRole('list', { name: `${timelineDay(nextTuesday)}, by project` });
  await expect(list).toBeVisible();
  await expect(
    list
      .getByRole('list', { name: 'Test Project Alpha, by time of day' })
      .getByRole('listitem', { name: '09:00–13:00: Test Project Alpha, 4h' }),
  ).toBeVisible();
  await expect(
    list
      .getByRole('list', { name: 'Test Project Beta, by time of day' })
      .getByRole('listitem', { name: '13:00–15:00: Test Project Beta, 2h' }),
  ).toBeVisible();
  await expect(
    page
      .getByRole('list', { name: 'Free time' })
      .getByRole('listitem', { name: '15:00–18:00: Free' }),
  ).toBeVisible();
});

test('the board and own timelines pass the accessibility audit in light and dark (QS-7)', async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL, await seedTimeline([VIEW_WHOLE_BOARD]));
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await open(page, `/schedule/timeline?date=${nextTuesday}`);
    const timeline = timelineTable(page, nextTuesday);
    await expect(timeline).toBeVisible();
    // Audited with what the timeline draws: blocks, free time, a widened axis.
    await expect(personRow(timeline, /^Test Resource A/).locator('[data-mark="free"]')).toHaveCount(
      2,
    );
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
      page.getByRole('list', { name: `${timelineDay(nextTuesday)}, by project` }),
    ).toBeVisible();
    await expectNoAxeViolations(page);
  }
});
