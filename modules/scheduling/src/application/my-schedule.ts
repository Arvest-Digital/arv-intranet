import { Actor, CurrentActor, type EmployeeId, Today, Unauthenticated } from '@arv/kernel';
import { OrgApi } from '@arv/org';
import { isOpenOn, type ProjectInfo, ProjectsApi } from '@arv/projects';
import { Effect, Option } from 'effect';
import type { IsoDate } from '../domain/allocation';
import { NotSetUpAsResource } from '../domain/errors';
import { canEdit, type Viewer, viewerOf } from '../domain/visibility';
import { type BoardRow, type BoardWindow, boardWindow, buildRow } from './board';
import { buildDayViewRow, type DayViewRow, type DayWindow, dayWindow } from './day-view';
import { withLoggedTime } from './logged-time';
import { AllocationRepository } from './ports';
import { buildTimelineRow, type TimelineRow, timelineDay } from './timeline';

/**
 * What the signed-in user may edit on their own schedule (own-schedule-editing AC-03, AC-12,
 * ADR-0001), carried by every own read so the web needs no second call.
 */
export interface OwnEditing {
  /** A planner (edit-allocations), or the employee on their own work: true for every own read. */
  readonly canEdit: boolean;
  /**
   * The projects the create form may offer, by name (apart from `projects`, the own project rows): every work project open today for a planner
   * (as the board's form offers), the employee's member projects open today otherwise
   * (`ProjectsApi.listMemberProjects`, `[]` until T04). Never leave. The close date lets the form
   * narrow to the projects open on the start date.
   */
  readonly projectOptions: ReadonlyArray<ProjectInfo>;
}

/**
 * The editing context of `viewer` on the own schedule of `employeeId`, the same split as
 * `requireAllocationWriter`: edit-allocations is a planner; anyone else reading their own schedule
 * is its owner (a login with no employee never gets here, AC-13).
 */
const ownEditing = (viewer: Viewer, employeeId: EmployeeId, today: IsoDate) =>
  Effect.gen(function* () {
    const projectsApi = yield* ProjectsApi;
    const candidates = canEdit(viewer)
      ? yield* projectsApi.listOpenOn(today)
      : yield* projectsApi.listMemberProjects(employeeId);
    const editing: OwnEditing = {
      canEdit: true,
      projectOptions: candidates.filter((p) => p.type !== 'leave' && isOpenOn(p, today)),
    };
    return editing;
  });

/** The my-schedule query as the URL carries it: the same week window as the board (ADR-0002). */
export interface MyScheduleQuery {
  /** Any date in the first week; defaults to today's week. */
  readonly from?: IsoDate;
  /** Number of week columns, 1 to 12; defaults to 12. */
  readonly weeks?: number;
}

/** The signed-in resource's own row on the board window, redacted for them, with what they may edit. */
export interface MySchedule extends BoardWindow, BoardRow, OwnEditing {}

/**
 * Flow 8: the signed-in user's own schedule (AC-17, AC-18, AC-29). No permission is needed: any
 * signed-in user whose login is linked to an employee record sees their own weeks.
 *
 * - Anonymous → `Unauthenticated`.
 * - Login linked to no employee record → `NotSetUpAsResource` (AC-18), nothing else read.
 * - A window outside the board's limits → `BoardWindowOutOfRange`.
 * - Own leave type always shown (AC-17, AC-29). The employment end date, allocations after it
 *   and needing-attention marks follow the same rule as on the board: the resource themselves sees
 *   them only with manage-employee-records or edit-allocations (AC-22).
 * - Carries the editing context (`OwnEditing`, own-schedule-editing AC-03); the writes check it again.
 */
export const getMySchedule = (query: MyScheduleQuery = {}) =>
  Effect.gen(function* () {
    const actor = yield* CurrentActor;
    if (!Actor.$is('User')(actor)) return yield* Effect.fail(new Unauthenticated({}));
    const org = yield* OrgApi;
    const own = yield* org.employeeByLogin(actor.id);
    if (Option.isNone(own)) {
      return yield* Effect.fail(new NotSetUpAsResource({ userId: actor.id }));
    }
    const resource = own.value;
    const today = yield* (yield* Today).date;
    const window = yield* boardWindow(today, query.from, query.weeks);
    const projectsApi = yield* ProjectsApi;
    const allocations = yield* AllocationRepository;

    const { holidays } = yield* org.employmentTerms([resource.employeeId], window);
    const inWindow = yield* allocations.listInWindow(window, {
      employeeIds: [resource.employeeId],
    });
    const projectList = yield* projectsApi.listByIds([
      ...new Set(inWindow.map((a) => a.projectId)),
    ]);

    const viewer = viewerOf(actor, resource.employeeId);
    const row = buildRow(
      viewer,
      window,
      resource,
      inWindow,
      new Map(projectList.map((p) => [p.id, p])),
      new Set(holidays.map((h) => h.holidayDate)),
    );
    const editing = yield* ownEditing(viewer, resource.employeeId, today);
    const schedule: MySchedule = { ...window, ...row, ...editing };
    return schedule;
  });

/** The own day-view query: the day view's window, 1 to 4 weeks, two by default (AC-12). */
export interface MyDayViewQuery {
  /** Any date in the first week; defaults to today's week. */
  readonly from?: IsoDate;
  /** Number of weeks of day columns, 1 to 4; defaults to 2. */
  readonly weeks?: number;
}

/** The signed-in resource's own day-view row on the window, redacted for them, with what they may edit. */
export interface MyDayView extends DayWindow, OwnEditing {
  readonly row: DayViewRow;
}

/**
 * Flow 8: the signed-in user's own schedule by day (schedule-daily-view AC-04, AC-12). No
 * permission is needed: any signed-in user whose login is linked to an employee record.
 *
 * - Anonymous → `Unauthenticated`.
 * - Login linked to no employee record → `NotSetUpAsResource`, nothing else read (AC-04).
 * - A window outside 1–4 weeks or the board's limits → `DayWindowOutOfRange`.
 * - Own leave type and overbooked days always shown (AC-12). The employment end date, allocations
 *   after it and needing-attention marks follow the same rule as on the board (AC-05, AC-22).
 * - Carries the editing context (`OwnEditing`, own-schedule-editing AC-03); the writes check it again.
 */
export const getMyDayView = (query: MyDayViewQuery = {}) =>
  Effect.gen(function* () {
    const actor = yield* CurrentActor;
    if (!Actor.$is('User')(actor)) return yield* Effect.fail(new Unauthenticated({}));
    const org = yield* OrgApi;
    const own = yield* org.employeeByLogin(actor.id);
    if (Option.isNone(own)) {
      return yield* Effect.fail(new NotSetUpAsResource({ userId: actor.id }));
    }
    const resource = own.value;
    const today = yield* (yield* Today).date;
    const window = yield* dayWindow(today, query.from, query.weeks);
    const projectsApi = yield* ProjectsApi;
    const allocations = yield* AllocationRepository;

    const { holidays } = yield* org.employmentTerms([resource.employeeId], window);
    const inWindow = yield* allocations.listInWindow(window, {
      employeeIds: [resource.employeeId],
    });
    const projectList = yield* projectsApi.listByIds([
      ...new Set(inWindow.map((a) => a.projectId)),
    ]);

    const viewer = viewerOf(actor, resource.employeeId);
    const editing = yield* ownEditing(viewer, resource.employeeId, today);
    const view: MyDayView = {
      ...window,
      ...editing,
      row: (yield* withLoggedTime(
        [
          buildDayViewRow(
            viewer,
            window,
            resource,
            inWindow,
            new Map(projectList.map((p) => [p.id, p])),
            new Set(holidays.map((h) => h.holidayDate)),
          ),
        ],
        window,
      ))[0] as DayViewRow,
    };
    return view;
  });

/** The own timeline query: the one day shown (AC-30). */
export interface MyTimelineQuery {
  readonly date: IsoDate;
}

/** The signed-in resource's own day on the time axis, redacted for them, with what they may edit. */
export interface MyTimeline extends OwnEditing {
  readonly date: IsoDate;
  readonly row: TimelineRow;
}

/**
 * Flow 10, branch «the user lacks view-whole-board»: one day of the signed-in user's own schedule
 * on a time-of-day axis (schedule-daily-view AC-29, AC-30). No permission is needed: any
 * signed-in user whose login is linked to an employee record.
 *
 * - Anonymous → `Unauthenticated`.
 * - Login linked to no employee record → `NotSetUpAsResource`, nothing else read (api-sync D-2).
 * - A date outside the timeline's limits → `DayWindowOutOfRange`.
 * - Own working hours, blocks at their times, own leave type, overlaps and overbooking always
 *   shown (AC-30). After their own employment end, which they see only with manage-employee-records
 *   or edit-allocations, no blocks and no working hours, as on the board (AC-05, AC-22, AC-29).
 * - Carries the editing context (`OwnEditing`, own-schedule-editing AC-03); the writes check it again.
 */
export const getMyTimeline = (query: MyTimelineQuery) =>
  Effect.gen(function* () {
    const actor = yield* CurrentActor;
    if (!Actor.$is('User')(actor)) return yield* Effect.fail(new Unauthenticated({}));
    const org = yield* OrgApi;
    const own = yield* org.employeeByLogin(actor.id);
    if (Option.isNone(own)) {
      return yield* Effect.fail(new NotSetUpAsResource({ userId: actor.id }));
    }
    const resource = own.value;
    const today = yield* (yield* Today).date;
    const window = yield* timelineDay(today, query.date);
    const projectsApi = yield* ProjectsApi;
    const allocations = yield* AllocationRepository;

    const { holidays } = yield* org.employmentTerms([resource.employeeId], window);
    const onDay = yield* allocations.listInWindow(window, { employeeIds: [resource.employeeId] });
    const projectList = yield* projectsApi.listByIds([...new Set(onDay.map((a) => a.projectId))]);

    const viewer = viewerOf(actor, resource.employeeId);
    const editing = yield* ownEditing(viewer, resource.employeeId, today);
    const timeline: MyTimeline = {
      date: query.date,
      ...editing,
      row: (yield* withLoggedTime(
        [
          buildTimelineRow(
            viewer,
            query.date,
            resource,
            onDay,
            new Map(projectList.map((p) => [p.id, p])),
            new Set(holidays.map((h) => h.holidayDate)),
          ),
        ],
        window,
      ))[0] as TimelineRow,
    };
    return timeline;
  });
