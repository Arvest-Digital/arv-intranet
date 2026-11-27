import { SchedulingErrorCodes } from '@arv/contracts/scheduling';
import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react';
import { data, useNavigate, useRouteLoaderData } from 'react-router';
import { refusalResponse } from '~/shared/lib/refusal.server';
import { getSessionToken } from '~/shared/lib/session.server';
import { PATHS } from '~/shared/paths';
import type { loader as rootLoader } from '../../../root';
import { boardHref, DAY_WEEKS, MAX_WEEKS, mondayOf, SEE_LEAVE_REASONS } from '../board';
import {
  BoardForbidden,
  DayWindowOutOfRange,
  NoResults,
  NoScheduleToShow,
} from '../components/board-states';
import { NavStep, ScheduleFilters, Segmented } from '../components/board-toolbar';
import { TimelineGrid, TimelineLegend } from '../components/timeline-grid';
import { schedulingGateway } from '../scheduling.server';
import {
  dayNav,
  parseTimelineParams,
  type TimelineParams,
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
    view: 'people',
    zoom,
    free: null,
  })}`;

/**
 * One day on a time-of-day axis (schedule-daily-view AC-21, flow 10, ADR-0001): `date` (today
 * when absent) and the board's team and project filters, one `getTimeline` call, always one row
 * per person. A date the api refuses shows the day view's explanation instead (AC-03). A viewer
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
  const { params, today, timeline, teams, projects } = loaderData;
  const date = timeline.date;
  const nav = dayNav(today, date);
  const filtered = params.team !== null || params.project !== null;
  const canSeeLeaveReasons = (me?.permissions ?? []).includes(SEE_LEAVE_REASONS);
  const go = (patch: Partial<TimelineParams>) =>
    navigate(timelineHref(params, patch), { preventScrollReset: true });

  return (
    <main className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">Schedule</h1>
      <div className="flex flex-col overflow-hidden rounded-lg border border-border bg-background [--namew:248px] max-sm:[--namew:168px]">
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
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
        </div>
        {/* View only; on a phone the axis scrolls sideways under the sticky name column. */}
        <div className="relative max-h-[calc(100dvh-16rem)] min-h-64 overflow-auto overscroll-contain">
          {timeline.rows.length === 0 && filtered ? (
            <NoResults
              clearHref={timelineHref(params, { team: null, project: null })}
              what="people"
            />
          ) : (
            <TimelineGrid data={timeline} />
          )}
          {timeline.rows.length > 0 && timeline.rows.every((r) => r.blocks.length === 0) ? (
            <p
              role="status"
              className="sticky left-0 w-max max-w-[calc(100vw-2rem)] px-4 py-2.5 text-sm text-muted-foreground"
            >
              No allocations on this day.
            </p>
          ) : null}
        </div>
        <TimelineLegend />
      </div>
    </main>
  );
}
