import { ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, UserSearchIcon } from 'lucide-react';
import { useId } from 'react';
import { Link, useNavigate } from 'react-router';
import { cn } from '~/shared/lib/utils';
import { Button, buttonVariants } from '~/shared/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '~/shared/ui/dropdown-menu';
import {
  addDays,
  type BoardParams,
  type BoardZoom,
  boardHref,
  clampFrom,
  DAY_ZOOMS,
  dayWindowLabel,
  defaultWeeks,
  type FilterOption,
  FREE_DEFAULTS,
  TYPE_LABEL,
  windowLabel,
  windowNav,
  ZOOMS,
} from '../board';
import { timelineHref } from '../timeline';

export const segClass =
  'inline-flex h-8 items-center gap-0.5 rounded-md border border-border bg-background p-0.5';
export const segItemClass = (active: boolean) =>
  cn(
    'inline-flex h-[26px] items-center justify-center rounded-sm px-2.5 text-[13px] font-medium text-muted-foreground outline-none transition-colors duration-150 ease-out hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/30',
    active && 'bg-secondary text-foreground',
  );

/**
 * A segmented control of links: each option is a URL (ADR-0002). Options are data, so a later
 * «Days» zoom (PRD §8) is one more entry.
 */
export function Segmented({
  label,
  options,
  className,
}: {
  label: string;
  options: ReadonlyArray<{
    readonly key: string;
    readonly label: string;
    readonly href: string;
    readonly active: boolean;
  }>;
  className?: string;
}) {
  return (
    <nav aria-label={label} className={cn(segClass, className)}>
      {options.map((option) => (
        <Link
          key={option.key}
          to={option.href}
          aria-current={option.active ? 'true' : undefined}
          className={segItemClass(option.active)}
          preventScrollReset
        >
          {option.label}
        </Link>
      ))}
    </nav>
  );
}

/**
 * Previous / today / next as links; a disabled one is a disabled button (no URL to go to). At a
 * window limit, `limit` says why there is no further step (schedule-daily-view AC-02).
 */
export function NavStep({
  to,
  label,
  limit,
  children,
}: {
  to: string | null;
  label?: string;
  limit?: string;
  children: React.ReactNode;
}) {
  const size = label ? 'icon-sm' : 'sm';
  const limitId = useId();
  if (to === null) {
    const button = (
      <Button
        variant="outline"
        size={size}
        aria-label={label}
        aria-describedby={limit ? limitId : undefined}
        disabled
      >
        {children}
      </Button>
    );
    if (!limit) return button;
    // A disabled button gets no pointer events, so the reason sits on its wrapper.
    return (
      <span title={limit} className="inline-flex">
        {button}
        <span id={limitId} className="sr-only">
          {limit}
        </span>
      </span>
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

/** A single-choice filter (the api narrows by one team and / or one project, AC-02). */
function FilterMenu({
  label,
  value,
  sections,
  note,
  onChange,
}: {
  label: string;
  value: string | null;
  sections: ReadonlyArray<{
    readonly heading: string;
    readonly options: ReadonlyArray<FilterOption>;
  }>;
  note?: string;
  onChange: (id: string | null) => void;
}) {
  const all = sections.flatMap((s) => s.options);
  const current = all.find((o) => o.id === value);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        // Named by its visible text, «Team All» (WCAG 2.5.3, label in name).
        render={<Button variant="outline" size="sm" />}
      >
        <span className="font-normal text-muted-foreground">{label}</span>{' '}
        <span className="max-w-40 truncate">{current?.name ?? 'All'}</span>
        <ChevronDownIcon aria-hidden="true" className="text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-96 w-64">
        <DropdownMenuRadioGroup
          value={value ?? ''}
          onValueChange={(next: string) => onChange(next === '' ? null : next)}
        >
          <DropdownMenuRadioItem value="">All</DropdownMenuRadioItem>
          {sections.map((section) =>
            section.options.length === 0 ? null : (
              <DropdownMenuGroup key={section.heading}>
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="px-3 py-1.5 text-xs text-muted-foreground">
                  {section.heading}
                </DropdownMenuLabel>
                {section.options.map((option) => (
                  <DropdownMenuRadioItem key={option.id} value={option.id}>
                    <span className="truncate">{option.name}</span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuGroup>
            ),
          )}
        </DropdownMenuRadioGroup>
        {note ? <p className="px-3 pt-1 pb-2 text-xs text-muted-foreground">{note}</p> : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The team and project filters (AC-02), shared by the board and the timeline
 * (schedule-daily-view AC-21); leave projects only for viewers who may see leave types (AC-29, the
 * api leaves them out too).
 */
export function ScheduleFilters({
  filters,
  teams,
  projects,
  canSeeLeaveReasons,
  onChange,
}: {
  filters: { readonly team: string | null; readonly project: string | null };
  teams: ReadonlyArray<FilterOption>;
  projects: ReadonlyArray<FilterOption>;
  canSeeLeaveReasons: boolean;
  onChange: (patch: { team?: string | null; project?: string | null }) => void;
}) {
  const offered = canSeeLeaveReasons ? projects : projects.filter((p) => p.type !== 'leave');
  const filtered = filters.team !== null || filters.project !== null;
  return (
    <div className="flex flex-wrap items-center gap-1">
      <FilterMenu
        label="Team"
        value={filters.team}
        sections={[{ heading: 'Teams', options: teams }]}
        onChange={(team) => onChange({ team })}
      />
      <FilterMenu
        label="Project"
        value={filters.project}
        sections={projectSections(offered)}
        note={
          canSeeLeaveReasons
            ? undefined
            : 'Leave shows as «Away». Leave types are hidden for your role.'
        }
        onChange={(project) => onChange({ project })}
      />
      {filtered ? (
        <Button variant="ghost" size="sm" onClick={() => onChange({ team: null, project: null })}>
          Clear filters
        </Button>
      ) : null}
    </div>
  );
}

/** Project filter sections: open projects by type, then closed ones. */
function projectSections(projects: ReadonlyArray<FilterOption>) {
  const open = projects.filter((p) => p.status !== 'closed');
  const byType = (['client', 'internal', 'bench', 'training', 'leave'] as const).map((type) => ({
    heading: TYPE_LABEL[type],
    options: open.filter((p) => p.type === type),
  }));
  return [...byType, { heading: 'Closed', options: projects.filter((p) => p.status === 'closed') }];
}

/**
 * The board's toolbar: grouping (by people / by project, AC-02b), the zoom (weeks / days,
 * schedule-daily-view AC-01, keeping the first week, filters and grouping), the window (a week at
 * a time within the limits, AC-01; schedule-daily-view AC-02) with presets that only set `weeks`
 * (1, 4 or 12 weeks of week columns; 1 to 4 weeks of day columns), and the team / project filters
 * (AC-02), and «Who's free», which opens the free-list drawer (US-02). Every control is a URL
 * change; the loader does the rest (ADR-0002).
 */
export function BoardToolbar({
  params,
  from,
  weeks,
  today,
  teams,
  projects,
  canSeeLeaveReasons,
  actions,
}: {
  params: BoardParams;
  /** Editors' buttons before «Who's free»: «New allocation» (US-03). */
  actions?: React.ReactNode;
  /** The window's first Monday, as the api answered it. */
  from: string;
  weeks: ReadonlyArray<string>;
  today: string;
  teams: ReadonlyArray<FilterOption>;
  projects: ReadonlyArray<FilterOption>;
  canSeeLeaveReasons: boolean;
}) {
  const navigate = useNavigate();
  const nav = windowNav(today, from, params.weeks);
  const day = params.zoom === 'day';
  const noun = day ? 'The day view' : 'The board';
  // A longer window or the other zoom keeps the first week, moved back just enough to stay
  // inside 52 weeks ahead, so the window stays at the limit (schedule-daily-view AC-02).
  const windowHref = (zoom: BoardZoom, weeks: number) => {
    const clamped = clampFrom(today, from, weeks);
    return boardHref(params, { zoom, weeks, ...(clamped !== from ? { from: clamped } : {}) });
  };
  const go = (patch: Partial<BoardParams>) =>
    navigate(boardHref(params, patch), { preventScrollReset: true });
  // The one-day timeline (schedule-daily-view AC-21) opens on today when the window shows it,
  // otherwise on the window's first day, with the same filters.
  const last = addDays(from, 7 * weeks.length - 1);
  const timelineDay = from <= today && today <= last ? today : from;

  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
      <Segmented
        label="Group schedule"
        options={[
          {
            key: 'people',
            label: 'By people',
            href: boardHref(params, { view: 'people' }),
            active: params.view === 'people',
          },
          {
            key: 'project',
            label: 'By project',
            href: boardHref(params, { view: 'project' }),
            active: params.view === 'project',
          },
        ]}
      />
      <Segmented
        label="Zoom level"
        options={[
          {
            key: 'week',
            label: 'Weeks',
            href: windowHref('week', defaultWeeks('week')),
            active: !day,
          },
          { key: 'day', label: 'Days', href: windowHref('day', defaultWeeks('day')), active: day },
          {
            key: 'timeline',
            label: 'Day',
            href: timelineHref({ date: timelineDay, team: params.team, project: params.project }),
            active: false,
          },
        ]}
      />
      <span aria-hidden="true" className="mx-1 h-5 w-px bg-border max-sm:hidden" />
      <div className="flex flex-wrap items-center gap-1">
        <NavStep
          to={nav.prev === null ? null : boardHref(params, { from: nav.prev })}
          label="Previous week"
          limit={`${noun} goes back up to 12 months`}
        >
          <ChevronLeftIcon aria-hidden="true" />
        </NavStep>
        <NavStep to={nav.today === null ? null : boardHref(params, { from: null })}>Today</NavStep>
        <NavStep
          to={nav.next === null ? null : boardHref(params, { from: nav.next })}
          label="Next week"
          limit={`${noun} goes up to 52 weeks ahead`}
        >
          <ChevronRightIcon aria-hidden="true" />
        </NavStep>
        <span className="num mx-1 ml-2 text-[13px] whitespace-nowrap" aria-live="polite">
          {day ? dayWindowLabel(weeks) : windowLabel(weeks)}
        </span>
        <Segmented
          label={day ? 'Number of weeks' : 'Zoom: number of week columns'}
          // On a phone the day view keeps to its window and steps (schedule-daily-view design).
          className={cn('ml-2', day && 'max-sm:hidden')}
          options={(day ? DAY_ZOOMS : ZOOMS).map(([n, label]) => ({
            key: String(n),
            label,
            href: windowHref(params.zoom, n),
            active: params.weeks === n,
          }))}
        />
      </div>
      <span aria-hidden="true" className="mx-1 h-5 w-px bg-border max-sm:hidden" />
      <ScheduleFilters
        filters={params}
        teams={teams}
        projects={projects}
        canSeeLeaveReasons={canSeeLeaveReasons}
        onChange={go}
      />
      <div className="ml-auto flex flex-wrap items-center gap-2">
        {actions}
        <Link
          to={boardHref(params, { free: params.free ?? FREE_DEFAULTS })}
          preventScrollReset
          aria-haspopup="dialog"
          aria-expanded={params.free !== null}
          className={buttonVariants({ variant: 'outline', size: 'sm' })}
        >
          <UserSearchIcon aria-hidden="true" />
          Who’s free
        </Link>
      </div>
    </div>
  );
}
