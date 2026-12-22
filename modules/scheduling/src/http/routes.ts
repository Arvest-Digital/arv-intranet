import {
  AllocationHistoryQuery,
  AllocationIdPath,
  AllocationTerms,
  AllocationTermsChange,
  AllocationTermsRemovalQuery,
  BoardQuery,
  ChangeTimeEntryBody,
  DayViewQuery,
  FreeListQuery,
  GestureStepsQuery,
  ImportUpload,
  LayoutPreviewQuery,
  LeaveBooking,
  LogTimeBody,
  LogTimeUntilNowBody,
  MyDayViewQuery,
  MyScheduleQuery,
  MyTimelineQuery,
  RemoveTimeEntryQuery,
  TimeEntryIdPath,
  TimelineQuery,
} from '@arv/contracts/scheduling';
import { EmployeeId, ProjectId, Today } from '@arv/kernel';
import { type HttpEnv, runEffect, validate } from '@arv/platform/http';
import { Effect, Option } from 'effect';
import { Hono } from 'hono';
import { changeAllocation, createAllocation, removeAllocation } from '../application/allocations';
import type { AllocationSaved } from '../application/allocations/queue';
import { boardQueryFrom, getBoard } from '../application/board';
import { getDayView } from '../application/day-view';
import type {
  AllocationChangedMeanwhile,
  PastChangeNeedsConfirmation,
} from '../application/errors';
import { getFreeList } from '../application/free-list';
import { getGestureOutcomes } from '../application/gesture-outcomes';
import { type AllocationView, getAllocation, viewAllocation } from '../application/get-allocation';
import { listAllocationHistory } from '../application/history';
import { getImportStatus, importSpreadsheet } from '../application/import-commit';
import { previewLayout } from '../application/layout-preview';
import { bookLeave } from '../application/leave';
import { getMyDayView, getMySchedule, getMyTimeline } from '../application/my-schedule';
import { withRefs } from '../application/refs';
import { listSplitParts } from '../application/split-parts';
import {
  changeTimeEntry,
  listTimeEntries,
  logTime,
  logTimeUntilNow,
  removeTimeEntry,
  startTimer,
  stopTimer,
} from '../application/time-entries';
import { getTimeline } from '../application/timeline';
import { AllocationId, type IsoDate } from '../domain/allocation';
import type { Instant } from '../domain/layout';
import { TimeEntryId } from '../domain/time-entry';
import {
  dayWindowOutOfRange,
  presentDayView,
  presentMyDayView,
  presentMyTimeline,
  presentTimeline,
} from './day-view-presenter';
import {
  allocationVersionConflict,
  changersOf,
  mapSchedulingErrors,
  pastChangeNeedsConfirmation,
  presentAllocation,
  presentAllocationHistoryPage,
  presentBoard,
  presentFreeList,
  presentGestureOutcomes,
  presentImportResult,
  presentImportStatus,
  presentLayoutPreview,
  presentMySchedule,
  presentRemovalResult,
  presentSaveResult,
  presentSplitParts,
  presentTimeLog,
  projectsOfWrites,
  removalScopeFrom,
} from './presenter';

/** A query-string number as AC-05 reads it: blank or not a number is `NaN`, which fails the range. */
/**
 * A view's answer with the moment it was read on the company calendar (planner-tracker D-08): the
 * «now» line starts there, and the client moves it on by its own clock.
 */
const withNow = <A extends object>(dto: A) =>
  Effect.map(
    Effect.flatMap(Today, (today) => today.now),
    (now) => ({ ...dto, now }),
  );

const queryNumber = (raw: string) => (raw.trim() === '' ? Number.NaN : Number(raw));

/** The names an allocation answer shows beside its ids. */
const allocationRefs = withRefs((allocation: AllocationView) => ({
  employeeIds: [allocation.employeeId],
  userIds: [allocation.lastChangedBy],
}));

/**
 * A save's answer (`AllocationSaveResult`): the saved allocation as the writer may see it (leave
 * type redacted, AC-29) and every other allocation the save moved, with their projects named.
 */
const presentSaved = (saved: AllocationSaved) =>
  viewAllocation(saved.stored).pipe(
    Effect.map((allocation) => ({ allocation, shifted: saved.shifted })),
    Effect.flatMap(
      withRefs((answer: { allocation: AllocationView; shifted: AllocationSaved['shifted'] }) => ({
        employeeIds: [answer.allocation.employeeId],
        userIds: [answer.allocation.lastChangedBy],
        projectIds: projectsOfWrites(answer.shifted),
      })),
    ),
    Effect.map(presentSaveResult),
  );

/** AC-17: the current values and who changed them, redacted for the writer; nothing was saved. */
const describeConflict = (error: AllocationChangedMeanwhile) =>
  viewAllocation(error.current).pipe(
    Effect.flatMap(allocationRefs),
    Effect.flatMap((current) => Effect.fail(allocationVersionConflict(current))),
  );

/** D-09, AC-06: every allocation the save would move, with its project named; nothing was saved. */
const describePastChange = (error: PastChangeNeedsConfirmation) =>
  withRefs((e: PastChangeNeedsConfirmation) => ({ projectIds: projectsOfWrites(e.affected) }))(
    error,
  ).pipe(Effect.flatMap((described) => Effect.fail(pastChangeNeedsConfirmation(described))));

/** Every write failure a save answers with before the shared mapping. */
const describeSaveFailures = {
  AllocationChangedMeanwhile: describeConflict,
  PastChangeNeedsConfirmation: describePastChange,
};

/**
 * Scheduling read views and allocation writes (openapi.yaml `/scheduling/*`, US-01 to US-06).
 * Writes require `scheduling:edit-allocations`, checked first on this request (AC-12, AC-14); work
 * is saved by start + estimate through the person's queue, and a save that touches days before
 * today answers `ConfirmationRequired` until re-sent with `confirmPast: true`
 * (schedule-effort-allocations D-09, AC-06). The board, the
 * free list, an allocation and its history require `scheduling:view-whole-board` or
 * `scheduling:edit-allocations` (AC-03, AC-12b); my schedule only a login linked to an employee
 * record (AC-18). Each query checks access first and redacts before the presenter sees the result
 * (AC-22, AC-29).
 *
 * Mounted at `/` by the host, so paths here are the public paths.
 */
export const schedulingRoutes = new Hono<HttpEnv>()
  .get('/scheduling/board', validate('query', BoardQuery), (c) =>
    runEffect(
      c,
      getBoard(boardQueryFrom(c.req.valid('query'))).pipe(
        Effect.flatMap(
          withRefs((board) => ({
            teamIds: board.rows.map((row) => row.teamId),
            userIds: board.rows.flatMap(changersOf),
          })),
        ),
        Effect.map(presentBoard),
        mapSchedulingErrors,
      ),
    ),
  )
  .get('/scheduling/free-list', validate('query', FreeListQuery), (c) => {
    const { weeks, minFreeHours } = c.req.valid('query');
    return runEffect(
      c,
      getFreeList({ weeks: queryNumber(weeks), minFreeHours: queryNumber(minFreeHours) }).pipe(
        Effect.flatMap(
          withRefs((list) => ({
            teamIds: [
              ...list.entries.map((entry) => entry.resource.teamId),
              ...list.incompleteRecords.map((r) => r.teamId),
            ],
          })),
        ),
        Effect.map(presentFreeList),
        mapSchedulingErrors,
      ),
    );
  })
  .get('/scheduling/my-schedule', validate('query', MyScheduleQuery), (c) =>
    runEffect(
      c,
      getMySchedule(c.req.valid('query')).pipe(
        Effect.flatMap(
          withRefs((mine) => ({
            teamIds: [mine.teamId],
            userIds: changersOf(mine),
          })),
        ),
        Effect.map(presentMySchedule),
        mapSchedulingErrors,
      ),
    ),
  )
  // The day view (schedule-daily-view S1, ADR-0005): 1 to 4 weeks by day, redacted by the query.
  .get('/scheduling/day-view', validate('query', DayViewQuery), (c) =>
    runEffect(
      c,
      getDayView(boardQueryFrom(c.req.valid('query'))).pipe(
        Effect.flatMap(
          withRefs((view) => ({
            teamIds: view.rows.map((row) => row.teamId),
            userIds: view.rows.flatMap(changersOf),
          })),
        ),
        Effect.map(presentDayView),
        Effect.flatMap(withNow),
        Effect.catchTag('DayWindowOutOfRange', (error) => Effect.fail(dayWindowOutOfRange(error))),
        mapSchedulingErrors,
      ),
    ),
  )
  .get('/scheduling/my-schedule/day-view', validate('query', MyDayViewQuery), (c) =>
    runEffect(
      c,
      getMyDayView(c.req.valid('query')).pipe(
        Effect.flatMap(
          withRefs((mine) => ({
            teamIds: [mine.row.teamId],
            userIds: changersOf(mine.row),
          })),
        ),
        Effect.map(presentMyDayView),
        Effect.flatMap(withNow),
        Effect.catchTag('DayWindowOutOfRange', (error) => Effect.fail(dayWindowOutOfRange(error))),
        mapSchedulingErrors,
      ),
    ),
  )
  // The timeline (schedule-daily-view S3, ADR-0005): one day at its times, redacted by the query.
  .get('/scheduling/timeline', validate('query', TimelineQuery), (c) => {
    const { date, ...filters } = c.req.valid('query');
    return runEffect(
      c,
      getTimeline({ date, ...boardQueryFrom(filters) }).pipe(
        Effect.flatMap(
          withRefs((timeline) => ({
            teamIds: timeline.rows.map((row) => row.teamId),
            userIds: timeline.rows.flatMap(changersOf),
          })),
        ),
        Effect.map(presentTimeline),
        Effect.flatMap(withNow),
        Effect.catchTag('DayWindowOutOfRange', (error) => Effect.fail(dayWindowOutOfRange(error))),
        mapSchedulingErrors,
      ),
    );
  })
  .get('/scheduling/my-schedule/timeline', validate('query', MyTimelineQuery), (c) =>
    runEffect(
      c,
      getMyTimeline(c.req.valid('query')).pipe(
        Effect.flatMap(
          withRefs((mine) => ({ teamIds: [mine.row.teamId], userIds: changersOf(mine.row) })),
        ),
        Effect.map(presentMyTimeline),
        Effect.flatMap(withNow),
        Effect.catchTag('DayWindowOutOfRange', (error) => Effect.fail(dayWindowOutOfRange(error))),
        mapSchedulingErrors,
      ),
    ),
  )
  // The gesture outcome table with the ripple, per view scale (schedule-effort-allocations
  // ADR-0003, T10): fetched once per gesture.
  .get(
    '/scheduling/allocations/:allocationId/gesture-outcomes',
    validate('param', AllocationIdPath),
    validate('query', GestureStepsQuery),
    (c) => {
      const { kind, scale, from, weeks, date } = c.req.valid('query');
      return runEffect(
        c,
        getGestureOutcomes(AllocationId.make(c.req.valid('param').allocationId), {
          kind,
          scale,
          ...(from === undefined ? {} : { from: from as IsoDate }),
          ...(weeks === undefined ? {} : { weeks }),
          ...(date === undefined ? {} : { date: date as IsoDate }),
        }).pipe(
          Effect.flatMap(
            withRefs((table) => ({
              projectIds: table.positions.flatMap((position) => projectsOfWrites(position.shifted)),
            })),
          ),
          Effect.map(presentGestureOutcomes),
          Effect.catchTag('DayWindowOutOfRange', (error) =>
            Effect.fail(dayWindowOutOfRange(error)),
          ),
          mapSchedulingErrors,
        ),
      );
    },
  )
  // The allocation form's computed end before saving (AC-01; open question 13, 2026-12-03).
  .get('/scheduling/layout-preview', validate('query', LayoutPreviewQuery), (c) => {
    const query = c.req.valid('query');
    return runEffect(
      c,
      previewLayout({
        startsOn: query.startsOn as IsoDate,
        startsAtMinute: query.startsAtMinute,
        estimateMinutes: query.estimateMinutes,
        ...(query.byClock === undefined ? {} : { byClock: query.byClock }),
        ...('allocationId' in query
          ? { allocationId: AllocationId.make(query.allocationId) }
          : {
              employeeId: EmployeeId.make(query.employeeId),
              projectId: ProjectId.make(query.projectId),
            }),
      }).pipe(
        Effect.flatMap(withRefs((preview) => ({ projectIds: projectsOfWrites(preview.shifted) }))),
        Effect.map(presentLayoutPreview),
        mapSchedulingErrors,
      ),
    );
  })
  // The parts «Remove» offers to remove together (schedule-effort-allocations D-21, AC-24).
  .get(
    '/scheduling/allocations/:allocationId/split-parts',
    validate('param', AllocationIdPath),
    (c) =>
      runEffect(
        c,
        listSplitParts(AllocationId.make(c.req.valid('param').allocationId)).pipe(
          Effect.map(presentSplitParts),
          mapSchedulingErrors,
        ),
      ),
  )
  .get('/scheduling/allocations/:allocationId', validate('param', AllocationIdPath), (c) =>
    runEffect(
      c,
      getAllocation(AllocationId.make(c.req.valid('param').allocationId)).pipe(
        Effect.flatMap(allocationRefs),
        Effect.map(presentAllocation),
        mapSchedulingErrors,
      ),
    ),
  )
  .post('/scheduling/allocations', validate('json', AllocationTerms), (c) => {
    const body = c.req.valid('json');
    return runEffect(
      c,
      createAllocation({
        employeeId: EmployeeId.make(body.employeeId),
        projectId: ProjectId.make(body.projectId),
        startsOn: body.startsOn as IsoDate,
        startsAtMinute: body.startsAtMinute,
        estimateMinutes: body.estimateMinutes,
        title: body.title ?? null,
        ...(body.byClock === undefined ? {} : { byClock: body.byClock }),
        ...(body.confirmPast === undefined ? {} : { confirmPast: body.confirmPast }),
      }).pipe(
        Effect.flatMap(presentSaved),
        Effect.catchTag('PastChangeNeedsConfirmation', describePastChange),
        mapSchedulingErrors,
      ),
      201,
    );
  })
  .patch(
    '/scheduling/allocations/:allocationId',
    validate('param', AllocationIdPath),
    validate('json', AllocationTermsChange),
    (c) => {
      const { startsOn, endsOn, detachDay, ...rest } = c.req.valid('json');
      return runEffect(
        c,
        changeAllocation(AllocationId.make(c.req.valid('param').allocationId), {
          ...rest,
          ...(startsOn === undefined ? {} : { startsOn: startsOn as IsoDate }),
          ...(endsOn === undefined ? {} : { endsOn: endsOn as IsoDate }),
          ...(detachDay === undefined ? {} : { detachDay: detachDay as IsoDate }),
        }).pipe(
          Effect.flatMap(presentSaved),
          Effect.catchTags(describeSaveFailures),
          mapSchedulingErrors,
        ),
      );
    },
  )
  .delete(
    '/scheduling/allocations/:allocationId',
    validate('param', AllocationIdPath),
    validate('query', AllocationTermsRemovalQuery),
    (c) => {
      const query = c.req.valid('query');
      return runEffect(
        c,
        removeAllocation(
          AllocationId.make(c.req.valid('param').allocationId),
          query.version,
          query.confirmPast,
          removalScopeFrom(query),
        ).pipe(
          Effect.flatMap(
            withRefs((removed) => ({ projectIds: projectsOfWrites(removed.shifted) })),
          ),
          Effect.map(presentRemovalResult),
          Effect.catchTags(describeSaveFailures),
          mapSchedulingErrors,
        ),
      );
    },
  )
  // Leave keeps its body; `confirm` is ignored (work flows around leave, D-11, D-16). Booking days
  // before today is confirmed like a work save (`confirmPast`, ADR-0003 «Drop»).
  .post('/scheduling/leave', validate('json', LeaveBooking), (c) => {
    const body = c.req.valid('json');
    return runEffect(
      c,
      bookLeave({
        employeeId: EmployeeId.make(body.employeeId),
        projectId: ProjectId.make(body.projectId),
        startsOn: body.startsOn as IsoDate,
        endsOn: body.endsOn as IsoDate,
        ...(body.confirmPast === undefined ? {} : { confirmPast: body.confirmPast }),
      }).pipe(
        Effect.flatMap(presentSaved),
        Effect.catchTag('PastChangeNeedsConfirmation', describePastChange),
        mapSchedulingErrors,
      ),
      201,
    );
  })
  .get(
    '/scheduling/allocations/:allocationId/history',
    validate('param', AllocationIdPath),
    validate('query', AllocationHistoryQuery),
    (c) =>
      runEffect(
        c,
        listAllocationHistory(
          AllocationId.make(c.req.valid('param').allocationId),
          c.req.valid('query'),
        ).pipe(
          Effect.flatMap(
            withRefs((page) => ({
              employeeIds: page.items.map((item) => item.employeeId),
              userIds: page.items.map((item) => item.changedBy),
            })),
          ),
          Effect.map(presentAllocationHistoryPage),
          mapSchedulingErrors,
        ),
      ),
  )
  // The one-time import (US-11, flow 13). The upload is multipart: the file is read only after
  // the access and one-time checks, and never stored (ADR-0010).
  .get('/scheduling/import', (c) =>
    runEffect(
      c,
      getImportStatus.pipe(
        Effect.flatMap(
          withRefs((run) => ({ userIds: Option.toArray(run).map((r) => r.importedBy) })),
        ),
        Effect.map(presentImportStatus),
        mapSchedulingErrors,
      ),
    ),
  )
  .post('/scheduling/import', validate('form', ImportUpload), (c) => {
    const { file, confirm } = c.req.valid('form');
    return runEffect(
      c,
      importSpreadsheet({ file, confirm }).pipe(
        Effect.flatMap(withRefs((run) => ({ userIds: [run.importedBy] }))),
        Effect.map(presentImportResult),
        mapSchedulingErrors,
      ),
      201,
    );
  })
  // Logged time, the fact (planner-tracker D-09, stage 5): each answers the allocation's time log.
  .get(
    '/scheduling/allocations/:allocationId/time-entries',
    validate('param', AllocationIdPath),
    (c) =>
      runEffect(
        c,
        listTimeEntries(AllocationId.make(c.req.valid('param').allocationId)).pipe(
          Effect.map(presentTimeLog),
          mapSchedulingErrors,
        ),
      ),
  )
  .post(
    '/scheduling/allocations/:allocationId/time-entries',
    validate('param', AllocationIdPath),
    validate('json', LogTimeBody),
    (c) => {
      const { startsAt, endsAt } = c.req.valid('json');
      return runEffect(
        c,
        logTime(AllocationId.make(c.req.valid('param').allocationId), {
          start: startsAt as Instant,
          end: endsAt as Instant,
        }).pipe(Effect.map(presentTimeLog), mapSchedulingErrors),
        201,
      );
    },
  )
  .post(
    '/scheduling/allocations/:allocationId/time-entries/until-now',
    validate('param', AllocationIdPath),
    validate('json', LogTimeUntilNowBody),
    (c) =>
      runEffect(
        c,
        logTimeUntilNow(
          AllocationId.make(c.req.valid('param').allocationId),
          c.req.valid('json').minutes,
        ).pipe(Effect.map(presentTimeLog), mapSchedulingErrors),
        201,
      ),
  )
  .post(
    '/scheduling/allocations/:allocationId/timer/start',
    validate('param', AllocationIdPath),
    (c) =>
      runEffect(
        c,
        startTimer(AllocationId.make(c.req.valid('param').allocationId)).pipe(
          Effect.map(presentTimeLog),
          mapSchedulingErrors,
        ),
      ),
  )
  .post(
    '/scheduling/allocations/:allocationId/timer/stop',
    validate('param', AllocationIdPath),
    (c) =>
      runEffect(
        c,
        stopTimer(AllocationId.make(c.req.valid('param').allocationId)).pipe(
          Effect.map(presentTimeLog),
          mapSchedulingErrors,
        ),
      ),
  )
  .patch(
    '/scheduling/time-entries/:timeEntryId',
    validate('param', TimeEntryIdPath),
    validate('json', ChangeTimeEntryBody),
    (c) => {
      const { version, startsAt, endsAt } = c.req.valid('json');
      return runEffect(
        c,
        changeTimeEntry(TimeEntryId.make(c.req.valid('param').timeEntryId), {
          version,
          start: startsAt as Instant,
          end: endsAt as Instant | null,
        }).pipe(Effect.map(presentTimeLog), mapSchedulingErrors),
      );
    },
  )
  .delete(
    '/scheduling/time-entries/:timeEntryId',
    validate('param', TimeEntryIdPath),
    validate('query', RemoveTimeEntryQuery),
    (c) =>
      runEffect(
        c,
        removeTimeEntry(
          TimeEntryId.make(c.req.valid('param').timeEntryId),
          c.req.valid('query').version,
        ).pipe(Effect.map(presentTimeLog), mapSchedulingErrors),
      ),
  );

/** Route types for the scheduling client in apps/web (`hc<SchedulingRoutes>`). */
export type SchedulingRoutes = typeof schedulingRoutes;
