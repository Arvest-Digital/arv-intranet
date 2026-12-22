import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  type AllocationSeed,
  makeAllocation,
  makeEmployeeRecord,
  makeProject,
  makeTeam,
  seedAllocations,
  seedEmployeeRecords,
  seedProjects,
  seedTeams,
} from '@arv/db/testing';
import { test } from '@playwright/test';
import { withDb } from '../db';
import { open } from '../tests/identity/session';
import {
  addDays,
  effortSeed,
  fullDay,
  nextMonday,
  PLANNER_PERMISSIONS,
  resetWithSignedInUser,
  signIn,
  thisMonday,
  today,
} from '../tests/scheduling/support';

// Not a test: screenshots of every schedule view in both themes, for a person or an agent to look
// at after a UI change (`pnpm --filter @arv/e2e ui:check`, the /ui-check skill). It asserts
// nothing; it fails only when a page cannot be opened.
//
//   UI_CHECK_VIEWS=day,days   only views whose name contains one of these (default: all)
//   UI_CHECK_THEMES=dark      light, dark or both (default: both)
//   UI_CHECK_WIDTH=1280       viewport width (default 1440; height 900)
//
// Output: e2e/ui-check-results/<view>--<theme>.png and console.txt (console errors per page).

const OUT = join(import.meta.dirname, '..', 'ui-check-results');
const WIDTH = Number(process.env.UI_CHECK_WIDTH ?? 1440);

const VIEWS: ReadonlyArray<{ name: string; path: string }> = [
  { name: 'days-people', path: `/schedule?from=${thisMonday}&weeks=2` },
  { name: 'days-projects', path: `/schedule?from=${thisMonday}&weeks=2&view=project` },
  { name: 'weeks-people', path: `/schedule?zoom=week&from=${thisMonday}` },
  { name: 'weeks-projects', path: `/schedule?zoom=week&from=${thisMonday}&view=project` },
  { name: 'day-people', path: `/schedule/timeline?date=${today}` },
  { name: 'day-projects', path: `/schedule/timeline?date=${today}&view=project` },
  { name: 'mine-days', path: '/schedule/mine' },
  { name: 'mine-day', path: `/schedule/mine?zoom=timeline&date=${today}` },
];

const only = (list: string | undefined) =>
  list
    ?.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
const viewFilter = only(process.env.UI_CHECK_VIEWS);
const themes = (only(process.env.UI_CHECK_THEMES) ?? ['light', 'dark']) as Array<'light' | 'dark'>;
const views = VIEWS.filter((v) => !viewFilter || viewFilter.some((f) => v.name.includes(f)));

const work = (employeeId: string, projectId: string, by: string, terms: Partial<AllocationSeed>) =>
  makeAllocation({ employeeId, projectId, segments: [], ...terms, lastChangedBy: by });

/**
 * A planner who is also an employee («Ann Planner», so My schedule has content), two teams, four
 * people and a mix of states: two bookings today, a multi-day run, a full day, leave, and one
 * person with no work.
 */
function seedDemo() {
  return withDb(async (db) => {
    const { userId: by, token } = await resetWithSignedInUser(
      db,
      'Ann Planner',
      PLANNER_PERMISSIONS,
    );
    const [eng, design] = await seedTeams(db, [
      makeTeam({ name: 'Engineering' }),
      makeTeam({ name: 'Design' }),
    ]);
    if (!eng || !design) throw new Error('ui-check: no teams');
    const [ann, bob, cara, dan] = await seedEmployeeRecords(db, [
      makeEmployeeRecord({
        fullName: 'Ann Planner',
        userId: by,
        teamId: eng.id,
        lastChangedBy: by,
      }),
      makeEmployeeRecord({ fullName: 'Bob Builder', teamId: eng.id, lastChangedBy: by }),
      makeEmployeeRecord({ fullName: 'Cara Coder', teamId: design.id, lastChangedBy: by }),
      makeEmployeeRecord({ fullName: 'Dan Designer', teamId: design.id, lastChangedBy: by }),
    ]);
    const [atlas, borealis, comet, leave] = await seedProjects(db, [
      makeProject({ name: 'Atlas' }),
      makeProject({ name: 'Borealis' }),
      makeProject({ name: 'Comet' }),
      makeProject({ name: 'Annual leave', type: 'leave' }),
    ]);
    if (!ann || !bob || !cara || !dan || !atlas || !borealis || !comet || !leave) {
      throw new Error('ui-check: no people or projects');
    }
    const tomorrow = addDays(today, 1);
    await seedAllocations(db, [
      work(ann.id, atlas.id, by, effortSeed(today, 4)),
      work(ann.id, borealis.id, by, effortSeed(today, 3, 14 * 60)),
      work(ann.id, comet.id, by, effortSeed(tomorrow, 12)),
      work(bob.id, borealis.id, by, effortSeed(thisMonday, 20)),
      work(bob.id, leave.id, by, { segments: [fullDay(nextMonday)] }),
      work(cara.id, comet.id, by, effortSeed(today, 9)),
      work(cara.id, atlas.id, by, effortSeed(tomorrow, 6)),
    ]);
    return token;
  });
}

let token = '';
const consoleLog: string[] = [];

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  token = await seedDemo();
});

test.afterAll(() => {
  writeFileSync(
    join(OUT, 'console.txt'),
    consoleLog.length ? `${consoleLog.join('\n')}\n` : 'No console errors.\n',
  );
});

for (const view of views) {
  for (const theme of themes) {
    test(`${view.name} ${theme}`, async ({ page, baseURL }) => {
      await page.setViewportSize({ width: WIDTH, height: 900 });
      await page.emulateMedia({ colorScheme: theme });
      page.on('console', (m) => {
        if (m.type() === 'error') consoleLog.push(`${view.name} ${theme}: ${m.text()}`);
      });
      page.on('pageerror', (e) => consoleLog.push(`${view.name} ${theme}: ${e.message}`));
      await signIn(page, baseURL, token);
      await open(page, view.path);
      await page.waitForLoadState('networkidle');
      await page.screenshot({ path: join(OUT, `${view.name}--${theme}.png`) });
    });
  }
}
