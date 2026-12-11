import {
  makeAllocation,
  makeEmployeeRecord,
  makeProject,
  seedAllocations,
  seedEmployeeRecords,
  seedProjects,
} from '@arv/db/testing';
import { expect, test } from '@playwright/test';
import { withDb } from '../../db';
import { clickToOpen, open } from '../identity/session';
import {
  addDays,
  BOARD_TABLE,
  bookOrdinary,
  effortSeed,
  expectNoAxeViolations,
  expectTextStates,
  nextMonday,
  PLANNER_PERMISSIONS,
  resetWithSignedInUser,
  signIn,
  thisMonday,
  weekCell,
} from './support';

// Critical flow 1 end to end (resource-scheduling AC-01, AC-07) and the board's accessibility
// audit (sad §10 QS-7): a planner opens the board, books work for someone already booked that
// week, and the cells say the load in words. Since schedule-effort-allocations the save asks no
// overbooking question (D-16, AC-18): the person's queue makes room instead (D-04, AC-04), so the
// overbooking confirmation (resource-scheduling AC-10) and the «overbooked on one day» week (two
// date-range rows sharing a day, schedule-daily-view AC-06/AC-07) are retired here (T22). Dates
// follow today (UTC, as the web counts them); work is start + estimate (`effortSeed`).

/**
 * A planner (view-whole-board + edit-allocations) signed in, and three resources: one with 30 h on
 * «Test Project Alpha» from next Monday 09:00 (over 09:00–18:00 days, Monday to Thursday 12:00), one with an incomplete
 * record, one free. «Test Project Beta» is open to plan on.
 */
function seedBoard() {
  return withDb(async (db) => {
    const { userId: by, token } = await resetWithSignedInUser(
      db,
      'Test Planner',
      PLANNER_PERMISSIONS,
    );
    const [booked] = await seedEmployeeRecords(db, [
      makeEmployeeRecord({ fullName: 'Test Resource A', lastChangedBy: by }),
      makeEmployeeRecord({
        fullName: 'Test Resource B',
        contractMinutes: null,
        employmentStart: null,
        lastChangedBy: by,
      }),
      makeEmployeeRecord({ fullName: 'Test Resource C', lastChangedBy: by }),
    ]);
    const [alpha] = await seedProjects(db, [
      makeProject({ name: 'Test Project Alpha' }),
      makeProject({ name: 'Test Project Beta' }),
    ]);
    if (!booked || !alpha) throw new Error('seedBoard: no resource or project');
    await seedAllocations(db, [
      makeAllocation({
        employeeId: booked.id,
        projectId: alpha.id,
        ...effortSeed(nextMonday, 30),
        lastChangedBy: by,
      }),
    ]);
    return token;
  });
}

test('a planner books 16 h for someone booked 30 h that week: no overbooking question, the queue makes room (AC-01, AC-07; schedule-effort-allocations AC-04, AC-18)', async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL, await seedBoard());

  await open(page, '/schedule?zoom=week');
  const board = page.getByRole('table', { name: BOARD_TABLE });
  await expect(board).toBeVisible();

  // AC-01: each person's week as allocated/capacity with the state in words.
  const nextWeek = weekCell(board, 'Test Resource A', nextMonday);
  const weekAfter = weekCell(board, 'Test Resource A', addDays(nextMonday, 7));
  await expect(nextWeek).toContainText('Partly booked');
  await expect(nextWeek).toContainText('30/40');
  await expect(weekCell(board, 'Test Resource B', nextMonday)).toContainText('Incomplete record');
  await expect(weekCell(board, 'Test Resource C', nextMonday)).toContainText('Free');
  await expectTextStates(page, BOARD_TABLE, 3);

  // AC-07: 16 h on Beta for A from next Monday 09:00, where Alpha starts.
  const dialog = page.getByRole('dialog', { name: 'New allocation' });
  await clickToOpen(page.getByRole('button', { name: 'New allocation', exact: true }), dialog);
  await dialog.getByLabel('Resource').click();
  await page.getByRole('option', { name: /Test Resource A/ }).click();
  await dialog.getByLabel('Project').click();
  await page.getByRole('option', { name: 'Test Project Beta' }).click();
  await dialog.getByLabel('Start date', { exact: true }).fill(nextMonday);
  await dialog.getByLabel('Start time', { exact: true }).fill('09:00');
  await dialog.getByLabel('Estimate (hours)', { exact: true }).fill('16');
  await bookOrdinary(dialog);
  await dialog.getByRole('button', { name: 'Create allocation' }).click();

  // Saved straight away: Beta Monday 09:00–18:00 and Tuesday to 16:00 (the 09:00–18:00 window,
  // working-day-lunch AC-02), and Alpha moved behind it to make room, cut into one allocation per
  // day it now covers (D-22): Alpha itself and four new day parts.
  const saved = page.getByRole('dialog', { name: 'Allocation created' });
  await expect(saved).toBeVisible();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(saved).toContainText('Tue 16:00');
  await expect(saved).toContainText('5 other allocations moved to make room');
  await expect(saved.getByRole('table', { name: 'Moved allocations' })).toContainText(
    'Test Project Alpha',
  );
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Allocated Test Resource A' }),
  ).toHaveText('Allocated Test Resource A to Test Project Beta.');
  await expect(dialog).toBeHidden();

  // 46 h laid out over working time: next week's five 9 h days full (45/40, within its window, so
  // not overbooked: working-day-lunch AC-04), 1 h the week after; never overbooked.
  await expect(nextWeek).toContainText('Fully booked');
  await expect(nextWeek).toContainText('45/40');
  await expect(weekAfter).toContainText('Partly booked');
  await expect(weekAfter).toContainText('1/40');
  await expect(board).not.toContainText('Overtime');
  await expect(weekCell(board, 'Test Resource A', thisMonday)).toContainText('Free');
  await expectTextStates(page, BOARD_TABLE, 3);
});

test('the board passes the accessibility audit in light and dark (QS-7)', async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL, await seedBoard());

  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await open(page, '/schedule?zoom=week');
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

test('by project with nothing allocated lists the open projects with their members on empty rows (own-schedule-editing AC-15, T12)', async ({
  page,
  baseURL,
}) => {
  const token = await withDb(async (db) => {
    const { userId: by, token } = await resetWithSignedInUser(
      db,
      'Test Planner',
      PLANNER_PERMISSIONS,
    );
    const [member] = await seedEmployeeRecords(db, [
      makeEmployeeRecord({ fullName: 'Test Resource A', lastChangedBy: by }),
      makeEmployeeRecord({ fullName: 'Test Resource B', lastChangedBy: by }),
    ]);
    const [gamma] = await seedProjects(db, [
      makeProject({ name: 'Test Project Gamma' }),
      makeProject({ name: 'Test Project Delta' }),
    ]);
    if (!member || !gamma) throw new Error('seed: no resource or project');
    // Membership has no seed helper yet (ADR-0002): raw SQL, as @arv/db/testing does.
    await db.execute(
      `INSERT INTO projects.project_members (project_id, employee_id, added_by)
       VALUES ('${gamma.id}', '${member.id}', '${by}')`,
    );
    return token;
  });
  await signIn(page, baseURL, token);

  await open(page, '/schedule?zoom=week&view=project');
  const board = page.getByRole('table', { name: 'Schedule by project, one column per week' });
  await expect(board).toBeVisible();
  // Gamma with its member on an empty row; Delta has neither members nor work.
  await expect(
    board.getByRole('rowheader', { name: 'Test Project Gamma · Test Resource A' }),
  ).toBeVisible();
  await expect(board).not.toContainText('Test Project Delta');
  await expect(board).not.toContainText('Test Resource B');
  await expect(page.getByText('No allocations in these 12 weeks.')).toBeVisible();

  // The day view by project (the board's default zoom) lists them too.
  await open(page, '/schedule?view=project');
  await expect(
    page
      .getByRole('table', { name: 'Schedule by project, one column per day' })
      .getByRole('rowheader', { name: 'Test Project Gamma · Test Resource A' }),
  ).toBeVisible();
});
