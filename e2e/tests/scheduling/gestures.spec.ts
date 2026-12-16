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
import { expect, type Locator, type Page, test } from '@playwright/test';
import { type TestDb, withDb } from '../../db';
import { clickToOpen, open, useSession } from '../identity/session';
import {
  addDays,
  DAY_TABLE,
  dayName,
  effortSeed,
  expectNoAxeViolations,
  nextMonday,
  PLANNER_PERMISSIONS,
  resetWithSignedInUser,
  signIn,
} from './support';

// The shared gesture layer end to end on the day view (schedule-effort-allocations T15, ADR-0003):
// moving an allocation by dragging it (AC-09), a plain horizontal drag (AC-11), a short press still
// opening the form, the queue's ripple shown while dragging and saved at the drop (D-04, D-16), two
// planners dropping the same allocation (AC-17), and a keyboard-only run with the accessibility
// audit (AC-19, sad §10 QS-7). The day view steps one working hour (T17), its day cells each the
// person's working hours. Move, right-edge resize, the plain horizontal drop and the keyboard on
// every view (weeks, week, day, both project zooms) are `effort-allocations.spec.ts` (T22); the
// 300 ms preview budget (QG-3) is `gestures-perf.spec.ts`.
// Dates follow today (UTC, as the web counts them); every allocation starts next week, so none has
// started. Work is start + estimate laid out 09:00–18:00 (`effortSeed`; working-day-lunch: 8 h of
// capacity plus the reserve hour): Alpha's 9 h fill next Monday. A change that runs past a day keeps
// one booking, drawn per day (planner-tracker D-01).

const nextTuesday = addDays(nextMonday, 1);
const nextWednesday = addDays(nextMonday, 2);

const A = 'Test Resource A';
const ALPHA = 'Test Project Alpha';
const BETA = 'Test Project Beta';
/** The day view of next week and the week after, where every gesture here runs. */
const DAY_VIEW = `/schedule?from=${nextMonday}&weeks=2`;

/**
 * «Mon 7 Dec 09:00 – Wed 9 Dec 18:00», as the bar, the preview and the result name a span at the
 * hour step (T17); work days run 09:00–18:00.
 */
const range = (from: string, to: string, startsAt = '09:00', endsAt = '18:00') =>
  `${dayName(from)} ${startsAt} – ${dayName(to)} ${endsAt}`;
const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const MON = range(nextMonday, nextMonday);
const TUE = range(nextTuesday, nextTuesday);
const WED = range(nextWednesday, nextWednesday);

/** A planner's work bar on the day view, by its accessible name «Project 18h estimate, span. Open details». */
const workBar = (page: Page, project: string, span?: string) =>
  page.getByRole('table', { name: DAY_TABLE }).getByRole('button', {
    // The span may be followed by the clock mark and its anchor's words (planner-tracker D-04, D-05).
    name: new RegExp(
      `^${escapeRe(project)} .*${span ? escapeRe(span) : ''}(?:, booked by the clock)?(?:, (?:follows|pushed) [^,.]+)*\\. Open details$`,
    ),
  });

const preview = (page: Page) => page.getByRole('region', { name: 'Change preview' });
const announcement = (page: Page) => page.getByTestId('gesture-announcement');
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
 * A planner and «Test Resource A» (40h, Monday to Friday) with Alpha's 9 h from next Monday 09:00;
 * `beta` adds Beta's 9 h right behind it in the queue, next Tuesday, anchored there (planner-tracker
 * D-04): Alpha landing on it pushes it, rather than Beta, which would follow Alpha, taking Alpha's
 * place first (stage 2 ruling «a move settles first»).
 */
function seedPlanner({ beta = false }: { beta?: boolean } = {}) {
  return withDb(async (db) => {
    const { userId: by, token } = await resetWithSignedInUser(
      db,
      'Test Planner',
      PLANNER_PERMISSIONS,
    );
    await seedPlan(db, by, beta);
    return token;
  });
}

async function seedPlan(db: TestDb, by: string, beta = false) {
  const [a] = await seedEmployeeRecords(db, [
    makeEmployeeRecord({ fullName: A, lastChangedBy: by }),
  ]);
  const [alpha, betaProject] = await seedProjects(db, [
    makeProject({ name: ALPHA }),
    makeProject({ name: BETA }),
  ]);
  if (!a || !alpha || !betaProject) throw new Error('seedPlan: no resource or project');
  const [allocation, second] = await seedAllocations(db, [
    makeAllocation({
      employeeId: a.id,
      projectId: alpha.id,
      ...effortSeed(nextMonday, 9),
      lastChangedBy: by,
    }),
    ...(beta
      ? [
          makeAllocation({
            employeeId: a.id,
            projectId: betaProject.id,
            ...effortSeed(nextTuesday, 9),
            lastChangedBy: by,
          }),
        ]
      : []),
  ]);
  if (!allocation) throw new Error('seedPlan: no allocation');
  if (second) {
    // The seed writes no anchor; the id is a UUID the seed made, so inlining it is safe.
    await db.execute(
      `UPDATE scheduling.allocations SET anchor_on = starts_on, anchor_at_minute = starts_at_minute,
         follows = false WHERE id = '${second.id}'`,
    );
  }
  return allocation.id;
}

/** Two planners, «Test Planner» and «Test Planner Two», each with a live session, and the plan. */
function seedTwoPlanners() {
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
    const allocationId = await seedPlan(db, first.id);
    return { first: one.token, second: two.token, allocationId };
  });
}

test('a planner drags an allocation two days later and it saves without a dialog (AC-09)', async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL, await seedPlanner());
  await open(page, DAY_VIEW);
  const bar = workBar(page, ALPHA, MON);
  await expect(bar).toBeVisible();

  // While dragging: the new days, the estimate kept, nothing else moves; the bar shows where it
  // would land.
  await dragBar(page, bar, { grab: nextMonday, to: nextWednesday, expected: WED });
  await expect(preview(page)).toContainText(`Moving ${ALPHA} · ${A}`);
  await expect(preview(page)).toContainText('Estimate 9h');
  await expect(preview(page)).toContainText('Nothing else moves.');
  const dragged = page.locator('[data-gesture-bar][data-shown-from]');
  await expect(dragged).toHaveAttribute('data-shown-from', nextWednesday);
  await expect(dragged).toHaveAttribute('data-shown-to', nextWednesday);
  await page.mouse.up();

  // Saved straight away: no dialog, the result says where it runs now.
  await expect(savedNotice(page)).toHaveText(`${ALPHA} for ${A} now runs ${WED}.`);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(preview(page)).toHaveCount(0);
  const moved = workBar(page, ALPHA, WED);
  await expect(moved).toBeVisible();

  // After a reload it is still there, and the history records the change and who made it.
  await open(page, DAY_VIEW);
  await expect(moved).toBeVisible();
  const details = page.getByRole('dialog', { name: ALPHA });
  await clickToOpen(moved, details);
  await details.getByRole('button', { name: 'History' }).click();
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
  await signIn(page, baseURL, await seedPlanner());
  await open(page, DAY_VIEW);
  const bar = workBar(page, ALPHA, MON);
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

  await expect(savedNotice(page)).toHaveText(`${ALPHA} for ${A} now runs ${WED}.`);
  await expect(page.getByRole('dialog', { name: 'Edit allocation' })).toHaveCount(0);
  await expect(workBar(page, ALPHA, WED)).toBeVisible();
});

test('a short press still opens the details, and Edit the form (T13; open question 12)', async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL, await seedPlanner());
  await open(page, DAY_VIEW);
  await workBar(page, ALPHA, MON).click();
  const details = page.getByRole('dialog', { name: ALPHA });
  await expect(details).toBeVisible();
  await expect(preview(page)).toHaveCount(0);
  await details.getByRole('button', { name: 'Edit' }).click();
  await expect(page.getByRole('dialog', { name: 'Edit allocation' })).toBeVisible();
});

test('the pointer reaches starts before the window: dragged past its first day, that day moves earlier (open questions housekeeping, 2026-12-03; planner-tracker D-11)', async ({
  page,
  baseURL,
}) => {
  // Alpha's 27 h from next Friday run Friday, and Monday and Tuesday the week after: one booking
  // drawn per day (planner-tracker D-01). The view shows that later week, so the bar enters it from
  // the left; the move's table lists starts before it.
  const nextFriday = addDays(nextMonday, 4);
  const laterMonday = addDays(nextMonday, 7);
  const laterTuesday = addDays(nextMonday, 8);
  const token = await withDb(async (db) => {
    const { userId: by, token } = await resetWithSignedInUser(
      db,
      'Test Planner',
      PLANNER_PERMISSIONS,
    );
    const [a] = await seedEmployeeRecords(db, [
      makeEmployeeRecord({ fullName: A, lastChangedBy: by }),
    ]);
    const [alpha] = await seedProjects(db, [makeProject({ name: ALPHA })]);
    if (!a || !alpha) throw new Error('no resource or project');
    await seedAllocations(db, [
      makeAllocation({
        employeeId: a.id,
        projectId: alpha.id,
        ...effortSeed(nextFriday, 27),
        lastChangedBy: by,
      }),
    ]);
    return token;
  });
  await signIn(page, baseURL, token);
  await open(page, `/schedule?from=${laterMonday}&weeks=2`);
  const bar = workBar(page, ALPHA, range(nextFriday, laterTuesday));
  await expect(bar).toBeVisible();

  // Grabbed on the window's Monday, dragged one column further left, over the names: that day's run
  // moves to the Sunday before the window, by the clock (planner-tracker D-11, D-12), as far as its
  // bar still shows in the window: Sunday 16:00 to Monday 01:00.
  const laterSunday = addDays(laterMonday, -1);
  const box = await bar.boundingBox();
  const header = await page
    .getByRole('table', { name: DAY_TABLE })
    .locator(`th[title^="${dayName(laterMonday)} ${laterMonday.slice(0, 4)}"]`)
    .boundingBox();
  if (!box || !header) throw new Error('no geometry');
  const y = box.y + box.height / 2;
  const fromX = header.x + header.width / 2;
  await page.mouse.move(fromX, y);
  await page.mouse.down();
  await page.mouse.move(fromX - 12, y, { steps: 3 });
  await page.mouse.move(fromX - header.width, y, { steps: 8 });
  const earlier = range(laterSunday, laterMonday, '16:00', '01:00');
  await expect(preview(page)).toContainText(earlier);
  await page.mouse.up();

  await expect(savedNotice(page)).toHaveText(`${ALPHA} for ${A} now runs ${earlier}.`);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  // Tuesday stays where it was.
  await expect(
    workBar(page, ALPHA, range(laterTuesday, laterTuesday, '09:00', '18:00')),
  ).toBeVisible();
});

test('dragging shows the allocation the queue pushes, and the drop saves it there (D-04, D-16)', async ({
  page,
  baseURL,
}) => {
  // Alpha Monday, Beta right behind it on Tuesday. One day later, Alpha takes Tuesday and pushes
  // Beta to Wednesday.
  await signIn(page, baseURL, await seedPlanner({ beta: true }));
  await open(page, DAY_VIEW);
  await expect(workBar(page, BETA, range(nextTuesday, nextTuesday))).toBeVisible();

  await dragBar(page, workBar(page, ALPHA, MON), {
    grab: nextMonday,
    to: nextTuesday,
    expected: TUE,
  });
  const moves = preview(page).getByRole('list', { name: 'Allocations that move' });
  await expect(moves.getByRole('listitem')).toHaveText([`${BETA}${WED}`]);
  // Beta's bar is drawn where it would go.
  await expect(page.locator('[data-gesture-bar][data-shifted]')).toHaveAttribute(
    'data-shown-from',
    nextWednesday,
  );
  await page.mouse.up();

  await expect(savedNotice(page)).toHaveText(`${ALPHA} for ${A} now runs ${TUE}.`);
  await expect(workBar(page, BETA, WED)).toBeVisible();
  await open(page, DAY_VIEW);
  await expect(workBar(page, ALPHA, TUE)).toBeVisible();
  await expect(workBar(page, BETA, WED)).toBeVisible();
});

test('two planners drop the same allocation: the first is kept, the second is refused and shown the first one’s change (AC-17)', async ({
  browser,
  page,
  baseURL,
}) => {
  const { first, second } = await seedTwoPlanners();
  await signIn(page, baseURL, first);
  const otherContext = await browser.newContext();
  try {
    if (!baseURL) throw new Error('missing baseURL');
    await useSession(otherContext, baseURL, second);
    const other = await otherContext.newPage();
    await open(page, DAY_VIEW);
    await open(other, DAY_VIEW);
    await expect(workBar(page, ALPHA, MON)).toBeVisible();
    await expect(workBar(other, ALPHA, MON)).toBeVisible();

    // The second planner picks the bar up first (their outcome table is read now) and holds it
    // one day later…
    await dragBar(other, workBar(other, ALPHA, MON), {
      grab: nextMonday,
      to: nextTuesday,
      expected: TUE,
    });

    // …while the first moves it two days later and lets go: saved.
    await dragBar(page, workBar(page, ALPHA, MON), {
      grab: nextMonday,
      to: nextWednesday,
      expected: WED,
    });
    await page.mouse.up();
    await expect(savedNotice(page)).toHaveText(`${ALPHA} for ${A} now runs ${WED}.`);

    // The second lets go: refused, told who changed it, and the board reloads to the first change.
    await other.mouse.up();
    await expect(other.getByRole('alert').filter({ hasText: 'meanwhile' })).toHaveText(
      'Test Planner changed this allocation meanwhile. It is shown where they left it.',
    );
    await expect(savedNotice(other)).toHaveCount(0);
    await expect(workBar(other, ALPHA, WED)).toBeVisible();
    await expect(workBar(other, ALPHA, MON)).toHaveCount(0);

    // Only the first change is stored.
    await open(other, DAY_VIEW);
    await expect(workBar(other, ALPHA, WED)).toBeVisible();
  } finally {
    await otherContext.close();
  }
});

test('a planner starts a gesture on a board loaded before someone else saved: refused, not overwritten (AC-17)', async ({
  browser,
  page,
  baseURL,
}) => {
  const { first, second } = await seedTwoPlanners();
  await signIn(page, baseURL, first);
  const otherContext = await browser.newContext();
  try {
    if (!baseURL) throw new Error('missing baseURL');
    await useSession(otherContext, baseURL, second);
    const other = await otherContext.newPage();
    await open(page, DAY_VIEW);
    await open(other, DAY_VIEW);
    await expect(workBar(other, ALPHA, MON)).toBeVisible();

    // The first planner moves it two days later and saves; the second's board still shows it as it was.
    await dragBar(page, workBar(page, ALPHA, MON), {
      grab: nextMonday,
      to: nextWednesday,
      expected: WED,
    });
    await page.mouse.up();
    await expect(savedNotice(page)).toHaveText(`${ALPHA} for ${A} now runs ${WED}.`);

    // Only now does the second start a gesture on the bar as it was (its outcome table is read
    // fresh, after the save) and save it: refused, because the drop carries the version shown.
    const stale = workBar(other, ALPHA, MON);
    await tabTo(other, stale);
    await other.keyboard.press('m');
    await expect(preview(other)).not.toContainText('Calculating');
    await other.keyboard.press('ArrowRight');
    await other.keyboard.press('Enter');
    await expect(other.getByRole('alert').filter({ hasText: 'meanwhile' })).toHaveText(
      'Test Planner changed this allocation meanwhile. It is shown where they left it.',
    );
    await expect(savedNotice(other)).toHaveCount(0);
    await expect(workBar(other, ALPHA, WED)).toBeVisible();

    // Only the first change is stored.
    await open(other, DAY_VIEW);
    await expect(workBar(other, ALPHA, WED)).toBeVisible();
    await expect(workBar(other, ALPHA, MON)).toHaveCount(0);
  } finally {
    await otherContext.close();
  }
});

test('a planner moves an allocation and changes its estimate with the keyboard only, with no accessibility violations (AC-19, QS-7)', async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL, await seedPlanner());
  await open(page, DAY_VIEW);
  const bar = workBar(page, ALPHA, MON);
  await expect(bar).toBeVisible();

  // Focus by Tab only; the bar says which keys it takes: no start edge any more (D-14).
  await tabTo(page, bar);
  await expect(bar).toBeFocused();
  await expect(bar).toHaveAttribute('aria-keyshortcuts', 'M E');

  // M: the mode is announced, the preview steps one hour per arrow key (T17): 9 h from Monday
  // 10:00 leave the window, so they run by the clock to 19:00 (planner-tracker D-12).
  await page.keyboard.press('m');
  await expect(announcement(page)).toHaveText(new RegExp(`^Moving ${ALPHA}, ${escapeRe(MON)}\\.`));
  await expect(preview(page)).toContainText(`Moving ${ALPHA} · ${A}`);
  await expect(preview(page)).not.toContainText('Calculating');
  await page.keyboard.press('ArrowRight');
  await expect(preview(page)).toContainText(range(nextMonday, nextMonday, '10:00', '19:00'));
  await page.keyboard.press('ArrowRight');
  const twoHours = range(nextMonday, nextMonday, '11:00', '20:00');
  await expect(preview(page)).toContainText(twoHours);
  await expect(announcement(page)).toContainText(twoHours);
  await expectNoAxeViolations(page);

  // Escape: nothing changes, the focus stays on the bar.
  await page.keyboard.press('Escape');
  await expect(preview(page)).toHaveCount(0);
  await expect(announcement(page)).toHaveText(`Cancelled. ${ALPHA} stays ${MON}.`);
  await expect(bar).toBeFocused();
  await expect(savedNotice(page)).toHaveCount(0);

  // E: the end an hour later changes the estimate, past the window by the clock (D-12); back and
  // forth, then Enter saves.
  await page.keyboard.press('e');
  await expect(announcement(page)).toHaveText(
    new RegExp(`^Changing the end of ${ALPHA}, ${escapeRe(MON)}\\.`),
  );
  await expect(preview(page)).not.toContainText('Calculating');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(preview(page)).toContainText(range(nextMonday, nextMonday, '09:00', '20:00'));
  await expect(preview(page)).toContainText('Estimate 9h → 11h');
  await page.keyboard.press('ArrowLeft');
  const stretched = range(nextMonday, nextMonday, '09:00', '19:00');
  await expect(preview(page)).toContainText(stretched);
  await expect(preview(page)).toContainText('Estimate 9h → 10h');
  await expect(preview(page)).toContainText(`Changing the end of ${ALPHA} · ${A}`);
  await page.keyboard.press('Enter');
  await expect(savedNotice(page)).toHaveText(`${ALPHA} for ${A} now runs ${stretched}.`);

  // The focus comes back to the saved bar: one booking, Monday 09:00–19:00 by the clock.
  await expect(workBar(page, ALPHA, stretched)).toBeFocused();
  await expect(workBar(page, ALPHA)).toHaveCount(1);
  await expectNoAxeViolations(page);
});
