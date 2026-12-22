import {
  makeAllocation,
  makeEmployeeRecord,
  makeProject,
  seedAllocations,
  seedEmployeeRecords,
  seedProjects,
} from '@arv/db/testing';
import { expect, type Page, test } from '@playwright/test';
import { withDb } from '../../db';
import { open } from '../identity/session';
import {
  addDays,
  BOARD_TABLE,
  DAY_TABLE,
  dayName,
  effortSeed,
  nextMonday,
  PLANNER_PERMISSIONS,
  resetWithSignedInUser,
  signIn,
  spanName,
  weekCell,
} from './support';

// overtime end to end (docs/features/scheduling/decisions.md): work laid out by the clock on its start
// day. New work is always ordinary (planner-tracker D-10), so by-clock work is seeded here. Covered here: an evening on top of a full day
// reads Overtime on the day and names it on the week (AC-01); a shifted day by the clock stays
// within its window and reads 5/8 (AC-02); past 24:00 the rest goes on over the next working
// day's window (AC-04 as amended by D-07).
// Dates follow today (UTC, as the web counts them).

const A = 'Test Resource A';
const ALPHA = 'Test Project Alpha';
const BETA = 'Test Project Beta';
const H = 60;

const DAY_VIEW = `/schedule?from=${nextMonday}&weeks=2`;

/** A resource-day on the day view, by its accessible name «Name, Wed 2 Dec: …», and its state. */
const dayState = (page: Page, name: string, date: string) =>
  page
    .getByRole('table', { name: DAY_TABLE })
    .getByRole('cell', { name: new RegExp(`^${name}, ${dayName(date)}: `) })
    .locator('[data-state]')
    .first();

/**
 * A planner, «Test Resource A» (40 h, Monday to Friday, from 09:00: the window 09:00–18:00), the
 * projects Alpha and Beta, A's Alpha work when `full` (Monday 09:00 + 9 h, to 18:00), and Beta work
 * by the clock from Monday `clockFrom` for `clockHours` (`segments`: its pieces).
 */
function seedPlan(
  full: boolean,
  clock: {
    readonly from: number;
    readonly hours: number;
    readonly segments: ReadonlyArray<{ date: string; from: number; to: number }>;
  },
) {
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
    const rows = [
      ...(full
        ? [
            makeAllocation({
              employeeId: a.id,
              projectId: alpha.id,
              ...effortSeed(nextMonday, 9),
              lastChangedBy: by,
            }),
          ]
        : []),
      makeAllocation({
        employeeId: a.id,
        projectId: beta.id,
        segments: clock.segments.map((p) => ({
          startsOn: p.date,
          endsOn: p.date,
          startsAtMinute: p.from,
          endsAtMinute: p.to,
        })),
        startsOn: nextMonday,
        startsAtMinute: clock.from,
        estimateMinutes: clock.hours * H,
        title: null,
        lastChangedBy: by,
      }),
    ];
    const seeded = await seedAllocations(db, rows);
    // The seed has no mode: it is written directly (the id is a UUID the seed made).
    await db.execute(
      `UPDATE scheduling.allocations SET by_clock = true WHERE id = '${seeded.at(-1)?.id}'`,
    );
    return token;
  });
}

test('an evening by the clock on top of a full Monday: Monday reads Overtime 12/8 · +3h over, the week names Monday (AC-01)', async ({
  page,
  baseURL,
}) => {
  await signIn(
    page,
    baseURL,
    await seedPlan(true, {
      from: 18 * H,
      hours: 3,
      segments: [{ date: nextMonday, from: 18 * H, to: 21 * H }],
    }),
  );
  await open(page, DAY_VIEW);

  // The bar runs Monday 18:00–21:00 and carries the clock mark.
  const bar = page.getByRole('button', {
    name: new RegExp(
      `^${BETA} 3h estimate, ${spanName(nextMonday, 18 * H, nextMonday, 21 * H)}, booked by the clock`,
    ),
  });
  await expect(bar).toBeVisible();
  await expect(bar.locator('[data-mark="by-clock"]')).toHaveCount(1);

  const monday = dayState(page, A, nextMonday);
  await expect(monday).toHaveAttribute('data-state', 'overbooked');
  await expect(monday).toContainText('Overtime');
  await expect(monday).toContainText('12/8');
  await expect(monday).toContainText('+3h over');

  await open(page, `/schedule?zoom=week&from=${nextMonday}`);
  const week = weekCell(page.getByRole('table', { name: BOARD_TABLE }), A, nextMonday);
  await expect(week).toContainText('Overtime');
  await expect(week).toContainText('12/40');
  await expect(week).toContainText('Mon +3h');
});

test('a shifted day by the clock, Monday 15:00 + 5h, runs to 20:00 and reads 5/8 with no Overtime (AC-02)', async ({
  page,
  baseURL,
}) => {
  await signIn(
    page,
    baseURL,
    await seedPlan(false, {
      from: 15 * H,
      hours: 5,
      segments: [{ date: nextMonday, from: 15 * H, to: 20 * H }],
    }),
  );
  await open(page, DAY_VIEW);

  await expect(
    page.getByRole('button', {
      name: `${BETA} 5h estimate, ${spanName(nextMonday, 15 * H, nextMonday, 20 * H)}, booked by the clock. Open details`,
    }),
  ).toBeVisible();
  const monday = dayState(page, A, nextMonday);
  await expect(monday).toHaveAttribute('data-state', 'partly-booked');
  await expect(monday).toContainText('5/8');
  await expect(monday).not.toContainText('Overtime');
});

test('by the clock past 24:00, Monday 22:00 + 3h runs to 24:00 and continues Tuesday 00:00–01:00 (AC-04, D-09)', async ({
  page,
  baseURL,
}) => {
  const tuesday = addDays(nextMonday, 1);
  await signIn(
    page,
    baseURL,
    await seedPlan(false, {
      from: 22 * H,
      hours: 3,
      segments: [
        { date: nextMonday, from: 22 * H, to: 24 * H },
        { date: tuesday, from: 0, to: 1 * H },
      ],
    }),
  );
  await open(page, DAY_VIEW);

  // One booking, Monday 22:00–24:00 and Tuesday 00:00–01:00 (planner-tracker D-01, AC-01).
  await expect(
    page
      .getByRole('button', {
        name: `${BETA} 3h estimate, ${spanName(nextMonday, 22 * H, tuesday, 1 * H)}, booked by the clock. Open details`,
      })
      .first(),
  ).toBeVisible();
  await expect(dayState(page, A, tuesday)).toContainText('1/8');
});
