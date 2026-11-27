import { Actor, CurrentActor, Today, Unauthenticated } from '@arv/kernel';
import { OrgApi } from '@arv/org';
import { ProjectsApi } from '@arv/projects';
import { Effect, Option } from 'effect';
import type { IsoDate } from '../domain/allocation';
import { NotSetUpAsResource } from '../domain/errors';
import { viewerOf } from '../domain/visibility';
import { type BoardRow, type BoardWindow, boardWindow, buildRow } from './board';
import { buildDayViewRow, type DayViewRow, type DayWindow, dayWindow } from './day-view';
import { AllocationRepository } from './ports';
import { buildTimelineRow, type TimelineRow, timelineDay } from './timeline';

/** The my-schedule query as the URL carries it: the same week window as the board (ADR-0002). */
export interface MyScheduleQuery {
  /** Any date in the first week; defaults to today's week. */
  readonly from?: IsoDate;
  /** Number of week columns, 1 to 12; defaults to 12. */
  readonly weeks?: number;
}

/** The signed-in resource's own row on the board window, redacted for them (read only). */
export interface MySchedule extends BoardWindow, BoardRow {}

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
 * - Read only: the result carries the figures, never an edit capability.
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

    const row = buildRow(
      viewerOf(actor, resource.employeeId),
      window,
      resource,
      inWindow,
      new Map(projectList.map((p) => [p.id, p])),
      new Set(holidays.map((h) => h.holidayDate)),
    );
    const schedule: MySchedule = { ...window, ...row };
    return schedule;
  });

/** The own day-view query: the day view's window, 1 to 4 weeks, two by default (AC-12). */
export interface MyDayViewQuery {
  /** Any date in the first week; defaults to today's week. */
  readonly from?: IsoDate;
  /** Number of weeks of day columns, 1 to 4; defaults to 2. */
  readonly weeks?: number;
}

/** The signed-in resource's own day-view row on the window, redacted for them (read only). */
export interface MyDayView extends DayWindow {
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
 * - Read only: the result carries the figures, never an edit capability.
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

    const view: MyDayView = {
      ...window,
      row: buildDayViewRow(
        viewerOf(actor, resource.employeeId),
        window,
        resource,
        inWindow,
        new Map(projectList.map((p) => [p.id, p])),
        new Set(holidays.map((h) => h.holidayDate)),
      ),
    };
    return view;
  });

/** The own timeline query: the one day shown (AC-30). */
export interface MyTimelineQuery {
  readonly date: IsoDate;
}

/** The signed-in resource's own day on the time axis, redacted for them (read only). */
export interface MyTimeline {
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
 * - Read only: the result carries the figures, never an edit capability.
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

    const timeline: MyTimeline = {
      date: query.date,
      row: buildTimelineRow(
        viewerOf(actor, resource.employeeId),
        query.date,
        resource,
        onDay,
        new Map(projectList.map((p) => [p.id, p])),
        new Set(holidays.map((h) => h.holidayDate)),
      ),
    };
    return timeline;
  });
