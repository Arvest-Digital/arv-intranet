import {
  makeAccessRole,
  makeAllocation,
  makeEmployeeRecord,
  makeProject,
  makeSession,
  makeUser,
  resetDatabase,
  type SegmentSeed,
  seedAccessRoles,
  seedAllocations,
  seedEmployeeRecords,
  seedProjects,
  seedSessions,
  seedUserAccessRoles,
  seedUsers,
} from '@arv/db/testing';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { type TestDb, withDb } from '../../db';
import { open, useSession } from '../identity/session';
import {
  addDays,
  DAY_TABLE,
  dayName,
  expectNoAxeViolations,
  hoursPerDay,
  nextMonday,
  PLANNER_PERMISSIONS,
  resetWithSignedInUser,
  signIn,
} from './support';

// Stage 2 of schedule-daily-view end to end: moving an allocation by dragging it (AC-13), the
// overbooking confirm after a drop, saved or put back (AC-15), two planners dropping the same
// allocation (AC-17), and a keyboard-only run with the accessibility audit (AC-20, sad §10 QS-7).
// The 300 ms preview budget (QG-3) is `gestures-perf.spec.ts`. Dates follow today (UTC, as the web
// counts them); every allocation starts next week, so none has started.

const nextTuesday = addDays(nextMonday, 1);
const nextWednesday = addDays(nextMonday, 2);
const nextThursday = addDays(nextMonday, 3);
const nextFriday = addDays(nextMonday, 4);

const A = 'Test Resource A';
const ALPHA = 'Test Project Alpha';
/** The day view of next week and the week after, where every gesture here runs. */
const DAY_VIEW = `/schedule?zoom=day&from=${nextMonday}`;

/** «Mon 7 Dec – Wed 9 Dec», as the bar, the preview and the result name a span. */
const range = (from: string, to: string) => `${dayName(from)} – ${dayName(to)}`;
const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A planner's work bar on the day view, by its accessible name «Project, …, dates. Edit allocation». */
const workBar = (page: Page, project: string, span?: string) =>
  page.getByRole('table', { name: DAY_TABLE }).getByRole('button', {
    name: new RegExp(`^${escapeRe(project)}, .*${span ? escapeRe(span) : ''}\\. Edit allocation$`),
  });

const preview = (page: Page) => page.getByRole('region', { name: 'Change preview' });
const announcement = (page: Page) => page.getByTestId('gesture-announcement');
const confirmOf = (page: Page) =>
  page.getByRole('alertdialog', { name: 'Test will be overbooked' });
const savedNotice = (page: Page) => page.getByRole('status').filter({ hasText: ' now runs ' });

/** The horizontal centre of a day's column, from its header («Wed 9 Dec 2026…»). */
async function columnX(page: Page, date: string) {
  const header = page
    .getByRole('table', { name: DAY_TABLE })
    .locator(`th[title^="${dayName(date)} ${date.slice(0, 4)}"]`);
  const box = await header.boundingBox();
  if (!box) throw new Error(`no column for ${date}`);
  return box.x + box.width / 2;
}

/**
 * Presses the bar on `grab`'s column and drags it to `to`'s column with real pointer travel (a
 * press that does not travel is a click and opens the form). Waits until the preview shows
 * `expected` and leaves the pointer down; the caller lets go with `page.mouse.up()`.
 */
async function dragBar(
  page: Page,
  bar: Locator,
  { grab, to, expected }: { grab: string; to: string; expected: string },
) {
  const box = await bar.boundingBox();
  if (!box) throw new Error('the bar is not visible');
  const y = box.y + box.height / 2;
  const fromX = await columnX(page, grab);
  const toX = await columnX(page, to);
  await page.mouse.move(fromX, y);
  await page.mouse.down();
  // Past the 4 px threshold first, then across the columns in steps.
  await page.mouse.move(fromX + 12, y, { steps: 3 });
  await page.mouse.move(toX, y, { steps: 8 });
  await expect(preview(page)).toContainText(expected);
}

/** Tabs (keyboard only) until `target` has the focus. */
async function tabTo(page: Page, target: Locator) {
  for (let i = 0; i < 200; i += 1) {
    await page.keyboard.press('Tab');
    if (await target.evaluate((el) => el === document.activeElement)) return;
  }
  throw new Error('tabbing never reached the bar');
}

/**
 * A planner and «Test Resource A» (40h, Monday to Friday) with `segments` on «Test Project
 * Alpha»; `beta` adds 8h on «Test Project Beta» on that day, to overbook it.
 */
function seedPlanner(segment: SegmentSeed, { beta }: { beta?: string } = {}) {
  return withDb(async (db) => {
    const { userId: by, token } = await resetWithSignedInUser(
      db,
      'Test Planner',
      PLANNER_PERMISSIONS,
    );
    await seedPlan(db, by, segment, beta);
    return token;
  });
}

async function seedPlan(db: TestDb, by: string, segment: SegmentSeed, beta?: string) {
  const [a] = await seedEmployeeRecords(db, [
    makeEmployeeRecord({ fullName: A, lastChangedBy: by }),
  ]);
  const [alpha, betaProject] = await seedProjects(db, [
    makeProject({ name: ALPHA }),
    makeProject({ name: 'Test Project Beta' }),
  ]);
  if (!a || !alpha || !betaProject) throw new Error('seedPlan: no resource or project');
  const [allocation] = await seedAllocations(db, [
    makeAllocation({
      employeeId: a.id,
      projectId: alpha.id,
      segments: [segment],
      lastChangedBy: by,
    }),
    ...(beta
      ? [
          makeAllocation({
            employeeId: a.id,
            projectId: betaProject.id,
            segments: [hoursPerDay(8, beta, beta)],
            lastChangedBy: by,
          }),
        ]
      : []),
  ]);
  if (!allocation) throw new Error('seedPlan: no allocation');
  return allocation.id;
}

/** Two planners, «Test Planner» and «Test Planner Two», each with a live session, and the plan. */
function seedTwoPlanners(segment: SegmentSeed) {
  return withDb(async (db) => {
    await resetDatabase(db);
    const [first, second] = await seedUsers(db, [
      makeUser({ name: 'Test Planner' }),
      makeUser({ name: 'Test Planner Two' }),
    ]);
    const [role] = await seedAccessRoles(db, [
      makeAccessRole({ name: 'Scheduling', permissionKeys: [...PLANNER_PERMISSIONS] }),
    ]);
    if (!first || !second || !role) throw new Error('seedTwoPlanners: no users or role');
    await seedUserAccessRoles(db, [
      { userId: first.id, accessRoleId: role.id },
      { userId: second.id, accessRoleId: role.id },
    ]);
    const [one, two] = await seedSessions(db, [
      makeSession({ userId: first.id }),
      makeSession({ userId: second.id }),
    ]);
    if (!one || !two) throw new Error('seedTwoPlanners: no sessions');
    const allocationId = await seedPlan(db, first.id, segment);
    return { first: one.token, second: two.token, allocationId };
  });
}

test('a planner drags an allocation two days later and it saves without a confirm (AC-13)', async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL, await seedPlanner(hoursPerDay(4, nextMonday, nextWednesday)));
  await open(page, DAY_VIEW);
  const bar = workBar(page, ALPHA, range(nextMonday, nextWednesday));
  await expect(bar).toBeVisible();

  // While dragging: the new dates, the week's total against capacity with this allocation's own
  // hours in it, nothing made worse; the bar shows where it would land.
  await dragBar(page, bar, {
    grab: nextMonday,
    to: nextWednesday,
    expected: range(nextWednesday, nextFriday),
  });
  await expect(preview(page)).toContainText(`Moving ${ALPHA} · ${A}`);
  await expect(preview(page)).toContainText('12/40');
  await expect(preview(page)).toContainText('12h of this allocation');
  await expect(preview(page)).not.toContainText('worse');
  await expect(page.locator('[data-gesture-bar]')).toHaveAttribute(
    'data-shown-from',
    nextWednesday,
  );
  await expect(page.locator('[data-gesture-bar]')).toHaveAttribute('data-shown-to', nextFriday);
  await page.mouse.up();

  // Saved straight away: no confirm, the result says where it runs now.
  await expect(savedNotice(page)).toHaveText(
    `${ALPHA} for ${A} now runs ${range(nextWednesday, nextFriday)}.`,
  );
  await expect(confirmOf(page)).toHaveCount(0);
  await expect(preview(page)).toHaveCount(0);
  const moved = workBar(page, ALPHA, range(nextWednesday, nextFriday));
  await expect(moved).toBeVisible();
  // Same rate: 4h a day, now Wednesday to Friday.
  await expect(moved).toHaveAccessibleName(/4h\/day/);

  // After a reload it is still there, and the history records the change and who made it.
  await open(page, DAY_VIEW);
  await expect(moved).toBeVisible();
  await moved.click();
  const form = page.getByRole('dialog', { name: 'Edit allocation' });
  await expect(form).toBeVisible();
  await form.getByRole('button', { name: 'History' }).click();
  const changes = page.getByRole('list', { name: 'Changes, newest first' });
  await expect(changes.getByRole('listitem').first()).toContainText('Changed');
  await expect(changes.getByRole('listitem').first()).toContainText('Test Planner');
});

test('a plain horizontal drag, let go without waiting for the preview, saves where the pointer is (AC-11 of schedule-effort-allocations)', async ({
  page,
  baseURL,
}) => {
  // R-6/T13: users reported having to pull the bar upwards before a drop applied. Real pointer
  // travel at one constant height — press, several moves, release straight away, as a hand does —
  // must save at the column under the pointer, with no vertical movement and no edit form.
  await signIn(page, baseURL, await seedPlanner(hoursPerDay(4, nextMonday, nextWednesday)));
  await open(page, DAY_VIEW);
  const bar = workBar(page, ALPHA, range(nextMonday, nextWednesday));
  await expect(bar).toBeVisible();
  const box = await bar.boundingBox();
  if (!box) throw new Error('the bar is not visible');
  const y = box.y + box.height / 2;
  const fromX = await columnX(page, nextMonday);
  const toX = await columnX(page, nextWednesday);
  await page.mouse.move(fromX, y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i += 1) await page.mouse.move(fromX + ((toX - fromX) * i) / 10, y);
  await page.mouse.up();

  const after = range(nextWednesday, nextFriday);
  await expect(savedNotice(page)).toHaveText(`${ALPHA} for ${A} now runs ${after}.`);
  await expect(page.getByRole('dialog', { name: 'Edit allocation' })).toHaveCount(0);
  await expect(workBar(page, ALPHA, after)).toBeVisible();
});

test('a drop that overbooks a day asks first: «Put back» changes nothing, «Save anyway» saves (AC-15)', async ({
  page,
  baseURL,
}) => {
  // Alpha 8h next Monday and Tuesday; Beta 8h next Thursday. Two days later Alpha lands on
  // Thursday: 16h of 8h.
  await signIn(
    page,
    baseURL,
    await seedPlanner(hoursPerDay(8, nextMonday, nextTuesday), { beta: nextThursday }),
  );
  await open(page, DAY_VIEW);
  const before = workBar(page, ALPHA, range(nextMonday, nextTuesday));
  const after = range(nextWednesday, nextThursday);

  // The preview already names the day it makes worse.
  await dragBar(page, before, { grab: nextMonday, to: nextWednesday, expected: after });
  await expect(preview(page)).toContainText('This change makes 1 day and 1 week worse.');
  await expect(preview(page)).toContainText(`${dayName(nextThursday)} +8h`);
  await page.mouse.up();

  // The same warning as the form, naming the day with its hours over; nothing saved yet.
  const confirm = confirmOf(page);
  await expect(confirm).toBeVisible();
  const overDays = confirm.getByRole('table', { name: 'Overbooked days' }).getByRole('row');
  await expect(overDays).toHaveCount(1 + 1);
  await expect(overDays.nth(1)).toHaveText(
    new RegExp(`^${dayName(nextThursday)}\\s*8h\\s*16h\\s*\\+8h$`),
  );
  await expect(confirm.getByRole('table', { name: 'Weeks' })).toContainText('24/40');

  // «Put back»: the bar goes back, nothing is saved, not even after a reload.
  await confirm.getByRole('button', { name: 'Put back' }).click();
  await expect(confirm).toBeHidden();
  await expect(before).toBeVisible();
  await expect(page.locator('[data-gesture-bar][data-shown-from]')).toHaveCount(0);
  await expect(savedNotice(page)).toHaveCount(0);
  await open(page, DAY_VIEW);
  await expect(before).toBeVisible();

  // Again, and this time «Save anyway».
  await dragBar(page, before, { grab: nextMonday, to: nextWednesday, expected: after });
  await page.mouse.up();
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'Save anyway' }).click();
  await expect(savedNotice(page)).toHaveText(`${ALPHA} for ${A} now runs ${after}.`);
  await expect(confirm).toBeHidden();
  const thursday = page
    .getByRole('table', { name: DAY_TABLE })
    .getByRole('cell', { name: new RegExp(`^${A}, ${dayName(nextThursday)}: `) })
    .locator('[data-state]')
    .first();
  await expect(thursday).toHaveAttribute('data-state', 'overbooked');
  await expect(thursday).toContainText('16/8');
  await open(page, DAY_VIEW);
  await expect(workBar(page, ALPHA, after)).toBeVisible();
});

test('two planners drop the same allocation: the first is kept, the second is refused and shown the first one’s change (AC-17)', async ({
  browser,
  page,
  baseURL,
}) => {
  const { first, second } = await seedTwoPlanners(hoursPerDay(4, nextMonday, nextWednesday));
  await signIn(page, baseURL, first);
  const otherContext = await browser.newContext();
  try {
    if (!baseURL) throw new Error('missing baseURL');
    await useSession(otherContext, baseURL, second);
    const other = await otherContext.newPage();
    await open(page, DAY_VIEW);
    await open(other, DAY_VIEW);
    const asItWas = range(nextMonday, nextWednesday);
    await expect(workBar(page, ALPHA, asItWas)).toBeVisible();
    await expect(workBar(other, ALPHA, asItWas)).toBeVisible();

    // The second planner picks the bar up first (their outcome table is read now) and holds it
    // one day later…
    await dragBar(other, workBar(other, ALPHA, asItWas), {
      grab: nextMonday,
      to: nextTuesday,
      expected: range(nextTuesday, nextThursday),
    });

    // …while the first moves it two days later and lets go: saved.
    await dragBar(page, workBar(page, ALPHA, asItWas), {
      grab: nextMonday,
      to: nextWednesday,
      expected: range(nextWednesday, nextFriday),
    });
    await page.mouse.up();
    const firstChange = range(nextWednesday, nextFriday);
    await expect(savedNotice(page)).toHaveText(`${ALPHA} for ${A} now runs ${firstChange}.`);

    // The second lets go: refused, told who changed it, and the board reloads to the first change.
    await other.mouse.up();
    await expect(other.getByRole('alert').filter({ hasText: 'meanwhile' })).toHaveText(
      'Test Planner changed this allocation meanwhile. It is shown where they left it.',
    );
    await expect(savedNotice(other)).toHaveCount(0);
    await expect(workBar(other, ALPHA, firstChange)).toBeVisible();
    await expect(workBar(other, ALPHA, asItWas)).toHaveCount(0);

    // Only the first change is stored.
    await open(other, DAY_VIEW);
    await expect(workBar(other, ALPHA, firstChange)).toBeVisible();
  } finally {
    await otherContext.close();
  }
});

test('a planner starts a gesture on a board loaded before someone else saved: refused, not overwritten (AC-17)', async ({
  browser,
  page,
  baseURL,
}) => {
  const { first, second } = await seedTwoPlanners(hoursPerDay(4, nextMonday, nextWednesday));
  await signIn(page, baseURL, first);
  const otherContext = await browser.newContext();
  try {
    if (!baseURL) throw new Error('missing baseURL');
    await useSession(otherContext, baseURL, second);
    const other = await otherContext.newPage();
    await open(page, DAY_VIEW);
    await open(other, DAY_VIEW);
    const asItWas = range(nextMonday, nextWednesday);
    await expect(workBar(other, ALPHA, asItWas)).toBeVisible();

    // The first planner moves it two days later and saves; the second's board still shows it as it was.
    await dragBar(page, workBar(page, ALPHA, asItWas), {
      grab: nextMonday,
      to: nextWednesday,
      expected: range(nextWednesday, nextFriday),
    });
    await page.mouse.up();
    const firstChange = range(nextWednesday, nextFriday);
    await expect(savedNotice(page)).toHaveText(`${ALPHA} for ${A} now runs ${firstChange}.`);

    // Only now does the second start a gesture on the bar as it was (its outcome table is read
    // fresh, after the save) and save it: refused, because the drop carries the version shown.
    const stale = workBar(other, ALPHA, asItWas);
    await tabTo(other, stale);
    await other.keyboard.press('m');
    await expect(preview(other)).not.toContainText('Calculating');
    await other.keyboard.press('ArrowRight');
    await other.keyboard.press('Enter');
    await expect(other.getByRole('alert').filter({ hasText: 'meanwhile' })).toHaveText(
      'Test Planner changed this allocation meanwhile. It is shown where they left it.',
    );
    await expect(savedNotice(other)).toHaveCount(0);
    await expect(workBar(other, ALPHA, firstChange)).toBeVisible();

    // Only the first change is stored.
    await open(other, DAY_VIEW);
    await expect(workBar(other, ALPHA, firstChange)).toBeVisible();
    await expect(workBar(other, ALPHA, asItWas)).toHaveCount(0);
  } finally {
    await otherContext.close();
  }
});

test('a planner moves and stretches an allocation with the keyboard only, with no accessibility violations (AC-20, QS-7)', async ({
  page,
  baseURL,
}) => {
  await signIn(
    page,
    baseURL,
    await seedPlanner(hoursPerDay(4, nextMonday, nextWednesday), { beta: nextThursday }),
  );
  await open(page, DAY_VIEW);
  const start = range(nextMonday, nextWednesday);
  const bar = workBar(page, ALPHA, start);
  await expect(bar).toBeVisible();

  // Focus by Tab only; the bar says which keys it takes.
  await tabTo(page, bar);
  await expect(bar).toBeFocused();
  await expect(bar).toHaveAttribute('aria-keyshortcuts', 'M S E');

  // M: the mode is announced, the preview steps one working day per arrow key.
  await page.keyboard.press('m');
  await expect(announcement(page)).toHaveText(
    new RegExp(`^Moving ${ALPHA}, ${escapeRe(start)}\\.`),
  );
  await expect(preview(page)).toContainText(`Moving ${ALPHA} · ${A}`);
  await expect(preview(page)).not.toContainText('Calculating');
  await page.keyboard.press('ArrowRight');
  await expect(preview(page)).toContainText(range(nextTuesday, nextThursday));
  await page.keyboard.press('ArrowRight');
  // Onto Thursday, where Beta already takes the day: the same warning as dragging.
  await expect(preview(page)).toContainText(range(nextWednesday, nextFriday));
  await expect(preview(page)).toContainText('This change makes 1 day and 1 week worse.');
  await expect(announcement(page)).toContainText(range(nextWednesday, nextFriday));
  await expectNoAxeViolations(page);

  // Escape before confirming: nothing changes, the focus stays on the bar.
  await page.keyboard.press('Escape');
  await expect(preview(page)).toHaveCount(0);
  await expect(announcement(page)).toHaveText(`Cancelled. ${ALPHA} stays ${start}.`);
  await expect(bar).toBeFocused();

  // M, two days later, Enter: the overbooking confirm, answered with the keyboard — Escape puts
  // it back and the focus returns to the bar.
  await page.keyboard.press('m');
  await expect(preview(page)).not.toContainText('Calculating');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(preview(page)).toContainText(range(nextWednesday, nextFriday));
  await page.keyboard.press('Enter');
  const confirm = confirmOf(page);
  await expect(confirm).toBeVisible();
  await expectNoAxeViolations(page);
  await page.keyboard.press('Escape');
  await expect(confirm).toBeHidden();
  await expect(bar).toBeFocused();
  await expect(savedNotice(page)).toHaveCount(0);

  // E: the end one working day later, then back and forth — the preview follows each key — and
  // Enter saves it (within capacity: no confirm).
  await page.keyboard.press('e');
  await expect(announcement(page)).toHaveText(
    new RegExp(`^Changing the end of ${ALPHA}, ${escapeRe(start)}\\.`),
  );
  await expect(preview(page)).not.toContainText('Calculating');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(preview(page)).toContainText(range(nextMonday, nextFriday));
  await page.keyboard.press('ArrowLeft');
  const stretched = range(nextMonday, nextThursday);
  await expect(preview(page)).toContainText(stretched);
  await expect(preview(page)).toContainText(`Changing the end of ${ALPHA} · ${A}`);
  await page.keyboard.press('Enter');
  // Thursday is Beta's 8h: stretching Alpha onto it overbooks it, so the confirm asks again;
  // Tab to «Save anyway» and press Enter.
  await expect(confirm).toBeVisible();
  const save = confirm.getByRole('button', { name: 'Save anyway' });
  await tabTo(page, save);
  await page.keyboard.press('Enter');
  await expect(savedNotice(page)).toHaveText(`${ALPHA} for ${A} now runs ${stretched}.`);

  // The focus comes back to the saved bar, which keeps its 4h a day.
  const saved = workBar(page, ALPHA, stretched);
  await expect(saved).toBeFocused();
  await expect(saved).toHaveAccessibleName(/4h\/day/);
  await expectNoAxeViolations(page);
});
