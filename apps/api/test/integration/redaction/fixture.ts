import { env } from 'cloudflare:test';
import {
  makeAccessRole,
  makeAllocation,
  makeEmployeeRecord,
  makeHistoryEntry,
  makeProject,
  makePublicHoliday,
  makeSession,
  makeTeam,
  makeUser,
  type SegmentSeed,
  seedAccessRoles,
  seedAllocationHistory,
  seedAllocations,
  seedEmployeeRecords,
  seedProjects,
  seedPublicHolidays,
  seedSessions,
  seedTeams,
  seedUserAccessRoles,
  seedUsers,
} from '@arv/db/testing';
import { calendarDateIn } from '@arv/kernel';
import { withDb } from '../../helpers';

/**
 * The QG-2 redaction fixture (sad §10, T32): one viewer per combination of the five permissions
 * any read endpoint looks at, each linked to a resource of their own, plus one resource that is
 * nobody's own. Every resource has the same shape, so each read can be checked on «own» and
 * «other» alike:
 *
 * - employment ends on `END` (40 days from today, inside the default 12-week board window);
 * - `work`: 20 h a week on Atlas from 30 days ago to 120 days ahead, stored by start + estimate
 *   with one segment per working day (schedule-effort-allocations ADR-0001) — it runs past `END`
 *   (needs attention, AC-21) and is cut at `END` for viewers who may not see the end (AC-22);
 * - `late`: 10 h a week on Atlas wholly after `END` — invisible to those viewers; at 09:00–11:00
 *   it overlaps `work` on each of its working days (schedule-daily-view AC-25). It is stored by
 *   start + estimate with a title (schedule-effort-allocations ADR-0001), one segment per working
 *   day, so the title's redaction is checked too (AC-21);
 * - `leave`: a whole week of leave three weeks ahead, before `END`. The other resource's leave
 *   is «Sick leave», every own resource's «Parental leave», so a leaked «Sick leave» anywhere in
 *   a body is always someone else's leave type (AC-29).
 *
 * Each allocation also has a `created` history entry, as the use cases write one.
 *
 * The other resource is the one member of Atlas (own-schedule-editing AC-11), added by the planner;
 * no viewer's own resource is a member of anything, so their own reads offer them no project.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** Today and its neighbours in the Worker's company time zone (wrangler `COMPANY_TIME_ZONE`). */
export const day = (offset: number) =>
  calendarDateIn(env.COMPANY_TIME_ZONE)(Date.now() + offset * DAY_MS);

export const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** The Monday of the ISO week of `date`. */
export const mondayOf = (date: string) => {
  const weekday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(date, -weekday);
};

/** Every resource's last day of employment. */
export const END = day(40);
export const WORK_END = day(120);

/** The permissions some read endpoint decides on (openapi.yaml operation descriptions). */
export const PERMISSIONS = {
  V: 'scheduling:view-whole-board',
  E: 'scheduling:edit-allocations',
  L: 'scheduling:see-leave-reasons',
  M: 'org:manage-employee-records',
  P: 'projects:manage-projects',
} as const;
export type Flag = keyof typeof PERMISSIONS;
const FLAGS = Object.keys(PERMISSIONS) as Flag[];

/** One permission combination; `label` lists the flags held, `-` for none. */
export interface Combo {
  readonly label: string;
  readonly holds: ReadonlySet<Flag>;
}

/** All 2^5 combinations, the empty one first. */
export const COMBOS: ReadonlyArray<Combo> = Array.from({ length: 2 ** FLAGS.length }, (_, mask) => {
  const holds = new Set(FLAGS.filter((_, bit) => (mask & (1 << bit)) !== 0));
  return { label: holds.size === 0 ? '-' : [...holds].join('+'), holds };
});

/** A resource's seeded allocations, by role in the fixture. */
export interface ResourceFixture {
  readonly id: string;
  readonly fullName: string;
  /** The leave-type project of this resource's leave. */
  readonly leaveProject: { readonly id: string; readonly name: string };
  readonly work: string;
  readonly late: string;
  readonly leave: string;
}

export interface Viewer extends Combo {
  readonly token: string;
  readonly own: ResourceFixture;
}

export interface Fixture {
  readonly viewers: ReadonlyArray<Viewer>;
  readonly other: ResourceFixture;
  readonly atlas: { readonly id: string; readonly name: string };
  readonly sick: { readonly id: string; readonly name: string };
  readonly parental: { readonly id: string; readonly name: string };
  readonly teamId: string;
  /** The user who added the other resource to Atlas. */
  readonly plannerId: string;
}

/** The public holiday every resource has off (inside `late`). */
export const HOLIDAY = day(60);

/** Whether `date` is a working day of every resource: Monday to Friday, not `HOLIDAY`. */
export const isWorkday = (date: string) =>
  ![0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay()) && date !== HOLIDAY;

/** The last working day on or before `date`. */
export const lastWorkdayFrom = (date: string) => {
  let d = date;
  while (!isWorkday(d)) d = addDays(d, -1);
  return d;
};

/**
 * Work by start + estimate (schedule-effort-allocations ADR-0001): one laid-out segment per
 * working day from `startsOn` to `endsOn`, the same daily time each day.
 */
const laidOut = (
  startsOn: string,
  endsOn: string,
  startsAtMinute: number,
  endsAtMinute: number,
) => {
  const segments: SegmentSeed[] = [];
  for (let d = startsOn; d <= endsOn; d = addDays(d, 1)) {
    if (isWorkday(d)) segments.push({ startsOn: d, endsOn: d, startsAtMinute, endsAtMinute });
  }
  const first = segments[0]!;
  return {
    segments,
    startsOn: first.startsOn,
    startsAtMinute,
    estimateMinutes: segments.length * (endsAtMinute - startsAtMinute),
  };
};

/** The allocation's terms as a history snapshot stores them. */
const termsOf = (projectId: string, work: ReturnType<typeof laidOut>) => ({
  kind: 'work',
  projectId,
  startsOn: work.startsOn,
  startsAtMinute: work.startsAtMinute,
  estimateMinutes: work.estimateMinutes,
  title: null,
  pieces: work.segments.map((segment) => ({
    date: segment.startsOn,
    startsAtMinute: segment.startsAtMinute,
    endsAtMinute: segment.endsAtMinute,
  })),
});

const workLayout = laidOut(day(-30), WORK_END, 540, 780);
/** The first day of every resource's `late` allocation, wholly after `END`. */
export const LATE_START = day(50);
/** The last day of every resource's `late` allocation. */
export const LATE_END = day(70);
const lateLayout = laidOut(LATE_START, LATE_END, 540, 660);
/** The title of every resource's `late` allocation: it follows the allocation's visibility (AC-21). */
export const LATE_TITLE = 'Late redaction title';
/** The Monday of every resource's week of leave (Monday to Friday). */
export const LEAVE_MONDAY = addDays(mondayOf(day(0)), 21);
const leaveMonday = LEAVE_MONDAY;
const leaveSegment: SegmentSeed = {
  startsOn: leaveMonday,
  endsOn: addDays(leaveMonday, 4),
  startsAtMinute: null,
  endsAtMinute: null,
};

export const seedFixture = (): Promise<Fixture> =>
  withDb(async (db) => {
    const [planner] = await seedUsers(db, [makeUser({ name: 'Test Planner' })]);
    const changedBy = planner!.id;
    const users = await seedUsers(
      db,
      COMBOS.map((combo, i) => makeUser({ name: `Test Viewer ${i} ${combo.label}` })),
    );
    const roles = await seedAccessRoles(
      db,
      COMBOS.map((combo, i) =>
        makeAccessRole({
          name: `Matrix role ${i} ${combo.label}`,
          permissionKeys: [...combo.holds].map((flag) => PERMISSIONS[flag]),
        }),
      ),
    );
    await seedUserAccessRoles(
      db,
      COMBOS.flatMap((combo, i) =>
        combo.holds.size === 0 ? [] : [{ userId: users[i]!.id, accessRoleId: roles[i]!.id }],
      ),
    );
    const sessions = await seedSessions(
      db,
      users.map((u) => makeSession({ userId: u!.id })),
    );

    const [team] = await seedTeams(db, [makeTeam({ name: 'Platform' })]);
    await seedPublicHolidays(db, [makePublicHoliday({ holidayDate: HOLIDAY, name: 'Test Day' })]);
    const [atlas, sick, parental] = await seedProjects(db, [
      makeProject({ name: 'Atlas' }),
      makeProject({ name: 'Sick leave', type: 'leave' }),
      makeProject({ name: 'Parental leave', type: 'leave' }),
    ]);

    const records = await seedEmployeeRecords(db, [
      makeEmployeeRecord({
        fullName: 'Other Resource',
        teamId: team!.id,
        employmentStart: day(-400),
        employmentEnd: END,
        lastChangedBy: changedBy,
      }),
      ...COMBOS.map((combo, i) =>
        makeEmployeeRecord({
          fullName: `Own Resource ${i} ${combo.label}`,
          userId: users[i]!.id,
          teamId: team!.id,
          employmentStart: day(-400),
          employmentEnd: END,
          lastChangedBy: changedBy,
        }),
      ),
    ]);

    const resources: ResourceFixture[] = [];
    for (const [i, record] of records.entries()) {
      const leaveProject = i === 0 ? sick! : parental!;
      const [work, late, leave] = await seedAllocations(db, [
        makeAllocation({
          employeeId: record!.id,
          projectId: atlas!.id,
          ...workLayout,
          lastChangedBy: changedBy,
        }),
        makeAllocation({
          employeeId: record!.id,
          projectId: atlas!.id,
          ...lateLayout,
          title: LATE_TITLE,
          lastChangedBy: changedBy,
        }),
        makeAllocation({
          employeeId: record!.id,
          projectId: leaveProject.id,
          segments: [leaveSegment],
          lastChangedBy: changedBy,
        }),
      ]);
      await seedAllocationHistory(
        db,
        [
          { allocation: work!, after: termsOf(atlas!.id, workLayout) },
          { allocation: late!, after: termsOf(atlas!.id, lateLayout) },
          { allocation: leave!, after: [leaveSegment] },
        ].map(({ allocation, after }) =>
          makeHistoryEntry({
            allocationId: allocation.id,
            employeeId: record!.id,
            projectId: allocation.projectId,
            changedBy,
            afterValues: after,
          }),
        ),
      );
      resources.push({
        id: record!.id,
        fullName: record!.fullName,
        leaveProject: { id: leaveProject.id, name: leaveProject.name },
        work: work!.id,
        late: late!.id,
        leave: leave!.id,
      });
    }

    const [other, ...own] = resources;
    // Straight into the table, as `scheduling/own-writes.test.ts` does: @arv/db/testing has no
    // seeder for members, and the members routes are covered in `projects/members.test.ts`.
    await db.execute(
      `INSERT INTO projects.project_members (project_id, employee_id, added_by)
       VALUES ('${atlas!.id}', '${other!.id}', '${changedBy}')`,
    );
    return {
      viewers: COMBOS.map((combo, i) => ({ ...combo, token: sessions[i]!.token, own: own[i]! })),
      other: other!,
      atlas: { id: atlas!.id, name: atlas!.name },
      sick: { id: sick!.id, name: sick!.name },
      parental: { id: parental!.id, name: parental!.name },
      teamId: team!.id,
      plannerId: changedBy,
    };
  });
