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
  bookOrdinary,
  DAY_TABLE,
  dayName,
  dayShare,
  effortSeed,
  escapeRe,
  fullDay,
  gesturePreview,
  nextMonday,
  PLANNER_PERMISSIONS,
  resetWithSignedInUser,
  savedNotice,
  signIn,
  spanName,
  weekCell,
} from './support';

// working-day-lunch end to end (T06): every working day is one hour longer than the daily capacity
// (ADR-0001). For a 40 h / 5 employee from 09:00 the window is 09:00–18:00 while the capacity stays
// 8 h a day. Covered here: work laid out over the longer window and a 9 h day that reads «Fully
// booked · 9/8», not overbooked (AC-02, AC-04); a day above its window overbooked (AC-04); leave
// filling the window and counting 8 h (AC-05); a timeline selection of the whole window offering
// 9 h (AC-07); a resize to the window end on the day view and the timeline (AC-08); work stored
// before the release, ending 17:00, leaving the reserve hour free (AC-09, open questions 2 and 5);
// and the org form's working hours and the midnight rule with the hour (AC-01, AC-10, AC-11). The
// timeline band and the day view of the existing specs assert the window too. Dates follow today
// (UTC, as the web counts them).

const A = 'Test Resource A';
const ALPHA = 'Test Project Alpha';
const BETA = 'Test Project Beta';
const H = 60;
const MANAGE_EMPLOYEE_RECORDS = 'org:manage-employee-records';

const nextTuesday = addDays(nextMonday, 1);
const nextWednesday = addDays(nextMonday, 2);

const DAY_VIEW = `/schedule?from=${nextMonday}&weeks=2`;

/** «Tue 1 Dec 2026», as the timeline names its day. */
const timelineDay = (date: string) => `${dayName(date)} ${date.slice(0, 4)}`;
const timelineTable = (page: Page, date: string) =>
  page.getByRole('table', { name: `Timeline for ${timelineDay(date)}, one row per person` });
const personRow = (table: Locator, name: string | RegExp) =>
  table.getByRole('row').filter({ has: table.page().getByRole('rowheader', { name }) });
/** The day's figure cell at the timeline row end, «Name, Tue 1 Dec 2026: …». */
const figureCell = (table: Locator, name: string, date: string) =>
  table.getByRole('cell', { name: new RegExp(`^${name}, ${timelineDay(date)}: `) });
/** A resource-day on the day view, by its accessible name «Name, Wed 2 Dec: …», and its state. */
const dayState = (page: Page, name: string, date: string) =>
  page
    .getByRole('table', { name: DAY_TABLE })
    .getByRole('cell', { name: new RegExp(`^${name}, ${dayName(date)}: `) })
    .locator('[data-state]')
    .first();

type Work = {
  project: 'alpha' | 'beta' | 'leave';
  terms: Partial<ReturnType<typeof effortSeed>> & Pick<ReturnType<typeof effortSeed>, 'segments'>;
};

/**
 * A planner (plus `extra` permissions), «Test Resource A» (40 h, Monday to Friday, from 09:00: the
 * window 09:00–18:00), the projects Alpha, Beta and «Annual leave», and A's `work`.
 */
function seedPlan(work: ReadonlyArray<Work> = [], extra: ReadonlyArray<string> = []) {
  return withDb(async (db) => {
    const { userId: by, token } = await resetWithSignedInUser(db, 'Test Planner', [
      ...PLANNER_PERMISSIONS,
      ...extra,
    ]);
    const [a] = await seedEmployeeRecords(db, [
      makeEmployeeRecord({ fullName: A, lastChangedBy: by }),
    ]);
    const [alpha, beta, leave] = await seedProjects(db, [
      makeProject({ name: ALPHA }),
      makeProject({ name: BETA }),
      makeProject({ name: 'Annual leave', type: 'leave' }),
    ]);
    if (!a || !alpha || !beta || !leave) throw new Error('seedPlan: no resource or project');
    const ids = { alpha: alpha.id, beta: beta.id, leave: leave.id };
    if (work.length > 0) {
      await seedAllocations(
        db,
        work.map((w) =>
          makeAllocation({
            employeeId: a.id,
            projectId: ids[w.project],
            ...w.terms,
            lastChangedBy: by,
          }),
        ),
      );
    }
    return token;
  });
}

/** «Time of day 08:00–18:00» → the axis in minutes and its box. */
async function timelineAxis(page: Page) {
  const header = page.locator('thead th[data-axis]');
  const box = await header.boundingBox();
  const match = /(\d{2}):00–(\d{2}):00/.exec((await header.textContent()) ?? '');
  if (!box || !match) throw new Error('no timeline axis');
  const [start, end] = [Number(match[1]) * H, Number(match[2]) * H];
  return { x: (minute: number) => box.x + ((minute - start) / (end - start)) * box.width };
}

test('Monday 09:00 + 10 h fills Monday to 18:00 and ends Tuesday 10:00; Monday reads 9/8, fully booked, not overbooked (AC-02, AC-04)', async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL, await seedPlan());
  await open(page, DAY_VIEW);

  const dialog = page.getByRole('dialog', { name: 'New allocation' });
  await clickToOpen(page.getByRole('button', { name: 'New allocation', exact: true }), dialog);
  await dialog.getByLabel('Resource').click();
  await page.getByRole('option', { name: new RegExp(A) }).click();
  await dialog.getByLabel('Project').click();
  await page.getByRole('option', { name: BETA }).click();
  await dialog.getByLabel('Start date', { exact: true }).fill(nextMonday);
  await dialog.getByLabel('Start time', { exact: true }).fill('09:00');
  await dialog.getByLabel('Estimate (hours)', { exact: true }).fill('10');
  await bookOrdinary(dialog);
  // The end the form computes before saving: the window runs to 18:00.
  await expect(dialog.locator('[data-end-preview]')).toContainText('Ends Tue 10:00');
  await dialog.getByRole('button', { name: 'Create allocation' }).click();
  await expect(page.getByRole('dialog', { name: 'Allocation created' })).toBeVisible();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Done' }).click();

  // The bar runs Monday 09:00 to Tuesday 10:00.
  await expect(
    page.getByRole('button', {
      name: `${BETA} 10h estimate, ${spanName(nextMonday, 9 * H, nextTuesday, 10 * H)}. Open details`,
    }),
  ).toBeVisible();
  // Monday holds 9 h against 8 h of capacity: fully booked, within its window, no overbooked mark.
  const monday = dayState(page, A, nextMonday);
  await expect(monday).toHaveAttribute('data-state', 'fully-booked');
  await expect(monday).toContainText('Fully booked');
  await expect(monday).toContainText('9/8');
  await expect(monday).not.toContainText('over');
  const tuesday = dayState(page, A, nextTuesday);
  await expect(tuesday).toHaveAttribute('data-state', 'partly-booked');
  await expect(tuesday).toContainText('1/8');
  await expect(
    page.getByRole('table', { name: DAY_TABLE }).locator('[data-state="overbooked"]'),
  ).toHaveCount(0);

  // On the timeline Monday's block reads 9h, 09:00–18:00, and the figure 9/8.
  await open(page, `/schedule/timeline?date=${nextMonday}`);
  const timeline = timelineTable(page, nextMonday);
  await expect(
    timeline.getByRole('button', {
      name: new RegExp(
        `^${escapeRe(BETA)}, 9h, 09:00–18:00, continues to ${escapeRe(dayName(nextTuesday))}`,
      ),
    }),
  ).toBeVisible();
  await expect(figureCell(timeline, A, nextMonday)).toContainText('9/8');
  await expect(personRow(timeline, new RegExp(`^${A}`)).locator('[data-mark="free"]')).toHaveCount(
    0,
  );
});

test('a day above its window is overbooked by the hours over it; the week names the day, not a total (AC-04)', async ({
  page,
  baseURL,
}) => {
  // Alpha fills Wednesday 09:00–18:00 and Beta's hour lies over it: 10 h on an 8 h, 09:00–18:00 day.
  await signIn(
    page,
    baseURL,
    await seedPlan([
      { project: 'alpha', terms: effortSeed(nextWednesday, 9) },
      { project: 'beta', terms: effortSeed(nextWednesday, 1) },
    ]),
  );
  await open(page, DAY_VIEW);
  const wednesday = dayState(page, A, nextWednesday);
  await expect(wednesday).toHaveAttribute('data-state', 'overbooked');
  await expect(wednesday).toContainText('Overtime');
  await expect(wednesday).toContainText('10/8');
  await expect(wednesday).toContainText('+1h over');

  // The weekly board: the week is overbooked by its Wednesday, «Wed +1h», never «+Nh over».
  await open(page, `/schedule?zoom=week&from=${nextMonday}`);
  const week = weekCell(page.getByRole('table', { name: BOARD_TABLE }), A, nextMonday);
  await expect(week).toContainText('Overtime');
  await expect(week).toContainText('10/40');
  await expect(week).toContainText('Wed +1h');
  await expect(week).not.toContainText('h over');
});

test('leave fills the 09:00–18:00 window as one block and counts the day’s 8 h of capacity (AC-05)', async ({
  page,
  baseURL,
}) => {
  await signIn(
    page,
    baseURL,
    await seedPlan([{ project: 'leave', terms: { segments: [fullDay(nextWednesday)] } }]),
  );
  await open(page, `/schedule/timeline?date=${nextWednesday}`);
  const timeline = timelineTable(page, nextWednesday);
  // One block from the window's start to its end (named by its wall-clock length, as every block).
  await expect(
    timeline.getByRole('button', { name: /^Away, \d+h, 09:00–18:00\. Open details$/ }),
  ).toHaveCount(1);
  await expect(personRow(timeline, new RegExp(`^${A}`)).locator('[data-mark="free"]')).toHaveCount(
    0,
  );
  // The week counts the leave day as its capacity, 8h, not its window.
  await open(page, `/schedule?zoom=week&from=${nextMonday}`);
  await expect(
    weekCell(page.getByRole('table', { name: BOARD_TABLE }), A, nextMonday),
  ).toContainText('8/40');
});

test('selecting 09:00–18:00 on the timeline offers 9 h, which lays out as exactly that day (AC-07)', async ({
  page,
  baseURL,
}) => {
  // A is free on Tuesday: the selection is made in A's own row, and the form asks for the project.
  await signIn(page, baseURL, await seedPlan());
  await open(page, `/schedule/timeline?date=${nextTuesday}`);
  const timeline = timelineTable(page, nextTuesday);
  await expect(timeline).toBeVisible();
  await expect(
    personRow(timeline, new RegExp(`^${A}`)).locator('[data-mark="working-hours"]'),
  ).toContainText('09:00–18:00');

  // Press at 09:00 in A's empty «New allocation» row (the summary row is status only, owner
  // 2026-12-18) and let go just before 18:00 (the selection snaps to the quarter).
  const axis = await timelineAxis(page);
  const track = personRow(timeline, `${A} · New allocation`).locator('[data-track]').first();
  const trackBox = await track.boundingBox();
  if (!trackBox) throw new Error('no track');
  const y = trackBox.y + trackBox.height / 2;
  await page.mouse.move(axis.x(9 * H + 2), y);
  await page.mouse.down();
  await page.mouse.move(axis.x(13 * H), y, { steps: 4 });
  await page.mouse.move(axis.x(18 * H - 3), y, { steps: 4 });
  await page.mouse.up();

  const dialog = page.getByRole('dialog', { name: 'New allocation' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Start date', { exact: true })).toHaveValue(nextTuesday);
  await expect(dialog.getByLabel('Start time', { exact: true })).toHaveValue('09:00');
  await expect(dialog.getByLabel('Estimate (hours)', { exact: true })).toHaveValue('9');
  await dialog.getByLabel('Project').click();
  await page.getByRole('option', { name: ALPHA }).click();
  await bookOrdinary(dialog);
  await expect(dialog.locator('[data-end-preview]')).toContainText('Ends Tue 18:00');
  await dialog.getByRole('button', { name: 'Create allocation' }).click();
  await expect(page.getByRole('dialog', { name: 'Allocation created' })).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();

  await expect(
    timeline.getByRole('button', { name: new RegExp(`^${escapeRe(ALPHA)}, 9h, 09:00–18:00\\.`) }),
  ).toBeVisible();
  await expect(figureCell(timeline, A, nextTuesday)).toContainText('9/8');
  await expect(personRow(timeline, new RegExp(`^${A}`)).locator('[data-mark="free"]')).toHaveCount(
    0,
  );
});

test('a right edge dragged to the window end gives 9 h on that day, on the day view and the timeline (AC-08)', async ({
  page,
  baseURL,
}) => {
  await signIn(
    page,
    baseURL,
    await seedPlan([{ project: 'alpha', terms: effortSeed(nextTuesday, 4) }]),
  );

  // The day view: the end handle to Tuesday's right edge, which reads 18:00 (hour step).
  await open(page, DAY_VIEW);
  const bar = page.locator('[data-gesture-bar]').first();
  const handle = bar.locator('[data-gesture-handle="end"]');
  await expect(handle).toHaveCount(1);
  const header = await page
    .getByRole('table', { name: DAY_TABLE })
    .locator(`th[title^="${dayName(nextTuesday)} ${nextTuesday.slice(0, 4)}"]`)
    .boundingBox();
  const box = await handle.boundingBox();
  if (!header || !box) throw new Error('no day view geometry');
  const y = box.y + box.height / 2;
  const fromX = box.x + box.width / 2;
  await page.mouse.move(fromX, y);
  await page.mouse.down();
  await page.mouse.move(fromX + 8, y, { steps: 2 });
  // The one day scale (planner-tracker D-07): aim just before 18:00; the end steps by the clock now
  // (D-12), so 18:00 is where it lands.
  await page.mouse.move(header.x + dayShare(18 * 60 - 10) * header.width, y, { steps: 8 });
  const tuesdayToSix = spanName(nextTuesday, 9 * H, nextTuesday, 18 * H);
  await expect(gesturePreview(page)).toContainText(tuesdayToSix);
  await expect(gesturePreview(page)).toContainText('Estimate 4h → 9h');
  await page.mouse.up();
  await expect(savedNotice(page)).toHaveText(`${ALPHA} for ${A} now runs ${tuesdayToSix}.`);
  await expect(dayState(page, A, nextTuesday)).toContainText('9/8');
  await expect(dayState(page, A, nextTuesday)).toHaveAttribute('data-state', 'fully-booked');

  // The timeline (15-minute step): the edge back to 13:00, then out to the window end again.
  await open(page, `/schedule/timeline?date=${nextTuesday}`);
  const timeline = timelineTable(page, nextTuesday);
  const block = timeline.getByRole('button', {
    name: new RegExp(`^${escapeRe(ALPHA)}, 9h, 09:00–18:00\\.`),
  });
  await expect(block).toBeVisible();
  const dragEnd = async (minute: number, expected: string) => {
    const end = page.locator('[data-gesture-bar] [data-gesture-handle="end"]').first();
    // The timeline opens at 08:00 with 80px an hour, so 18:00 sits past the right edge: scrolled
    // to 11:00 at the track's left (09:00–18:00 then in view), and the axis measured there.
    await timeline.locator('xpath=..').evaluate((scroller) => {
      scroller.scrollLeft = 11 * 80;
    });
    const axis = await timelineAxis(page);
    const endBox = await end.boundingBox();
    if (!endBox) throw new Error('no end handle');
    const endY = endBox.y + endBox.height / 2;
    const startX = endBox.x + endBox.width / 2;
    await page.mouse.move(startX, endY);
    await page.mouse.down();
    await page.mouse.move(startX - 8, endY, { steps: 2 });
    await page.mouse.move(axis.x(minute), endY, { steps: 8 });
    await expect(gesturePreview(page)).toContainText(expected);
    await page.mouse.up();
    await expect(savedNotice(page)).toContainText(expected);
  };
  await dragEnd(13 * H, spanName(nextTuesday, 9 * H, nextTuesday, 13 * H));
  await expect(
    timeline.getByRole('button', { name: new RegExp(`^${escapeRe(ALPHA)}, 4h, 09:00–13:00\\.`) }),
  ).toBeVisible();
  await dragEnd(18 * H - 3, tuesdayToSix);
  await expect(block).toBeVisible();
  await expect(figureCell(timeline, A, nextTuesday)).toContainText('9/8');
});

test('work stored before the release still ends at 17:00 and leaves 17:00–18:00 free on the timeline (AC-09; open questions 2, 5)', async ({
  page,
  baseURL,
}) => {
  await signIn(
    page,
    baseURL,
    await seedPlan([
      { project: 'alpha', terms: effortSeed(nextTuesday, 8, 9 * H, { dayEnd: 17 * H }) },
    ]),
  );
  await open(page, `/schedule/timeline?date=${nextTuesday}`);
  const timeline = timelineTable(page, nextTuesday);
  await expect(
    timeline.getByRole('button', { name: new RegExp(`^${escapeRe(ALPHA)}, 8h, 09:00–17:00\\.`) }),
  ).toBeVisible();
  await expect(figureCell(timeline, A, nextTuesday)).toContainText('8/8');
  const free = personRow(timeline, new RegExp(`^${A}`)).locator('[data-mark="free"]');
  await expect(free).toHaveCount(1);
  await expect(free.first()).toHaveAttribute('title', 'Free 17:00–18:00');
});

test('the employee record form shows working hours one hour longer than the daily capacity and refuses a day that would end after 24:00 (AC-01, AC-10, AC-11)', async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL, await seedPlan([], [MANAGE_EMPLOYEE_RECORDS]));
  await open(page, '/schedule/people');
  const dialog = page.getByRole('dialog', { name: 'Edit employee record' });
  await page.getByRole('button', { name: `Edit ${A}` }).click();
  await expect(dialog).toBeVisible();

  // 40 h over five days from 09:00: 8 h a day, working hours 09:00–18:00.
  await expect(dialog).toContainText(
    /8h\s*per working day ·\s*40h\s*per full week · working hours\s*09:00–18:00/,
  );
  // 20 h over five days: 4 h a day, 09:00–14:00.
  const hours = dialog.getByLabel('Contract hours per week');
  await hours.fill('20');
  await expect(dialog).toContainText(
    /4h\s*per working day ·\s*20h\s*per full week · working hours\s*09:00–14:00/,
  );
  await hours.fill('40');
  // No lunch, break or reserve field (AC-11).
  await expect(dialog.getByLabel(/lunch|break|reserve/i)).toHaveCount(0);

  // From 15:15 the 8 h and the hour end at 24:15: refused, under the start.
  const start = dialog.getByLabel('Working day starts');
  await start.click();
  await page.getByRole('option', { name: '15:15', exact: true }).click();
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(dialog).toContainText(
    'The working day starts on a 15-minute step and must end by 24:00',
  );
  await expect(page.getByRole('status').filter({ hasText: 'Employee record saved' })).toHaveCount(
    0,
  );

  // From 15:00 it ends at 24:00: saved.
  await start.click();
  await page.getByRole('option', { name: '15:00', exact: true }).click();
  await expect(dialog).toContainText(/working hours\s*15:00–24:00/);
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Employee record saved' })).toBeVisible();
});
