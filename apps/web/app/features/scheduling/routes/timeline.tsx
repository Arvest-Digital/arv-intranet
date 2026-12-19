import { SchedulingErrorCodes } from '@arv/contracts/scheduling';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  PlusIcon,
  TriangleAlertIcon,
  XIcon,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { data, useNavigate, useRouteLoaderData } from 'react-router';
import { refusalResponse } from '~/shared/lib/refusal.server';
import { getSessionToken } from '~/shared/lib/session.server';
import { PATHS } from '~/shared/paths';
import { Alert } from '~/shared/ui/alert';
import { Button } from '~/shared/ui/button';
import type { loader as rootLoader } from '../../../root';
import {
  boardHref,
  DAY_WEEKS,
  EDIT_ALLOCATIONS,
  MAX_WEEKS,
  mondayOf,
  SEE_LEAVE_REASONS,
} from '../board';
import {
  AllocationDialog,
  type AllocationDialogState,
  type Resource,
} from '../components/allocation-dialog';
import { type AllocationEditing, AllocationEditingContext } from '../components/allocation-popover';
import {
  BoardForbidden,
  DayWindowOutOfRange,
  NoResults,
  NoScheduleToShow,
} from '../components/board-states';
import { NavStep, ScheduleFilters, Segmented } from '../components/board-toolbar';
import { HistoryPanel, type HistoryTarget } from '../components/history-panel';
import { NowProvider } from '../components/now';
import {
  nothingOn,
  TimelineGrid,
  TimelineLegend,
  TimelineProjectGrid,
} from '../components/timeline-grid';
import type { Notice } from '../gesture';
import { schedulingGateway } from '../scheduling.server';
import {
  dayNav,
  parseTimelineParams,
  type TimelineParams,
  type TimeSelection,
  timelineDayName,
  timelineHref,
} from '../timeline';
import type { Route } from './+types/timeline';

export const meta: Route.MetaFunction = () => [{ title: 'Timeline · Schedule · ARV Intranet' }];

/** The board's day view and weekly board for the timeline's week, with its filters. */
const boardOf = (params: TimelineParams, date: string | null, zoom: 'day' | 'week') =>
  `${PATHS.board}${boardHref({
    from: date ? mondayOf(date) : null,
    weeks: zoom === 'day' ? DAY_WEEKS : MAX_WEEKS,
    team: params.team,
    project: params.project,
    view: params.view,
    zoom,
    free: null,
  })}`;

/**
 * One day on a time-of-day axis (schedule-daily-view AC-21, flow 10, ADR-0001): `date` (today
 * when absent), the board's team and project filters and its grouping (`view`), one `getTimeline`
 * call: one row per person, or the same rows regrouped by project (owner, 2026-12-19). A date the api refuses shows the day view's explanation instead (AC-03). A viewer
 * without board permissions is offered their own day view, or told they have no schedule when they
 * are not a resource (AC-29 → AC-04).
 */
export async function loader({ request, context }: Route.LoaderArgs) {
  const params = parseTimelineParams(new URL(request.url).searchParams);
  const gateway = schedulingGateway(context.cloudflare.env.API, await getSessionToken(request));
  const today = new Date().toISOString().slice(0, 10);
  const date = params.date ?? today;

  const timeline = await gateway.getTimeline({ ...params, date });
  if (!timeline.ok) {
    if (timeline.status === 403) {
      const mine = await gateway.getMySchedule({ from: null, weeks: 1 });
      if (!mine.ok) {
        if (mine.code === SchedulingErrorCodes.notAResource) {
          return data({ kind: 'not-a-resource' as const }, { status: 403 });
        }
        const refused = await refusalResponse(mine, request);
        if (refused) throw refused;
      }
      const own = `${PATHS.mySchedule}?${new URLSearchParams({ zoom: 'day', from: mondayOf(date) })}`;
      return data({ kind: 'forbidden' as const, own }, { status: 403 });
    }
    const refused = await refusalResponse(timeline, request);
    if (refused) throw refused;
    if (timeline.code === SchedulingErrorCodes.windowOutOfRange) {
      return data(
        { kind: 'out-of-range' as const, params, message: timeline.message },
        { status: 400 },
      );
    }
    throw data('Could not load the timeline', { status: 502 });
  }

  const [teams, projects] = await Promise.all([gateway.listTeams(), gateway.listProjects()]);
  return {
    kind: 'timeline' as const,
    params,
    today,
    timeline: timeline.value,
    teams: teams.ok ? teams.value : [],
    projects: projects.ok ? projects.value : [],
  };
}

export default function TimelineRoute({ loaderData }: Route.ComponentProps) {
  if (loaderData.kind === 'forbidden') {
    return <BoardForbidden own={loaderData.own} ownLabel="Open my day view" />;
  }
  if (loaderData.kind === 'not-a-resource') return <NoScheduleToShow />;
  if (loaderData.kind === 'out-of-range') {
    const { params } = loaderData;
    return (
      <main className="flex flex-col gap-6">
        <h1 className="text-2xl font-semibold">Schedule</h1>
        <DayWindowOutOfRange
          message={loaderData.message}
          today={timelineHref(params, { date: null })}
          todayLabel="Open today’s timeline"
          weeks={boardOf(params, null, 'day')}
          weeksLabel="Back to the day view"
        />
      </main>
    );
  }
  return <TimelineScreen data={loaderData} />;
}

function TimelineScreen({
  data: loaderData,
}: {
  data: Extract<Route.ComponentProps['loaderData'], { kind: 'timeline' }>;
}) {
  const me = useRouteLoaderData<typeof rootLoader>('root')?.me;
  const navigate = useNavigate();
  const { params, today, timeline, projects } = loaderData;
  const date = timeline.date;
  const nav = dayNav(today, date);
  const filtered = params.team !== null || params.project !== null;
  const permissions = me?.permissions ?? [];
  const canSeeLeaveReasons = permissions.includes(SEE_LEAVE_REASONS);
  const canEdit = permissions.includes(EDIT_ALLOCATIONS);
  const go = (patch: Partial<TimelineParams>) =>
    navigate(timelineHref(params, patch), { preventScrollReset: true });
  const [dialog, setDialog] = useState<AllocationDialogState | null>(null);
  const [history, setHistory] = useState<HistoryTarget | null>(null);
  const [done, setDone] = useState<string | null>(null);
  /** Why a gesture put the allocation back (schedule-effort-allocations AC-06, AC-17). */
  const [refused, setRefused] = useState<string | null>(null);
  // Everyone gets the board's editing context, as on the weeks board: the allocation's details with
  // History (open question 6, 2026-12-03); editors also Edit and Remove, and drag bars by 15
  // minutes and leave by whole days (schedule-effort-allocations T18, ADR-0003).
  const editing = useMemo<AllocationEditing>(
    () => ({
      canEdit,
      today,
      open: (state) => {
        setDone(null);
        setRefused(null);
        setDialog(state);
      },
      openHistory: setHistory,
      gestures: {
        report: (notice: Notice) => {
          setDone(notice.tone === 'done' ? notice.text : null);
          setRefused(notice.tone === 'refused' ? notice.text : null);
        },
      },
    }),
    [canEdit, today],
  );
  /**
   * A time range selected on empty space (AC-12): «New allocation» for that person from its start,
   * with its length as the estimate; a project row's open work project is kept.
   */
  const startFromTime = (selection: TimeSelection) => {
    setDone(null);
    setRefused(null);
    const project = projects.find(
      (p) => p.id === selection.projectId && p.status !== 'closed' && p.type !== 'leave',
    );
    setDialog({
      mode: 'create',
      employeeId: selection.employeeId,
      startsOn: selection.date,
      endsOn: null,
      startsAtMinute: selection.startMinute,
      estimateMinutes: selection.endMinute - selection.startMinute,
      projectId: project?.id ?? null,
      fromSelection: true,
    });
  };
  const resources = useMemo<ReadonlyArray<Resource>>(
    () =>
      timeline.rows
        .map((r) => ({
          id: r.employee.id,
          fullName: r.employee.fullName,
          team: r.employee.team?.name ?? 'No team',
        }))
        .sort((a, b) => a.fullName.localeCompare(b.fullName)),
    [timeline.rows],
  );

  return (
    <AllocationEditingContext.Provider value={editing}>
      <NowProvider serverNow={timeline.now}>
        <main className="flex flex-col gap-4">
          <h1 className="text-2xl font-semibold">Schedule</h1>
          {done ? (
            <NoticeAlert tone="done" onDismiss={() => setDone(null)}>
              {done}
            </NoticeAlert>
          ) : null}
          {refused ? (
            <NoticeAlert tone="refused" onDismiss={() => setRefused(null)}>
              {refused}
            </NoticeAlert>
          ) : null}
          <TimelineBody
            loaderData={loaderData}
            nav={nav}
            filtered={filtered}
            canSeeLeaveReasons={canSeeLeaveReasons}
            go={go}
            onSelect={canEdit ? startFromTime : undefined}
            onNew={
              canEdit
                ? () =>
                    editing.open({ mode: 'create', employeeId: null, startsOn: date, endsOn: null })
                : undefined
            }
          />
          {canEdit ? (
            <AllocationDialog
              state={dialog}
              resources={resources}
              projects={projects}
              today={today}
              onOpenChange={(open) => {
                if (!open) setDialog(null);
              }}
              onDone={setDone}
              onHistory={({ allocation, employeeName }) => {
                setDialog(null);
                setHistory({ allocation, employeeName });
              }}
              onRemove={(target) => setDialog({ mode: 'remove', target })}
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

/** Saved, or why a change went back, above the timeline. */
function NoticeAlert({
  tone,
  onDismiss,
  children,
}: {
  tone: 'done' | 'refused';
  onDismiss: () => void;
  children: React.ReactNode;
}) {
  return (
    <Alert
      role={tone === 'done' ? 'status' : 'alert'}
      variant={tone === 'done' ? 'default' : 'destructive'}
      className="pr-12"
    >
      {tone === 'done' ? (
        <CircleCheckIcon aria-hidden="true" />
      ) : (
        <TriangleAlertIcon aria-hidden="true" />
      )}
      <p>{children}</p>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Dismiss"
        className="absolute top-2 right-2"
        onClick={onDismiss}
      >
        <XIcon aria-hidden="true" />
      </Button>
    </Alert>
  );
}

function TimelineBody({
  loaderData,
  nav,
  filtered,
  canSeeLeaveReasons,
  go,
  onSelect,
  onNew,
}: {
  loaderData: Extract<Route.ComponentProps['loaderData'], { kind: 'timeline' }>;
  nav: ReturnType<typeof dayNav>;
  filtered: boolean;
  canSeeLeaveReasons: boolean;
  go: (patch: Partial<TimelineParams>) => void;
  onSelect: ((selection: TimeSelection) => void) | undefined;
  onNew: (() => void) | undefined;
}) {
  const { params, timeline, teams, projects } = loaderData;
  const date = timeline.date;
  const byProject = params.view === 'project';
  const membership = useMemo(
    () => ({ projects, project: params.project }),
    [projects, params.project],
  );
  const noResults = (
    <NoResults
      clearHref={timelineHref(params, { team: null, project: null })}
      what={byProject ? 'projects' : 'people'}
    />
  );
  return (
    <div className="flex flex-col overflow-hidden rounded-lg border border-border bg-background [--namew:248px] max-sm:[--namew:168px]">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
        <Segmented
          label="Group schedule"
          options={[
            {
              key: 'people',
              label: 'By people',
              href: timelineHref(params, { view: 'people' }),
              active: params.view === 'people',
            },
            {
              key: 'project',
              label: 'By project',
              href: timelineHref(params, { view: 'project' }),
              active: params.view === 'project',
            },
          ]}
        />
        <Segmented
          label="Zoom level"
          options={[
            { key: 'week', label: 'Weeks', href: boardOf(params, date, 'week'), active: false },
            { key: 'day', label: 'Days', href: boardOf(params, date, 'day'), active: false },
            { key: 'timeline', label: 'Day', href: timelineHref(params), active: true },
          ]}
        />
        <span aria-hidden="true" className="mx-1 h-5 w-px bg-border max-sm:hidden" />
        {/* One group that never splits: previous, today, next and the day they step. */}
        <div data-day-steps className="flex items-center gap-1">
          <NavStep
            to={nav.prev === null ? null : timelineHref(params, { date: nav.prev })}
            label="Previous day"
            limit="The timeline goes back up to 12 months"
          >
            <ChevronLeftIcon aria-hidden="true" />
          </NavStep>
          <NavStep to={nav.today === null ? null : timelineHref(params, { date: null })}>
            Today
          </NavStep>
          <NavStep
            to={nav.next === null ? null : timelineHref(params, { date: nav.next })}
            label="Next day"
            limit="The timeline goes up to 52 weeks ahead"
          >
            <ChevronRightIcon aria-hidden="true" />
          </NavStep>
          <span className="num mx-1 ml-2 text-[13px] whitespace-nowrap" aria-live="polite">
            {timelineDayName(date)}
          </span>
        </div>
        <span aria-hidden="true" className="mx-1 h-5 w-px bg-border max-sm:hidden" />
        <ScheduleFilters
          filters={params}
          teams={teams}
          projects={projects}
          canSeeLeaveReasons={canSeeLeaveReasons}
          onChange={go}
        />
        {onNew ? (
          <>
            <span className="grow" />
            <Button size="sm" aria-haspopup="dialog" onClick={onNew}>
              <PlusIcon aria-hidden="true" />
              New allocation
            </Button>
          </>
        ) : null}
      </div>
      {/* On a phone the axis scrolls sideways under the sticky name column. */}
      <div className="relative max-h-[calc(100dvh-16rem)] min-h-64 overflow-auto overscroll-none">
        {timeline.rows.length === 0 && filtered ? (
          noResults
        ) : byProject ? (
          // Every open project's members are listed, as on the board by project (T12, AC-15).
          <TimelineProjectGrid
            data={timeline}
            onSelect={onSelect}
            membership={membership}
            empty={filtered ? noResults : null}
          />
        ) : (
          <TimelineGrid data={timeline} onSelect={onSelect} />
        )}
        {timeline.rows.length > 0 && nothingOn(timeline) ? (
          <p
            role="status"
            className="sticky left-0 w-max max-w-[calc(100vw-2rem)] px-4 py-2.5 text-sm text-muted-foreground"
          >
            No allocations on this day.
          </p>
        ) : null}
      </div>
      <TimelineLegend railSwitch={!byProject} />
    </div>
  );
}
