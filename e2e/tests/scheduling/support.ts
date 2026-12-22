import {
  makeAccessRole,
  makeSession,
  makeUser,
  resetDatabase,
  type SegmentSeed,
  seedAccessRoles,
  seedSessions,
  seedUserAccessRoles,
  seedUsers,
} from '@arv/db/testing';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page } from '@playwright/test';
import type { TestDb } from '../../db';
import { useSession } from '../identity/session';

// Shared by the scheduling specs: seeding and signing in, dates as the web counts them (UTC),
// names as the board and the day view write them, and the accessibility audit (sad §10 QS-7).

const DAY = 86_400_000;
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const iso = (time: number) => new Date(time).toISOString().slice(0, 10);
export const addDays = (date: string, days: number) =>
  iso(Date.parse(`${date}T00:00:00Z`) + days * DAY);
const weekdayIndex = (date: string) => (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
const mondayOf = (date: string) => addDays(date, -weekdayIndex(date));

export const today = iso(Date.now());
export const thisMonday = mondayOf(today);
export const nextMonday = addDays(thisMonday, 7);
export const lastMonday = addDays(thisMonday, -7);

/** «W48 2026», as the board names a week in its cells. */
export function weekName(monday: string) {
  const thursday = addDays(monday, 3);
  const yearStart = Date.UTC(Number(thursday.slice(0, 4)), 0, 1);
  const week = Math.floor((Date.parse(`${thursday}T00:00:00Z`) - yearStart) / DAY / 7) + 1;
  return `W${week} ${thursday.slice(0, 4)}`;
}

/** «Wed 2 Dec», as the day view names a day (apps/web `dayName`). */
export const dayName = (date: string) =>
  `${WEEKDAYS[weekdayIndex(date)]} ${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1]}`;

/** Each cell state's text label (apps/web `STATE_LABEL`): never colour alone. */
const STATE_LABEL: Record<string, string> = {
  free: 'Free',
  'partly-booked': 'Partly booked',
  'fully-booked': 'Fully booked',
  overbooked: 'Overtime',
  'non-working': 'Non-working',
  'incomplete-record': 'Incomplete record',
  'needs-attention': 'Needs attention',
  away: 'Away',
};

export const VIEW_WHOLE_BOARD = 'scheduling:view-whole-board';
export const PLANNER_PERMISSIONS = [VIEW_WHOLE_BOARD, 'scheduling:edit-allocations'];

export const BOARD_TABLE = 'Team schedule, one column per week';
export const DAY_TABLE = 'Team schedule, one column per day';
export const MY_DAY_TABLE = 'My schedule, one column per day';

/** A resource-week on the weekly board, by its accessible name «Name, W48 2026: …». */
export const weekCell = (table: Locator, name: string, monday: string) =>
  table.getByRole('cell', { name: new RegExp(`^${name}, ${weekName(monday)}: `) });

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

export async function expectNoAxeViolations(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  expect(
    violations.map((v) => ({ id: v.id, help: v.help, targets: v.nodes.map((n) => n.target) })),
  ).toEqual([]);
}

/** Every state cell in the table named `table` carries its state as text (sad §8, QS-7). */
export async function expectTextStates(page: Page, table: string, atLeast: number) {
  const cells = page.getByRole('table', { name: table }).locator('[data-state]');
  const count = await cells.count();
  expect(count).toBeGreaterThanOrEqual(atLeast);
  for (let i = 0; i < count; i += 1) {
    const cell = cells.nth(i);
    const state = (await cell.getAttribute('data-state')) ?? '';
    expect(STATE_LABEL[state], `a known state, got «${state}»`).toBeDefined();
    await expect(cell).toContainText(STATE_LABEL[state] ?? '');
  }
}

/**
 * Empties the database and seeds `name` with one live session, holding `permissions` through one
 * role (no role when there are none).
 */
export async function resetWithSignedInUser(
  db: TestDb,
  name: string,
  permissions: ReadonlyArray<string> = [],
) {
  await resetDatabase(db);
  const [user] = await seedUsers(db, [makeUser({ name })]);
  if (!user) throw new Error('resetWithSignedInUser: no user');
  if (permissions.length > 0) {
    const [role] = await seedAccessRoles(db, [
      makeAccessRole({ name: 'Scheduling', permissionKeys: [...permissions] }),
    ]);
    if (!role) throw new Error('resetWithSignedInUser: no role');
    await seedUserAccessRoles(db, [{ userId: user.id, accessRoleId: role.id }]);
  }
  const [session] = await seedSessions(db, [makeSession({ userId: user.id })]);
  if (!session) throw new Error('resetWithSignedInUser: no session');
  return { userId: user.id, token: session.token };
}

/** Signs the page's browser context in with a seeded session token. */
export async function signIn(page: Page, baseURL: string | undefined, token: string) {
  if (!baseURL) throw new Error('missing baseURL');
  await useSession(page.context(), baseURL, token);
}

/** A full-day leave segment on `date`: leave has no daily interval. */
export const fullDay = (date: string): SegmentSeed => ({
  startsOn: date,
  endsOn: date,
  startsAtMinute: null,
  endsAtMinute: null,
});

/** The seeded employee's working window ends at 18:00 (from 09:00: 40 h over five days, plus an hour). */
const WINDOW_END = 18 * 60;

/**
 * Start + estimate work (schedule-effort-allocations ADR-0001) as the api stores it: the estimate
 * laid out from `startsOn` at `startsAt` over a 40 h Monday-to-Friday week whose working window is
 * 09:00–18:00 (the seeded employee's defaults: 8 h of capacity plus the reserve hour,
 * working-day-lunch ADR-0001), one segment per working day. `skip` lists days that are not working
 * time (a seeded holiday or leave day); `title` is the bar's optional title (AC-16); `dayEnd` lays
 * it out up to another end, e.g. 17:00 for work stored before working-day-lunch (open question 2).
 */
export function effortSeed(
  startsOn: string,
  estimateHours: number,
  startsAt = 9 * 60,
  {
    skip = [],
    title = null,
    dayEnd = WINDOW_END,
  }: { skip?: ReadonlyArray<string>; title?: string | null; dayEnd?: number } = {},
) {
  const segments: SegmentSeed[] = [];
  let day = startsOn;
  let minute = startsAt;
  let left = estimateHours * 60;
  while (left > 0) {
    if (weekdayIndex(day) < 5 && !skip.includes(day) && minute < dayEnd) {
      const take = Math.min(dayEnd - minute, left);
      segments.push({
        startsOn: day,
        endsOn: day,
        startsAtMinute: minute,
        endsAtMinute: minute + take,
      });
      left -= take;
    }
    day = addDays(day, 1);
    minute = 9 * 60;
  }
  return {
    segments,
    startsOn,
    startsAtMinute: startsAt,
    estimateMinutes: estimateHours * 60,
    title,
  };
}

/** «Mon 7 Dec 10:00», as the hour and 15-minute steps name an instant. */
export const instantName = (date: string, minute: number) =>
  `${dayName(date)} ${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;

/** «Mon 7 Dec 09:00 – Tue 8 Dec 18:00»: a work bar's span, as bars and the finer steps name it. */
export const spanName = (from: string, startsAt: number, to: string, endsAt: number) =>
  `${instantName(from, startsAt)} – ${instantName(to, endsAt)}`;

/** «Mon 7 Dec – Tue 8 Dec» (or one day): a span on the working-day step (weeks, projects). */
export const daySpanName = (from: string, to: string) =>
  from === to ? dayName(from) : `${dayName(from)} – ${dayName(to)}`;

export const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The gesture layer's floating preview (ADR-0003). */
export const gesturePreview = (page: Page) => page.getByRole('region', { name: 'Change preview' });
/** The live region that reads each step's result (AC-19). */
export const gestureAnnouncement = (page: Page) => page.getByTestId('gesture-announcement');
/**
 * A toast at the bottom right with `text` (owner, 2026-12-19): how a change ended, saved or
 * refused. Base UI hides the card from assistive tech until it is focused and announces it through
 * its own region, so it is found by its slot, not by a role.
 */
export const toastWith = (page: Page, text: string | RegExp) =>
  page.locator('[data-slot="toast"]:not([data-ending-style])').filter({ hasText: text });

/** «Alpha for A now runs …»: what a view says after a saved drop. */
export const savedNotice = (page: Page) => toastWith(page, ' now runs ');

/** Switches the board or the own schedule between «Days» and «Weeks». */
export const zoomTo = (page: Page, level: 'Days' | 'Weeks') =>
  page.getByRole('navigation', { name: 'Zoom level' }).getByRole('link', { name: level }).click();

/**
 * Books the form's work as ordinary: new work always is (planner-tracker D-10), and the form offers
 * no mode to choose, so this checks that none is offered.
 */
export async function bookOrdinary(form: Locator) {
  await expect(form.getByRole('checkbox', { name: /Any time/ })).toHaveCount(0);
}

/**
 * How far into its day column `minute` lies on the day view (planner-tracker D-07): every day is
 * 00:00–24:00 on one scale, the grid's working window (09:00–18:00 for the seeded people) taking
 * 60 % of the column and the other 15 hours 40 %.
 */
export function dayShare(minute: number, windowStart = 9 * 60, windowEnd = 18 * 60): number {
  const outside = 1440 - (windowEnd - windowStart);
  const perOutside = 0.4 / outside;
  const perWindow = 0.6 / (windowEnd - windowStart);
  if (minute <= windowStart) return minute * perOutside;
  if (minute <= windowEnd) return windowStart * perOutside + (minute - windowStart) * perWindow;
  return windowStart * perOutside + 0.6 + (minute - windowEnd) * perOutside;
}
