import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

// Shared by the scheduling specs: dates as the web counts them (UTC), names as the board and the
// day view write them, and the accessibility audit (sad §10 QS-7).

const DAY = 86_400_000;
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const iso = (time: number) => new Date(time).toISOString().slice(0, 10);
export const addDays = (date: string, days: number) =>
  iso(Date.parse(`${date}T00:00:00Z`) + days * DAY);
const weekdayIndex = (date: string) => (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
export const mondayOf = (date: string) => addDays(date, -weekdayIndex(date));

export const today = iso(Date.now());
export const thisMonday = mondayOf(today);
export const nextMonday = addDays(thisMonday, 7);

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

/** «Wed», as the weekly board and the confirm name an overbooked day. */
export const weekdayShort = (date: string) => WEEKDAYS[weekdayIndex(date)] ?? '';

/** Each cell state's text label (apps/web `STATE_LABEL`): never colour alone. */
export const STATE_LABEL: Record<string, string> = {
  free: 'Free',
  'partly-booked': 'Partly booked',
  'fully-booked': 'Fully booked',
  overbooked: 'Overbooked',
  'non-working': 'Non-working',
  'incomplete-record': 'Incomplete record',
  'needs-attention': 'Needs attention',
  away: 'Away',
};

export const VIEW_WHOLE_BOARD = 'scheduling:view-whole-board';
export const EDIT_ALLOCATIONS = 'scheduling:edit-allocations';
export const PLANNER_PERMISSIONS = [VIEW_WHOLE_BOARD, EDIT_ALLOCATIONS];

export const BOARD_TABLE = 'Team schedule, one column per week';
export const DAY_TABLE = 'Team schedule, one column per day';
export const MY_DAY_TABLE = 'My schedule, one column per day';

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

export async function expectNoAxeViolations(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  expect(
    violations.map((v) => ({ id: v.id, help: v.help, targets: v.nodes.map((n) => n.target) })),
  ).toEqual([]);
}

/** Every state cell under `scope` carries its state as text (sad §8, QS-7). */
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
