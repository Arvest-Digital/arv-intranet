import { SchedulingErrorCodes } from '@arv/contracts/scheduling';
import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react';
import { data, Link } from 'react-router';
import type { ApiResult } from '~/shared/lib/api.server';
import { refusalResponse } from '~/shared/lib/refusal.server';
import { getSessionToken } from '~/shared/lib/session.server';
import { Button, buttonVariants } from '~/shared/ui/button';
import {
  clampFrom,
  isIsoDate,
  MAX_WEEKS,
  mondayOf,
  myScheduleHref,
  parseBoardParams,
  windowLabel,
  windowNav,
} from '../board';
import { BoardLegend } from '../components/board-legend';
import { WindowOutOfRange } from '../components/board-states';
import { Segmented } from '../components/board-toolbar';
import {
  MyAllocations,
  MyDayCards,
  MyDayGrid,
  MyWeekCards,
  MyWeekStrip,
  NotSetUp,
} from '../components/my-schedule';
import { getMyDayView, schedulingGateway } from '../scheduling.server';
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
 * AC-18's explanation, in either zoom (AC-04).
 */
export async function loader({ request, context }: Route.LoaderArgs) {
  const search = new URL(request.url).searchParams;
  const api = context.cloudflare.env.API;
  const token = await getSessionToken(request);
  const today = new Date().toISOString().slice(0, 10);

  if (search.get('zoom') === 'day') {
    const params = parseDayParams(search);
    const weeks = params.weeks ?? (isPhone(request.headers) ? DAY_WEEKS_PHONE : DAY_WEEKS_DEFAULT);
    const view = await getMyDayView(api, token, { from: params.from, weeks });
    if (!view.ok) return failed(view, request);
    return { kind: 'days' as const, params, weeks, today, view: view.value };
  }

  const { from, weeks } = parseBoardParams(search);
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
 * Weeks | Days: switching keeps the first week (AC-01); each zoom opens on its default size. Near
 * the 52-weeks-ahead limit the first week moves back so the larger window still fits (AC-03), as on
 * the board. The day zoom is clamped for its two-week desktop default, which also fits a phone's one.
 */
function ZoomSwitch({ zoom, from, today }: { zoom: 'week' | 'day'; from: string; today: string }) {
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
    <>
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
    </>
  );
}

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

  if (loaderData.kind === 'days') {
    const { view, today, weeks, params } = loaderData;
    const nav = windowNav(today, view.from, weeks);
    const team = view.row.employee.team?.name ?? 'No team';
    return (
      <main className="flex flex-col gap-4">
        <Heading>
          {view.row.employee.fullName} · {team}
          <span className="sm:hidden"> · read-only</span>
        </Heading>
        <div className="flex flex-wrap items-center gap-1">
          <ZoomSwitch zoom="day" from={view.from} today={today} />
          <span aria-hidden="true" className="mx-1 h-5 w-px bg-border" />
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
        </div>
        <div className="flex flex-col overflow-hidden rounded-lg border border-border bg-background [--namew:248px] max-sm:hidden">
          {/* Read only, so nothing inside takes the focus: the region itself is the tab stop
              that lets the keyboard scroll it (WCAG 2.1.1). */}
          <section
            aria-label="My days"
            // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region needs a tab stop
            tabIndex={0}
            className="overflow-x-auto outline-none focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:ring-inset"
          >
            <MyDayGrid view={view} today={today} />
          </section>
          <BoardLegend showAttention={false} zoom="day" />
        </div>
        <div className="sm:hidden">
          <MyDayCards view={view} today={today} />
        </div>
        <div className="max-sm:hidden">
          <MyAllocations schedule={{ allocations: view.row.allocations, weeks: view.weeks }} />
        </div>
      </main>
    );
  }

  const { schedule, today, weeks } = loaderData;
  const currentMonday = mondayOf(today);
  const nav = windowNav(today, schedule.from, weeks);
  const team = schedule.employee.team?.name ?? 'No team';

  return (
    <main className="flex flex-col gap-4">
      <Heading>
        {schedule.employee.fullName} · {team}
        <span className="sm:hidden"> · read-only</span>
      </Heading>
      <div className="flex flex-wrap items-center gap-1">
        <ZoomSwitch zoom="week" from={schedule.from} today={today} />
        <span aria-hidden="true" className="mx-1 h-5 w-px bg-border" />
        <WindowSteps
          nav={nav}
          href={(from) => myScheduleHref({ from, weeks })}
          label={windowLabel(schedule.weeks)}
        />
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
  );
}
