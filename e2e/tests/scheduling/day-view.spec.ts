import {
  makeAccessRole,
  makeAllocation,
  makeEmployeeRecord,
  makeProject,
  makePublicHoliday,
  makeSession,
  makeTeam,
  makeUser,
  resetDatabase,
  seedAccessRoles,
  seedAllocations,
  seedEmployeeRecords,
  seedProjects,
  seedPublicHolidays,
  seedSessions,
  seedTeams,
  seedUserAccessRoles,
  seedUsers,
} from '@arv/db/testing';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { withDb } from '../../db';
import { clickToOpen, open, useSession } from '../identity/session';
import {
  addDays,
  BOARD_TABLE,
  DAY_TABLE,
  dayName,
  expectNoAxeViolations,
  expectTextStates,
  MY_DAY_TABLE,
  nextMonday,
  PLANNER_PERMISSIONS,
  thisMonday,
  VIEW_WHOLE_BOARD,
  weekdayShort,
  weekName,
} from './support';

// Stage 1 of schedule-daily-view end to end: the board's day view (AC-01), a change that overbooks
// a day warned and confirmed (AC-06), a change started from selected days (AC-09), the day view
// read only for a viewer (AC-11), the resource's own day view (AC-12), and the accessibility audit
// of the day view (sad §10 QS-7). Dates follow today (UTC, as the web counts them).

const thisWednesday = addDays(thisMonday, 2);
const nextTuesday = addDays(nextMonday, 1);
const nextWednesday = addDays(nextMonday, 2);
const nextThursday = addDays(nextMonday, 3);

type Seeded = { token: string };

/**
 * A signed-in user holding `permissions`, and the plan of AC-01: «Test Resource A» (team «Test Team
 * Core», 40h Monday to Friday) on «Test Project Alpha» 20h a week from this Monday to next
 * Wednesday, on annual leave next Thursday, with a public holiday next Monday; «Test Resource B»
 * (team «Test Team Other») free. «Test Project Beta» is open to plan on.
 */
function seedDayView(
  permissions: ReadonlyArray<string>,
  { overbooked = false }: { overbooked?: boolean } = {},
): Promise<Seeded> {
  return withDb(async (db) => {
    await resetDatabase(db);
    const [user] = await seedUsers(db, [makeUser({ name: 'Test Planner' })]);
    if (!user) throw new Error('seedDayView: no user');
    const [role] = await seedAccessRoles(db, [
      makeAccessRole({ name: 'Scheduling', permissionKeys: [...permissions] }),
    ]);
    if (!role) throw new Error('seedDayView: no role');
    await seedUserAccessRoles(db, [{ userId: user.id, accessRoleId: role.id }]);
    const [session] = await seedSessions(db, [makeSession({ userId: user.id })]);
    if (!session) throw new Error('seedDayView: no session');

    const by = user.id;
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
        segments: [
          {
            startsOn: thisMonday,
            endsOn: nextWednesday,
            rateMinutes: 20 * 60,
            ratePeriod: 'week',
          },
        ],
        lastChangedBy: by,
      }),
      makeAllocation({
        employeeId: a.id,
        projectId: leave.id,
        segments: [
          {
            startsOn: nextThursday,
            endsOn: nextThursday,
            rateMinutes: null,
            ratePeriod: 'full-day',
          },
        ],
        lastChangedBy: by,
      }),
      ...(overbooked
        ? [
            makeAllocation({
              employeeId: a.id,
              projectId: beta.id,
              segments: [
                {
                  startsOn: thisWednesday,
                  endsOn: thisWednesday,
                  rateMinutes: 8 * 60,
                  ratePeriod: 'day',
                },
              ],
              lastChangedBy: by,
            }),
          ]
        : []),
    ]);
    return { token: session.token };
  });
}

/**
 * A planner and «Test Resource A» booked 8h a day on «Test Project Alpha» from next Monday to
 * Wednesday (AC-06's given); «Test Resource C» free; «Test Project Beta» open to plan on.
 */
function seedPlanner(): Promise<Seeded> {
  return withDb(async (db) => {
    await resetDatabase(db);
    const [planner] = await seedUsers(db, [makeUser({ name: 'Test Planner' })]);
    if (!planner) throw new Error('seedPlanner: no planner');
    const [role] = await seedAccessRoles(db, [
      makeAccessRole({ name: 'Planner', permissionKeys: PLANNER_PERMISSIONS }),
    ]);
    if (!role) throw new Error('seedPlanner: no role');
    await seedUserAccessRoles(db, [{ userId: planner.id, accessRoleId: role.id }]);
    const [session] = await seedSessions(db, [makeSession({ userId: planner.id })]);
    if (!session) throw new Error('seedPlanner: no session');

    const by = planner.id;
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
        segments: [
          { startsOn: nextMonday, endsOn: nextWednesday, rateMinutes: 8 * 60, ratePeriod: 'day' },
        ],
        lastChangedBy: by,
      }),
    ]);
    return { token: session.token };
  });
}

/**
 * A resource with no access roles, signed in as themselves: 8h a day on «Test Project Alpha» from
 * next Monday to Wednesday and 8h on «Test Project Beta» next Wednesday (overbooked by 8h), and
 * annual leave next Thursday.
 */
function seedResource(): Promise<Seeded> {
  return withDb(async (db) => {
    await resetDatabase(db);
    const [user] = await seedUsers(db, [makeUser({ name: 'Test Resource Own' })]);
    if (!user) throw new Error('seedResource: no user');
    const [session] = await seedSessions(db, [makeSession({ userId: user.id })]);
    if (!session) throw new Error('seedResource: no session');
    const by = user.id;
    const [me] = await seedEmployeeRecords(db, [
      makeEmployeeRecord({ fullName: 'Test Resource Own', userId: user.id, lastChangedBy: by }),
    ]);
    const [alpha, beta, leave] = await seedProjects(db, [
      makeProject({ name: 'Test Project Alpha' }),
      makeProject({ name: 'Test Project Beta' }),
      makeProject({ name: 'Annual leave', type: 'leave' }),
    ]);
    if (!me || !alpha || !beta || !leave) throw new Error('seedResource: no record or project');
    await seedAllocations(db, [
      makeAllocation({
        employeeId: me.id,
        projectId: alpha.id,
        segments: [
          { startsOn: nextMonday, endsOn: nextWednesday, rateMinutes: 8 * 60, ratePeriod: 'day' },
        ],
        lastChangedBy: by,
      }),
      makeAllocation({
        employeeId: me.id,
        projectId: beta.id,
        segments: [
          {
            startsOn: nextWednesday,
            endsOn: nextWednesday,
            rateMinutes: 8 * 60,
            ratePeriod: 'day',
          },
        ],
        lastChangedBy: by,
      }),
      makeAllocation({
        employeeId: me.id,
        projectId: leave.id,
        segments: [
          {
            startsOn: nextThursday,
            endsOn: nextThursday,
            rateMinutes: null,
            ratePeriod: 'full-day',
          },
        ],
        lastChangedBy: by,
      }),
    ]);
    return { token: session.token };
  });
}

async function signIn(page: Page, baseURL: string | undefined, seeded: Seeded) {
  if (!baseURL) throw new Error('missing baseURL');
  await useSession(page.context(), baseURL, seeded.token);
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

  // The weekly board, narrowed to one team.
  await open(page, '/schedule');
  await expect(page.getByRole('table', { name: BOARD_TABLE })).toBeVisible();
  await page.getByRole('button', { name: /^Team / }).click();
  await page.getByRole('menuitemradio', { name: 'Test Team Core' }).click();
  await expect(page).toHaveURL(/[?&]team=/);
  // The filter menu stays open on a choice; close it.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toBeHidden();
  const team = new URL(page.url()).searchParams.get('team');
  await expect(page.getByRole('table', { name: BOARD_TABLE })).not.toContainText('Test Resource B');

  // Days: two weeks from the first week the board showed (this week), one column per day.
  await page
    .getByRole('navigation', { name: 'Zoom level' })
    .getByRole('link', { name: 'Days' })
    .click();
  const days = page.getByRole('table', { name: DAY_TABLE });
  await expect(days).toBeVisible();
  await expect(page).toHaveURL(/[?&]zoom=day/);
  expect(new URL(page.url()).searchParams.get('team')).toBe(team);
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

  // Allocated against daily capacity: 20h a week is 4h of 8h a day.
  const a = 'Test Resource A';
  const wednesday = stateOf(dayCell(days, a, addDays(thisMonday, 2)));
  await expect(wednesday).toHaveAttribute('data-state', 'partly-booked');
  await expect(wednesday).toContainText('4/8');
  // The public holiday and the weekend are non-working; the leave day is «away».
  await expect(stateOf(dayCell(days, a, nextMonday))).toHaveAttribute('data-state', 'non-working');
  await expect(stateOf(dayCell(days, a, addDays(thisMonday, 5)))).toHaveAttribute(
    'data-state',
    'non-working',
  );
  const leaveDay = stateOf(dayCell(days, a, nextThursday));
  await expect(leaveDay).toHaveAttribute('data-state', 'away');
  await expect(leaveDay).toContainText('Away');
  // The allocation is one bar across its days, with the project and its hours; the leave is its
  // own bar, «Away» for a viewer who may not see leave types.
  await expect(
    days.getByRole('button', {
      name: `Test Project Alpha, Client, 20h/wk, ${dayName(thisMonday)} – ${dayName(nextWednesday)}. Open details`,
    }),
  ).toBeVisible();
  await expect(
    days.getByRole('button', { name: `Away, ${dayName(nextThursday)}. Open details` }),
  ).toBeVisible();
  await expectTextStates(page, DAY_TABLE, 14);

  // Move the window a week on, then back to weeks: the board starts at the day view's first week,
  // with the same filter.
  await page.getByRole('link', { name: 'Next week' }).click();
  await expect(headers.nth(1)).toHaveAttribute('title', new RegExp(`^${dayName(nextMonday)} `));
  await page
    .getByRole('navigation', { name: 'Zoom level' })
    .getByRole('link', { name: 'Weeks' })
    .click();
  const board = page.getByRole('table', { name: BOARD_TABLE });
  await expect(board).toBeVisible();
  expect(new URL(page.url()).searchParams.get('zoom')).not.toBe('day');
  expect(new URL(page.url()).searchParams.get('team')).toBe(team);
  const firstWeek = board.getByRole('cell', { name: /^Test Resource A, W\d+ \d{4}: / }).first();
  await expect(firstWeek).toHaveAttribute(
    'aria-label',
    new RegExp(`^Test Resource A, ${weekName(nextMonday)}: `),
  );
  await expect(board).not.toContainText('Test Resource B');
});

test('a planner overbooks a day from the day view, is warned, and confirms (AC-06, AC-09)', async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL, await seedPlanner());
  await open(page, `/schedule?zoom=day&from=${nextMonday}`);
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
  await expect(dialog.getByLabel('Start')).toHaveValue(nextWednesday);
  await expect(dialog.getByLabel('End')).toHaveValue(nextThursday);
  await dialog.getByLabel('Project').click();
  await page.getByRole('option', { name: 'Test Project Beta' }).click();
  await dialog.getByLabel('Rate', { exact: true }).fill('8');
  await dialog.getByRole('button', { name: 'per day' }).click();
  await dialog.getByRole('button', { name: 'Create allocation' }).click();

  // AC-06: 40h of 40h for the week, but Wednesday 16h of 8h — warned, nothing saved yet.
  const confirm = page.getByRole('alertdialog', { name: 'Test will be overbooked' });
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText('This change makes 1 day and 1 week worse.');
  const overDays = confirm.getByRole('table', { name: 'Overbooked days' }).getByRole('row');
  await expect(overDays).toHaveCount(1 + 1);
  await expect(overDays.nth(1)).toHaveText(
    new RegExp(`^${dayName(nextWednesday)}\\s*8h\\s*16h\\s*\\+8h$`),
  );
  const weekRow = confirm.getByRole('table', { name: 'Weeks' }).getByRole('row').nth(1);
  await expect(weekRow).toContainText(weekName(nextMonday).split(' ')[0] ?? '');
  await expect(weekRow).toContainText('40/40');
  await expect(weekRow).toContainText('—');
  await expect(weekRow).toContainText(weekdayShort(nextWednesday));
  await confirm.getByRole('button', { name: 'Save anyway' }).click();

  await expect(page.getByRole('status').filter({ hasText: `Allocated ${a}` })).toHaveText(
    `Allocated ${a} to Test Project Beta.`,
  );
  await expect(dialog).toBeHidden();
  // The day view marks Wednesday as overbooked; Thursday is full.
  const wednesday = stateOf(dayCell(days, a, nextWednesday));
  await expect(wednesday).toHaveAttribute('data-state', 'overbooked');
  await expect(wednesday).toContainText('16/8');
  await expect(wednesday).toContainText('+8h over');
  await expect(stateOf(dayCell(days, a, nextThursday))).toContainText('8/8');
  await expectTextStates(page, DAY_TABLE, 14);

  // The weekly board shows that week as 40/40, overbooked, naming Wednesday.
  await page
    .getByRole('navigation', { name: 'Zoom level' })
    .getByRole('link', { name: 'Weeks' })
    .click();
  const week = page
    .getByRole('table', { name: BOARD_TABLE })
    .getByRole('cell', { name: new RegExp(`^${a}, ${weekName(nextMonday)}: `) });
  await expect(week).toContainText('Overbooked');
  await expect(week).toContainText('40/40');
  await expect(week).toContainText(`Over on ${weekdayShort(nextWednesday)}`);
});

test('a planner selects days to open the allocation form filled in, and saves it (AC-09)', async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL, await seedPlanner());
  await open(page, `/schedule?zoom=day&from=${nextMonday}`);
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

  // The existing form opens with that resource and those dates.
  const dialog = page.getByRole('dialog', { name: 'New allocation' });
  await menu.getByRole('button', { name: 'New allocation' }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Filled from your selection');
  await expect(dialog.getByLabel('Resource')).toContainText(c);
  await expect(dialog.getByLabel('Start')).toHaveValue(nextTuesday);
  await expect(dialog.getByLabel('End')).toHaveValue(nextThursday);
  await dialog.getByLabel('Project').click();
  await page.getByRole('option', { name: 'Test Project Beta' }).click();
  await dialog.getByLabel('Rate', { exact: true }).fill('4');
  await dialog.getByRole('button', { name: 'per day' }).click();
  await dialog.getByRole('button', { name: 'Create allocation' }).click();

  // Within capacity: saved straight away, and the allocation shows on those days.
  await expect(page.getByRole('status').filter({ hasText: `Allocated ${c}` })).toHaveText(
    `Allocated ${c} to Test Project Beta.`,
  );
  await expect(dialog).toBeHidden();
  await expect(
    days.getByRole('button', {
      name: `Test Project Beta, Client, 4h/day, ${dayName(nextTuesday)} – ${dayName(nextThursday)}. Edit allocation`,
    }),
  ).toBeVisible();
  for (const date of [nextTuesday, nextWednesday, nextThursday]) {
    await expect(stateOf(dayCell(days, c, date))).toContainText('4/8');
  }
  await expect(stateOf(dayCell(days, c, nextMonday))).toContainText('0/8');
  await expect(stateOf(dayCell(days, c, addDays(nextMonday, 4)))).toContainText('0/8');
});

test('a viewer without edit-allocations gets the day view read only (AC-11)', async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL, await seedDayView([VIEW_WHOLE_BOARD]));
  await open(page, `/schedule?zoom=day&from=${thisMonday}`);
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

  // Clicking the bar shows its details read only: project, dates, rate — no edit, no remove.
  const bar = days.getByRole('button', {
    name: `Test Project Alpha, Client, 20h/wk, ${dayName(thisMonday)} – ${dayName(nextWednesday)}. Open details`,
  });
  const details = page.getByRole('dialog', { name: 'Test Project Alpha' });
  await clickToOpen(bar, details);
  await expect(details).toContainText(`${thisMonday} – ${nextWednesday}`);
  await expect(details).toContainText('20h / week');
  await expect(details.getByRole('button', { name: 'Edit' })).toHaveCount(0);
  await expect(details.getByRole('button', { name: 'Remove' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(details).toBeHidden();

  // Trying to drag the bar moves nothing: after a reload the plan is the same.
  await bar.dragTo(dayCell(days, a, addDays(nextMonday, 4)));
  await expect(page.getByRole('dialog', { name: /allocation/i })).toHaveCount(0);
  await open(page, `/schedule?zoom=day&from=${thisMonday}`);
  await expect(
    days.getByRole('button', {
      name: `Test Project Alpha, Client, 20h/wk, ${dayName(thisMonday)} – ${dayName(nextWednesday)}. Open details`,
    }),
  ).toBeVisible();
  await expect(stateOf(dayCell(days, a, addDays(thisMonday, 2)))).toContainText('4/8');
});

test('a resource sees their own day view, read only, with their leave type and overbooked days (AC-12)', async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL, await seedResource());
  await open(page, '/schedule/mine');
  await page
    .getByRole('navigation', { name: 'Zoom level' })
    .getByRole('link', { name: 'Days' })
    .click();
  const days = page.getByRole('table', { name: MY_DAY_TABLE });
  await expect(days).toBeVisible();
  await expect(page).toHaveURL(/[?&]zoom=day/);

  // Two weeks by default on a desktop, day by day.
  await expect(days.getByRole('columnheader')).toHaveCount(1 + 14);
  const me = 'Test Resource Own';
  // Their overbooked day, and their own leave type.
  const wednesday = stateOf(dayCell(days, me, nextWednesday));
  await expect(wednesday).toHaveAttribute('data-state', 'overbooked');
  await expect(wednesday).toContainText('16/8');
  await expect(wednesday).toContainText('+8h over');
  await expect(stateOf(dayCell(days, me, nextMonday))).toContainText('8/8');
  await expect(stateOf(dayCell(days, me, nextThursday))).toHaveAttribute('data-state', 'away');
  await expect(days.locator('[data-bar="leave"]')).toContainText('Annual leave');
  await expect(
    days.locator('[data-bar="work"]').filter({ hasText: 'Test Project Alpha' }),
  ).toContainText('8h/day');
  await expectTextStates(page, MY_DAY_TABLE, 14);

  // Nothing to change: no selectable days, no edit controls, and the bars are not buttons.
  await expect(days.locator('[data-day-select]')).toHaveCount(0);
  await expect(days.getByRole('button')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: /Edit allocation|New allocation|Book leave/ }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('region', { name: 'My allocations' }).getByText('Your schedule is read-only.'),
  ).toBeVisible();
  await days.locator('[data-bar="work"]').first().click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // The window: one to four weeks.
  await page.getByRole('link', { name: '4 weeks' }).click();
  await expect(days.getByRole('columnheader')).toHaveCount(1 + 28);

  await expectNoAxeViolations(page);
});

test('the day view passes the accessibility audit in light and dark (QS-7)', async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL, await seedDayView(PLANNER_PERMISSIONS, { overbooked: true }));
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await open(page, `/schedule?zoom=day&from=${thisMonday}`);
    const days = page.getByRole('table', { name: DAY_TABLE });
    await expect(days).toBeVisible();
    // Audited with every state the day view draws in colour: an overbooked day among them.
    await expect(stateOf(dayCell(days, 'Test Resource A', thisWednesday))).toHaveAttribute(
      'data-state',
      'overbooked',
    );
    if (colorScheme === 'dark') await expect(page.locator('html')).toHaveClass(/\bdark\b/);
    else await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
    await expectNoAxeViolations(page);
  }
  // And with a selection and its menu open, and grouped by project.
  const menu = page.getByRole('dialog', { name: 'Selected days' });
  await clickToOpen(selectDay(page, 'Test Resource B', nextTuesday), menu);
  await expectNoAxeViolations(page);
  await open(page, `/schedule?zoom=day&from=${thisMonday}&view=project`);
  await expect(
    page.getByRole('table', { name: 'Schedule by project, one column per day' }),
  ).toBeVisible();
  await expectNoAxeViolations(page);
});
