import {
  makeAllocation,
  makeEmployeeRecord,
  makeProject,
  seedAllocations,
  seedEmployeeRecords,
  seedProjects,
} from '@arv/db/testing';
import { expect, type Page, test } from '@playwright/test';
import { withDb } from '../../db';
import { open } from '../identity/session';
import {
  BOARD_TABLE,
  DAY_TABLE,
  effortSeed,
  expectNoAxeViolations,
  nextMonday,
  PLANNER_PERMISSIONS,
  resetWithSignedInUser,
  signIn,
} from './support';

// Search in the name column (owner, 2026-12-19, after the first design): on the weeks board, the
// days and the day timeline, «Search people…» by people and «Search projects…» by project narrow
// the rows as you type; nothing found keeps the field, with «Clear search».

/** A planner, two people with work next Monday on one project each. */
function seedSearch() {
  return withDb(async (db) => {
    const { userId: by, token } = await resetWithSignedInUser(
      db,
      'Test Planner',
      PLANNER_PERMISSIONS,
    );
    const [olena, taras] = await seedEmployeeRecords(db, [
      makeEmployeeRecord({ fullName: 'Olena Kovalenko', lastChangedBy: by }),
      makeEmployeeRecord({ fullName: 'Taras Melnyk', lastChangedBy: by }),
    ]);
    const [atlas, cobalt] = await seedProjects(db, [
      makeProject({ name: 'Atlas CRM' }),
      makeProject({ name: 'Cobalt billing' }),
    ]);
    if (!olena || !taras || !atlas || !cobalt) throw new Error('seedSearch: missing rows');
    await seedAllocations(db, [
      makeAllocation({
        employeeId: olena.id,
        projectId: atlas.id,
        ...effortSeed(nextMonday, 6),
        lastChangedBy: by,
      }),
      makeAllocation({
        employeeId: taras.id,
        projectId: cobalt.id,
        ...effortSeed(nextMonday, 4),
        lastChangedBy: by,
      }),
    ]);
    return token;
  });
}

const person = (page: Page, table: string, name: string) =>
  page.getByRole('table', { name: table }).getByRole('rowheader', { name, exact: false }).first();

test('search narrows people on the weeks board and the days, and projects by project', async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL, await seedSearch());

  await open(page, '/schedule?zoom=week');
  const search = page.getByRole('searchbox', { name: 'Search people' });
  await expect(person(page, BOARD_TABLE, 'Taras Melnyk')).toBeVisible();
  await search.fill('olena');
  await expect(person(page, BOARD_TABLE, 'Olena Kovalenko')).toBeVisible();
  await expect(person(page, BOARD_TABLE, 'Taras Melnyk')).toBeHidden();
  await expectNoAxeViolations(page);
  await search.fill('nobody');
  await expect(page.getByText('No people match this search.')).toBeVisible();
  await page.getByRole('button', { name: 'Clear search' }).click();
  await expect(search).toHaveValue('');
  await expect(person(page, BOARD_TABLE, 'Taras Melnyk')).toBeVisible();

  await open(page, `/schedule?zoom=day&from=${nextMonday}&weeks=1`);
  await page.getByRole('searchbox', { name: 'Search people' }).fill('taras');
  await expect(person(page, DAY_TABLE, 'Taras Melnyk')).toBeVisible();
  await expect(person(page, DAY_TABLE, 'Olena Kovalenko')).toBeHidden();

  await open(page, '/schedule?zoom=week&view=project');
  await page.getByRole('searchbox', { name: 'Search projects' }).fill('cobalt');
  const grid = page.getByRole('table', { name: 'Schedule by project, one column per week' });
  await expect(grid.getByRole('rowheader', { name: /^Cobalt billing/ }).first()).toBeVisible();
  await expect(grid.getByRole('rowheader', { name: /^Atlas CRM/ })).toHaveCount(0);
});

test('search narrows the day timeline', async ({ page, baseURL }) => {
  await signIn(page, baseURL, await seedSearch());

  await open(page, `/schedule/timeline?date=${nextMonday}`);
  const table = page.getByRole('table', { name: /^Timeline for/ });
  await page.getByRole('searchbox', { name: 'Search people' }).fill('kovalenko');
  await expect(table.getByRole('rowheader', { name: /Olena Kovalenko/ }).first()).toBeVisible();
  await expect(table.getByRole('rowheader', { name: /Taras Melnyk/ })).toHaveCount(0);
  await expectNoAxeViolations(page);
});
