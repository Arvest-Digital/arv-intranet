import {
  makeAllocation,
  makeEmployeeRecord,
  makeProject,
  seedAllocations,
  seedEmployeeRecords,
  seedProjects,
} from '@arv/db/testing';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { withDb } from '../../db';
import { clickToOpen, open } from '../identity/session';
import {
  addDays,
  BOARD_TABLE,
  DAY_TABLE,
  dayName,
  effortSeed,
  nextMonday,
  PLANNER_PERMISSIONS,
  resetWithSignedInUser,
  signIn,
  spanName,
  weekCell,
} from './support';

// overtime end to end (docs/features/overtime/BRIEF.md): work booked «Any time (outside working
// hours)» is laid out by the clock on its start day. Covered here: an evening on top of a full day
// reads Overtime on the day and names it on the week (AC-01); a shifted day by the clock stays
// within its window and reads 5/8 (AC-02); past 24:00 the rest goes on over the next working
// day's window (AC-04 as amended by D-07). «Any time» is ticked by default (D-07).
// Dates follow today (UTC, as the web counts them).

const A = 'Test Resource A';
const ALPHA = 'Test Project Alpha';
const BETA = 'Test Project Beta';
const H = 60;

const DAY_VIEW = `/schedule?from=${nextMonday}&weeks=2`;

/** A resource-day on the day view, by its accessible name «Name, Wed 2 Dec: …», and its state. */
const dayState = (page: Page, name: string, date: string) =>
  page
    .getByRole('table', { name: DAY_TABLE })
    .getByRole('cell', { name: new RegExp(`^${name}, ${dayName(date)}: `) })
    .locator('[data-state]')
    .first();

/**
 * A planner, «Test Resource A» (40 h, Monday to Friday, from 09:00: the window 09:00–18:00), the
 * projects Alpha and Beta, and A's Alpha work when `full` (Monday 09:00 + 9 h, to 18:00).
 */
function seedPlan(full: boolean) {
  return withDb(async (db) => {
    const { userId: by, token } = await resetWithSignedInUser(
      db,
      'Test Planner',
      PLANNER_PERMISSIONS,
    );
    const [a] = await seedEmployeeRecords(db, [
      makeEmployeeRecord({ fullName: A, lastChangedBy: by }),
    ]);
    const [alpha, beta] = await seedProjects(db, [
      makeProject({ name: ALPHA }),
      makeProject({ name: BETA }),
    ]);
    if (!a || !alpha || !beta) throw new Error('seedPlan: no resource or project');
    if (full) {
      await seedAllocations(db, [
        makeAllocation({
          employeeId: a.id,
          projectId: alpha.id,
          ...effortSeed(nextMonday, 9),
          lastChangedBy: by,
        }),
      ]);
    }
    return token;
  });
}

/**
 * «New allocation» for A on Beta from Monday at `startsAt` for `estimate` hours, by the clock: the
 * form opens with «Any time» ticked (D-07).
 */
async function fillByClock(page: Page, startsAt: string, estimate: string): Promise<Locator> {
  const dialog = page.getByRole('dialog', { name: 'New allocation' });
  await clickToOpen(page.getByRole('button', { name: 'New allocation', exact: true }), dialog);
  await dialog.getByLabel('Resource').click();
  await page.getByRole('option', { name: new RegExp(A) }).click();
  await dialog.getByLabel('Project').click();
  await page.getByRole('option', { name: BETA }).click();
  await dialog.getByLabel('Start date', { exact: true }).fill(nextMonday);
  await dialog.getByLabel('Start time', { exact: true }).fill(startsAt);
  await dialog.getByLabel('Estimate (hours)', { exact: true }).fill(estimate);
  const box = dialog.getByRole('checkbox', { name: /Any time \(outside working hours\)/ });
  await expect(box).toBeChecked();
  return dialog;
}

async function create(page: Page, dialog: Locator) {
  await dialog.getByRole('button', { name: 'Create allocation' }).click();
  await expect(page.getByRole('dialog', { name: 'Allocation created' })).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();
}

test('an evening by the clock on top of a full Monday: nothing moves, Monday reads Overtime 12/8 · +3h over, the week names Monday (AC-01)', async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL, await seedPlan(true));
  await open(page, DAY_VIEW);

  const dialog = await fillByClock(page, '18:00', '3');
  await expect(dialog.locator('[data-end-preview]')).toContainText('Ends Mon 21:00 (');
  await expect(dialog.locator('[data-end-preview]')).toContainText('Nothing else moves.');
  await create(page, dialog);

  // The bar runs Monday 18:00–21:00 and carries the clock mark.
  const bar = page.getByRole('button', {
    name: `${BETA} 3h estimate, ${spanName(nextMonday, 18 * H, nextMonday, 21 * H)}, booked by the clock. Open details`,
  });
  await expect(bar).toBeVisible();
  await expect(bar.locator('[data-mark="by-clock"]')).toHaveCount(1);

  const monday = dayState(page, A, nextMonday);
  await expect(monday).toHaveAttribute('data-state', 'overbooked');
  await expect(monday).toContainText('Overtime');
  await expect(monday).toContainText('12/8');
  await expect(monday).toContainText('+3h over');

  await open(page, `/schedule?zoom=week&from=${nextMonday}`);
  const week = weekCell(page.getByRole('table', { name: BOARD_TABLE }), A, nextMonday);
  await expect(week).toContainText('Overtime');
  await expect(week).toContainText('12/40');
  await expect(week).toContainText('Mon +3h');
});

test('a shifted day by the clock, Monday 15:00 + 5h, runs to 20:00 and reads 5/8 with no Overtime (AC-02)', async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL, await seedPlan(false));
  await open(page, DAY_VIEW);

  const dialog = await fillByClock(page, '15:00', '5');
  await expect(dialog.locator('[data-end-preview]')).toContainText('Ends Mon 20:00 (');
  await create(page, dialog);

  await expect(
    page.getByRole('button', {
      name: `${BETA} 5h estimate, ${spanName(nextMonday, 15 * H, nextMonday, 20 * H)}, booked by the clock. Open details`,
    }),
  ).toBeVisible();
  const monday = dayState(page, A, nextMonday);
  await expect(monday).toHaveAttribute('data-state', 'partly-booked');
  await expect(monday).toContainText('5/8');
  await expect(monday).not.toContainText('Overtime');
});

test('by the clock past 24:00, Monday 22:00 + 3h runs to 24:00 and continues Tuesday 00:00–01:00 (AC-04, D-09)', async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL, await seedPlan(false));
  await open(page, DAY_VIEW);

  const tuesday = addDays(nextMonday, 1);
  const dialog = await fillByClock(page, '22:00', '3');
  await expect(dialog.locator('[data-end-preview]')).toContainText('Ends Tue 01:00 (');
  await expect(dialog.getByRole('button', { name: 'Create allocation' })).toBeEnabled();
  await create(page, dialog);

  // Monday 22:00–24:00 and Tuesday 00:00–01:00, one allocation per day
  // (schedule-effort-allocations D-22).
  await expect(
    page.getByRole('button', {
      name: `${BETA} 2h estimate, ${spanName(nextMonday, 22 * H, nextMonday, 24 * H)}, booked by the clock. Open details`,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', {
      name: `${BETA} 1h estimate, ${spanName(tuesday, 0, tuesday, 1 * H)}, booked by the clock. Open details`,
    }),
  ).toBeVisible();
  await expect(dayState(page, A, tuesday)).toContainText('1/8');
});
