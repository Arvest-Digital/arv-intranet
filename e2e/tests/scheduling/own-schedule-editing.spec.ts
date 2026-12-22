import {
  type AllocationSeed,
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
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { type TestDb, withDb } from '../../db';
import { clickToOpen, open } from '../identity/session';
import {
  addDays,
  bookOrdinary,
  dayName,
  effortSeed,
  escapeRe,
  expectNoAxeViolations,
  fullDay,
  gestureAnnouncement,
  gesturePreview,
  lastMonday,
  MY_DAY_TABLE,
  nextMonday,
  resetWithSignedInUser,
  savedNotice,
  signIn,
  spanName,
} from './support';

// own-schedule-editing end to end (T10): a project manager adds an employee to a project
// (AC-11), the employee — no access roles at all — creates work on a member project only (AC-03),
// moves it and changes its estimate with the keyboard (AC-01, AC-02), removes it (AC-05), and a
// change before today asks to confirm (AC-06). Someone else's allocation is refused (AC-07) and
// leave stays the planner's (AC-08). Dates follow today (UTC, as the web counts them).

const H = 60;
const ME = 'Test Resource Own';
const OTHER = 'Test Resource Other';
const ALPHA = 'Test Project Alpha';
const BETA = 'Test Project Beta';
const nextTuesday = addDays(nextMonday, 1);
const nextThursday = addDays(nextMonday, 3);
const nextFriday = addDays(nextMonday, 4);
const MY_DAY_VIEW = `/schedule/mine?zoom=day&from=${nextMonday}`;

/** Adds a project member directly (ids are UUIDs the seed made, so inlining them is safe). */
const addMember = (db: TestDb, projectId: string, employeeId: string, by: string) =>
  db.execute(
    `INSERT INTO projects.project_members (project_id, employee_id, added_by) VALUES ('${projectId}', '${employeeId}', '${by}')`,
  );

/** A login holding `permissions` through one role of its own, with a live session. */
async function seedLogin(db: TestDb, name: string, permissions: ReadonlyArray<string>) {
  const [user] = await seedUsers(db, [makeUser({ name })]);
  if (!user) throw new Error('seedLogin: no user');
  const [role] = await seedAccessRoles(db, [
    makeAccessRole({ name: `Role of ${name}`, permissionKeys: [...permissions] }),
  ]);
  if (!role) throw new Error('seedLogin: no role');
  await seedUserAccessRoles(db, [{ userId: user.id, accessRoleId: role.id }]);
  const [session] = await seedSessions(db, [makeSession({ userId: user.id })]);
  if (!session) throw new Error('seedLogin: no session');
  return { userId: user.id, token: session.token };
}

/**
 * A project manager, a planner, and the employees «Test Resource Own» and «Test Resource Other»;
 * Other is already a member of Alpha. Beta is open; «Annual leave» is a leave project.
 */
function seedMembership() {
  return withDb(async (db) => {
    await resetDatabase(db);
    const manager = await seedLogin(db, 'Test Manager', ['projects:manage-projects']);
    const planner = await seedLogin(db, 'Test Planner', ['scheduling:edit-allocations']);
    const [, other] = await seedEmployeeRecords(db, [
      makeEmployeeRecord({ fullName: ME, lastChangedBy: manager.userId }),
      makeEmployeeRecord({ fullName: OTHER, lastChangedBy: manager.userId }),
    ]);
    const [alpha] = await seedProjects(db, [
      makeProject({ name: ALPHA }),
      makeProject({ name: BETA }),
      makeProject({ name: 'Annual leave', type: 'leave' }),
    ]);
    if (!other || !alpha) throw new Error('seedMembership: no record or project');
    await addMember(db, alpha.id, other.id, manager.userId);
    return { manager: manager.token, planner: planner.token };
  });
}

/**
 * An employee with no access roles, signed in as themselves and a member of Alpha only: 18 h titled
 * «API work» on Alpha from next Monday 09:00 (Monday–Tuesday), annual leave next Friday. Beta is
 * open but they are not a member. «Test Resource Other» has 9 h on Alpha next Monday.
 * `pastAlpha` puts Alpha's work from last Monday instead (45 h: last week, all of it).
 */
function seedEmployee({ pastAlpha = false }: { pastAlpha?: boolean } = {}) {
  return withDb(async (db) => {
    const { userId: by, token } = await resetWithSignedInUser(db, ME);
    const [me, other] = await seedEmployeeRecords(db, [
      makeEmployeeRecord({ fullName: ME, userId: by, lastChangedBy: by }),
      makeEmployeeRecord({ fullName: OTHER, lastChangedBy: by }),
    ]);
    const [alpha, beta, leave] = await seedProjects(db, [
      makeProject({ name: ALPHA }),
      makeProject({ name: BETA }),
      makeProject({ name: 'Annual leave', type: 'leave' }),
    ]);
    if (!me || !other || !alpha || !beta || !leave) throw new Error('seedEmployee: no seed');
    await addMember(db, alpha.id, me.id, by);
    const allocate = (employeeId: string, projectId: string, terms: Partial<AllocationSeed>) =>
      makeAllocation({ employeeId, projectId, segments: [], ...terms, lastChangedBy: by });
    const [, foreign] = await seedAllocations(db, [
      allocate(
        me.id,
        alpha.id,
        pastAlpha
          ? effortSeed(lastMonday, 45, 9 * H, { title: 'API work' })
          : effortSeed(nextMonday, 18, 9 * H, { title: 'API work' }),
      ),
      allocate(other.id, alpha.id, effortSeed(nextMonday, 9)),
      allocate(me.id, leave.id, { segments: [fullDay(nextFriday)] }),
    ]);
    if (!foreign) throw new Error('seedEmployee: no foreign allocation');
    return { token, foreignId: foreign.id };
  });
}

/** The audit of `expectNoAxeViolations`, narrowed by `scope`. */
async function expectNoViolations(page: Page, scope: (axe: AxeBuilder) => AxeBuilder) {
  const { violations } = await scope(new AxeBuilder({ page }))
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) }))).toEqual([]);
}

/** An own work bar on the own day or week view, by its label, estimate and span. */
const ownBar = (page: Page, label: string, estimate: number, span: string) =>
  page.getByRole('button', { name: `${label} ${estimate}h estimate, ${span}. Open details` });

const API_WORK = `API work`;
const API_LABEL = `${API_WORK} 18h estimate, ${ALPHA}`;
const MON_TUE = spanName(nextMonday, 9 * H, nextTuesday, 18 * H);

test('a project manager adds an employee to a project and removes another; a planner sees the members read only (AC-11)', async ({
  page,
  baseURL,
}) => {
  const { manager, planner } = await seedMembership();
  await signIn(page, baseURL, manager);
  await open(page, '/schedule/projects');

  const members = page.getByRole('button', { name: new RegExp(`^Members of ${ALPHA},`) });
  await expect(members).toHaveAccessibleName(`Members of ${ALPHA}, 1 member`);
  // Leave projects have no members.
  await expect(page.getByRole('button', { name: /^Members of Annual leave/ })).toHaveCount(0);
  await expectNoAxeViolations(page);
  const dialog = page.getByRole('dialog', { name: `Members of ${ALPHA}` });
  await clickToOpen(members, dialog);
  const list = dialog.getByRole('region', { name: /^Members/ });
  await expect(list).toContainText(OTHER);

  // Search offers only people who aren't members yet.
  await dialog.getByLabel('Add a member').fill('test resource');
  const matches = dialog.getByRole('list', { name: 'Matching employees' });
  await expect(matches).toContainText(ME);
  await expect(matches).not.toContainText(OTHER);
  await matches.getByRole('button', { name: `Add ${ME}` }).click();
  await expect(list).toContainText(ME);
  await expect(list.getByRole('heading')).toContainText('2');
  // The dialog itself; the page behind is dimmed by the overlay and was audited above.
  await expectNoViolations(page, (axe) => axe.include('[role="dialog"]'));

  await list.getByRole('button', { name: `Remove ${OTHER}` }).click();
  await expect(list).not.toContainText(OTHER);
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(members).toHaveAccessibleName(`Members of ${ALPHA}, 1 member`);

  // A planner sees the same list, read only.
  await page.context().clearCookies();
  await signIn(page, baseURL, planner);
  await open(page, '/schedule/projects');
  await clickToOpen(members, dialog);
  await expect(dialog.getByRole('region', { name: /^Members/ })).toContainText(ME);
  await expect(dialog.getByLabel('Add a member')).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: /^Remove / })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'New project' })).toHaveCount(0);
});

test('an employee creates work only on a member project, moves it with M, changes its estimate with E, sees themselves in History and removes it (AC-01–AC-03, AC-05, AC-09)', async ({
  page,
  baseURL,
}) => {
  const { token } = await seedEmployee();
  await signIn(page, baseURL, token);
  await open(page, MY_DAY_VIEW);
  const days = page.getByRole('table', { name: MY_DAY_TABLE });
  await expect(days).toBeVisible();

  // Create: the person is fixed, the projects are the member ones (Alpha, not Beta).
  const form = page.getByRole('dialog', { name: 'New allocation' });
  await page.getByRole('button', { name: 'New allocation', exact: true }).click();
  await expect(form).toBeVisible();
  await expect(form).toContainText(ME);
  await form.getByLabel('Project').click();
  await expect(page.getByRole('option', { name: ALPHA })).toBeVisible();
  await expect(page.getByRole('option', { name: BETA })).toHaveCount(0);
  await page.getByRole('option', { name: ALPHA }).click();
  await form.getByLabel('Start date', { exact: true }).fill(nextThursday);
  await form.getByLabel('Start time', { exact: true }).fill('09:00');
  await form.getByLabel('Estimate (hours)', { exact: true }).fill('4');
  await form.getByLabel('Title').fill('Review');
  await bookOrdinary(form);
  await form.getByRole('button', { name: 'Create allocation' }).click();
  await expect(page.getByRole('dialog', { name: 'Allocation created' })).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();
  const review = ownBar(
    page,
    'Review',
    4,
    `${ALPHA}, ${spanName(nextThursday, 9 * H, nextThursday, 13 * H)}`,
  );
  await expect(review).toBeVisible();
  await expectNoAxeViolations(page);

  // M with the arrow keys on the day view: the start of Monday's run moves an hour per key, only in
  // their own queue. Monday alone moves (planner-tracker D-11), past the window by the clock (D-12).
  const api = page.getByRole('button', { name: `${API_LABEL}, ${MON_TUE}. Open details` });
  await api.focus();
  await expect(api).toBeFocused();
  await page.keyboard.press('m');
  await expect(gestureAnnouncement(page)).toHaveText(
    new RegExp(`^Moving ${escapeRe(dayName(nextMonday))} of ${ALPHA}, `),
  );
  await expect(gesturePreview(page)).not.toContainText('Calculating');
  await page.keyboard.press('ArrowRight');
  const moved = spanName(nextMonday, 10 * H, nextMonday, 19 * H);
  await expect(gesturePreview(page)).toContainText(moved);
  await page.keyboard.press('Enter');
  await expect(savedNotice(page)).toHaveText(`${ALPHA} for ${ME} now runs ${moved}.`);

  // E: the end an hour later makes Monday's estimate 10 h.
  const movedBar = page.getByRole('button', {
    name: new RegExp(`^${API_WORK} 9h estimate, ${ALPHA}, ${escapeRe(moved)}, booked by the clock`),
  });
  await expect(movedBar).toBeFocused();
  await page.keyboard.press('e');
  await expect(gesturePreview(page)).not.toContainText('Calculating');
  await page.keyboard.press('ArrowRight');
  await expect(gesturePreview(page)).toContainText('Estimate 9h → 10h');
  await page.keyboard.press('Enter');
  const stretched = spanName(nextMonday, 10 * H, nextMonday, 20 * H);
  await expect(savedNotice(page)).toHaveText(`${ALPHA} for ${ME} now runs ${stretched}.`);
  const stretchedBar = page.getByRole('button', {
    name: new RegExp(`^${API_WORK} 10h estimate, ${ALPHA}, ${escapeRe(stretched)}`),
  });
  await expect(stretchedBar).toBeVisible();

  // History names the employee as the changer (AC-09).
  const details = page
    .getByRole('dialog')
    .filter({ has: page.getByRole('button', { name: 'History' }) });
  await clickToOpen(stretchedBar, details);
  await details.getByRole('button', { name: 'History' }).click();
  const history = page.getByRole('list', { name: 'Changes, newest first' }).getByRole('listitem');
  await expect(history.first()).toContainText(ME);
  await page.getByRole('button', { name: 'Close history' }).click();
  await page.keyboard.press('Escape');

  // Remove from the details (AC-05).
  await clickToOpen(review, details);
  await details.getByRole('button', { name: 'Remove' }).click();
  const remove = page.getByRole('alertdialog', { name: 'Remove allocation?' });
  await expect(remove).toBeVisible();
  await remove.getByRole('button', { name: 'Remove' }).click();
  await expect(remove).toBeHidden();
  await expect(review).toHaveCount(0);
  await expect(stretchedBar).toBeVisible();
});

test('an employee’s change before today asks to confirm, and cancel keeps everything (AC-06)', async ({
  page,
  baseURL,
}) => {
  const { token } = await seedEmployee({ pastAlpha: true });
  await signIn(page, baseURL, token);
  const url = `/schedule/mine?from=${lastMonday}&weeks=3`;
  await open(page, url);
  const span = spanName(lastMonday, 9 * H, addDays(lastMonday, 4), 18 * H);
  const bar = page.getByRole('button', {
    name: `${API_WORK} 45h estimate, ${ALPHA}, ${span}. Open details`,
  });
  await expect(bar).toBeVisible();

  await bar.focus();
  await page.keyboard.press('m');
  await expect(gesturePreview(page)).not.toContainText('Calculating');
  await page.keyboard.press('ArrowRight');
  await expect(gesturePreview(page)).toContainText('Changes time before today');
  await page.keyboard.press('Enter');
  const confirm = page.getByRole('alertdialog', { name: 'Change time before today?' });
  await expect(confirm).toBeVisible();
  await expect(confirm.getByRole('table', { name: 'Allocations that move' })).toContainText(ALPHA);
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toBeHidden();
  await expect(savedNotice(page)).toHaveCount(0);
  await open(page, url);
  await expect(bar).toBeVisible();
});

test('someone else’s allocation is refused and leave has no edit affordance (AC-07, AC-08)', async ({
  page,
  baseURL,
}) => {
  const { token, foreignId } = await seedEmployee();
  await signIn(page, baseURL, token);
  await open(page, MY_DAY_VIEW);
  const days = page.getByRole('table', { name: MY_DAY_TABLE });
  await expect(days).toBeVisible();

  // Removing another person's allocation through the web is refused by the api (403).
  const res = await page.request.post('/schedule/allocations', {
    form: { intent: 'remove', allocationId: foreignId, version: '1' },
    headers: { Origin: baseURL ?? '' },
  });
  expect(res.status()).toBe(403);

  // Their own leave shows, but isn't a button (no details to edit or remove).
  const leave = days.locator('[data-bar="leave"]');
  await expect(leave).toContainText('Annual leave');
  await expect(leave.getByRole('button')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Book leave/ })).toHaveCount(0);
  // The other person is nowhere on their own schedule.
  await expect(days).not.toContainText(OTHER);
  await expect(days.getByRole('rowheader', { name: `${ME} · ${ALPHA}` })).toBeVisible();
});
