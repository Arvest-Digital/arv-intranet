import {
  makeAccessRole,
  makeAllocation,
  makeEmployeeRecord,
  makeProject,
  makeSession,
  makeUser,
  resetDatabase,
  seedAccessRoles,
  seedAllocations,
  seedEmployeeRecords,
  seedProjects,
  seedSessions,
  seedUserAccessRoles,
  seedUsers,
} from '@arv/db/testing';
import { expect, type Page, test } from '@playwright/test';
import { withDb } from '../../db';
import { clickToOpen, open, useSession } from '../identity/session';
import {
  addDays,
  BOARD_TABLE,
  expectNoAxeViolations,
  expectTextStates as expectStates,
  nextMonday,
  PLANNER_PERMISSIONS,
  thisMonday,
  weekdayShort,
  weekName,
} from './support';

// Critical flow 1 end to end (AC-01, AC-07, AC-10) and the board's accessibility audit (sad §10
// QS-7): a planner opens the board, plans an allocation that overbooks a week, confirms it, and
// the cell says «Overbooked» in words. Overbooking is judged per day and per week
// (schedule-daily-view AC-06, AC-07): a week within its hours is still overbooked when one of its
// days is, and names that day. Dates follow today (UTC, as the web counts them).

/**
 * A planner (view-whole-board + edit-allocations) signed in, and four resources: one booked
 * 32h a week on «Test Project Alpha» for four weeks, one with an incomplete record, one free, and
 * one booked 8h a day on Alpha from next Monday to Wednesday and on «Test Project Beta» on
 * Wednesday and Thursday — 40h of 40h next week, but 16h of 8h on Wednesday (saved before the
 * per-day rule, schedule-daily-view AC-07). Beta is open to plan on.
 */
function seedBoard() {
  return withDb(async (db) => {
    await resetDatabase(db);
    const [planner] = await seedUsers(db, [makeUser({ name: 'Test Planner' })]);
    if (!planner) throw new Error('seedBoard: no planner');
    const [role] = await seedAccessRoles(db, [
      makeAccessRole({ name: 'Planner', permissionKeys: PLANNER_PERMISSIONS }),
    ]);
    if (!role) throw new Error('seedBoard: no role');
    await seedUserAccessRoles(db, [{ userId: planner.id, accessRoleId: role.id }]);
    const [session] = await seedSessions(db, [makeSession({ userId: planner.id })]);
    if (!session) throw new Error('seedBoard: no session');

    const by = planner.id;
    const [booked, , , perDay] = await seedEmployeeRecords(db, [
      makeEmployeeRecord({ fullName: 'Test Resource A', lastChangedBy: by }),
      makeEmployeeRecord({
        fullName: 'Test Resource B',
        contractMinutes: null,
        employmentStart: null,
        lastChangedBy: by,
      }),
      makeEmployeeRecord({ fullName: 'Test Resource C', lastChangedBy: by }),
      makeEmployeeRecord({ fullName: 'Test Resource D', lastChangedBy: by }),
    ]);
    const [alpha, beta] = await seedProjects(db, [
      makeProject({ name: 'Test Project Alpha' }),
      makeProject({ name: 'Test Project Beta' }),
    ]);
    if (!booked || !perDay || !alpha || !beta) throw new Error('seedBoard: no resource or project');
    await seedAllocations(db, [
      makeAllocation({
        employeeId: booked.id,
        projectId: alpha.id,
        segments: [
          {
            startsOn: thisMonday,
            endsOn: addDays(thisMonday, 27),
            rateMinutes: 32 * 60,
            ratePeriod: 'week',
          },
        ],
        lastChangedBy: by,
      }),
      makeAllocation({
        employeeId: perDay.id,
        projectId: alpha.id,
        segments: [
          {
            startsOn: nextMonday,
            endsOn: addDays(nextMonday, 2),
            rateMinutes: 8 * 60,
            ratePeriod: 'day',
          },
        ],
        lastChangedBy: by,
      }),
      makeAllocation({
        employeeId: perDay.id,
        projectId: beta.id,
        segments: [
          {
            startsOn: addDays(nextMonday, 2),
            endsOn: addDays(nextMonday, 3),
            rateMinutes: 8 * 60,
            ratePeriod: 'day',
          },
        ],
        lastChangedBy: by,
      }),
    ]);
    return { token: session.token };
  });
}

/** Every week cell on the board carries its state as text (sad §8, QS-7). */
const expectTextStates = (page: Page) => expectStates(page, BOARD_TABLE, 4);

test('a planner plans an allocation that overbooks a week and confirms it (AC-01, AC-07, AC-10)', async ({
  page,
  baseURL,
}) => {
  const { token } = await seedBoard();
  if (!baseURL) throw new Error('missing baseURL');
  await useSession(page.context(), baseURL, token);

  await open(page, '/schedule');
  const board = page.getByRole('table', { name: BOARD_TABLE });
  await expect(board).toBeVisible();
  const cellOf = (name: string, monday: string) =>
    board.getByRole('cell', { name: new RegExp(`^${name}, ${weekName(monday)}: `) });

  // AC-01: each person's week as allocated/capacity with the state in words.
  const nextWeek = cellOf('Test Resource A', nextMonday);
  await expect(nextWeek).toContainText('Partly booked');
  await expect(nextWeek).toContainText('32/40');
  await expect(cellOf('Test Resource B', nextMonday)).toContainText('Incomplete record');
  await expect(cellOf('Test Resource C', nextMonday)).toContainText('Free');
  await expectTextStates(page);

  // AC-07: allocate A to Beta, 16h a week next week — 48h against 40h.
  const dialog = page.getByRole('dialog', { name: 'New allocation' });
  await clickToOpen(page.getByRole('button', { name: 'New allocation', exact: true }), dialog);
  await dialog.getByLabel('Resource').click();
  await page.getByRole('option', { name: /Test Resource A/ }).click();
  await dialog.getByLabel('Project').click();
  await page.getByRole('option', { name: 'Test Project Beta' }).click();
  await dialog.getByLabel('Start').fill(nextMonday);
  await dialog.getByLabel('End').fill(addDays(nextMonday, 4));
  await dialog.getByLabel('Rate', { exact: true }).fill('16');
  await dialog.getByRole('button', { name: 'Create allocation' }).click();

  // AC-10: nothing saved until confirmed; the week over is named with its hours. Per day
  // (schedule-daily-view AC-06) 6.4h + 3.2h = 9.6h against 8h makes every working day worse too.
  const confirm = page.getByRole('alertdialog', { name: 'Test will be overbooked' });
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText('This change makes 5 days and 1 week worse.');
  const days = confirm.getByRole('table', { name: 'Overbooked days' });
  await expect(days.getByRole('row')).toHaveCount(1 + 5);
  const monday = days.getByRole('row').filter({ hasText: `Mon ${Number(nextMonday.slice(8))} ` });
  await expect(monday).toContainText('8h');
  await expect(monday).toContainText('9.6h');
  await expect(monday).toContainText('+1.6h');
  const overRow = confirm
    .getByRole('table', { name: 'Weeks' })
    .getByRole('row')
    .filter({ hasText: weekName(nextMonday).split(' ')[0] });
  await expect(overRow).toContainText('48/40');
  await expect(overRow).toContainText('+8h');
  await expect(overRow).toContainText('Mon, Tue, Wed, Thu, Fri');
  await confirm.getByRole('button', { name: 'Save anyway' }).click();

  await expect(
    page.getByRole('status').filter({ hasText: 'Allocated Test Resource A' }),
  ).toHaveText('Allocated Test Resource A to Test Project Beta.');
  await expect(dialog).toBeHidden();
  await expect(nextWeek).toContainText('Overbooked');
  await expect(nextWeek).toContainText('48/40');
  await expect(nextWeek).toContainText('+8h over');
  // The week after is untouched.
  await expect(cellOf('Test Resource A', addDays(nextMonday, 7))).toContainText('Partly booked');
  await expectTextStates(page);
});

test('a week within its hours is overbooked on a day over its capacity, and names it (schedule-daily-view AC-06, AC-07)', async ({
  page,
  baseURL,
}) => {
  const { token } = await seedBoard();
  if (!baseURL) throw new Error('missing baseURL');
  await useSession(page.context(), baseURL, token);

  await open(page, '/schedule');
  const board = page.getByRole('table', { name: BOARD_TABLE });
  await expect(board).toBeVisible();
  const cellOf = (name: string, monday: string) =>
    board.getByRole('cell', { name: new RegExp(`^${name}, ${weekName(monday)}: `) });

  // 40h of 40h, yet Wednesday holds 16h of 8h: the week is overbooked and names the day, not
  // «+0h over».
  const wednesday = weekdayShort(addDays(nextMonday, 2));
  const week = cellOf('Test Resource D', nextMonday);
  await expect(week).toHaveAttribute(
    'aria-label',
    `Test Resource D, ${weekName(nextMonday)}: Overbooked · 40h of 40h · Over on ${wednesday}`,
  );
  await expect(week).toContainText('Overbooked');
  await expect(week).toContainText('40/40');
  await expect(week).toContainText(`Over on ${wednesday}`);
  await expect(week).not.toContainText('h over');
  // The weeks around it are free.
  await expect(cellOf('Test Resource D', thisMonday)).toContainText('Free');
  await expect(cellOf('Test Resource D', addDays(nextMonday, 7))).toContainText('Free');
  await expectTextStates(page);
});

test('the board passes the accessibility audit in light and dark (QS-7)', async ({
  page,
  baseURL,
}) => {
  const { token } = await seedBoard();
  if (!baseURL) throw new Error('missing baseURL');
  await useSession(page.context(), baseURL, token);

  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await open(page, '/schedule');
    await expect(page.getByRole('table', { name: BOARD_TABLE })).toBeVisible();
    // The audit covers the shell too: the section switcher and the side navigation.
    await expect(page.getByRole('complementary', { name: 'Main navigation' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Schedule', exact: true })).toBeVisible();
    // The theme follows the OS by default: make sure this pass really audits that scheme.
    if (colorScheme === 'dark') await expect(page.locator('html')).toHaveClass(/\bdark\b/);
    else await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
    await expectNoAxeViolations(page);
  }
});
