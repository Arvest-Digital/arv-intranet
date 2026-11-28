import {
  AllocationChange,
  AllocationCreate,
  AllocationHistoryQuery,
  AllocationIdPath,
  AllocationRemovalQuery,
  BoardQuery,
  DayViewQuery,
  FreeListQuery,
  GestureOutcomesQuery,
  ImportUpload,
  LeaveBooking,
  MyDayViewQuery,
  MyScheduleQuery,
  MyTimelineQuery,
  TimelineQuery,
} from '@arv/contracts/scheduling';
import { EmployeeId, ProjectId } from '@arv/kernel';
import { type HttpEnv, runEffect, validate } from '@arv/platform/http';
import { Effect, Option } from 'effect';
import { Hono } from 'hono';
import { changeAllocation, createAllocation, removeAllocation } from '../application/allocations';
import { boardQueryFrom, getBoard } from '../application/board';
import { getDayView } from '../application/day-view';
import type { AllocationChangedMeanwhile } from '../application/errors';
import { getFreeList } from '../application/free-list';
import { getGestureOutcomes } from '../application/gesture-outcomes';
import { type AllocationView, getAllocation, viewAllocation } from '../application/get-allocation';
import { listAllocationHistory } from '../application/history';
import { getImportStatus, importSpreadsheet } from '../application/import-commit';
import { bookLeave } from '../application/leave';
import { getMyDayView, getMySchedule, getMyTimeline } from '../application/my-schedule';
import type { StoredAllocation } from '../application/ports';
import { withRefs } from '../application/refs';
import { getTimeline } from '../application/timeline';
import { AllocationId, type IsoDate } from '../domain/allocation';
import type { OverbookingConfirmationRequired } from '../domain/errors';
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
  overbookingConfirmationRequired,
  presentAllocation,
  presentAllocationHistoryPage,
  presentAllocationRemoval,
  presentBoard,
  presentFreeList,
  presentGestureOutcomes,
  presentImportResult,
  presentImportStatus,
  presentMySchedule,
} from './presenter';

/** A query-string number as AC-05 reads it: blank or not a number is `NaN`, which fails the range. */
const queryNumber = (raw: string) => (raw.trim() === '' ? Number.NaN : Number(raw));

/** The names an allocation answer shows beside its ids. */
const allocationRefs = withRefs((allocation: AllocationView) => ({
  employeeIds: [allocation.employeeId],
  userIds: [allocation.lastChangedBy],
}));

/** A saved allocation as the writer may see it (leave type redacted, AC-29), as `Allocation`. */
const presentSaved = (saved: StoredAllocation) =>
  viewAllocation(saved).pipe(Effect.flatMap(allocationRefs), Effect.map(presentAllocation));

/** AC-07b: the current values and who changed them, redacted for the writer; nothing was saved. */
const describeConflict = (error: AllocationChangedMeanwhile) =>
  viewAllocation(error.current).pipe(
    Effect.flatMap(allocationRefs),
    Effect.flatMap((current) => Effect.fail(allocationVersionConflict(current))),
  );

/**
 * AC-10, AC-15, schedule-daily-view AC-25: the overbooked days and weeks, the work on leave days and
 * the time overlaps, with their projects named.
 */
const describeOverbooking = (error: OverbookingConfirmationRequired) =>
  withRefs((impact: OverbookingConfirmationRequired) => ({
    projectIds: [
      ...impact.workOnLeaveDays.map((c) => ProjectId.make(c.projectId)),
      ...impact.timeOverlaps.flatMap((o) => o.allocations.map((a) => ProjectId.make(a.projectId))),
    ],
  }))(error).pipe(Effect.flatMap((impact) => Effect.fail(overbookingConfirmationRequired(impact))));

/**
 * Scheduling read views and allocation writes (openapi.yaml `/scheduling/*`, US-01 to US-06).
 * Writes require `scheduling:edit-allocations`, checked first on this request (AC-12, AC-14); a
 * save that overbooks answers `ConfirmationRequired` until re-sent with `confirm: true` (ADR-0010). The board, the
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
        Effect.catchTag('DayWindowOutOfRange', (error) => Effect.fail(dayWindowOutOfRange(error))),
        mapSchedulingErrors,
      ),
    ),
  )
  // The gesture outcome table (schedule-daily-view S2, ADR-0004): fetched once per gesture.
  .get(
    '/scheduling/allocations/:allocationId/gesture-outcomes',
    validate('param', AllocationIdPath),
    validate('query', GestureOutcomesQuery),
    (c) => {
      const { kind, from, weeks } = c.req.valid('query');
      return runEffect(
        c,
        getGestureOutcomes(AllocationId.make(c.req.valid('param').allocationId), {
          kind,
          ...(from === undefined ? {} : { from: from as IsoDate }),
          ...(weeks === undefined ? {} : { weeks }),
        }).pipe(
          Effect.flatMap(
            withRefs((table) => ({
              projectIds: table.positions.flatMap((position) =>
                position.impact === null
                  ? []
                  : [
                      ...position.impact.workOnLeaveDays.map((c) => ProjectId.make(c.projectId)),
                      ...position.impact.timeOverlaps.flatMap((o) =>
                        o.allocations.map((a) => ProjectId.make(a.projectId)),
                      ),
                    ],
              ),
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
  .post('/scheduling/allocations', validate('json', AllocationCreate), (c) => {
    const body = c.req.valid('json');
    return runEffect(
      c,
      createAllocation({
        ...body,
        employeeId: EmployeeId.make(body.employeeId),
        projectId: ProjectId.make(body.projectId),
        startsOn: body.startsOn as IsoDate,
        endsOn: body.endsOn as IsoDate,
      }).pipe(
        Effect.flatMap(presentSaved),
        Effect.catchTag('OverbookingConfirmationRequired', describeOverbooking),
        mapSchedulingErrors,
      ),
      201,
    );
  })
  .patch(
    '/scheduling/allocations/:allocationId',
    validate('param', AllocationIdPath),
    validate('json', AllocationChange),
    (c) => {
      const { startsOn, endsOn, startsAtMinute, endsAtMinute, version, confirm } =
        c.req.valid('json');
      return runEffect(
        c,
        changeAllocation(AllocationId.make(c.req.valid('param').allocationId), {
          version,
          ...(confirm === undefined ? {} : { confirm }),
          ...(startsOn === undefined ? {} : { startsOn: startsOn as IsoDate }),
          ...(endsOn === undefined ? {} : { endsOn: endsOn as IsoDate }),
          // The contract sends the two minutes together or not at all.
          ...(startsAtMinute === undefined || endsAtMinute === undefined
            ? {}
            : { time: { startsAtMinute, endsAtMinute } }),
        }).pipe(
          Effect.flatMap(presentSaved),
          Effect.catchTags({
            AllocationChangedMeanwhile: describeConflict,
            OverbookingConfirmationRequired: describeOverbooking,
          }),
          mapSchedulingErrors,
        ),
      );
    },
  )
  .delete(
    '/scheduling/allocations/:allocationId',
    validate('param', AllocationIdPath),
    validate('query', AllocationRemovalQuery),
    (c) =>
      runEffect(
        c,
        removeAllocation(
          AllocationId.make(c.req.valid('param').allocationId),
          c.req.valid('query').version,
        ).pipe(
          Effect.map(presentAllocationRemoval),
          Effect.catchTag('AllocationChangedMeanwhile', describeConflict),
          mapSchedulingErrors,
        ),
      ),
  )
  .post('/scheduling/leave', validate('json', LeaveBooking), (c) => {
    const body = c.req.valid('json');
    return runEffect(
      c,
      bookLeave({
        ...body,
        employeeId: EmployeeId.make(body.employeeId),
        projectId: ProjectId.make(body.projectId),
        startsOn: body.startsOn as IsoDate,
        endsOn: body.endsOn as IsoDate,
      }).pipe(
        Effect.flatMap(presentSaved),
        Effect.catchTag('OverbookingConfirmationRequired', describeOverbooking),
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
  });

/** Route types for the scheduling client in apps/web (`hc<SchedulingRoutes>`). */
export type SchedulingRoutes = typeof schedulingRoutes;
