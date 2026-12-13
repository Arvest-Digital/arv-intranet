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
  bookOrdinary,
  dayName,
  dayShare,
  effortSeed,
  escapeRe,
  gesturePreview,
  nextMonday,
  PLANNER_PERMISSIONS,
  resetWithSignedInUser,
  savedNotice,
  signIn,
  spanName,
  today,
} from './support';

// planner-tracker stage 1 end to end (docs/features/planner-tracker/BRIEF.md, T05): a booking over
// midnight or several days is one allocation drawn per day (D-01), any piece grabs the whole
// booking, a day is detached on purpose (D-03), and a gesture outlines what it would move at the
// new place while the bars stay (AC-09). Covered here: AC-01 (book by the clock over midnight),
// AC-03 (drag over midnight and back), AC-08 (detach a day, by the pointer and by the keys) and
// AC-09 (dashed outlines during a drag). Dates follow today (UTC, as the web counts them); seeded
// ordinary work is laid out 09:00–18:00, Monday to Friday (`effortSeed`).

const A = 'Test Resource A';
const ALPHA = 'Test Project Alpha';
const BETA = 'Test Project Beta';
const H = 60;

const nextTuesday = addDays(nextMonday, 1);
const nextWednesday = addDays(nextMonday, 2);
const nextThursday = addDays(nextMonday, 3);

/** The day view: one column per day, stepping one working hour (T17). */
const WEEK = `/schedule?from=${nextMonday}&weeks=2`;
/** The weeks board: one column per week, stepping one working day. */
const WEEKS = `/schedule?zoom=week&from=${nextMonday}&weeks=4`;

type Terms = {
  segments: ReturnType<typeof effortSeed>['segments'];
  startsOn: string;
  startsAtMinute: number;
  estimateMinutes: number;
  /** Laid out by the clock (overtime D-01, D-09). */
  byClock?: boolean;
  /**
   * Anchored at its start, following nothing (planner-tracker D-04). The seed writes no anchor, and
   * a row without one follows the work before it when no free time lies between (D-05).
   */
  anchored?: boolean;
};

/**
 * A planner, «Test Resource A» (40 h, Monday to Friday, 09:00–18:00), the projects Alpha and Beta,
 * and A's work from `plan` (in order); returns the allocation ids in that order.
 */
function seedPlan(plan: (p: { alpha: string; beta: string }) => ReadonlyArray<[string, Terms]>) {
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
    const rows = plan({ alpha: alpha.id, beta: beta.id });
    const seeded = await seedAllocations(
      db,
      rows.map(([projectId, { byClock: _, anchored: __, ...terms }]) =>
        makeAllocation({ employeeId: a.id, projectId, ...terms, lastChangedBy: by }),
      ),
    );
    const ids = seeded.map((s) => s.id);
    // The seed has no mode and no anchor: both are written directly (ids are UUIDs the seed made).
    for (const [i, [, terms]] of rows.entries()) {
      if (terms.byClock) {
        await db.execute(
          `UPDATE scheduling.allocations SET by_clock = true WHERE id = '${ids[i]}'`,
        );
      }
      if (terms.anchored) {
        await db.execute(
          `UPDATE scheduling.allocations SET anchor_on = starts_on,
             anchor_at_minute = starts_at_minute, follows = false WHERE id = '${ids[i]}'`,
        );
      }
    }
    return { token, ids };
  });
}

/** By-clock work on one day, `from`–`to` in minutes (the whole booking on that day). */
const clockSeed = (date: string, from: number, to: number): Terms => ({
  segments: [{ startsOn: date, endsOn: date, startsAtMinute: from, endsAtMinute: to }],
  startsOn: date,
  startsAtMinute: from,
  estimateMinutes: to - from,
  byClock: true,
});

/** A bar of the gesture layer, by its allocation id (the same on every view). */
const gestureBar = (page: Page, id: string) =>
  page.locator(`[data-gesture-bar][data-allocation-id="${id}"]`);

/** The control a bar's keys act on: its details button. */
const barControl = (page: Page, id: string) => gestureBar(page, id).getByRole('button').first();

/** A work bar by its project, estimate and span, as its accessible name says them. */
const workBar = (
  page: Page,
  project: string,
  estimate: number,
  span: string,
  clock = false,
  marks = '',
) =>
  page.getByRole('button', {
    name: `${project} ${estimate}h estimate, ${span}${clock ? ', booked by the clock' : ''}${marks}. Open details`,
  });

/** A bar's words for following the allocation before it (planner-tracker D-05). */
const FOLLOWS = ', follows the previous allocation';

/** Every work bar of `project` on the view. */
const barsOf = (page: Page, project: string) =>
  page.getByRole('button', { name: new RegExp(`^${escapeRe(project)} [\\d.]+h estimate, `) });

/** The gesture step's outlines on the grid (AC-09). */
const outlines = (page: Page) => page.locator('[data-step-outline]');

async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error('not visible');
  return box;
}

/** On the day view a day's column is 00:00–24:00 on the grid's one scale (planner-tracker D-07). */
async function weekX(page: Page, date: string, minute: number) {
  const header = page.locator(`thead th[title^="${dayName(date)} ${date.slice(0, 4)}"]`);
  const box = await boxOf(header);
  return box.x + dayShare(minute) * box.width;
}

/** On the weeks board (four weeks from next Monday) a bar's cell spans the window's days. */
async function weeksX(page: Page, barId: string, date: string) {
  const track = await boxOf(gestureBar(page, barId).locator('xpath=ancestor::td[1]'));
  const day = Math.round((Date.parse(date) - Date.parse(nextMonday)) / 86_400_000);
  return track.x + ((day + 0.5) / 28) * track.width;
}

/** «Time of day 08:00–24:00» on the timeline's header: where the pointer aims at `minute`. */
async function timelineX(page: Page, minute: number) {
  const header = page.locator('thead th[data-axis]');
  const text = (await header.textContent()) ?? '';
  const match = /(\d{2}):(\d{2})–(\d{2}):(\d{2})/.exec(text);
  if (!match) throw new Error(`no axis in «${text}»`);
  const [h1 = 0, m1 = 0, h2 = 0, m2 = 0] = match.slice(1).map(Number);
  const start = h1 * H + m1;
  const end = h2 * H + m2;
  const box = await boxOf(header);
  return box.x + ((minute - start) / (end - start)) * box.width;
}

/** Scrolls the grid so `bar` is in the middle, clear of the sticky name and day columns. */
const centre = (bar: Locator) =>
  bar.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' }));

/** Presses on `bar` at `fromX` and travels to `toX` at one height, past the drag threshold. */
async function pressAndTravel(page: Page, bar: Locator, fromX: number, toX: number) {
  const { y, height } = await boxOf(bar);
  const row = y + height / 2;
  await page.mouse.move(fromX, row);
  await page.mouse.down();
  await page.mouse.move(fromX + (toX > fromX ? 8 : -8), row, { steps: 2 });
  await page.mouse.move(toX, row, { steps: 8 });
}

const moves = (preview: Locator) =>
  preview.getByRole('list', { name: 'Allocations that move' }).getByRole('listitem');

test('AC-01: booked by the clock, Monday 22:00 + 3h is one allocation of 3h over midnight, and nothing else moves', async ({
  page,
  baseURL,
}) => {
  const { token } = await seedPlan(() => []);
  await signIn(page, baseURL, token);
  await open(page, WEEK);

  const dialog = page.getByRole('dialog', { name: 'New allocation' });
  await clickToOpen(page.getByRole('button', { name: 'New allocation', exact: true }), dialog);
  await dialog.getByLabel('Resource').click();
  await page.getByRole('option', { name: new RegExp(A) }).click();
  await dialog.getByLabel('Project').click();
  await page.getByRole('option', { name: BETA }).click();
  await dialog.getByLabel('Start date', { exact: true }).fill(nextMonday);
  await dialog.getByLabel('Start time', { exact: true }).fill('22:00');
  await dialog.getByLabel('Estimate (hours)', { exact: true }).fill('3');
  await expect(
    dialog.getByRole('checkbox', { name: /Any time \(outside working hours\)/ }),
  ).toBeChecked();
  await expect(dialog.locator('[data-end-preview]')).toContainText('Ends Tue 01:00 (');
  await expect(dialog.locator('[data-end-preview]')).toContainText('Nothing else moves.');
  await dialog.getByRole('button', { name: 'Create allocation' }).click();

  // The saved dialog names one allocation of 3 h, Monday 22:00 to Tuesday 01:00, and no other.
  const saved = page.getByRole('dialog', { name: 'Allocation created' });
  await expect(saved).toBeVisible();
  await expect(saved).toContainText('Mon 22:00');
  await expect(saved).toContainText('Estimate3h');
  await expect(saved).toContainText('Tue 01:00');
  await expect(saved).not.toContainText('moved to make room');
  await expect(saved.getByRole('table', { name: 'Moved allocations' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Done' }).click();

  // One bar, Monday 22:00–24:00 and Tuesday 00:00–01:00.
  await expect(
    workBar(page, BETA, 3, spanName(nextMonday, 22 * H, nextTuesday, 1 * H), true),
  ).toBeVisible();
  await expect(barsOf(page, BETA)).toHaveCount(1);

  // On Monday's timeline (wide enough to click) its piece opens the booking's details: 3 h from
  // Monday 22:00 to Tuesday 01:00; its history holds its creation only.
  await open(page, `/schedule/timeline?date=${nextMonday}`);
  const piece = page.getByRole('button', {
    name: new RegExp(`^${escapeRe(BETA)}, 2h, 22:00–24:00`),
  });
  await expect(piece).toHaveCount(1);
  const details = page.getByRole('dialog', { name: BETA });
  await clickToOpen(piece, details);
  await expect(details).toContainText('Estimate3h');
  await expect(details).toContainText(`${dayName(nextMonday)}, 22:00`);
  await expect(details).toContainText(`${dayName(nextTuesday)}, 01:00`);
  await details.getByRole('button', { name: 'History' }).click();
  await expect(
    page.getByRole('list', { name: 'Changes, newest first' }).getByRole('listitem'),
  ).toHaveCount(1);
});

test('AC-03, AC-10: dragged over midnight the booking runs on from 00:00 and pushes what it meets; moved back, nothing of it is left on Tuesday and what it pushed returns', async ({
  page,
  baseURL,
}) => {
  // By the clock: A (Alpha) Monday 20:00–23:00, B (Beta) Tuesday 00:30–02:00.
  const { token, ids } = await seedPlan((p) => [
    [p.alpha, clockSeed(nextMonday, 20 * H, 23 * H)],
    [p.beta, clockSeed(nextTuesday, 30, 2 * H)],
  ]);
  const [a = '', b = ''] = ids;
  await signIn(page, baseURL, token);
  const MONDAY = `/schedule/timeline?date=${nextMonday}`;
  await open(page, MONDAY);
  const bar = gestureBar(page, a);
  await expect(bar).toBeVisible();

  // Drag A two hours later on Monday's timeline.
  await centre(bar);
  await pressAndTravel(page, bar, await timelineX(page, 21 * H), await timelineX(page, 23 * H));
  const preview = gesturePreview(page);
  const overMidnight = spanName(nextMonday, 22 * H, nextTuesday, 1 * H);
  await expect(preview).toContainText(overMidnight);
  await expect(preview).toContainText('Estimate 3h');
  // B is pushed behind it, and A is not listed as anything but itself.
  await expect(moves(preview)).toHaveText([
    `${BETA}${spanName(nextTuesday, 1 * H, nextTuesday, 2 * H + 30)}`,
  ]);
  await page.mouse.up();
  await expect(savedNotice(page)).toHaveText(`${ALPHA} for ${A} now runs ${overMidnight}.`);

  // One allocation over midnight; B (after free time, so anchored at 00:30) shifted to 01:00–02:30
  // and says how far it was pushed (planner-tracker D-04).
  await open(page, WEEK);
  await expect(workBar(page, ALPHA, 3, overMidnight, true)).toBeVisible();
  await expect(barsOf(page, ALPHA)).toHaveCount(1);
  await expect(
    workBar(
      page,
      BETA,
      1.5,
      spanName(nextTuesday, 1 * H, nextTuesday, 2 * H + 30),
      true,
      ', pushed 30m from where it was put',
    ),
  ).toBeVisible();

  // Back to Monday 21:00 by its Monday piece: the part after 00:00 goes with it.
  await open(page, MONDAY);
  await centre(bar);
  await pressAndTravel(page, bar, await timelineX(page, 23 * H), await timelineX(page, 22 * H));
  const back = spanName(nextMonday, 21 * H, nextMonday, 24 * H);
  await expect(preview).toContainText(back);
  // AC-10: the room frees up, so B returns to its anchor, 00:30.
  await expect(moves(preview)).toHaveText([
    `${BETA}${spanName(nextTuesday, 30, nextTuesday, 2 * H)}`,
  ]);
  await page.mouse.up();
  await expect(savedNotice(page)).toHaveText(`${ALPHA} for ${A} now runs ${back}.`);

  await open(page, WEEK);
  await expect(workBar(page, ALPHA, 3, back, true)).toBeVisible();
  await expect(barsOf(page, ALPHA)).toHaveCount(1);
  // AC-10: B is back at 00:30, no longer pushed; nothing of A is left on Tuesday.
  await expect(
    workBar(page, BETA, 1.5, spanName(nextTuesday, 30, nextTuesday, 2 * H), true),
  ).toBeVisible();
  await open(page, `/schedule/timeline?date=${nextTuesday}`);
  await expect(page.getByRole('button', { name: new RegExp(`^${ALPHA},`) })).toHaveCount(0);
  await expect(gestureBar(page, b)).toBeVisible();
});

test('AC-08: Alt-drag detaches Tuesday of a three-day booking to Thursday; Monday and Wednesday stay', async ({
  page,
  baseURL,
}) => {
  // A: Monday 09–18, Tuesday 09–18, Wednesday 09–11 (20 h, ordinary).
  const { token, ids } = await seedPlan((p) => [[p.alpha, effortSeed(nextMonday, 20)]]);
  const [a = ''] = ids;
  await signIn(page, baseURL, token);
  await open(page, WEEK);
  const bar = gestureBar(page, a);
  await expect(
    workBar(page, ALPHA, 20, spanName(nextMonday, 9 * H, nextWednesday, 11 * H)),
  ).toBeVisible();

  // Alt at the press takes the day under the pointer; the preview names it before the drop.
  await page.keyboard.down('Alt');
  await pressAndTravel(
    page,
    bar,
    await weekX(page, nextTuesday, 12 * H),
    await weekX(page, nextThursday, 12 * H),
  );
  await page.keyboard.up('Alt');
  const preview = gesturePreview(page);
  await expect(preview).toContainText(`Detaching ${dayName(nextTuesday)} of ${ALPHA} · ${A}`);
  await expect(preview).toContainText(spanName(nextThursday, 9 * H, nextThursday, 18 * H));
  // The detached day is outlined at its new place while the bar stays (AC-09).
  await expect(outlines(page).first()).toBeVisible();
  await page.mouse.up();
  await expect(savedNotice(page)).toBeVisible();

  await expectDetached(page);
});

test('AC-08: «Detach a day» in the details, then the keys, detaches Tuesday to Thursday', async ({
  page,
  baseURL,
}) => {
  const { token, ids } = await seedPlan((p) => [[p.alpha, effortSeed(nextMonday, 20)]]);
  const [a = ''] = ids;
  await signIn(page, baseURL, token);
  await open(page, WEEKS);

  // The bar over several days takes D too.
  const control = barControl(page, a);
  await expect(control).toHaveAttribute('aria-keyshortcuts', 'M E D');

  // The details offer each day; Tuesday starts a keyboard detach, a working day a step.
  const details = page.getByRole('dialog', { name: ALPHA });
  await clickToOpen(control, details);
  await details.getByRole('button', { name: `Detach ${dayName(nextTuesday)}` }).click();
  await expect(details).toBeHidden();
  const preview = gesturePreview(page);
  await expect(preview).toContainText(`Detaching ${dayName(nextTuesday)} of ${ALPHA}`);
  await expect(preview).not.toContainText('Calculating');
  await expect(control).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(preview).toContainText(dayName(nextThursday));
  await page.keyboard.press('Enter');
  await expect(savedNotice(page)).toBeVisible();

  await open(page, WEEK);
  await expectDetached(page);
});

/** After the detach: Monday and Wednesday keep their time, the old Tuesday runs Thursday (AC-08). */
async function expectDetached(page: Page) {
  await open(page, WEEK);
  await expect(
    workBar(page, ALPHA, 9, spanName(nextMonday, 9 * H, nextMonday, 18 * H)),
  ).toBeVisible();
  await expect(
    workBar(page, ALPHA, 2, spanName(nextWednesday, 9 * H, nextWednesday, 11 * H)),
  ).toBeVisible();
  await expect(
    workBar(page, ALPHA, 9, spanName(nextThursday, 9 * H, nextThursday, 18 * H)),
  ).toBeVisible();
  await expect(barsOf(page, ALPHA)).toHaveCount(3);
}

for (const view of [
  { name: 'the day view', url: WEEK },
  { name: 'the weeks board', url: WEEKS },
] as const) {
  test(`AC-09: on ${view.name}, a drag that pushes a neighbour outlines it at its new place, dashed, while its bar stays`, async ({
    page,
    baseURL,
  }) => {
    // Alpha Monday, Beta right behind it on Tuesday, anchored there: Alpha a day later pushes Beta
    // to Wednesday (planner-tracker D-04; a follower would take Alpha's place first instead).
    const { token, ids } = await seedPlan((p) => [
      [p.alpha, effortSeed(nextMonday, 9)],
      [p.beta, { ...effortSeed(nextTuesday, 9), anchored: true }],
    ]);
    const [a = '', b = ''] = ids;
    await signIn(page, baseURL, token);
    await open(page, view.url);
    const alpha = gestureBar(page, a);
    const beta = gestureBar(page, b);
    await expect(alpha).toBeVisible();
    const betaBefore = await boxOf(beta);

    const x =
      view.url === WEEK
        ? (date: string) => weekX(page, date, 12 * H)
        : (date: string) => weeksX(page, a, date);
    await pressAndTravel(page, alpha, await x(nextMonday), await x(nextTuesday));
    await expect(moves(gesturePreview(page))).toHaveText([
      `${BETA}${
        view.url === WEEK
          ? spanName(nextWednesday, 9 * H, nextWednesday, 18 * H)
          : dayName(nextWednesday)
      }`,
    ]);

    // Beta is outlined, dashed and marked «+1d», over Wednesday; its own bar has not moved.
    const outline = outlines(page);
    await expect(outline).toHaveCount(1);
    await expect(outline).toBeVisible();
    await expect(outline).toHaveAttribute('data-step-outline', 'moved');
    await expect(outline).toHaveClass(/border-dashed/);
    await expect(outline).toHaveText('+1d');
    const drawn = await boxOf(outline);
    expect(drawn.x).toBeGreaterThan(betaBefore.x + betaBefore.width / 2);
    const betaDuring = await boxOf(beta);
    expect(Math.abs(betaDuring.x - betaBefore.x)).toBeLessThan(1);

    // Escape: the gesture ends and the outlines go.
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(outlines(page)).toHaveCount(0);
  });
}

test('D-05: work booked right behind another follows it, with a link mark; Unlink anchors it where it starts', async ({
  page,
  baseURL,
}) => {
  // Alpha Monday; Beta booked at Tuesday 09:00, the next working time after Alpha's end, follows it.
  const { token } = await seedPlan((p) => [[p.alpha, effortSeed(nextMonday, 9)]]);
  await signIn(page, baseURL, token);
  await open(page, WEEK);
  const dialog = page.getByRole('dialog', { name: 'New allocation' });
  await clickToOpen(page.getByRole('button', { name: 'New allocation', exact: true }), dialog);
  await dialog.getByLabel('Resource').click();
  await page.getByRole('option', { name: new RegExp(A) }).click();
  await dialog.getByLabel('Project').click();
  await page.getByRole('option', { name: BETA }).click();
  await dialog.getByLabel('Start date', { exact: true }).fill(nextTuesday);
  await dialog.getByLabel('Start time', { exact: true }).fill('09:00');
  await dialog.getByLabel('Estimate (hours)', { exact: true }).fill('9');
  await bookOrdinary(dialog);
  await dialog.getByRole('button', { name: 'Create allocation' }).click();
  await expect(page.getByRole('dialog', { name: 'Allocation created' })).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();

  const tuesday = spanName(nextTuesday, 9 * H, nextTuesday, 18 * H);
  await expect(workBar(page, BETA, 9, tuesday, false, FOLLOWS)).toBeVisible();
  await expect(
    workBar(page, ALPHA, 9, spanName(nextMonday, 9 * H, nextMonday, 18 * H)),
  ).toBeVisible();

  // The link mark: one, on Beta, a button for an editor.
  const mark = page.getByRole('button', { name: 'Follows the previous allocation. Unlink' });
  await expect(mark).toHaveCount(1);
  await expect(mark).toBeVisible();

  // Unlink: Beta stays where it starts and no longer follows.
  await mark.click();
  await expect(
    page.getByRole('status').filter({ hasText: `${BETA} for ${A} unlinked` }),
  ).toContainText('it stays where it starts now.');
  await open(page, WEEK);
  await expect(workBar(page, BETA, 9, tuesday)).toBeVisible();
  await expect(page.locator('[data-mark="follows"]')).toHaveCount(0);
});

// Stage 3 (BRIEF D-06, D-07; T13): the mode of new work follows its estimate, every day on the day
// view is 00:00–24:00 on one scale, and an ordinary bar dropped outside the window turns by-clock.

test('AC-13, AC-14: a new allocation follows its estimate: 3 h by the clock, 20 h over working days', async ({
  page,
  baseURL,
}) => {
  const { token } = await seedPlan(() => []);
  await signIn(page, baseURL, token);
  await open(page, WEEK);

  const dialog = page.getByRole('dialog', { name: 'New allocation' });
  await clickToOpen(page.getByRole('button', { name: 'New allocation', exact: true }), dialog);
  await dialog.getByLabel('Resource').click();
  await page.getByRole('option', { name: new RegExp(A) }).click();
  await dialog.getByLabel('Project').click();
  await page.getByRole('option', { name: BETA }).click();
  await dialog.getByLabel('Start date', { exact: true }).fill(nextMonday);
  await dialog.getByLabel('Start time', { exact: true }).fill('10:00');
  const box = dialog.getByRole('checkbox', { name: /Any time \(outside working hours\)/ });

  await dialog.getByLabel('Estimate (hours)', { exact: true }).fill('3');
  await expect(dialog.locator('[data-end-preview]')).toContainText('Ends Mon 13:00 (');
  await expect(box).toBeChecked();
  await expect(dialog).toContainText('Chosen by the estimate: it fits in a working day');

  await dialog.getByLabel('Estimate (hours)', { exact: true }).fill('20');
  // Mon 10–18, Tue 09–18, Wed 09–12 over the working window.
  await expect(dialog.locator('[data-end-preview]')).toContainText('Ends Wed 12:00 (');
  await expect(box).not.toBeChecked();
  await expect(dialog).toContainText('Chosen by the estimate: longer than a working day');
  await dialog.getByRole('button', { name: 'Create allocation' }).click();
  await expect(page.getByRole('dialog', { name: 'Allocation created' })).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();

  await expect(
    workBar(page, BETA, 20, spanName(nextMonday, 10 * H, nextWednesday, 12 * H)),
  ).toBeVisible();
});

test('AC-15, AC-16: an ordinary bar dropped at Monday 20:00 turns by the clock and sits after the window, on the one day scale', async ({
  page,
  baseURL,
}) => {
  const { token, ids } = await seedPlan((p) => [[p.alpha, effortSeed(nextMonday, 3, 10 * H)]]);
  const [a = ''] = ids;
  await signIn(page, baseURL, token);
  await open(page, WEEK);
  const bar = gestureBar(page, a);
  await expect(bar).toBeVisible();
  await centre(bar);

  // Grab it at 11:00 (an hour into it) and aim at 21:00: its start lands on 20:00.
  await pressAndTravel(
    page,
    bar,
    await weekX(page, nextMonday, 11 * H),
    await weekX(page, nextMonday, 21 * H),
  );
  const preview = gesturePreview(page);
  await expect(preview).toContainText(spanName(nextMonday, 20 * H, nextMonday, 23 * H));
  await expect(preview).toContainText('turns by the clock');
  await page.mouse.up();
  await expect(savedNotice(page)).toBeVisible();

  const moved = workBar(page, ALPHA, 3, spanName(nextMonday, 20 * H, nextMonday, 23 * H), true);
  await expect(moved).toBeVisible();
  // On Monday's column, after the window (18:00 lies at 84 % of it), not widened.
  const header = await boxOf(
    page.locator(`thead th[title^="${dayName(nextMonday)} ${nextMonday.slice(0, 4)}"]`),
  );
  const placed = await boxOf(gestureBar(page, a));
  expect(placed.x).toBeGreaterThanOrEqual(header.x + dayShare(20 * H) * header.width - 2);
  expect(placed.x + placed.width).toBeLessThanOrEqual(header.x + header.width + 2);
});

// Stage 4 (BRIEF D-08): the «now» line and the quick actions on the booking under it.

test('D-08: the week view draws the «now» line, and «+1h» adds an hour to the booking under it', async ({
  page,
  baseURL,
}) => {
  // By the clock from yesterday 00:00 for 72 h: under «now» whatever the company time zone says.
  const yesterday = addDays(today, -1);
  const { token } = await seedPlan((p) => [
    [
      p.alpha,
      {
        segments: [0, 1, 2].map((d) => ({
          startsOn: addDays(yesterday, d),
          endsOn: addDays(yesterday, d),
          startsAtMinute: 0,
          endsAtMinute: 24 * H,
        })),
        startsOn: yesterday,
        startsAtMinute: 0,
        estimateMinutes: 72 * H,
        byClock: true,
      },
    ],
  ]);
  await signIn(page, baseURL, token);
  await open(page, `/schedule?from=${addDays(nextMonday, -14)}&weeks=4`);
  await expect(page.locator('[data-now-line]').first()).toBeAttached();

  const bar = barsOf(page, ALPHA).first();
  await centre(bar);
  const details = page.getByRole('dialog', { name: ALPHA });
  await clickToOpen(bar, details);
  await expect(details).toContainText(/Now: \d+h( \d+m)? of 72h/);
  await details.getByRole('button', { name: 'Add 1 hour' }).click();
  await expect(barsOf(page, ALPHA).first()).toHaveAccessibleName(
    /^Test Project Alpha 73h estimate,/,
  );
});

// Stage 5 (BRIEF D-09): logged time kept apart from the plan.

test('D-09: «Start timer» marks the booking; «Logged time…» logs a span and the booking says how much is logged', async ({
  page,
  baseURL,
}) => {
  const yesterday = addDays(today, -1);
  const { token } = await seedPlan((p) => [
    [
      p.alpha,
      {
        segments: [0, 1, 2].map((d) => ({
          startsOn: addDays(yesterday, d),
          endsOn: addDays(yesterday, d),
          startsAtMinute: 0,
          endsAtMinute: 24 * H,
        })),
        startsOn: yesterday,
        startsAtMinute: 0,
        estimateMinutes: 72 * H,
        byClock: true,
      },
    ],
  ]);
  await signIn(page, baseURL, token);
  await open(page, `/schedule?from=${addDays(nextMonday, -14)}&weeks=4`);

  const bar = barsOf(page, ALPHA).first();
  await centre(bar);
  const details = page.getByRole('dialog', { name: ALPHA });
  await clickToOpen(bar, details);
  await details.getByRole('button', { name: 'Start timer' }).click();
  await expect(page.locator('[data-mark="timer"]').first()).toBeAttached();

  await clickToOpen(barsOf(page, ALPHA).first(), details);
  await expect(details.getByRole('button', { name: 'Stop timer' })).toBeVisible();
  const log = page.getByRole('dialog', { name: 'Logged time' });
  await clickToOpen(details.getByRole('button', { name: 'Logged time…' }), log);
  await log.getByLabel('Date').fill(yesterday);
  await log.getByLabel('From').fill('10:00');
  await log.getByLabel('To').fill('11:30');
  await log.getByRole('button', { name: 'Log time' }).click();
  await expect(log.getByRole('table', { name: 'Logged time' }).getByRole('row')).toHaveCount(3);
  await expect(log).toContainText(/Logged 1h 30m of 72h/);
});
