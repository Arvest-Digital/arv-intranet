import type { OrgRoutes, ProjectsRoutes, SchedulingRoutes } from '@arv/api';
import { TeamPage } from '@arv/contracts/org';
import { ProjectPage } from '@arv/contracts/projects';
import {
  type AllocationHistoryEntry,
  AllocationHistoryPage,
  AllocationRemovalResult,
  AllocationSaveResult,
  AllocationSplitParts,
  type AllocationTerms,
  type AllocationTermsChange,
  AllocationTermsRemovalQuery,
  BoardByPerson,
  type ChangeTimeEntryBody,
  DayViewByPerson,
  FreeList,
  type GestureScale,
  type GestureStepKind,
  GestureStepTable,
  ImportResult,
  ImportStatus,
  LayoutPreview,
  type LeaveBooking,
  type ListedSplitPart,
  type LogTimeBody,
  MyDayViewByPerson,
  MyScheduleByPerson,
  MyTimelineByPerson,
  TimeLog,
  TimelineByPerson,
} from '@arv/contracts/scheduling';
import { PAGE_LIMIT_MAX } from '@arv/contracts/shared';
import { Schema } from 'effect';
import { hc } from 'hono/client';
import { API_BASE_URL, type ApiResult, bindingFetch, failure } from '../../shared/lib/api.server';
import type { BoardParams, FilterOption, FreeParams } from './board';
import type { TimelineParams } from './timeline';

// The schedule reads answer person rows (schedule-effort-allocations T12). The weeks board (T16),
// the day view (T17), the timeline (T18) and the own schedule (T20) read them as they come; the
// by-project groupings of the board and the day view regroup the same rows (T19).
const decodeBoard = Schema.decodeUnknownSync(BoardByPerson);
const decodeDayView = Schema.decodeUnknownSync(DayViewByPerson);
const decodeTimeline = Schema.decodeUnknownSync(TimelineByPerson);
const decodeFreeList = Schema.decodeUnknownSync(FreeList);
const decodeMySchedule = Schema.decodeUnknownSync(MyScheduleByPerson);
const decodeSaveResult = Schema.decodeUnknownSync(AllocationSaveResult);
const decodeRemoval = Schema.decodeUnknownSync(AllocationRemovalResult);
const decodeSplitParts = Schema.decodeUnknownSync(AllocationSplitParts);
const encodeRemovalQuery = Schema.encodeSync(AllocationTermsRemovalQuery);
const decodeGestureSteps = Schema.decodeUnknownSync(GestureStepTable);
const decodeLayoutPreview = Schema.decodeUnknownSync(LayoutPreview);
const decodeTimeLog = Schema.decodeUnknownSync(TimeLog);

const decodeHistoryPage = Schema.decodeUnknownSync(AllocationHistoryPage);
const decodeImportStatus = Schema.decodeUnknownSync(ImportStatus);
const decodeImportResult = Schema.decodeUnknownSync(ImportResult);
const decodeTeamPage = Schema.decodeUnknownSync(TeamPage);
const decodeProjectPage = Schema.decodeUnknownSync(ProjectPage);

type Page<A> = {
  readonly items: ReadonlyArray<A>;
  readonly hasNext: boolean;
  readonly nextCursor: string | null;
};

/** Follows a cursor list to its end (teams and projects number in the hundreds at most). */
async function everyPage<A>(
  fetchPage: (after: string | undefined) => Promise<ApiResult<Page<A>>>,
): Promise<ApiResult<ReadonlyArray<A>>> {
  const items: A[] = [];
  let after: string | undefined;
  for (;;) {
    const page = await fetchPage(after);
    if (!page.ok) return page;
    items.push(...page.value.items);
    if (!page.value.hasNext || !page.value.nextCursor) return { ok: true, value: items };
    after = page.value.nextCursor;
  }
}

const pageQuery = (after: string | undefined) => ({
  limit: PAGE_LIMIT_MAX,
  ...(after ? { after } : {}),
});

/**
 * Scheduling API calls for the board and my-schedule loaders, plus the team and project lists its filters offer.
 * `sessionToken` is forwarded as `Authorization: Bearer`; responses are decoded with the contracts.
 */
export function schedulingGateway(api: Fetcher, sessionToken: string | null) {
  const fetch = bindingFetch(api, sessionToken);
  const scheduling = hc<SchedulingRoutes>(API_BASE_URL, { fetch });
  const org = hc<OrgRoutes>(API_BASE_URL, { fetch });
  const projects = hc<ProjectsRoutes>(API_BASE_URL, { fetch });

  return {
    /**
     * The board for a week window (AC-01), narrowed by team and / or project (AC-02), already
     * redacted for the viewer (AC-22, AC-29). Without view-whole-board or edit-allocations it
     * answers 403 (AC-03); a window out of range answers 400.
     */
    async getBoard(params: BoardParams): Promise<ApiResult<BoardByPerson>> {
      const res = await scheduling.scheduling.board.$get({
        query: {
          ...(params.from ? { from: params.from } : {}),
          weeks: params.weeks,
          ...(params.team ? { teamId: params.team } : {}),
          ...(params.project ? { projectId: params.project } : {}),
        },
      });
      if (!res.ok) return failure(res, 'Could not load the schedule');
      return { ok: true, value: decodeBoard(await res.json()) };
    },

    /**
     * The board by day (schedule-daily-view AC-01, ADR-0001): 1 to 4 weeks of day columns from the
     * week of `from`, narrowed by team and / or project, redacted for the viewer (AC-05). Another
     * number of weeks or a window past 12 months back or 52 weeks ahead answers 400
     * `scheduling.window_out_of_range` (AC-03); without view-whole-board or edit-allocations 403
     * (AC-04).
     */
    async getDayView(params: BoardParams): Promise<ApiResult<DayViewByPerson>> {
      const res = await scheduling.scheduling['day-view'].$get({
        query: {
          ...(params.from ? { from: params.from } : {}),
          weeks: params.weeks,
          ...(params.team ? { teamId: params.team } : {}),
          ...(params.project ? { projectId: params.project } : {}),
        },
      });
      if (!res.ok) return failure(res, 'Could not load the day view');
      return { ok: true, value: decodeDayView(await res.json()) };
    },

    /**
     * One day on the timeline (schedule-daily-view AC-21, flow 10), one row per resource, narrowed
     * by team and / or project, redacted for the viewer (AC-29). A date past 12 months back or 52
     * weeks ahead answers 400 `scheduling.window_out_of_range` with the day view's explanation;
     * without view-whole-board or edit-allocations 403.
     */
    async getTimeline(
      params: TimelineParams & { readonly date: string },
    ): Promise<ApiResult<TimelineByPerson>> {
      const res = await scheduling.scheduling.timeline.$get({
        query: {
          date: params.date,
          ...(params.team ? { teamId: params.team } : {}),
          ...(params.project ? { projectId: params.project } : {}),
        },
      });
      if (!res.ok) return failure(res, 'Could not load the timeline');
      return { ok: true, value: decodeTimeline(await res.json()) };
    },

    /**
     * «Who's free» from today over the next N weeks, most free first (AC-04), incomplete records
     * apart (AC-06). The raw query goes as typed: a bad value answers 400 with the AC-05 message.
     */
    async getFreeList(free: FreeParams): Promise<ApiResult<FreeList>> {
      const res = await scheduling.scheduling['free-list'].$get({
        query: { weeks: free.weeks, minFreeHours: free.minFreeHours },
      });
      if (!res.ok) return failure(res, 'Could not load who is free');
      return { ok: true, value: decodeFreeList(await res.json()) };
    },

    /**
     * The signed-in user's own schedule for a week window, with their own leave type (AC-17).
     * A login not linked to an employee record answers 404 `scheduling.not_a_resource` (AC-18).
     */
    async getMySchedule(window: {
      readonly from: string | null;
      readonly weeks: number;
    }): Promise<ApiResult<MyScheduleByPerson>> {
      const res = await scheduling.scheduling['my-schedule'].$get({
        query: { ...(window.from ? { from: window.from } : {}), weeks: window.weeks },
      });
      if (!res.ok) return failure(res, 'Could not load your schedule');
      return { ok: true, value: decodeMySchedule(await res.json()) };
    },

    /**
     * Creates a work allocation by start + estimate (schedule-effort-allocations AC-01): the
     * answer names every allocation the person's queue moved. A create touching days before today
     * answers 409 `past_change_needs_confirmation` until re-sent with `confirmPast: true` (AC-06);
     * broken rules 400 with `details.rules`; a closed project 409; no edit-allocations 403.
     */
    async createAllocation(body: AllocationTerms): Promise<ApiResult<AllocationSaveResult>> {
      const res = await scheduling.scheduling.allocations.$post({ json: body });
      if (!res.ok) return failure(res, 'Could not save the allocation');
      return { ok: true, value: decodeSaveResult(await res.json()) };
    },

    /**
     * Changes an allocation at the version it was opened at: work by start, estimate and title,
     * leave by its days; a stale version answers 409 `version_conflict` with the current values
     * (AC-17), a past change 409 `past_change_needs_confirmation` (AC-06).
     */
    async changeAllocation(
      allocationId: string,
      body: AllocationTermsChange,
    ): Promise<ApiResult<AllocationSaveResult>> {
      const res = await scheduling.scheduling.allocations[':allocationId'].$patch({
        param: { allocationId },
        json: body,
      });
      if (!res.ok) return failure(res, 'Could not save the allocation');
      return { ok: true, value: decodeSaveResult(await res.json()) };
    },

    /**
     * Every position one move or right-edge drag of an allocation can reach in the view's window
     * at the view's step, with the neighbours it shifts and what letting go there would do
     * (schedule-effort-allocations ADR-0003), fetched once at gesture start. Without
     * edit-allocations 403; a window outside the scale's limits 400.
     */
    async getGestureOutcomes(
      allocationId: string,
      query: {
        readonly kind: GestureStepKind;
        readonly scale: GestureScale;
        readonly from: string;
        readonly weeks: number;
        /** The views with hours: the grabbed day, whose run the table is of (planner-tracker D-11). */
        readonly date?: string;
      },
    ): Promise<ApiResult<GestureStepTable>> {
      const { date, ...rest } = query;
      const res = await scheduling.scheduling.allocations[':allocationId']['gesture-outcomes'].$get(
        { param: { allocationId }, query: { ...rest, ...(date === undefined ? {} : { date }) } },
      );
      if (!res.ok) return failure(res, 'Could not work out where the allocation can go');
      return { ok: true, value: decodeGestureSteps(await res.json()) };
    },

    /**
     * What saving the allocation form would do, before saving (schedule-effort-allocations AC-01):
     * the computed end and what would move — for a new allocation of a person on a project, or a
     * change of one (`allocationId`). Broken rules answer 400 as the save does.
     */
    async getLayoutPreview(
      query: {
        readonly startsOn: string;
        readonly startsAtMinute: number;
        readonly estimateMinutes: number;
        readonly byClock?: boolean;
      } & (
        | { readonly employeeId: string; readonly projectId: string }
        | { readonly allocationId: string }
      ),
    ): Promise<ApiResult<LayoutPreview>> {
      const { byClock, ...terms } = query;
      const res = await scheduling.scheduling['layout-preview'].$get({
        query: {
          ...terms,
          startsAtMinute: String(query.startsAtMinute),
          estimateMinutes: String(query.estimateMinutes),
          // The client writes it into the query as «true» / «false».
          ...(byClock === undefined ? {} : { byClock }),
        },
      });
      if (!res.ok) return failure(res, 'Could not work out where the allocation would end');
      return { ok: true, value: decodeLayoutPreview(await res.json()) };
    },

    // ─── Logged time (planner-tracker D-09) ───────────────────────────────────────────────────

    /** The allocation's logged time: its entries, closed minutes and running timer. */
    async getTimeLog(allocationId: string): Promise<ApiResult<TimeLog>> {
      const res = await scheduling.scheduling.allocations[':allocationId']['time-entries'].$get({
        param: { allocationId },
      });
      if (!res.ok) return failure(res, 'Could not read the logged time');
      return { ok: true, value: decodeTimeLog(await res.json()) };
    },

    /** Logs a span of clock time on the allocation. */
    async logTime(allocationId: string, body: LogTimeBody): Promise<ApiResult<TimeLog>> {
      const res = await scheduling.scheduling.allocations[':allocationId']['time-entries'].$post({
        param: { allocationId },
        json: body,
      });
      if (!res.ok) return failure(res, 'Could not log the time');
      return { ok: true, value: decodeTimeLog(await res.json()) };
    },

    /** «+30m / +1h» once time is logged: `minutes` ending now (D-08, D-09). */
    async logTimeUntilNow(allocationId: string, minutes: number): Promise<ApiResult<TimeLog>> {
      const res = await scheduling.scheduling.allocations[':allocationId']['time-entries'][
        'until-now'
      ].$post({ param: { allocationId }, json: { minutes } });
      if (!res.ok) return failure(res, 'Could not log the time');
      return { ok: true, value: decodeTimeLog(await res.json()) };
    },

    /** Starts a timer on the allocation at now; the person's running one stops there. */
    async startTimer(allocationId: string): Promise<ApiResult<TimeLog>> {
      const res = await scheduling.scheduling.allocations[':allocationId'].timer.start.$post({
        param: { allocationId },
      });
      if (!res.ok) return failure(res, 'Could not start the timer');
      return { ok: true, value: decodeTimeLog(await res.json()) };
    },

    /** Stops the timer running on the allocation at now. */
    async stopTimer(allocationId: string): Promise<ApiResult<TimeLog>> {
      const res = await scheduling.scheduling.allocations[':allocationId'].timer.stop.$post({
        param: { allocationId },
      });
      if (!res.ok) return failure(res, 'Could not stop the timer');
      return { ok: true, value: decodeTimeLog(await res.json()) };
    },

    /** Changes a logged span at the version shown. */
    async changeTimeEntry(
      timeEntryId: string,
      body: ChangeTimeEntryBody,
    ): Promise<ApiResult<TimeLog>> {
      const res = await scheduling.scheduling['time-entries'][':timeEntryId'].$patch({
        param: { timeEntryId },
        json: body,
      });
      if (!res.ok) return failure(res, 'Could not change the logged time');
      return { ok: true, value: decodeTimeLog(await res.json()) };
    },

    /** Removes a logged span at the version shown. */
    async removeTimeEntry(timeEntryId: string, version: number): Promise<ApiResult<TimeLog>> {
      const res = await scheduling.scheduling['time-entries'][':timeEntryId'].$delete({
        param: { timeEntryId },
        query: { version: String(version) },
      });
      if (!res.ok) return failure(res, 'Could not remove the logged time');
      return { ok: true, value: decodeTimeLog(await res.json()) };
    },

    /**
     * The parts of the split an allocation belongs to, itself included, in time order
     * (schedule-effort-allocations D-21, AC-24): what the Remove dialog's «All N parts» lists.
     */
    async listSplitParts(allocationId: string): Promise<ApiResult<AllocationSplitParts>> {
      const res = await scheduling.scheduling.allocations[':allocationId']['split-parts'].$get({
        param: { allocationId },
      });
      if (!res.ok) return failure(res, 'Could not read the parts of the allocation');
      return { ok: true, value: decodeSplitParts(await res.json()) };
    },

    /**
     * Removes an allocation whole; the chain behind it is pulled back (AC-05, AC-06). With the
     * listed `parts` (scope `split`), every part of its split goes in the same save (D-21, AC-24),
     * refused as a conflict when they are no longer the parts at those versions (ruling
     * 2026-12-09).
     */
    async removeAllocation(
      allocationId: string,
      version: number,
      confirmPast = false,
      parts?: ReadonlyArray<ListedSplitPart>,
    ): Promise<ApiResult<AllocationRemovalResult>> {
      // Encoded by the contract: the route's typed input is the decoded query, but `parts` travels
      // as its string form (`{allocationId}:{version},…`).
      const query = encodeRemovalQuery({
        version,
        ...(confirmPast ? { confirmPast: true } : {}),
        ...(parts ? { scope: 'split', parts } : {}),
      });
      const res = await scheduling.scheduling.allocations[':allocationId'].$delete({
        param: { allocationId },
        query: query as never,
      });
      if (!res.ok) return failure(res, 'Could not remove the allocation');
      return { ok: true, value: decodeRemoval(await res.json()) };
    },

    /**
     * Books whole working days of leave on an open leave-type project (AC-15); work flows around
     * it (schedule-effort-allocations D-11). Days before today answer 409 `ConfirmationRequired`
     * until re-sent with `confirmPast: true`; a work project answers 400 `not_a_leave_project`.
     */
    async bookLeave(body: LeaveBooking): Promise<ApiResult<AllocationSaveResult>> {
      const res = await scheduling.scheduling.leave.$post({ json: body });
      if (!res.ok) return failure(res, 'Could not book the leave');
      return { ok: true, value: decodeSaveResult(await res.json()) };
    },

    /**
     * An allocation's changes over the last 12 months, oldest first, every page (AC-16); leave
     * the viewer may not see the type of comes as «away» with no project (AC-29).
     */
    listAllocationHistory(
      allocationId: string,
    ): Promise<ApiResult<ReadonlyArray<AllocationHistoryEntry>>> {
      return everyPage(async (after) => {
        const res = await scheduling.scheduling.allocations[':allocationId'].history.$get({
          param: { allocationId },
          query: pageQuery(after),
        });
        if (!res.ok) return failure(res, 'Could not load the history');
        return { ok: true, value: decodeHistoryPage(await res.json()) };
      });
    },

    /**
     * Whether the one-time import has run, and its run when it has (AC-32). Without all three
     * import permissions it answers 403 naming each one missing (AC-33).
     */
    async getImportStatus(): Promise<ApiResult<ImportStatus>> {
      const res = await scheduling.scheduling.import.$get();
      if (!res.ok) return failure(res, 'Could not load the import');
      return { ok: true, value: decodeImportStatus(await res.json()) };
    },

    /**
     * Uploads the planning spreadsheet (US-11). Without `confirm` nothing is saved: a clean file
     * answers 409 `import_confirmation_required` with the preview (AC-30), problem rows 400
     * `import_problem_rows` (AC-31), a finished import 409 `import_already_completed` (AC-32).
     * With `confirm` the same file is imported in one step.
     */
    async importSpreadsheet(file: File, confirm: boolean): Promise<ApiResult<ImportResult>> {
      const res = await scheduling.scheduling.import.$post({
        form: { file, confirm: confirm ? 'true' : 'false' },
      });
      if (!res.ok) return failure(res, 'Could not import the spreadsheet');
      return { ok: true, value: decodeImportResult(await res.json()) };
    },

    /** Every team, for the team filter (AC-02). */
    listTeams(): Promise<ApiResult<ReadonlyArray<FilterOption>>> {
      return everyPage(async (after) => {
        const res = await org.org.teams.$get({ query: pageQuery(after) });
        if (!res.ok) return failure(res, 'Could not load the teams');
        const page = decodeTeamPage(await res.json());
        return {
          ok: true,
          value: { ...page, items: page.items.map(({ id, name }) => ({ id, name })) },
        };
      });
    },

    /**
     * Every project, for the project filter (AC-02). The api leaves leave projects out for viewers
     * without see-leave-reasons (AC-29). Each comes with its close date and its members' ids, so
     * the board by project lists the projects open in the window with their members
     * (own-schedule-editing T12, AC-15).
     */
    listProjects(): Promise<ApiResult<ReadonlyArray<FilterOption>>> {
      return everyPage(async (after) => {
        const res = await projects.projects.$get({ query: pageQuery(after) });
        if (!res.ok) return failure(res, 'Could not load the projects');
        const page = decodeProjectPage(await res.json());
        return {
          ok: true,
          value: {
            ...page,
            items: page.items.map(({ id, name, type, status, closeDate, memberIds }) => ({
              id,
              name,
              type,
              status,
              closeDate,
              memberIds,
            })),
          },
        };
      });
    },
  };
}

const decodeMyDayView = Schema.decodeUnknownSync(MyDayViewByPerson);

/**
 * The signed-in user's own schedule by day for 1 to 4 weeks (schedule-daily-view AC-12, flow 8):
 * their days, overbooked days and own leave type, read only. A login not linked to an employee
 * record answers 404 `scheduling.not_a_resource` (AC-04); a window outside 1–4 weeks or the board's
 * limits answers 400 `scheduling.window_out_of_range`.
 */
export async function getMyDayView(
  api: Fetcher,
  sessionToken: string | null,
  window: { readonly from: string | null; readonly weeks: number },
): Promise<ApiResult<MyDayViewByPerson>> {
  const scheduling = hc<SchedulingRoutes>(API_BASE_URL, {
    fetch: bindingFetch(api, sessionToken),
  });
  const res = await scheduling.scheduling['my-schedule']['day-view'].$get({
    query: { ...(window.from ? { from: window.from } : {}), weeks: window.weeks },
  });
  if (!res.ok) return failure(res, 'Could not load your schedule');
  return { ok: true, value: decodeMyDayView(await res.json()) };
}

const decodeMyTimeline = Schema.decodeUnknownSync(MyTimelineByPerson);

/**
 * The signed-in user's own day on the timeline (schedule-daily-view AC-30, flow 10 own branch):
 * their working hours, blocks at their times, overlaps and overbooking, own leave type kept, read
 * only. A login not linked to an employee record answers 404 `scheduling.not_a_resource`; a date
 * past 12 months back or 52 weeks ahead answers 400 `scheduling.window_out_of_range`.
 */
export async function getMyTimeline(
  api: Fetcher,
  sessionToken: string | null,
  date: string,
): Promise<ApiResult<MyTimelineByPerson>> {
  const scheduling = hc<SchedulingRoutes>(API_BASE_URL, {
    fetch: bindingFetch(api, sessionToken),
  });
  const res = await scheduling.scheduling['my-schedule'].timeline.$get({ query: { date } });
  if (!res.ok) return failure(res, 'Could not load your timeline');
  return { ok: true, value: decodeMyTimeline(await res.json()) };
}
