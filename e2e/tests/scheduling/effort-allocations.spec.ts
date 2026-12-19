import {
  makeAllocation,
  makeEmployeeRecord,
  makeProject,
  seedAllocations,
  seedEmployeeRecords,
  seedProjects,
} from '@arv/db/testing';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { type TestDb, withDb } from '../../db';
import { clickToOpen, open } from '../identity/session';
import {
  addDays,
  bookOrdinary,
  dayName,
  dayShare,
  daySpanName,
  effortSeed,
  escapeRe,
  expectNoAxeViolations,
  gestureAnnouncement,
  gesturePreview,
  lastMonday,
  nextMonday,
  PLANNER_PERMISSIONS,
  resetWithSignedInUser,
  savedNotice,
  signIn,
  spanName,
  toastWith,
} from './support';

// schedule-effort-allocations end to end (T22): an allocation is a start plus an estimate laid out
// over the person's working hours in a queue that ripples (ADR-0001), and every view drags it
// through one gesture layer (ADR-0003). Covered here: booking by estimate (AC-01, AC-16, AC-18),
// a split (AC-03), the ripple both ways (AC-04, AC-05), a change before today (AC-06), a holiday
// moving the work (AC-07), drag and right-edge resize with a plain horizontal drop on weeks, week,
// day and both project zooms (AC-09–AC-11), project rows (AC-14), the keyboard path (AC-19), and
// the accessibility audit on each view (sad §10 QS-7). Dates follow today (UTC, as the web counts
// them); seeded work is laid out 09:00–18:00, Monday to Friday (`effortSeed`): since
// working-day-lunch a full day holds 9 h against 8 h of capacity (ADR-0001).

const A = 'Test Resource A';
const ALPHA = 'Test Project Alpha';
const BETA = 'Test Project Beta';
const GAMMA = 'Test Project Gamma';

const nextTuesday = addDays(nextMonday, 1);
const nextWednesday = addDays(nextMonday, 2);
const nextThursday = addDays(nextMonday, 3);
const nextFriday = addDays(nextMonday, 4);

const H = 60;
const DAY = 86_400_000;
const dayNumber = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / DAY);

type Plan = ReturnType<typeof effortSeed>;
type Projects = { alpha: string; beta: string; gamma: string; leave: string };

/**
 * A planner (plus `extra` permissions), «Test Resource A» (40 h, Monday to Friday, 09:00–18:00),
 * the projects Alpha, Beta, Gamma and «Annual leave», and A's work from `plan` (start + estimate,
 * in order); returns the allocation ids in that order.
 */
function seedPlan(
  plan: (p: Projects) => ReadonlyArray<[string, Plan]>,
  extra: ReadonlyArray<string> = [],
  anchored: ReadonlyArray<number> = [],
) {
  return withDb(async (db) => {
    const { userId: by, token } = await resetWithSignedInUser(db, 'Test Planner', [
      ...PLANNER_PERMISSIONS,
      ...extra,
    ]);
    const [a] = await seedEmployeeRecords(db, [
      makeEmployeeRecord({ fullName: A, lastChangedBy: by }),
    ]);
    const [alpha, beta, gamma, leave] = await seedProjects(db, [
      makeProject({ name: ALPHA }),
      makeProject({ name: BETA }),
      makeProject({ name: GAMMA }),
      makeProject({ name: 'Annual leave', type: 'leave' }),
    ]);
    if (!a || !alpha || !beta || !gamma || !leave) throw new Error('seedPlan: no seed');
    const rows = plan({ alpha: alpha.id, beta: beta.id, gamma: gamma.id, leave: leave.id });
    const seeded = await seedAllocations(
      db,
      rows.map(([projectId, terms]) =>
        makeAllocation({ employeeId: a.id, projectId, ...terms, lastChangedBy: by }),
      ),
    );
    const ids = seeded.map((s) => s.id);
    await anchorAtStart(
      db,
      anchored.map((i) => ids[i] ?? ''),
    );
    return { token, ids };
  });
}

/**
 * Anchors `ids` at their start, following nothing (planner-tracker D-04): the seed writes no anchor,
 * and a row without one follows the work before it when no free time lies between (D-05).
 */
async function anchorAtStart(db: TestDb, ids: ReadonlyArray<string>) {
  if (ids.length === 0) return;
  // The ids are UUIDs the seed made, so inlining them is safe.
  await db.execute(
    `UPDATE scheduling.allocations SET anchor_on = starts_on, anchor_at_minute = starts_at_minute,
       follows = false WHERE id IN (${ids.map((id) => `'${id}'`).join(', ')})`,
  );
}

type Ids = { alpha: string; beta: string; gamma: string };

/**
 * A's queue: on the day step and hour step Alpha 9 h next Monday (09:00–18:00), Beta 9 h right
 * behind it (Tue), and Gamma 9 h on Friday after a free Wednesday and Thursday; on the 15-minute
 * step (`timeline`) the same shape inside next Tuesday: Alpha 09:00–13:00, Beta 13:00–15:00, a free
 * hour, Gamma 16:00–17:00 (and the window free to 18:00).
 */
async function seedQueue({
  timeline = false,
  extra = [],
  anchorBeta = false,
}: {
  timeline?: boolean;
  extra?: ReadonlyArray<string>;
  /** Beta anchored where it is, so a change of Alpha pushes it rather than it following (D-04). */
  anchorBeta?: boolean;
} = {}) {
  const { token, ids } = await seedPlan(
    (p) =>
      timeline
        ? [
            [p.alpha, effortSeed(nextTuesday, 4)],
            [p.beta, effortSeed(nextTuesday, 2, 13 * H)],
            [p.gamma, effortSeed(nextTuesday, 1, 16 * H)],
          ]
        : [
            [p.alpha, effortSeed(nextMonday, 9)],
            [p.beta, effortSeed(nextTuesday, 9)],
            [p.gamma, effortSeed(nextFriday, 9)],
          ],
    extra,
    anchorBeta ? [1] : [],
  );
  const [alpha, beta, gamma] = ids;
  if (!alpha || !beta || !gamma) throw new Error('seedQueue: no allocations');
  return { token, ids: { alpha, beta, gamma } as Ids };
}

/** A bar of the gesture layer, by its allocation id (the same on every view). */
const gestureBar = (page: Page, id: string) =>
  page.locator(`[data-gesture-bar][data-allocation-id="${id}"]`);

/** The control a bar's keys act on: its details or edit button. */
const barControl = (page: Page, id: string) => gestureBar(page, id).getByRole('button').first();

async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error('not visible');
  return box;
}

/** «Time of day 08:00–18:00» → the axis in minutes. */
async function timelineAxis(page: Page) {
  const header = page.locator('thead th[data-axis]');
  const text = (await header.textContent()) ?? '';
  const match = /(\d{2}):(\d{2})–(\d{2}):(\d{2})/.exec(text);
  if (!match) throw new Error(`no axis in «${text}»`);
  const [h1 = 0, m1 = 0, h2 = 0, m2 = 0] = match.slice(1).map(Number);
  return { box: await boxOf(header), start: h1 * H + m1, end: h2 * H + m2 };
}

type Instant = { date: string; minute: number };

/**
 * One view a planner drags on, with its step (ADR-0003 «Steps per view») and how it names a work
 * bar's span after a step (`step`). `x` is where the pointer aims at an instant.
 */
type View = {
  readonly name: string;
  readonly url: string;
  readonly timeline: boolean;
  /** The preview and the saved notice name a span on this view's step. */
  readonly span: (from: Instant, to: Instant) => string;
  readonly x: (page: Page, barId: string, at: Instant) => Promise<number>;
  /** Where to press on Alpha to move it, and where to aim it one move later. */
  readonly move: { grab: Instant; aim: Instant; to: [Instant, Instant]; beta: [Instant, Instant] };
  /**
   * Where Alpha's right edge goes, and what follows from it: the step's span (`to`, also Alpha's
   * saved bar: one booking over its days, planner-tracker D-01), what the preview lists as moving,
   * and Beta's saved bar.
   */
  readonly resize: {
    aim: Instant;
    to: [Instant, Instant];
    estimate: string;
    moves: ReadonlyArray<[string, Instant, Instant]>;
    beta: [Instant, Instant];
  };
  /** One arrow-key step of M from where Alpha was. */
  readonly keyStep: [Instant, Instant];
};

const at = (date: string, minute: number): Instant => ({ date, minute });

/** On the weeks board (four weeks from next Monday) a bar's cell spans the window's days. */
async function weeksX(page: Page, barId: string, { date }: Instant) {
  const track = await boxOf(gestureBar(page, barId).locator('xpath=ancestor::td[1]'));
  const days = 4 * 7;
  return track.x + ((dayNumber(date) - dayNumber(nextMonday) + 0.5) / days) * track.width;
}

/** On the week zoom a day's column is 00:00–24:00 on the grid's one scale (planner-tracker D-07). */
async function weekX(page: Page, _barId: string, { date, minute }: Instant) {
  const header = page.locator(`thead th[title^="${dayName(date)} ${date.slice(0, 4)}"]`);
  const box = await boxOf(header);
  return box.x + dayShare(minute) * box.width;
}

async function timelineX(page: Page, _barId: string, { minute }: Instant) {
  const axis = await timelineAxis(page);
  return axis.box.x + ((minute - axis.start) / (axis.end - axis.start)) * axis.box.width;
}

const daySpan = (from: Instant, to: Instant) => daySpanName(from.date, to.date);
const timeSpan = (from: Instant, to: Instant) =>
  spanName(from.date, from.minute, to.date, to.minute);

const MOVE_A_DAY = {
  grab: at(nextMonday, 12 * H),
  aim: at(nextTuesday, 12 * H),
  to: [at(nextTuesday, 9 * H), at(nextTuesday, 18 * H)],
  beta: [at(nextWednesday, 9 * H), at(nextWednesday, 18 * H)],
} satisfies View['move'];

const DAY_STEP = {
  timeline: false,
  span: daySpan,
  x: weeksX,
  move: MOVE_A_DAY,
  // A day longer: Alpha runs Monday and Tuesday as one booking (planner-tracker D-01); Beta is
  // pushed to Wednesday.
  resize: {
    aim: at(nextTuesday, 12 * H),
    to: [at(nextMonday, 9 * H), at(nextTuesday, 18 * H)],
    estimate: 'Estimate 9h → 18h',
    moves: [[BETA, at(nextWednesday, 9 * H), at(nextWednesday, 18 * H)]],
    beta: [at(nextWednesday, 9 * H), at(nextWednesday, 18 * H)],
  },
  keyStep: [at(nextTuesday, 9 * H), at(nextTuesday, 18 * H)],
} satisfies Omit<View, 'name' | 'url'>;

const HOUR_STEP = {
  timeline: false,
  span: timeSpan,
  x: weekX,
  move: MOVE_A_DAY,
  // Three hours shorter: Beta follows Alpha (it was seeded right behind it), so it is pulled back
  // over the night to Monday 15:00 (planner-tracker D-05; a pull crosses days since stage 2).
  resize: {
    aim: at(nextMonday, 15 * H),
    to: [at(nextMonday, 9 * H), at(nextMonday, 15 * H)],
    estimate: 'Estimate 9h → 6h',
    moves: [[BETA, at(nextMonday, 15 * H), at(nextTuesday, 15 * H)]],
    beta: [at(nextMonday, 15 * H), at(nextTuesday, 15 * H)],
  },
  // An hour later it leaves the window: by the clock, Monday 10:00–19:00 (planner-tracker D-12).
  keyStep: [at(nextMonday, 10 * H), at(nextMonday, 19 * H)],
} satisfies Omit<View, 'name' | 'url'>;

const VIEWS: ReadonlyArray<View> = [
  { name: 'weeks', url: `/schedule?zoom=week&from=${nextMonday}&weeks=4`, ...DAY_STEP },
  { name: 'week', url: `/schedule?from=${nextMonday}&weeks=2`, ...HOUR_STEP },
  {
    name: 'day',
    url: `/schedule/timeline?date=${nextTuesday}`,
    timeline: true,
    span: timeSpan,
    x: timelineX,
    move: {
      grab: at(nextTuesday, 10 * H),
      aim: at(nextTuesday, 11 * H),
      to: [at(nextTuesday, 10 * H), at(nextTuesday, 14 * H)],
      beta: [at(nextTuesday, 14 * H), at(nextTuesday, 16 * H)],
    },
    resize: {
      aim: at(nextTuesday, 12 * H),
      to: [at(nextTuesday, 9 * H), at(nextTuesday, 12 * H)],
      estimate: 'Estimate 4h → 3h',
      moves: [[BETA, at(nextTuesday, 12 * H), at(nextTuesday, 14 * H)]],
      beta: [at(nextTuesday, 12 * H), at(nextTuesday, 14 * H)],
    },
    keyStep: [at(nextTuesday, 9 * H + 15), at(nextTuesday, 13 * H + 15)],
  },
  {
    name: 'projects on weeks',
    url: `/schedule?zoom=week&from=${nextMonday}&weeks=4&view=project`,
    ...DAY_STEP,
  },
  {
    name: 'projects on the week zoom',
    url: `/schedule?from=${nextMonday}&weeks=2&view=project`,
    ...HOUR_STEP,
  },
];

/** Gamma, after the free gap, is where it was on every view (AC-04, AC-05). */
const gammaSpan = (view: View) =>
  view.timeline
    ? view.span(at(nextTuesday, 16 * H), at(nextTuesday, 17 * H))
    : view.span(at(nextFriday, 9 * H), at(nextFriday, 18 * H));

/** What a bar's accessible name says about its span, for the bar itself. */
function barNamed(page: Page, view: View, project: string, [from, to]: [Instant, Instant]) {
  const hhmm = (m: number) =>
    `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  // Either may add its anchor (planner-tracker D-04, D-05): «, follows the previous allocation»,
  // «, pushed 1h from where it was put».
  const anchor = '(?:, (?:follows|pushed) [^,.]+)*';
  const name = view.timeline
    ? // The timeline names a block by its project, its hours that day and its time.
      new RegExp(
        `^${escapeRe(project)}(?:, \\+[^,]+)?, [\\d.]+h, ${hhmm(from.minute)}–${hhmm(to.minute)}${anchor}\\.`,
      )
    : new RegExp(
        `^${escapeRe(project)} [\\d.]+h estimate, ${escapeRe(timeSpan(from, to))}${anchor}\\. Open details$`,
      );
  return page.getByRole('button', { name });
}

for (const view of VIEWS) {
  test.describe(`gestures on ${view.name}`, () => {
    test(`a plain horizontal drag moves the start, shows what the queue pushes and saves at the pointer (AC-04, AC-09, AC-11)`, async ({
      page,
      baseURL,
    }) => {
      // Beta anchored where it is: Alpha landing on it pushes it (D-04), rather than Beta, which
      // would follow Alpha, taking Alpha's place first (stage 2 ruling «a move settles first»).
      const { token, ids } = await seedQueue({ timeline: view.timeline, anchorBeta: true });
      await signIn(page, baseURL, token);
      await open(page, view.url);
      const bar = gestureBar(page, ids.alpha);
      await expect(bar).toBeVisible();

      // Press, travel at one constant height, and wait for the preview before letting go.
      const { y, height } = await boxOf(bar);
      const row = y + height / 2;
      const fromX = await view.x(page, ids.alpha, view.move.grab);
      const toX = await view.x(page, ids.alpha, view.move.aim);
      await page.mouse.move(fromX, row);
      await page.mouse.down();
      await page.mouse.move(fromX + 8, row, { steps: 2 });
      await page.mouse.move(toX, row, { steps: 8 });
      const preview = gesturePreview(page);
      await expect(preview).toContainText(view.span(...view.move.to));
      await expect(preview).toContainText(`Moving ${ALPHA} · ${A}`);
      // The estimate is kept; Beta right behind is pushed, Gamma after the gap is not (AC-04).
      await expect(preview).toContainText(view.timeline ? 'Estimate 4h' : 'Estimate 9h');
      await expect(
        preview.getByRole('list', { name: 'Allocations that move' }).getByRole('listitem'),
      ).toHaveText([`${BETA}${view.span(...view.move.beta)}`]);
      await page.mouse.up();

      // Saved with no dialog, at the pointer.
      await expect(savedNotice(page)).toHaveText(
        `${ALPHA} for ${A} now runs ${view.span(...view.move.to)}.`,
      );
      await expect(page.getByRole('alertdialog')).toHaveCount(0);
      await open(page, view.url);
      await expect(barNamed(page, view, ALPHA, view.move.to)).toBeVisible();
      await expect(barNamed(page, view, BETA, view.move.beta)).toBeVisible();
      await expect(gestureBar(page, ids.gamma).getByRole('button').first()).toHaveAccessibleName(
        new RegExp(escapeRe(view.timeline ? '16:00–17:00' : gammaSpan(view))),
      );
    });

    test(`the right edge changes the estimate, moves the chain that follows it both ways, and ignores vertical travel (AC-05, AC-09, AC-10)`, async ({
      page,
      baseURL,
    }) => {
      const { token, ids } = await seedQueue({ timeline: view.timeline });
      await signIn(page, baseURL, token);
      await open(page, view.url);
      const handle = gestureBar(page, ids.alpha).locator('[data-gesture-handle="end"]');
      await expect(handle).toHaveCount(1);
      const box = await boxOf(handle);
      const y = box.y + box.height / 2;
      const fromX = box.x + box.width / 2;
      const toX = await view.x(page, ids.alpha, view.resize.aim);
      await page.mouse.move(fromX, y);
      await page.mouse.down();
      await page.mouse.move(fromX - 8, y, { steps: 2 });
      // Off the row, down and across: only the horizontal position counts (AC-09).
      await page.mouse.move(toX, y + 40, { steps: 8 });
      const preview = gesturePreview(page);
      await expect(preview).toContainText(view.span(...view.resize.to));
      await expect(preview).toContainText(view.resize.estimate);
      await expect(preview).toContainText(`Changing the end of ${ALPHA} · ${A}`);
      if (view.resize.moves.length === 0) {
        await expect(preview).toContainText('Nothing else moves.');
      } else {
        await expect(
          preview.getByRole('list', { name: 'Allocations that move' }).getByRole('listitem'),
        ).toHaveText(
          view.resize.moves.map(([project, from, to]) => `${project}${view.span(from, to)}`),
        );
      }
      await page.mouse.up();

      await expect(savedNotice(page)).toHaveText(
        `${ALPHA} for ${A} now runs ${view.span(...view.resize.to)}.`,
      );
      await open(page, view.url);
      await expect(barNamed(page, view, ALPHA, view.resize.to)).toBeVisible();
      await expect(barNamed(page, view, BETA, view.resize.beta)).toBeVisible();
      await expect(gestureBar(page, ids.gamma).getByRole('button').first()).toHaveAccessibleName(
        new RegExp(escapeRe(view.timeline ? '16:00–17:00' : gammaSpan(view))),
      );
    });

    test(`the keyboard moves and resizes at the view's step, with no accessibility violations (AC-19, QS-7)`, async ({
      page,
      baseURL,
    }) => {
      // Beta anchored, as for the drag: Alpha's step pushes it. A follower would take Alpha's
      // place first (stage 2 ruling «a move settles first»), and Alpha 15 minutes later on the day
      // timeline would cut a 15-minute crumb of it, a 20px bar under the 24px target size.
      const { token, ids } = await seedQueue({ timeline: view.timeline, anchorBeta: true });
      await signIn(page, baseURL, token);
      await open(page, view.url);
      await expectNoAxeViolations(page);
      const control = barControl(page, ids.alpha);
      await control.focus();
      await expect(control).toHaveAttribute('aria-keyshortcuts', 'M E');

      // E: one step of the end, then Escape: nothing changes.
      await page.keyboard.press('e');
      const preview = gesturePreview(page);
      await expect(preview).toContainText(`Changing the end of ${ALPHA} · ${A}`);
      await expect(preview).not.toContainText('Calculating');
      await page.keyboard.press('ArrowRight');
      await expect(preview).toContainText(view.timeline ? 'Estimate 4h → 4.25h' : 'Estimate 9h → ');
      await page.keyboard.press('Escape');
      await expect(preview).toHaveCount(0);
      await expect(gestureAnnouncement(page)).toHaveText(/^Cancelled\. /);
      await expect(control).toBeFocused();

      // M: one arrow-key step, audited with the preview open, then Enter saves.
      await page.keyboard.press('m');
      await expect(preview).toContainText(`Moving ${ALPHA} · ${A}`);
      await expect(preview).not.toContainText('Calculating');
      await page.keyboard.press('ArrowRight');
      await expect(preview).toContainText(view.span(...view.keyStep));
      await expect(gestureAnnouncement(page)).toContainText(view.span(...view.keyStep));
      await expectNoAxeViolations(page);
      await page.keyboard.press('Enter');
      await expect(savedNotice(page)).toHaveText(
        `${ALPHA} for ${A} now runs ${view.span(...view.keyStep)}.`,
      );
      await expect(barControl(page, ids.alpha)).toBeFocused();
      await expectNoAxeViolations(page);
    });
  });
}

// ---------- the model, through the form and the org dialogs ----------

const WEEKS = `/schedule?zoom=week&from=${nextMonday}&weeks=4`;
const WEEK = `/schedule?from=${nextMonday}&weeks=2`;

/** Fills the allocation form's start, estimate and (optional) title. */
async function fillTerms(
  dialog: Locator,
  {
    startsOn,
    time,
    estimate,
    title,
  }: { startsOn: string; time: string; estimate: string; title?: string },
) {
  await dialog.getByLabel('Start date', { exact: true }).fill(startsOn);
  await dialog.getByLabel('Start time', { exact: true }).fill(time);
  await dialog.getByLabel('Estimate (hours)', { exact: true }).fill(estimate);
  if (title) await dialog.getByLabel('Title (optional)', { exact: true }).fill(title);
}

/** Opens the toolbar's «New allocation» form and picks A and `project`. */
async function newAllocation(page: Page, project: string) {
  const dialog = page.getByRole('dialog', { name: 'New allocation' });
  await clickToOpen(page.getByRole('button', { name: 'New allocation', exact: true }), dialog);
  await dialog.getByLabel('Resource').click();
  await page.getByRole('option', { name: new RegExp(A) }).click();
  await dialog.getByLabel('Project').click();
  await page.getByRole('option', { name: project }).click();
  return dialog;
}

/** The history entries (newest first) of the allocation whose details `trigger` opens. */
async function historyFrom(page: Page, trigger: Locator) {
  const details = page
    .getByRole('dialog')
    .filter({ has: page.getByRole('button', { name: 'History' }) });
  await clickToOpen(trigger, details);
  await details.getByRole('button', { name: 'History' }).click();
  return page.getByRole('list', { name: 'Changes, newest first' }).getByRole('listitem');
}

/**
 * A work bar on the week zoom (editors), by its project, estimate, span and what it says about its
 * anchor (`marks`, e.g. FOLLOWS; planner-tracker D-04, D-05).
 */
const weekBar = (page: Page, project: string, estimate: number, span: string, marks = '') =>
  page.getByRole('button', {
    name: `${project} ${estimate}h estimate, ${span}${marks}. Open details`,
  });

/** A bar's words for following the allocation before it (planner-tracker D-05). */
const FOLLOWS = ', follows the previous allocation';

/** A person's row by its header, «Test Resource A · Test Project Alpha». */
const rowOf = (page: Page, name: string) =>
  page.getByRole('row').filter({ has: page.getByRole('rowheader', { name: `${A} · ${name}` }) });

test('a planner books Monday 10:00 + 20 h and sees it end Wednesday 12:00, with its title, and no overbooking prompt (AC-01, AC-16, AC-18)', async ({
  page,
  baseURL,
}) => {
  const { token } = await seedPlan(() => []);
  await signIn(page, baseURL, token);
  await open(page, WEEKS);

  const dialog = await newAllocation(page, BETA);
  // Start + estimate + title only: no end date, no daily interval (D-01).
  await expect(dialog.getByLabel('End', { exact: true })).toHaveCount(0);
  await expect(dialog.getByLabel('End time', { exact: true })).toHaveCount(0);
  await fillTerms(dialog, {
    startsOn: nextMonday,
    time: '10:00',
    estimate: '20',
    title: 'Discovery workshop',
  });
  await bookOrdinary(dialog);
  // The form shows the computed end before saving (AC-01; open question 13, T27).
  await expect(dialog.locator('[data-end-preview]')).toContainText('Ends Wed 12:00');
  await expect(dialog.locator('[data-end-preview]')).toContainText('Nothing else moves.');
  await dialog.getByRole('button', { name: 'Create allocation' }).click();

  // The computed end over 09:00–18:00: Mon 10–18, Tue 09–18, Wed 09–12 (AC-01; working-day-lunch
  // BRIEF §4). No confirmation.
  const saved = page.getByRole('dialog', { name: 'Allocation created' });
  await expect(saved).toBeVisible();
  await expect(saved).toContainText('Mon 10:00');
  await expect(saved).toContainText('Wed 12:00');
  await expect(saved).toContainText('20h');
  await expect(saved).toContainText('Discovery workshop');
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(toastWith(page, `Allocated ${A}`)).toHaveText(`Allocated ${A} to ${BETA}.`);

  // One booking over its days (planner-tracker D-01): the bar on A's Beta row carries the title
  // (AC-16) and the span; its details say the same.
  const span = spanName(nextMonday, 10 * H, nextWednesday, 12 * H);
  const bar = page.getByRole('button', {
    name: `Discovery workshop 20h estimate, ${BETA}, ${span}. Open details`,
  });
  await expect(bar).toBeVisible();
  await expect(rowOf(page, BETA).getByRole('button', { name: /^Discovery workshop/ })).toHaveCount(
    1,
  );
  // The details are headed by the project; the title is a field.
  const details = page.getByRole('dialog', { name: BETA });
  await clickToOpen(bar, details);
  await expect(details).toContainText('TitleDiscovery workshop');
  await expect(details).toContainText(`${dayName(nextMonday)}, 10:00`);
  await expect(details).toContainText(`${dayName(nextWednesday)}, 12:00`);
  await expect(details).toContainText('Estimate20h');
});

test('booking inside an allocation splits it around the new one, with no overbooking prompt, and history says so (AC-03, AC-18)', async ({
  page,
  baseURL,
}) => {
  // Alpha's 27 h run Monday to Wednesday (09:00–18:00); Beta's 9 h placed on Tuesday 09:00 cut it
  // in two.
  const { token } = await seedPlan((p) => [[p.alpha, effortSeed(nextMonday, 27)]]);
  await signIn(page, baseURL, token);
  await open(page, WEEK);
  await expect(
    weekBar(page, ALPHA, 27, spanName(nextMonday, 9 * H, nextWednesday, 18 * H)),
  ).toBeVisible();

  const dialog = await newAllocation(page, BETA);
  await fillTerms(dialog, { startsOn: nextTuesday, time: '09:00', estimate: '9' });
  await bookOrdinary(dialog);
  await dialog.getByRole('button', { name: 'Create allocation' }).click();
  const saved = page.getByRole('dialog', { name: 'Allocation created' });
  await expect(saved).toBeVisible();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  // What moved to make room: Alpha's rest, after Beta.
  await expect(saved.getByRole('table', { name: 'Moved allocations' })).toContainText(ALPHA);
  await page.getByRole('button', { name: 'Done' }).click();

  // A1 Monday, Beta Tuesday, A2 Wednesday–Thursday as one booking (planner-tracker D-01): A1 + A2
  // = 27 h, on Alpha's one row.
  const first = weekBar(page, ALPHA, 9, spanName(nextMonday, 9 * H, nextMonday, 18 * H));
  // Beta follows A1 and A2 follows Beta (planner-tracker D-05: a split's continuation follows the
  // new one); A2 sits 15 clock hours past where the split put it (Tuesday 18:00).
  const rest = weekBar(
    page,
    ALPHA,
    18,
    spanName(nextWednesday, 9 * H, nextThursday, 18 * H),
    FOLLOWS,
  );
  await expect(first).toBeVisible();
  await expect(rest).toBeVisible();
  await expect(
    weekBar(page, BETA, 9, spanName(nextTuesday, 9 * H, nextTuesday, 18 * H), FOLLOWS),
  ).toBeVisible();
  await expect(rowOf(page, ALPHA).getByRole('button', { name: /estimate/ })).toHaveCount(2);

  // History: the first part was split, the second split off from it.
  const firstHistory = await historyFrom(page, first);
  await expect(firstHistory.first()).toContainText('Split');
  await expect(firstHistory.first()).toContainText('Split by an allocation Test placed inside it');
  await page.getByRole('button', { name: 'Close history' }).click();
  await page.keyboard.press('Escape');
  const restHistory = await historyFrom(page, rest);
  await expect(restHistory.first()).toContainText('Split off from');
});

test('a drag that splits an allocation and a drag back that joins its parts again, with the join previewed and in history (AC-03, AC-23)', async ({
  page,
  baseURL,
}) => {
  // Alpha's 5 h run Monday 09:00–14:00; Beta's 3 h sit on Friday 09:00–12:00. The split
  // happens inside Monday, and the parts join again when they touch (planner-tracker D-02).
  const { token, ids } = await seedPlan((p) => [
    [p.alpha, effortSeed(nextMonday, 5)],
    [p.beta, effortSeed(nextFriday, 3)],
  ]);
  const [alpha, beta] = ids as [string, string];
  await signIn(page, baseURL, token);
  // One week shown, so the 3 h bars are wide enough to grab clear of their marks and handles.
  const ONE_WEEK = `/schedule?from=${nextMonday}&weeks=1`;
  await open(page, ONE_WEEK);

  /** Drags Beta's bar by one constant-height move from `grab` to `aim`; returns the preview. */
  const dragBeta = async (grab: Instant, aim: Instant) => {
    const bar = gestureBar(page, beta);
    await expect(bar).toBeVisible();
    const { y, height } = await boxOf(bar);
    const row = y + height / 2;
    const fromX = await weekX(page, beta, grab);
    const toX = await weekX(page, beta, aim);
    await page.mouse.move(fromX, row);
    await page.mouse.down();
    await page.mouse.move(fromX + 8, row, { steps: 2 });
    await page.mouse.move(toX, row, { steps: 8 });
    return gesturePreview(page);
  };
  const moves = (preview: Locator) =>
    preview.getByRole('list', { name: 'Allocations that move' }).getByRole('listitem');

  // Beta onto Monday 12:00: it lands inside Alpha and splits it (AC-03).
  const split = await dragBeta(at(nextFriday, 10 * H), at(nextMonday, 13 * H));
  await expect(split).toContainText(timeSpan(at(nextMonday, 12 * H), at(nextMonday, 15 * H)));
  await expect(moves(split)).toHaveText([
    `${ALPHA}${timeSpan(at(nextMonday, 9 * H), at(nextMonday, 12 * H))}`,
    `${ALPHA}${timeSpan(at(nextMonday, 15 * H), at(nextMonday, 17 * H))}`,
  ]);
  await page.mouse.up();
  await expect(savedNotice(page)).toHaveText(
    `${BETA} for ${A} now runs ${timeSpan(at(nextMonday, 12 * H), at(nextMonday, 15 * H))}.`,
  );
  await open(page, ONE_WEEK);
  await expect(
    weekBar(page, ALPHA, 3, spanName(nextMonday, 9 * H, nextMonday, 12 * H)),
  ).toBeVisible();
  // The second part follows Beta (planner-tracker D-05).
  await expect(
    weekBar(page, ALPHA, 2, spanName(nextMonday, 15 * H, nextMonday, 17 * H), FOLLOWS),
  ).toBeVisible();

  // Beta back to Friday: Alpha's parts are neighbours again and join (D-20, AC-23). The preview
  // shows the first part growing over Beta's old hours and the second one going.
  const joined = await dragBeta(at(nextMonday, 13 * H + 30), at(nextFriday, 10 * H + 30));
  await expect(moves(joined)).toHaveText([
    `${ALPHA}${timeSpan(at(nextMonday, 9 * H), at(nextMonday, 14 * H))}`,
    `${ALPHA}removed`,
  ]);
  await page.mouse.up();
  await expect(savedNotice(page)).toHaveText(
    `${BETA} for ${A} now runs ${timeSpan(at(nextFriday, 9 * H), at(nextFriday, 12 * H))}.`,
  );

  // One Alpha again, Monday 09:00–14:00 with all 5 h, under its first id.
  await open(page, ONE_WEEK);
  const whole = weekBar(page, ALPHA, 5, spanName(nextMonday, 9 * H, nextMonday, 14 * H));
  await expect(whole).toBeVisible();
  await expect(gestureBar(page, alpha)).toHaveCount(1);
  await expect(rowOf(page, ALPHA).getByRole('button', { name: /estimate/ })).toHaveCount(1);
  const history = await historyFrom(page, whole);
  await expect(history.first()).toContainText('Joined');
  await expect(history.first()).toContainText('Joined with the next part of the same split');
});

test('a drag that splits an allocation, then Remove takes all its parts by default and the chain closes up (AC-24, AC-05)', async ({
  page,
  baseURL,
}) => {
  // Alpha's 5 h run Monday 09:00–14:00; Beta's 3 h sit on Friday 09:00–12:00.
  const { token, ids } = await seedPlan((p) => [
    [p.alpha, effortSeed(nextMonday, 5)],
    [p.beta, effortSeed(nextFriday, 3)],
  ]);
  const [alpha, beta] = ids as [string, string];
  await signIn(page, baseURL, token);
  await open(page, WEEK);

  // Beta onto Monday 12:00 splits Alpha into 09:00–12:00 and 15:00–17:00 (AC-03).
  const bar = gestureBar(page, beta);
  await expect(bar).toBeVisible();
  const { y, height } = await boxOf(bar);
  const row = y + height / 2;
  const fromX = await weekX(page, beta, at(nextFriday, 10 * H));
  const toX = await weekX(page, beta, at(nextMonday, 13 * H));
  await page.mouse.move(fromX, row);
  await page.mouse.down();
  await page.mouse.move(fromX + 8, row, { steps: 2 });
  await page.mouse.move(toX, row, { steps: 8 });
  await expect(gesturePreview(page)).toBeVisible();
  await page.mouse.up();
  await expect(savedNotice(page)).toHaveText(
    `${BETA} for ${A} now runs ${timeSpan(at(nextMonday, 12 * H), at(nextMonday, 15 * H))}.`,
  );
  await open(page, WEEK);
  const first = weekBar(page, ALPHA, 3, spanName(nextMonday, 9 * H, nextMonday, 12 * H));
  await expect(first).toBeVisible();

  // Remove on the first part offers «All 2 parts (5h)», chosen, with each part's day and time.
  const details = page
    .getByRole('dialog')
    .filter({ has: page.getByRole('button', { name: 'History' }) });
  await clickToOpen(first, details);
  await details.getByRole('button', { name: 'Remove' }).click();
  const remove = page.getByRole('alertdialog', { name: 'Remove allocation?' });
  const all = remove.getByRole('radio', { name: /All 2 parts \(5h\)/ });
  await expect(all).toBeChecked();
  await expect(remove.getByRole('radio', { name: 'Only this part' })).not.toBeChecked();
  await expect(remove.getByRole('list', { name: 'Parts' }).getByRole('listitem')).toHaveCount(2);
  await remove.getByRole('button', { name: 'Remove' }).click();
  await expect(remove).toBeHidden();

  // Both parts gone; Beta closes up to Monday 09:00 (AC-05).
  await open(page, WEEK);
  await expect(gestureBar(page, alpha)).toHaveCount(0);
  await expect(rowOf(page, ALPHA).getByRole('button', { name: /estimate/ })).toHaveCount(0);
  await expect(
    weekBar(page, BETA, 3, spanName(nextMonday, 9 * H, nextMonday, 12 * H)),
  ).toBeVisible();
});

test('a change touching days before today lists every allocation that moves; cancel keeps everything, confirm saves (AC-06)', async ({
  page,
  baseURL,
}) => {
  // Gamma ended two weeks ago; Alpha's 135 h (fifteen 9 h days) started last Monday and run to next
  // Friday; Beta's 9 h sit right behind on the Monday after, anchored there (planner-tracker D-04),
  // so Alpha a day later pushes it rather than Beta, following Alpha, taking Alpha's place first.
  const twoWeeksAgo = addDays(lastMonday, -7);
  const afterNext = addDays(nextMonday, 7);
  const { token } = await seedPlan(
    (p) => [
      [p.gamma, effortSeed(twoWeeksAgo, 8)],
      [p.alpha, effortSeed(lastMonday, 135)],
      [p.beta, effortSeed(afterNext, 9)],
    ],
    [],
    [2],
  );
  await signIn(page, baseURL, token);
  const url = `/schedule?zoom=week&from=${twoWeeksAgo}&weeks=4`;
  await open(page, url);
  const alpha = page.getByRole('button', {
    name: `${ALPHA} 135h estimate, ${spanName(lastMonday, 9 * H, nextFriday, 18 * H)}. Open details`,
  });
  // Saved, Alpha stays one booking (planner-tracker D-01), a working day later.
  const alphaLater = page.getByRole('button', {
    name: `${ALPHA} 135h estimate, ${spanName(addDays(lastMonday, 1), 9 * H, afterNext, 18 * H)}. Open details`,
  });

  // An ended allocation offers History, Edit and Remove (owner rulings 2026-12-03, 2026-12-04, D-09).
  const gammaDetails = page.getByRole('dialog', { name: GAMMA });
  await clickToOpen(
    page.getByRole('button', { name: new RegExp(`^${GAMMA} 8h estimate`) }),
    gammaDetails,
  );
  await expect(gammaDetails.getByRole('button', { name: 'History' })).toBeVisible();
  await expect(gammaDetails.getByRole('button', { name: 'Edit' })).toBeVisible();
  await expect(gammaDetails.getByRole('button', { name: 'Remove' })).toBeVisible();
  await page.keyboard.press('Escape');

  // Alpha started last week: its details say a change there asks to confirm, and it can be
  // edited (owner ruling 2026-12-03).
  const details = page.getByRole('dialog', { name: ALPHA });
  await clickToOpen(alpha, details);
  await expect(details).toContainText('Changes here ask you to confirm what moves.');
  const form = page.getByRole('dialog', { name: 'Edit allocation' });
  // A mouse click on the popover's Edit (it did nothing before the T22 fix).
  await details.getByRole('button', { name: 'Edit' }).click();
  await expect(form).toBeVisible();
  await form.getByLabel('Start date', { exact: true }).fill(addDays(lastMonday, 1));
  await expect(form).toContainText('Before today');
  await form.getByRole('button', { name: 'Save changes' }).click();

  const confirm = page.getByRole('alertdialog', { name: 'Change time before today?' });
  await expect(confirm).toBeVisible();
  const moves = confirm.getByRole('table', { name: 'Allocations that move' });
  await expect(moves).toContainText(ALPHA);
  await expect(moves).toContainText(BETA);
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toBeHidden();

  // Nothing changed.
  await open(page, url);
  await expect(alpha).toBeVisible();

  // Again, and confirm: Alpha starts a working day later and pushes Beta a day later.
  await clickToOpen(alpha, details);
  await details.getByRole('button', { name: 'Edit' }).click();
  await form.getByLabel('Start date', { exact: true }).fill(addDays(lastMonday, 1));
  await form.getByRole('button', { name: 'Save changes' }).click();
  await confirm.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('dialog', { name: 'Allocation saved' })).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(alphaLater).toBeVisible();

  // A drag of a bar that started before today asks the same (D-09), and cancel puts it back.
  await open(page, url);
  await alphaLater.focus();
  await expect(alphaLater).toBeFocused();
  await page.keyboard.press('m');
  await expect(gesturePreview(page)).toBeVisible();
  await expect(gesturePreview(page)).not.toContainText('Calculating');
  await page.keyboard.press('ArrowRight');
  await expect(gesturePreview(page)).toContainText('Changes time before today');
  await page.keyboard.press('Enter');
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toBeHidden();
  await expect(savedNotice(page)).toHaveCount(0);
  await open(page, url);
  await expect(alphaLater).toBeVisible();
});

test('adding a holiday says what will move, moves the work from that day on, and history says why (AC-07)', async ({
  page,
  baseURL,
}) => {
  const { token } = await seedQueue({ extra: ['org:manage-holiday-list'] });
  await signIn(page, baseURL, token);

  await open(page, `/schedule/holidays?year=${nextTuesday.slice(0, 4)}`);
  const dialog = page.getByRole('dialog', { name: 'Add holiday' });
  await clickToOpen(page.getByRole('button', { name: 'Add holiday' }), dialog);
  await dialog.getByLabel('Date').fill(nextTuesday);
  await dialog.getByLabel('Name').fill('Test Holiday');
  await dialog.getByRole('button', { name: 'Add holiday' }).click();

  // Beta (Tue) moves; Alpha (Mon) and Gamma, after the free Wednesday and Thursday, do not.
  const confirm = page.getByRole('alertdialog', { name: 'Confirm the holiday' });
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText('1 allocation of 1 person will move');
  await expect(confirm).toContainText('Estimates stay the same');
  await confirm.getByRole('button', { name: 'Add and move' }).click();
  await expect(confirm).toBeHidden();
  await expect(
    page.getByRole('table', { name: `Holidays ${nextTuesday.slice(0, 4)}` }),
  ).toContainText('Test Holiday');

  await open(page, WEEK);
  await expect(
    weekBar(page, ALPHA, 9, spanName(nextMonday, 9 * H, nextMonday, 18 * H)),
  ).toBeVisible();
  // Beta still follows Alpha, a day past where it was put.
  const beta = weekBar(
    page,
    BETA,
    9,
    spanName(nextWednesday, 9 * H, nextWednesday, 18 * H),
    FOLLOWS,
  );
  await expect(beta).toBeVisible();
  await expect(
    weekBar(page, GAMMA, 9, spanName(nextFriday, 9 * H, nextFriday, 18 * H)),
  ).toBeVisible();
  const history = await historyFrom(page, beta);
  await expect(history.first()).toContainText('Reflowed');
  await expect(history.first()).toContainText(
    'Moved by a holiday, leave or working hours change by Test',
  );
});

test('each person has one row per project, and no leave row without leave, on weeks, week and day, and the views pass the audit (AC-14, QS-7; schedule-daily-view T35, S-4)', async ({
  page,
  baseURL,
}) => {
  // Alpha Tuesday morning, Beta Tuesday afternoon, Alpha again on Thursday.
  const { token } = await seedPlan((p) => [
    [p.alpha, effortSeed(nextTuesday, 4)],
    [p.beta, effortSeed(nextTuesday, 4, 13 * H)],
    [p.alpha, effortSeed(nextThursday, 8)],
  ]);
  await signIn(page, baseURL, token);
  for (const url of [WEEKS, WEEK, `/schedule/timeline?date=${nextTuesday}`]) {
    await open(page, url);
    for (const row of [ALPHA, BETA]) {
      await expect(page.getByRole('rowheader', { name: `${A} · ${row}` })).toHaveCount(1);
    }
    // No leave in the plan: no empty Leave row (S-4).
    await expect(page.getByRole('rowheader', { name: `${A} · Leave` })).toHaveCount(0);
    // Two projects never share a row: Alpha's row holds only Alpha's bars, Beta's only Beta's.
    await expect(
      rowOf(page, ALPHA).getByRole('button', { name: new RegExp(`^${BETA}`) }),
    ).toHaveCount(0);
    await expect(
      rowOf(page, ALPHA)
        .getByRole('button', { name: new RegExp(`^${ALPHA}`) })
        .first(),
    ).toBeVisible();
    await expect(
      rowOf(page, BETA).getByRole('button', { name: new RegExp(`^${ALPHA}`) }),
    ).toHaveCount(0);
    await expect(
      rowOf(page, BETA).getByRole('button', { name: new RegExp(`^${BETA}`) }),
    ).toHaveCount(1);
    await expectNoAxeViolations(page);
  }
});
