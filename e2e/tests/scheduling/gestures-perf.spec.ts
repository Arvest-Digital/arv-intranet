import {
  makeAllocation,
  makeEmployeeRecord,
  makeProject,
  seedAllocations,
  seedEmployeeRecords,
  seedProjects,
} from '@arv/db/testing';
import { expect, test } from '@playwright/test';
import { withDb } from '../../db';
import { open } from '../identity/session';
import {
  addDays,
  DAY_TABLE,
  dayName,
  hoursPerDay,
  nextMonday,
  PLANNER_PERMISSIONS,
  resetWithSignedInUser,
  signIn,
} from './support';

// The gesture preview budget at target scale (schedule-daily-view QG-3, PRD §6): on a seeded
// 100-resource × 4-week day view, the preview shows the new dates within 300 ms of each one-day
// arrow-key step.
//
// Method. The outcome table is read once, when the mode key is pressed (ADR-0004); the timer only
// runs after it has loaded («Calculating where it can go…» gone), so each step is the local lookup
// and re-render the budget is about. Timing happens inside the page, so Playwright's round trips
// don't count: a capturing `keydown` listener keeps the arrow key's `event.timeStamp`, a
// MutationObserver sees the preview's dates line change, and the step is timed at the next
// animation frame after that change (the frame that paints it), all on the `performance.now()`
// clock. Each step must land within 300 ms; the dates are checked too, so a fast wrong answer
// fails. sad §11: timing-sensitive, so the test retries once; a failure is investigated, not muted.

test.describe.configure({ retries: 1 });

const RESOURCES = 100;
const WEEKS = 4;
const STEPS = 12;
const BUDGET_MS = 300;

const TARGET_PROJECT = 'Test Project Target';
/** Next Monday to Wednesday on the target project, for «Test Resource 000». */
const ORIGIN = { startsOn: nextMonday, endsOn: addDays(nextMonday, 2) };

/** `date` plus `n` working days (Monday to Friday; no holidays are seeded). */
function addWorkingDays(date: string, n: number) {
  let day = date;
  for (let left = n; left > 0; ) {
    day = addDays(day, 1);
    const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
    if (weekday !== 0 && weekday !== 6) left -= 1;
  }
  return day;
}

/**
 * A planner and 100 resources (40h, Monday to Friday), each with two 4h-a-day allocations that
 * fill the 4-week window (weeks 1–2 and weeks 3–4, spread over eight projects); «Test Resource
 * 000» also has the allocation that is moved.
 */
function seedBoard() {
  return withDb(async (db) => {
    const { userId: by, token } = await resetWithSignedInUser(
      db,
      'Test Planner',
      PLANNER_PERMISSIONS,
    );
    const resources = await seedEmployeeRecords(
      db,
      Array.from({ length: RESOURCES }, (_, i) =>
        makeEmployeeRecord({
          fullName: `Test Resource ${String(i).padStart(3, '0')}`,
          lastChangedBy: by,
        }),
      ),
    );
    const projects = await seedProjects(db, [
      makeProject({ name: TARGET_PROJECT }),
      ...Array.from({ length: 8 }, (_, i) => makeProject({ name: `Test Project ${i + 1}` })),
    ]);
    const [target, ...others] = projects;
    const [first] = resources;
    if (!target || !first || others.length === 0) throw new Error('seedBoard: no seed');
    const halfway = addDays(nextMonday, 14);
    const last = addDays(nextMonday, WEEKS * 7 - 3);
    const projectOf = (i: number) => others[i % others.length]?.id ?? target.id;
    await seedAllocations(db, [
      makeAllocation({
        employeeId: first.id,
        projectId: target.id,
        segments: [hoursPerDay(2, ORIGIN.startsOn, ORIGIN.endsOn, 14 * 60)],
        lastChangedBy: by,
      }),
      ...resources.flatMap((r, i) => [
        makeAllocation({
          employeeId: r.id,
          projectId: projectOf(i),
          segments: [hoursPerDay(4, nextMonday, addDays(halfway, -3))],
          lastChangedBy: by,
        }),
        makeAllocation({
          employeeId: r.id,
          projectId: projectOf(i + 1),
          segments: [hoursPerDay(4, halfway, last)],
          lastChangedBy: by,
        }),
      ]),
    ]);
    return token;
  });
}

type Step = { readonly text: string; readonly mutationMs: number; readonly frameMs: number };

test('the preview updates within 300 ms of each arrow-key step on a 100 × 4-week board (QG-3)', async ({
  page,
  baseURL,
}, testInfo) => {
  test.setTimeout(180_000);
  await signIn(page, baseURL, await seedBoard());
  await open(page, `/schedule?zoom=day&from=${nextMonday}&weeks=${WEEKS}`);
  const days = page.getByRole('table', { name: DAY_TABLE });
  await expect(days.getByRole('columnheader')).toHaveCount(1 + WEEKS * 7);
  await expect(days.getByRole('rowheader', { name: /^Test Resource \d{3}/ })).toHaveCount(
    RESOURCES,
  );

  const bar = days.getByRole('button', {
    name: new RegExp(`^${TARGET_PROJECT}, .*\\. Edit allocation$`),
  });
  await bar.focus();
  await page.keyboard.press('m');
  // The outcome table is loaded before any timing starts.
  const preview = page.getByRole('region', { name: 'Change preview' });
  await expect(preview).toContainText(`Moving ${TARGET_PROJECT}`);
  await expect(preview).not.toContainText('Calculating');
  await expect(preview).toContainText(`${dayName(ORIGIN.startsOn)} – ${dayName(ORIGIN.endsOn)}`);

  await page.evaluate(() => {
    const datesLine = () =>
      document.querySelector('section[aria-label="Change preview"] > p:nth-of-type(2)');
    const perf = {
      steps: [] as Array<{ text: string; mutationMs: number; frameMs: number }>,
      pending: null as number | null,
      last: datesLine()?.textContent ?? '',
    };
    (window as unknown as { __gesturePerf: typeof perf }).__gesturePerf = perf;
    window.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') perf.pending = event.timeStamp;
      },
      true,
    );
    new MutationObserver(() => {
      const text = datesLine()?.textContent ?? '';
      const from = perf.pending;
      if (from === null || text === '' || text === perf.last) return;
      perf.pending = null;
      perf.last = text;
      const mutationMs = performance.now() - from;
      requestAnimationFrame(() => {
        perf.steps.push({ text, mutationMs, frameMs: performance.now() - from });
      });
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });

  const steps: Step[] = [];
  for (let i = 1; i <= STEPS; i += 1) {
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(
      (n) =>
        (window as unknown as { __gesturePerf: { steps: unknown[] } }).__gesturePerf.steps.length >=
        n,
      i,
    );
    const step = await page.evaluate(
      (n) => (window as unknown as { __gesturePerf: { steps: Step[] } }).__gesturePerf.steps[n - 1],
      i,
    );
    if (!step) throw new Error(`no timing for step ${i}`);
    steps.push(step);
    // The right answer: the allocation `i` working days later.
    const startsOn = addWorkingDays(ORIGIN.startsOn, i);
    expect(step.text).toBe(`${dayName(startsOn)} – ${dayName(addWorkingDays(startsOn, 2))}`);
  }
  await page.keyboard.press('Escape');
  await expect(preview).toHaveCount(0);

  const frames = steps.map((s) => s.frameMs).sort((a, b) => a - b);
  const p50 = frames[Math.floor(frames.length / 2)] ?? Number.NaN;
  const max = frames[frames.length - 1] ?? Number.NaN;
  const summary = `${STEPS} steps on ${RESOURCES} resources × ${WEEKS} weeks: p50 ${p50.toFixed(1)} ms, max ${max.toFixed(1)} ms (budget ${BUDGET_MS} ms)`;
  testInfo.annotations.push({ type: 'preview latency', description: summary });
  console.log(`[gestures-perf] ${summary}; per step ${frames.map((f) => f.toFixed(1)).join(', ')}`);
  for (const [i, step] of steps.entries()) {
    expect(step.frameMs, `step ${i + 1} (${step.text})`).toBeLessThanOrEqual(BUDGET_MS);
  }
});
