import { type MyTimelineByPerson, SchedulingErrorCodes } from '@arv/contracts/scheduling';
import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react';
import { data, Link } from 'react-router';
import type { ApiResult } from '~/shared/lib/api.server';
import { refusalResponse } from '~/shared/lib/refusal.server';
import { getSessionToken } from '~/shared/lib/session.server';
import { PATHS } from '~/shared/paths';
import { Button, buttonVariants } from '~/shared/ui/button';
import {
  addDays,
  clampFrom,
  isIsoDate,
  MAX_WEEKS,
  mondayOf,
  myScheduleHref,
  parseWeekWindow,
  windowLabel,
  windowNav,
} from '../board';
import { BoardLegend } from '../components/board-legend';
import { DayWindowOutOfRange, WindowOutOfRange } from '../components/board-states';
import { Segmented } from '../components/board-toolbar';
import {
  MyAllocations,
  MyDayCards,
  MyDayGrid,
  MyWeekCards,
  MyWeekStrip,
  NotSetUp,
  READ_ONLY_NOTE,
} from '../components/my-schedule';
import { MyTimelineList } from '../components/my-timeline-list';
import { NewOwnAllocationButton, OwnScheduleEditing } from '../components/own-schedule-editing';
import { nothingOn, TimelineGrid, TimelineLegend } from '../components/timeline-grid';
import { getMyDayView, getMyTimeline, schedulingGateway } from '../scheduling.server';
import { dayNav, myTimelineHref, timelineDayName } from '../timeline';
import type { Route } from './+types/my-schedule';

export const meta: Route.MetaFunction = () => [{ title: 'My schedule · ARV Intranet' }];

/** The own day view's longest window, in weeks (schedule-daily-view AC-12). */
const MAX_DAY_WEEKS = 4;
/** The own day view's default window: two weeks, one on a phone (AC-12). */
const DAY_WEEKS_DEFAULT = 2;
const DAY_WEEKS_PHONE = 1;

/**
 * The day zoom's window as the URL carries it (ADR-0001): `zoom=day`, `from` and `weeks`. `weeks`
 * is null when the URL leaves it out, so the default (two weeks, one on a phone) applies and links
 * keep leaving it out. A whole number goes to the api as given: one outside 1–4 answers
 * `window_out_of_range` (as AC-03 on the board) rather than being clamped.
 */
type DayParams = { readonly from: string | null; readonly weeks: number | null };

function parseDayParams(search: URLSearchParams): DayParams {
  const from = search.get('from') ?? '';
  const raw = search.get('weeks') ?? '';
  const weeks = raw.trim() === '' ? Number.NaN : Number(raw);
  return {
    from: isIsoDate(from) ? mondayOf(from) : null,
    weeks: Number.isInteger(weeks) ? weeks : null,
  };
}

/** `?zoom=day&from=…&weeks=…`; the current week and the default weeks stay out of the URL. */
function myDayHref(window: DayParams): string {
  const search = new URLSearchParams({ zoom: 'day' });
  if (window.from) search.set('from', window.from);
  if (window.weeks !== null) search.set('weeks', String(window.weeks));
  return `?${search.toString()}`;
}

/**
 * Whether the request comes from a phone, for the day zoom's one-week default (AC-12, sad §8).
 * Decided on the server from the request, so the SSR page and the api read agree on one window and
 * nothing re-fetches after hydration: Chromium's low-entropy client hint `Sec-CH-UA-Mobile` when
 * sent, otherwise «Mobi» in the user agent (iPhone and Android phones carry it, tablets do not).
 * Layout stays on CSS breakpoints, as elsewhere in the app; this only picks the default window.
 */
function isPhone(headers: Headers): boolean {
  const hint = headers.get('sec-ch-ua-mobile');
  if (hint !== null) return hint.trim() === '?1';
  return /Mobi/i.test(headers.get('user-agent') ?? '');
}

/** Maps a failed own-schedule read: not a resource (AC-18, AC-04), out of range, or refused. */
async function failed(result: Extract<ApiResult<unknown>, { ok: false }>, request: Request) {
  if (result.code === SchedulingErrorCodes.notAResource) {
    return data({ kind: 'not-set-up' as const }, { status: 404 });
  }
  const refused = await refusalResponse(result, request);
  if (refused) throw refused;
  if (result.code === SchedulingErrorCodes.windowOutOfRange) {
    return data({ kind: 'out-of-range' as const, message: result.message }, { status: 400 });
  }
  throw data('Could not load your schedule', { status: 502 });
}

/**
 * The signed-in user's own schedule, read-only (US-06, AC-17), for the window in the URL. Week by
 * week by default (`from`, `weeks`); with `zoom=day` day by day over 1–4 weeks, two by default and
 * one on a phone (schedule-daily-view AC-12, flow 8). A login not linked to an employee record gets
 * AC-18's explanation, in every zoom (AC-04). With `zoom=timeline` one day (`date`, today when
 * absent) on the own timeline (AC-30, flow 10 own branch), editable with `canEdit`
 * (own-schedule-editing AC-01); a day the api refuses as out
 * of range gets the day view's explanation (AC-03).
 */
export async function loader({ request, context }: Route.LoaderArgs) {
  const search = new URL(request.url).searchParams;
  const api = context.cloudflare.env.API;
  const token = await getSessionToken(request);
  const today = new Date().toISOString().slice(0, 10);

  if (search.get('zoom') === 'timeline') {
    const raw = search.get('date') ?? '';
    const date = isIsoDate(raw) ? raw : today;
    const timeline = await getMyTimeline(api, token, date);
    if (!timeline.ok) {
      if (timeline.code === SchedulingErrorCodes.windowOutOfRange) {
        return data(
          { kind: 'timeline-out-of-range' as const, message: timeline.message },
          { status: 400 },
        );
      }
      return failed(timeline, request);
    }
    return { kind: 'timeline' as const, today, timeline: timeline.value };
  }

  if (search.get('zoom') === 'day') {
    const params = parseDayParams(search);
    const weeks = params.weeks ?? (isPhone(request.headers) ? DAY_WEEKS_PHONE : DAY_WEEKS_DEFAULT);
    const view = await getMyDayView(api, token, { from: params.from, weeks });
    if (!view.ok) return failed(view, request);
    return { kind: 'days' as const, params, weeks, today, view: view.value };
  }

  const { from, weeks } = parseWeekWindow(search);
  const schedule = await schedulingGateway(api, token).getMySchedule({ from, weeks });
  if (!schedule.ok) return failed(schedule, request);
  return { kind: 'schedule' as const, weeks, today, schedule: schedule.value };
}

function Step({
  to,
  label,
  children,
}: {
  to: string | null;
  label?: string;
  children: React.ReactNode;
}) {
  const size = label ? 'icon' : 'default';
  if (to === null) {
    return (
      <Button variant="outline" size={size} aria-label={label} disabled>
        {children}
      </Button>
    );
  }
  return (
    <Link
      to={to}
      aria-label={label}
      preventScrollReset
      className={buttonVariants({ variant: 'outline', size })}
    >
      {children}
    </Link>
  );
}

/**
 * Weeks | Days | Day: switching keeps the first week (AC-01); each zoom opens on its default size.
 * Near the 52-weeks-ahead limit the first week moves back so the larger window still fits (AC-03),
 * as on the board. The day zoom is clamped for its two-week desktop default, which also fits a
 * phone's one. «Day» opens the own timeline (AC-30) on `day`, as the board's zoom does (AC-21).
 */
function ZoomSwitch({
  zoom,
  from,
  today,
  day,
}: {
  zoom: 'week' | 'day' | 'timeline';
  from: string;
  today: string;
  day: string;
}) {
  const first = (weeks: number) => {
    const clamped = clampFrom(today, from, weeks);
    return clamped === mondayOf(today) ? null : clamped;
  };
  return (
    <Segmented
      label="Zoom level"
      options={[
        {
          key: 'week',
          label: 'Weeks',
          href: myScheduleHref({ from: first(MAX_WEEKS), weeks: MAX_WEEKS }),
          active: zoom === 'week',
        },
        {
          key: 'day',
          label: 'Days',
          href: myDayHref({ from: first(DAY_WEEKS_DEFAULT), weeks: null }),
          active: zoom === 'day',
        },
        { key: 'timeline', label: 'Day', href: myTimelineHref(day), active: zoom === 'timeline' },
      ]}
    />
  );
}

/** Previous week, today, next week and the window's name. */
function WindowSteps({
  nav,
  href,
  label,
}: {
  nav: ReturnType<typeof windowNav>;
  href: (from: string | null) => string;
  label: string;
}) {
  return (
    // One group that never splits: previous, today, next and the window they step.
    <div data-day-steps className="flex items-center gap-1">
      <Step to={nav.prev === null ? null : href(nav.prev)} label="Previous week">
        <ChevronLeftIcon aria-hidden="true" />
      </Step>
      <Step to={nav.today === null ? null : href(null)}>Today</Step>
      <Step to={nav.next === null ? null : href(nav.next)} label="Next week">
        <ChevronRightIcon aria-hidden="true" />
      </Step>
      <span className="num mx-1 ml-2 text-[13px] whitespace-nowrap" aria-live="polite">
        {label}
      </span>
    </div>
  );
}

/** The own timeline opens on today when the window shows it, otherwise on its first day. */
const timelineDayOf = (today: string, from: string, weeks: number) =>
  from <= today && today <= addDays(from, 7 * weeks - 1) ? today : from;

function Heading({ children }: { children?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <h1 className="text-2xl font-semibold">My schedule</h1>
      {children ? <p className="text-sm text-muted-foreground">{children}</p> : null}
    </div>
  );
}

export default function MyScheduleRoute({ loaderData }: Route.ComponentProps) {
  if (loaderData.kind === 'not-set-up') {
    return (
      <main className="flex flex-col gap-4">
        <Heading />
        <NotSetUp />
      </main>
    );
  }
  if (loaderData.kind === 'out-of-range') {
    return (
      <main className="flex flex-col gap-4">
        <Heading />
        <WindowOutOfRange message={loaderData.message} />
      </main>
    );
  }

  if (loaderData.kind === 'timeline-out-of-range') {
    return (
      <main className="flex flex-col gap-4">
        <Heading />
        <DayWindowOutOfRange
          message={loaderData.message}
          today={myTimelineHref(null)}
          todayLabel="Open today’s timeline"
          weeks={`${PATHS.mySchedule}${myDayHref({ from: null, weeks: null })}`}
          weeksLabel="Back to the day view"
        />
      </main>
    );
  }

  if (loaderData.kind === 'timeline') {
    return <MyTimelineScreen today={loaderData.today} timeline={loaderData.timeline} />;
  }

  if (loaderData.kind === 'days') {
    const { view, today, weeks, params } = loaderData;
    const nav = windowNav(today, view.from, weeks);
    const team = view.row.employee.team?.name ?? 'No team';
    return (
      <OwnScheduleEditing
        canEdit={view.canEdit}
        employee={view.row.employee}
        projectOptions={view.projectOptions}
        today={today}
      >
        {(notice) => (
          <main className="flex flex-col gap-4">
            <Heading>
              {view.row.employee.fullName} · {team}
              <span className="sm:hidden"> · read-only</span>
            </Heading>
            {notice}
            <div className="flex flex-wrap items-center gap-1">
              <ZoomSwitch
                zoom="day"
                from={view.from}
                today={today}
                day={timelineDayOf(today, view.from, view.weeks.length)}
              />
              <span aria-hidden="true" className="mx-1 h-5 w-px bg-border max-sm:hidden" />
              <WindowSteps
                nav={nav}
                href={(from) => myDayHref({ from, weeks: params.weeks })}
                label={windowLabel(view.weeks)}
              />
              <Segmented
                label="Zoom: number of week columns"
                className="ml-2 max-sm:hidden"
                options={Array.from({ length: MAX_DAY_WEEKS }, (_, i) => i + 1).map((n) => ({
                  key: String(n),
                  label: n === 1 ? '1 week' : `${n} weeks`,
                  href: myDayHref({
                    from: params.from === null ? null : clampFrom(today, params.from, n),
                    weeks: n,
                  }),
                  active: weeks === n,
                }))}
              />
              <NewOwnAllocationButton className="ml-auto max-sm:hidden" />
            </div>
            <div className="flex flex-col overflow-hidden rounded-lg border border-border bg-background [--namew:248px] max-sm:hidden">
              {/* Read only, nothing inside takes the focus: the region itself is the tab stop that
              lets the keyboard scroll it (WCAG 2.1.1). Editable, its days and bars do. */}
              <section
                aria-label="My days"
                tabIndex={view.canEdit ? undefined : 0}
                className="overflow-x-auto overscroll-x-none outline-none focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:ring-inset"
              >
                <MyDayGrid view={view} today={today} />
              </section>
              <BoardLegend showAttention={false} zoom="day" />
            </div>
            <div className="sm:hidden">
              <MyDayCards view={view} today={today} />
            </div>
            <div className="max-sm:hidden">
              <MyAllocations
                schedule={{
                  projects: view.row.projects,
                  leave: view.row.leave,
                  weeks: view.weeks,
                  canEdit: view.canEdit,
                }}
              />
            </div>
          </main>
        )}
      </OwnScheduleEditing>
    );
  }

  const { schedule, today, weeks } = loaderData;
  const currentMonday = mondayOf(today);
  const nav = windowNav(today, schedule.from, weeks);
  const team = schedule.employee.team?.name ?? 'No team';

  return (
    <OwnScheduleEditing
      canEdit={schedule.canEdit}
      employee={schedule.employee}
      projectOptions={schedule.projectOptions}
      today={today}
    >
      {(notice) => (
        <main className="flex flex-col gap-4">
          <Heading>
            {schedule.employee.fullName} · {team}
            <span className="sm:hidden"> · read-only</span>
          </Heading>
          {notice}
          <div className="flex flex-wrap items-center gap-1">
            <ZoomSwitch
              zoom="week"
              from={schedule.from}
              today={today}
              day={timelineDayOf(today, schedule.from, schedule.weeks.length)}
            />
            <span aria-hidden="true" className="mx-1 h-5 w-px bg-border max-sm:hidden" />
            <WindowSteps
              nav={nav}
              href={(from) => myScheduleHref({ from, weeks })}
              label={windowLabel(schedule.weeks)}
            />
            <NewOwnAllocationButton className="ml-auto max-sm:hidden" />
          </div>
          <div className="flex flex-col gap-2 max-sm:hidden">
            <MyWeekStrip schedule={schedule} currentMonday={currentMonday} />
            <div className="overflow-hidden rounded-lg border border-border [&>footer]:border-t-0">
              <BoardLegend showAttention={false} />
            </div>
          </div>
          <div className="sm:hidden">
            <MyWeekCards schedule={schedule} currentMonday={currentMonday} />
          </div>
          <div className="max-sm:hidden">
            <MyAllocations schedule={schedule} />
          </div>
        </main>
      )}
    </OwnScheduleEditing>
  );
}

/**
 * One day of the own schedule on the timeline (schedule-daily-view AC-30): the own working hours,
 * allocations at their times, the own leave type, overlaps and overbooking. Desktop draws the
 * board's time axis with the one row (AC-21's layout); a phone (390 px) gets the day as a vertical
 * list of time blocks (PRD §6 Device support), read only. Steps one day at a time within the day
 * view's limits (AC-02). With `canEdit` (own-schedule-editing AC-01–AC-03, AC-06, AC-14) the
 * desktop row sits in the board timeline's editing context: bars drag and resize by 15 minutes, a
 * time range selected on empty space opens «New allocation» with the person fixed, and a bar's
 * details offer Edit, Remove and History; leave stays as it is (AC-08).
 */
function MyTimelineScreen({ today, timeline }: { today: string; timeline: MyTimelineByPerson }) {
  const { date, row, canEdit } = timeline;
  const nav = dayNav(today, date);
  const team = row.employee.team?.name ?? 'No team';
  const dayLabel = timelineDayName(date);
  return (
    <OwnScheduleEditing
      canEdit={canEdit}
      employee={row.employee}
      projectOptions={timeline.projectOptions}
      today={today}
    >
      {(notice, selectTime) => (
        <main className="flex flex-col gap-4">
          <Heading>
            {row.employee.fullName} · {team}
            <span className="sm:hidden"> · read-only</span>
          </Heading>
          {notice}
          <div className="flex flex-wrap items-center gap-1">
            <ZoomSwitch zoom="timeline" from={mondayOf(date)} today={today} day={date} />
            <span aria-hidden="true" className="mx-1 h-5 w-px bg-border max-sm:hidden" />
            {/* One group that never splits: previous, today, next and the day they step. */}
            <div data-day-steps className="flex items-center gap-1">
              <Step to={nav.prev === null ? null : myTimelineHref(nav.prev)} label="Previous day">
                <ChevronLeftIcon aria-hidden="true" />
              </Step>
              <Step to={nav.today === null ? null : myTimelineHref(null)}>Today</Step>
              <Step to={nav.next === null ? null : myTimelineHref(nav.next)} label="Next day">
                <ChevronRightIcon aria-hidden="true" />
              </Step>
              <span className="num mx-1 ml-2 text-[13px] whitespace-nowrap" aria-live="polite">
                {dayLabel}
              </span>
            </div>
            <NewOwnAllocationButton className="ml-auto max-sm:hidden" startsOn={date} />
          </div>
          <div className="flex flex-col overflow-hidden rounded-lg border border-border bg-background [--namew:248px] max-sm:hidden">
            {/* Read only, nothing inside takes the focus: the region itself is the tab stop that
            lets the keyboard scroll it (WCAG 2.1.1). Editable, its bars do. */}
            <section
              aria-label="My timeline"
              tabIndex={canEdit ? undefined : 0}
              className="overflow-x-auto overscroll-x-none outline-none focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:ring-inset"
            >
              <TimelineGrid
                data={{ date, rows: [row] }}
                label={`My timeline for ${dayLabel}`}
                onSelect={selectTime}
              />
              {nothingOn({ date, rows: [row] }) ? (
                <p
                  role="status"
                  className="sticky left-0 w-max px-4 py-2.5 text-sm text-muted-foreground"
                >
                  No allocations on this day.
                </p>
              ) : null}
            </section>
            <TimelineLegend />
          </div>
          {canEdit ? null : (
            <p className="text-xs text-muted-foreground max-sm:hidden">{READ_ONLY_NOTE}</p>
          )}
          <div className="sm:hidden">
            <MyTimelineList data={timeline} />
          </div>
        </main>
      )}
    </OwnScheduleEditing>
  );
}
