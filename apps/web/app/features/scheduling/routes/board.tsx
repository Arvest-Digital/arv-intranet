import {
  type BoardPersonRow,
  type DayViewPersonRow,
  type FreeList,
  SchedulingErrorCodes,
} from '@arv/contracts/scheduling';
import {
  CircleCheckIcon,
  HistoryIcon,
  PlaneIcon,
  PlusIcon,
  TriangleAlertIcon,
  XIcon,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { data, useNavigate, useRouteLoaderData, useSearchParams } from 'react-router';
import type { ApiResult } from '~/shared/lib/api.server';
import { refusalResponse } from '~/shared/lib/refusal.server';
import { getSessionToken } from '~/shared/lib/session.server';
import { PATHS } from '~/shared/paths';
import { Alert } from '~/shared/ui/alert';
import { Button } from '~/shared/ui/button';
import type { loader as rootLoader } from '../../../root';
import {
  type BoardParams,
  boardHref,
  DAY_WEEKS,
  EDIT_ALLOCATIONS,
  isIsoDate,
  isoWeek,
  MANAGE_EMPLOYEE_RECORDS,
  MAX_WEEKS,
  mondayOf,
  parseBoardParams,
  SEE_LEAVE_REASONS,
} from '../board';
import {
  AllocationDialog,
  type AllocationDialogState,
  type Resource,
} from '../components/allocation-dialog';
import { type AllocationEditing, AllocationEditingContext } from '../components/allocation-popover';
import { ProjectGrid } from '../components/board-by-project';
import { PeopleGrid } from '../components/board-grid';
import { BoardLegend } from '../components/board-legend';
import {
  BoardForbidden,
  DayWindowOutOfRange,
  EmptyWindow,
  NoResults,
  NoScheduleToShow,
  WindowOutOfRange,
} from '../components/board-states';
import { BoardToolbar } from '../components/board-toolbar';
import { PeopleDayGrid, ProjectDayGrid } from '../components/day-grid';
import { FreeListDrawer } from '../components/free-list-drawer';
import { HistoryPanel, type HistoryTarget } from '../components/history-panel';
import { LeaveDialog, type LeaveDialogState } from '../components/leave-dialog';
import { NowProvider } from '../components/now';
import { dayName } from '../day-view';
import type { FreeListResult } from '../free-list';
import type { Notice } from '../gesture';
import { schedulingGateway } from '../scheduling.server';
import { timelineHref } from '../timeline';
import type { Route } from './+types/board';

export const meta: Route.MetaFunction = () => [{ title: 'Schedule · ARV Intranet' }];

type Gateway = ReturnType<typeof schedulingGateway>;

/**
 * The board for the window and filters in the URL (ADR-0002): `from`, `weeks`, `team`, `project`
 * and `view`. One `getBoard` call per window; by-project regroups the same response (AC-02b).
 * Without a board permission the page offers the viewer's own schedule (AC-03). With `free` set
 * the loader also asks who is free (`freeWeeks`, `minFreeHours`) for the drawer (AC-04, AC-05);
 * the board's window and filters do not apply to that list. All of this is the weekly view,
 * `zoom=week`; without it the board opens by day (schedule-daily-view ADR-0001, AC-02 as amended), see
 * `dayLoader`.
 */
export async function loader({ request, context }: Route.LoaderArgs) {
  const params = parseBoardParams(new URL(request.url).searchParams);
  const gateway = schedulingGateway(context.cloudflare.env.API, await getSessionToken(request));
  const today = new Date().toISOString().slice(0, 10);
  if (params.zoom === 'day') return dayLoader(gateway, params, today, request);

  const board = await gateway.getBoard(params);
  if (!board.ok) {
    if (board.status === 403) {
      return data({ kind: 'forbidden' as const }, { status: 403 });
    }
    const refused = await refusalResponse(board, request);
    if (refused) throw refused;
    if (board.code === SchedulingErrorCodes.windowOutOfRange) {
      return data({ kind: 'out-of-range' as const, message: board.message }, { status: 400 });
    }
    throw data('Could not load the schedule', { status: 502 });
  }

  // The filters' choices; without them the board still shows, with no choices to offer.
  const [teams, projects, free] = await Promise.all([
    gateway.listTeams(),
    gateway.listProjects(),
    params.free ? gateway.getFreeList(params.free) : null,
  ]);
  return {
    kind: 'board' as const,
    params,
    today,
    board: board.value,
    teams: teams.ok ? teams.value : [],
    projects: projects.ok ? projects.value : [],
    free: free === null ? null : await freeListResult(free, request),
  };
}

/**
 * The day view (schedule-daily-view AC-01, flow 4): one `getDayView` call for 1 to 4 weeks from
 * the first week in the URL, with the same team and project filters; grouping by project regroups
 * the same response (AC-01b). A link the api refuses shows the allowed range instead of a view
 * (AC-03). A viewer without board permissions is offered their own day view, or told they have no
 * schedule when they are not a resource (AC-04).
 */
async function dayLoader(gateway: Gateway, params: BoardParams, today: string, request: Request) {
  const view = await gateway.getDayView(params);
  if (!view.ok) {
    if (view.status === 403) {
      return data(await ownDayView(gateway, params, request), { status: 403 });
    }
    const refused = await refusalResponse(view, request);
    if (refused) throw refused;
    if (view.code === SchedulingErrorCodes.windowOutOfRange) {
      return data(
        { kind: 'day-out-of-range' as const, params, message: view.message },
        { status: 400 },
      );
    }
    throw data('Could not load the day view', { status: 502 });
  }

  const [teams, projects, free] = await Promise.all([
    gateway.listTeams(),
    gateway.listProjects(),
    params.free ? gateway.getFreeList(params.free) : null,
  ]);
  return {
    kind: 'day' as const,
    params,
    today,
    view: view.value,
    teams: teams.ok ? teams.value : [],
    projects: projects.ok ? projects.value : [],
    free: free === null ? null : await freeListResult(free, request),
  };
}

/**
 * What a viewer refused the day view gets (schedule-daily-view AC-04): their own day view for the
 * same window when they are a resource, otherwise that they have no schedule to show. Whether they
 * are a resource is the answer for their own schedule's smallest window. The board's default
 * window stays out of the link, so My Schedule's own default applies (AC-12: one week, as here).
 */
async function ownDayView(gateway: Gateway, params: BoardParams, request: Request) {
  const mine = await gateway.getMySchedule({ from: null, weeks: 1 });
  if (!mine.ok) {
    if (mine.code === SchedulingErrorCodes.notAResource) return { kind: 'not-a-resource' as const };
    const refused = await refusalResponse(mine, request);
    if (refused) throw refused;
  }
  const search = new URLSearchParams({ zoom: 'day' });
  if (params.from) search.set('from', params.from);
  if (params.weeks !== DAY_WEEKS) search.set('weeks', String(params.weeks));
  return { kind: 'day-forbidden' as const, own: `${PATHS.mySchedule}?${search}` };
}

/** The drawer's content: the list, AC-05's message for a bad query, or a failure in its place. */
async function freeListResult(
  free: ApiResult<FreeList>,
  request: Request,
): Promise<FreeListResult> {
  if (free.ok) return { kind: 'list', list: free.value };
  const refused = await refusalResponse(free, request);
  if (refused) throw refused;
  if (free.status === 400) {
    const issues = free.details?.issues;
    return {
      kind: 'invalid',
      message: free.message,
      fields: Array.isArray(issues)
        ? issues.flatMap((issue: { path?: unknown }) =>
            typeof issue?.path === 'string' ? [issue.path] : [],
          )
        : [],
    };
  }
  return { kind: 'error', message: free.message };
}

export default function BoardRoute({ loaderData }: Route.ComponentProps) {
  if (loaderData.kind === 'forbidden') return <BoardForbidden />;
  if (loaderData.kind === 'day-forbidden') {
    return <BoardForbidden own={loaderData.own} ownLabel="Open my day view" />;
  }
  if (loaderData.kind === 'not-a-resource') return <NoScheduleToShow />;
  if (loaderData.kind === 'out-of-range') {
    return (
      <main className="flex flex-col gap-6">
        <h1 className="text-2xl font-semibold">Schedule</h1>
        <WindowOutOfRange message={loaderData.message} />
      </main>
    );
  }
  if (loaderData.kind === 'day-out-of-range') {
    const { params } = loaderData;
    return (
      <main className="flex flex-col gap-6">
        <h1 className="text-2xl font-semibold">Schedule</h1>
        <DayWindowOutOfRange
          message={loaderData.message}
          today={boardHref(params, { from: null, weeks: DAY_WEEKS, free: null })}
          weeks={boardHref(params, { zoom: 'week', from: null, weeks: MAX_WEEKS, free: null })}
        />
      </main>
    );
  }

  return <BoardScreen data={loaderData} />;
}

/**
 * The «Allocate» link of «Who's free» (`allocate`, `allocateFrom`, `allocateTo`) opens «New
 * allocation» for that person over that period.
 */
function allocateFromUrl(search: URLSearchParams): AllocationDialogState | null {
  const employeeId = search.get('allocate');
  if (!employeeId) return null;
  const from = search.get('allocateFrom') ?? '';
  const to = search.get('allocateTo') ?? '';
  return {
    mode: 'create',
    employeeId,
    startsOn: isIsoDate(from) ? from : null,
    endsOn: isIsoDate(to) ? to : null,
  };
}

/** The «in the past» banner above the grid; for editors, that changes there ask to confirm (D-09). */
function PastNote({ children }: { children: React.ReactNode }) {
  return (
    <div
      role="status"
      className="flex items-center gap-2 border-b border-border bg-muted/50 px-4 py-2 text-[13px]"
    >
      <HistoryIcon aria-hidden="true" className="size-4" />
      {children}
    </div>
  );
}

/** The weekly board, or the day view of the same window (schedule-daily-view ADR-0001). */
function BoardScreen({
  data: loaderData,
}: {
  data: Extract<Route.ComponentProps['loaderData'], { kind: 'board' | 'day' }>;
}) {
  const me = useRouteLoaderData<typeof rootLoader>('root')?.me;
  const navigate = useNavigate();
  const [search] = useSearchParams();
  const [dialog, setDialog] = useState<AllocationDialogState | null>(null);
  const [leave, setLeave] = useState<LeaveDialogState | null>(null);
  const [history, setHistory] = useState<HistoryTarget | null>(null);
  const [done, setDone] = useState<string | null>(null);
  /** Why a gesture put the allocation back (schedule-daily-view AC-14, AC-16–AC-18). */
  const [refused, setRefused] = useState<string | null>(null);
  const { params, today, teams, projects, free } = loaderData;
  const shown = loaderData.kind === 'day' ? loaderData.view : loaderData.board;
  const rows: ReadonlyArray<BoardPersonRow | DayViewPersonRow> = shown.rows;
  const permissions = me?.permissions ?? [];
  const canEdit = permissions.includes(EDIT_ALLOCATIONS);
  const canSeeLeaveReasons = permissions.includes(SEE_LEAVE_REASONS);
  // D-09: editors may change the past; the save asks to confirm what moves (AC-06).
  const pastChanges = canEdit ? ' Changes there ask you to confirm what moves.' : '';
  // AC-22: the needing-attention mark only for those who may see it.
  const showAttention =
    permissions.includes(EDIT_ALLOCATIONS) || permissions.includes(MANAGE_EMPLOYEE_RECORDS);
  const currentMonday = mondayOf(today);
  const firstWeek = shown.weeks[0] ?? currentMonday;
  const filtered = params.team !== null || params.project !== null;
  const empty = rows.length === 0;
  const noResults = (
    <NoResults
      clearHref={boardHref(params, { team: null, project: null })}
      what={params.view === 'project' ? 'projects' : 'people'}
    />
  );
  // By project lists every open project's members on the board's rows (own-schedule-editing T12,
  // AC-15). No group at all: the filters' message, or nothing above the «No allocations» line.
  const membership = { projects, project: params.project };
  const noGroup = filtered ? noResults : null;
  // A day header opens that day's timeline with the same filters and grouping (schedule-daily-view
  // AC-21; owner, 2026-12-19).
  const timelineOf = (date: string) =>
    timelineHref({ date, team: params.team, project: params.project, view: params.view });

  const fromUrl = canEdit ? allocateFromUrl(search) : null;
  const openDialog = dialog ?? fromUrl;
  const closeDialog = () => {
    setDialog(null);
    if (fromUrl) navigate(boardHref(params), { replace: true, preventScrollReset: true });
  };
  const editing = useMemo<AllocationEditing>(
    () => ({
      canEdit,
      today,
      open: (state) => {
        setDone(null);
        setRefused(null);
        setDialog(state);
      },
      // Dragging bars (schedule-effort-allocations ADR-0003) on the weeks board and the day view, by
      // people (T16, T17) or by project (T19); how a gesture ended shows above the grid.
      gestures: {
        report: (notice: Notice) => {
          setDone(notice.tone === 'done' ? notice.text : null);
          setRefused(notice.tone === 'refused' ? notice.text : null);
        },
      },
      openHistory: setHistory,
      // Days selected on the day view (schedule-daily-view AC-09): the row's project is kept when
      // the form offers it — an open work project for an allocation, an open leave type for leave.
      startFromDays: (kind, { employeeId, projectId, from, to, ...terms }) => {
        setDone(null);
        const project = projects.find((p) => p.id === projectId && p.status !== 'closed');
        const leaveType = project?.type === 'leave';
        if (kind === 'leave') {
          setLeave({
            employeeId,
            startsOn: from,
            endsOn: to,
            projectId: leaveType ? (project?.id ?? null) : null,
            fromSelection: true,
          });
        } else {
          setDialog({
            mode: 'create',
            employeeId,
            startsOn: from,
            endsOn: to,
            // The first day's working-day start and the days' working hours (T17, AC-13).
            startsAtMinute: terms.startsAtMinute ?? null,
            estimateMinutes: terms.estimateMinutes ?? null,
            projectId: project && !leaveType ? project.id : null,
            fromSelection: true,
          });
        }
      },
    }),
    [canEdit, today, projects],
  );
  const resources = useMemo<ReadonlyArray<Resource>>(
    () =>
      rows
        .map((r) => ({
          id: r.employee.id,
          fullName: r.employee.fullName,
          team: r.employee.team?.name ?? 'No team',
        }))
        .sort((a, b) => a.fullName.localeCompare(b.fullName)),
    [rows],
  );

  return (
    <AllocationEditingContext.Provider value={editing}>
      <NowProvider serverNow={loaderData.kind === 'day' ? loaderData.view.now : undefined}>
        <main className="flex flex-col gap-4">
          <h1 className="text-2xl font-semibold">Schedule</h1>
          {done ? (
            <Alert role="status" className="pr-12">
              <CircleCheckIcon aria-hidden="true" />
              <p>{done}</p>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Dismiss"
                className="absolute top-2 right-2"
                onClick={() => setDone(null)}
              >
                <XIcon aria-hidden="true" />
              </Button>
            </Alert>
          ) : null}
          {refused ? (
            <Alert role="alert" variant="destructive" className="pr-12">
              <TriangleAlertIcon aria-hidden="true" />
              <p>{refused}</p>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Dismiss"
                className="absolute top-2 right-2"
                onClick={() => setRefused(null)}
              >
                <XIcon aria-hidden="true" />
              </Button>
            </Alert>
          ) : null}
          <div className="flex flex-col overflow-hidden rounded-lg border border-border bg-background [--namew:248px] max-sm:[--namew:168px]">
            <BoardToolbar
              params={params}
              from={shown.from}
              weeks={shown.weeks}
              today={today}
              teams={teams}
              projects={projects}
              canSeeLeaveReasons={canSeeLeaveReasons}
              actions={
                canEdit ? (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      aria-haspopup="dialog"
                      onClick={() => {
                        setDone(null);
                        setLeave({ employeeId: null });
                      }}
                    >
                      <PlaneIcon aria-hidden="true" />
                      Book leave
                    </Button>
                    <Button
                      size="sm"
                      aria-haspopup="dialog"
                      onClick={() =>
                        editing.open({
                          mode: 'create',
                          employeeId: null,
                          startsOn: null,
                          endsOn: null,
                        })
                      }
                    >
                      <PlusIcon aria-hidden="true" />
                      New allocation
                    </Button>
                  </>
                ) : null
              }
            />
            {loaderData.kind === 'day' ? (
              shown.from < today ? (
                <PastNote>
                  Days before today ({dayName(today)}) are in the past.{pastChanges}
                </PastNote>
              ) : null
            ) : firstWeek < currentMonday ? (
              <PastNote>
                Weeks before W{isoWeek(currentMonday)} are in the past.{pastChanges}
              </PastNote>
            ) : null}
            {/* Scroll padding: what focus scrolls into view (a bar, a day) clears the sticky name
              column and header instead of hiding under them (WCAG 2.4.11; AC-20 keyboard-only). */}
            <div className="relative max-h-[calc(100dvh-16rem)] min-h-64 scroll-pt-14 scroll-pl-[var(--namew)] overflow-auto overscroll-none">
              {empty && filtered ? (
                noResults
              ) : loaderData.kind === 'day' ? (
                params.view === 'project' ? (
                  <ProjectDayGrid
                    data={loaderData.view}
                    today={today}
                    dayHref={timelineOf}
                    membership={membership}
                    empty={noGroup}
                  />
                ) : (
                  <PeopleDayGrid data={loaderData.view} today={today} dayHref={timelineOf} />
                )
              ) : params.view === 'project' ? (
                <ProjectGrid
                  board={loaderData.board}
                  currentMonday={currentMonday}
                  membership={membership}
                  empty={noGroup}
                />
              ) : (
                <PeopleGrid board={loaderData.board} currentMonday={currentMonday} />
              )}
              {!filtered && rows.every((r) => r.projects.length === 0 && r.leave.length === 0) ? (
                <EmptyWindow weeks={shown.weeks.length} />
              ) : null}
            </div>
            <BoardLegend showAttention={showAttention} zoom={params.zoom} />
          </div>
          {params.free && free ? (
            <FreeListDrawer params={params} free={params.free} result={free} canEdit={canEdit} />
          ) : null}
          {canEdit ? (
            <AllocationDialog
              state={openDialog}
              resources={resources}
              projects={projects}
              today={today}
              onOpenChange={(open) => {
                if (!open) closeDialog();
              }}
              onDone={setDone}
              onHistory={({ allocation, employeeName }) => {
                closeDialog();
                setHistory({ allocation, employeeName });
              }}
              onRemove={(target) => setDialog({ mode: 'remove', target })}
            />
          ) : null}
          {canEdit ? (
            <LeaveDialog
              state={leave}
              resources={resources}
              projects={projects}
              today={today}
              onOpenChange={(open) => {
                if (!open) setLeave(null);
              }}
              onDone={setDone}
            />
          ) : null}
          <HistoryPanel
            target={history}
            onOpenChange={(open) => {
              if (!open) setHistory(null);
            }}
          />
        </main>
      </NowProvider>
    </AllocationEditingContext.Provider>
  );
}
