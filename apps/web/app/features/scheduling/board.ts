import type { ProjectStatus, ProjectType } from '@arv/contracts/projects';
import type {
  AllocationBar,
  Board,
  BoardAllocation,
  BoardCell,
  BoardRow,
  LeaveBar,
} from '@arv/contracts/scheduling';

/** Sees every resource's schedule (AC-01). */
export const VIEW_WHOLE_BOARD = 'scheduling:view-whole-board';
/** Changes allocations; also opens the board (AC-03). */
export const EDIT_ALLOCATIONS = 'scheduling:edit-allocations';
/** Sees leave types instead of «away» (AC-29). */
export const SEE_LEAVE_REASONS = 'scheduling:see-leave-reasons';
/** Sees employment ends and needing-attention marks (AC-22). */
export const MANAGE_EMPLOYEE_RECORDS = 'org:manage-employee-records';

/** The window size, 1 to 12 weeks (OpenAPI `WindowWeeks`); the board opens on 12. */
export const MAX_WEEKS = 12;
/** The zoom presets: they only set `weeks` (PRD §8 may add «Days» later). */
export const ZOOMS: ReadonlyArray<readonly [number, string]> = [
  [1, '1 week'],
  [4, '4 weeks'],
  [12, '12 weeks'],
];
/** How far back (months) and ahead (weeks from the current week) the window may go (AC-01). */
export const MONTHS_BACK = 12;
export const WEEKS_AHEAD = 52;

export type BoardView = 'people' | 'project';

/**
 * The board's zoom (schedule-daily-view ADR-0001): week columns, or day columns over 1 to 4 weeks
 * (`zoom=day`). Both read the same `from`, `weeks`, `team`, `project` and `view`.
 */
export type BoardZoom = 'week' | 'day';
/** The day view's window: 2 weeks by default, 1 to 4 (schedule-daily-view AC-02). */
export const DAY_WEEKS = 2;
export const DAY_ZOOMS: ReadonlyArray<readonly [number, string]> = [
  [1, '1 week'],
  [2, '2 weeks'],
  [3, '3 weeks'],
  [4, '4 weeks'],
];
/** The number of weeks a zoom opens on. */
export const defaultWeeks = (zoom: BoardZoom) => (zoom === 'day' ? DAY_WEEKS : MAX_WEEKS);

/**
 * The «who's free» drawer's query (`freeWeeks`, `minFreeHours`). Kept as the raw strings from the
 * URL: the api checks them and answers every bad value with the one AC-05 message.
 */
export type FreeParams = { readonly weeks: string; readonly minFreeHours: string };

/** What the drawer asks first: AC-04's «at least 16 free hours over the next 2 weeks». */
export const FREE_DEFAULTS: FreeParams = { weeks: '2', minFreeHours: '16' };

/** The board's state, all of it in the URL (ADR-0002). */
export type BoardParams = {
  /** The first week's Monday, or none for the current week. */
  readonly from: string | null;
  readonly weeks: number;
  readonly team: string | null;
  readonly project: string | null;
  readonly view: BoardView;
  /** Week or day columns; `weeks` counts weeks either way. */
  readonly zoom: BoardZoom;
  /** The «who's free» drawer, open when set (`free=1`); it ignores the window and filters. */
  readonly free: FreeParams | null;
};

/** A team or project the filters offer. */
export type FilterOption = {
  readonly id: string;
  readonly name: string;
  readonly type?: ProjectType;
  readonly status?: ProjectStatus;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A real calendar date `YYYY-MM-DD`. */
export const isIsoDate = (value: string) =>
  ISO_DATE.test(value) && toIso(Date.parse(`${value}T00:00:00Z`)) === value;

/**
 * Reads the board's search params. A value that can't be right (a malformed date, a weeks count
 * outside 1–12, a filter that is not an id) is dropped, so the board falls back to its default.
 * On the day zoom any whole number of weeks is kept: one outside 1–4 is a link the api refuses
 * with the allowed range (schedule-daily-view AC-03), not one to quietly correct.
 */
export function parseBoardParams(search: URLSearchParams): BoardParams {
  const from = search.get('from') ?? '';
  const rawWeeks = search.get('weeks')?.trim() ?? '';
  const weeks = rawWeeks === '' ? Number.NaN : Number(rawWeeks);
  const team = search.get('team') ?? '';
  const project = search.get('project') ?? '';
  const zoom: BoardZoom = search.get('zoom') === 'day' ? 'day' : 'week';
  return {
    from: isIsoDate(from) ? mondayOf(from) : null,
    weeks:
      zoom === 'day'
        ? Number.isInteger(weeks)
          ? weeks
          : DAY_WEEKS
        : Number.isInteger(weeks) && weeks >= 1 && weeks <= MAX_WEEKS
          ? weeks
          : MAX_WEEKS,
    team: UUID.test(team) ? team : null,
    project: UUID.test(project) ? project : null,
    view: search.get('view') === 'project' ? 'project' : 'people',
    zoom,
    free: search.has('free')
      ? {
          weeks: search.get('freeWeeks') ?? FREE_DEFAULTS.weeks,
          minFreeHours: search.get('minFreeHours') ?? FREE_DEFAULTS.minFreeHours,
        }
      : null,
  };
}

/** The board's URL for `params` with `patch` applied; defaults stay out of the URL. */
export function boardHref(params: BoardParams, patch: Partial<BoardParams> = {}): string {
  const next = { ...params, ...patch };
  const search = new URLSearchParams();
  if (next.zoom === 'day') search.set('zoom', 'day');
  if (next.from) search.set('from', next.from);
  if (next.weeks !== defaultWeeks(next.zoom)) search.set('weeks', String(next.weeks));
  if (next.team) search.set('team', next.team);
  if (next.project) search.set('project', next.project);
  if (next.view !== 'people') search.set('view', next.view);
  if (next.free) {
    search.set('free', '1');
    search.set('freeWeeks', next.free.weeks);
    search.set('minFreeHours', next.free.minFreeHours);
  }
  const query = search.toString();
  return query ? `?${query}` : '?';
}

/** `?from=…&weeks=…` for the window; defaults stay out of the URL (ADR-0002). */
export function myScheduleHref(window: { from: string | null; weeks: number }): string {
  const search = new URLSearchParams();
  if (window.from) search.set('from', window.from);
  if (window.weeks !== MAX_WEEKS) search.set('weeks', String(window.weeks));
  const query = search.toString();
  return query ? `?${query}` : '?';
}

// ---------- dates (ISO strings, UTC arithmetic) ----------

const DAY = 86_400_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const toTime = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const toIso = (time: number) => new Date(time).toISOString().slice(0, 10);

export const addDays = (iso: string, days: number) => toIso(toTime(iso) + days * DAY);

/** The Monday of `iso`'s week (ISO weeks start on Monday). */
export function mondayOf(iso: string): string {
  const dow = (new Date(toTime(iso)).getUTCDay() + 6) % 7;
  return addDays(iso, -dow);
}

/** The ISO week number. */
export function isoWeek(iso: string): number {
  const thursday = addDays(mondayOf(iso), 3);
  const yearStart = Date.UTC(Number(thursday.slice(0, 4)), 0, 1);
  return Math.floor((toTime(thursday) - yearStart) / DAY / 7) + 1;
}

/** «16 Nov». */
export const dayMonth = (iso: string) =>
  `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** 0 = Monday … 6 = Sunday. */
export const weekdayIndex = (iso: string) => (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7;

/** «Mon». */
export const weekdayShort = (iso: string) => WEEKDAYS[weekdayIndex(iso)] ?? '';

/** «16–22 Nov», or «30 Nov – 6 Dec» across a month. */
export function weekRange(monday: string): string {
  const sunday = addDays(monday, 6);
  return monday.slice(5, 7) === sunday.slice(5, 7)
    ? `${Number(monday.slice(8, 10))}–${dayMonth(sunday)}`
    : `${dayMonth(monday)} – ${dayMonth(sunday)}`;
}

/** «W47 2026». */
export const weekName = (monday: string) => `W${isoWeek(monday)} ${addDays(monday, 3).slice(0, 4)}`;

/** The same day `months` months earlier, clamped to the month's last day (as the api counts). */
function monthsBefore(iso: string, months: number): string {
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7)) - 1 - months;
  const d = Number(iso.slice(8, 10));
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return toIso(Date.UTC(y, m, Math.min(d, last)));
}

/** The first and last Monday a window may start on, so its weeks stay in range (AC-01). */
export function windowLimits(today: string, weeks: number) {
  const current = mondayOf(today);
  return {
    earliest: mondayOf(monthsBefore(today, MONTHS_BACK)),
    latest: addDays(current, 7 * (WEEKS_AHEAD - weeks + 1)),
  };
}

/**
 * `from` moved back to the latest first week a window of `weeks` may start on, so a link that
 * changes the zoom or the window's size never points past 52 weeks ahead (AC-01, AC-03).
 */
export function clampFrom(today: string, from: string, weeks: number): string {
  const { latest } = windowLimits(today, weeks);
  return from > latest ? latest : from;
}

/** Prev / today / next targets: a week at a time, kept inside the limits; null when disabled. */
export function windowNav(today: string, from: string, weeks: number) {
  const { earliest, latest } = windowLimits(today, weeks);
  const current = mondayOf(today);
  const prev = addDays(from, -7);
  const next = addDays(from, 7);
  return {
    prev: prev >= earliest ? prev : null,
    next: next <= latest ? next : null,
    today: from === current ? null : current,
  };
}

/** «W47 2026 – W6 2027», or for one week «W47 · 16–22 Nov 2026». */
export function windowLabel(weeks: ReadonlyArray<string>): string {
  const first = weeks[0];
  const last = weeks[weeks.length - 1];
  if (!first || !last) return '';
  if (weeks.length === 1) {
    return `W${isoWeek(first)} · ${weekRange(first)} ${addDays(first, 6).slice(0, 4)}`;
  }
  return `${weekName(first)} – ${weekName(last)}`;
}

/**
 * The day view's window: «W47–W48 · 16–29 Nov 2026», one week «W48 · 23–29 Nov 2026», across a
 * month «W49–W1 · 30 Nov – 10 Jan 2027» (the year of the last day).
 */
export function dayWindowLabel(weeks: ReadonlyArray<string>): string {
  const first = weeks[0];
  const last = weeks[weeks.length - 1];
  if (!first || !last) return '';
  const end = addDays(last, 6);
  const range =
    first.slice(0, 7) === end.slice(0, 7)
      ? `${Number(first.slice(8, 10))}–${dayMonth(end)}`
      : `${dayMonth(first)} – ${dayMonth(end)}`;
  const w0 = isoWeek(first);
  const w1 = isoWeek(last);
  return `${w0 === w1 ? `W${w0}` : `W${w0}–W${w1}`} · ${range} ${end.slice(0, 4)}`;
}

// ---------- figures ----------

/** Hours for display: minutes are exact (ADR-0009), shown to one decimal, «7.5», «40». */
export function hours(minutes: number): string {
  const h = Math.round((minutes / 60) * 10) / 10;
  return Number.isInteger(h) ? String(h) : h.toFixed(1);
}

export type CellKind =
  | 'free'
  | 'partly-booked'
  | 'fully-booked'
  | 'overbooked'
  | 'non-working'
  | 'incomplete-record'
  | 'needs-attention';

/** A cell's kind, plus «away»: a leave day on the day view (schedule-daily-view AC-01). */
export type StateKind = CellKind | 'away';

/** The text label of each state: never colour alone (sad §8 Accessibility, QS-7). */
export const STATE_LABEL: Record<StateKind, string> = {
  free: 'Free',
  'partly-booked': 'Partly booked',
  'fully-booked': 'Fully booked',
  overbooked: 'Overbooked',
  'non-working': 'Non-working',
  'incomplete-record': 'Incomplete record',
  'needs-attention': 'Needs attention',
  away: 'Away',
};

/** What one week cell shows: the state, «allocated/capacity» and the notes under it. */
export type CellView = {
  readonly kind: CellKind;
  readonly label: string;
  /** «24/40», «0/40», «—» (non-working) or «?» (capacity unknown). */
  readonly figure: string;
  /** «+8h over», «Wed +8h», «Over on 3 days», «Capacity unknown», «Past end date». */
  readonly note: string | null;
  /** «Away · 3d». */
  readonly away: string | null;
  /** Booked share of capacity, 0–100, for the thin bar. */
  readonly fill: number;
  /** The whole cell in words, for the accessible name and tooltip. */
  readonly description: string;
};

/** A day's hours over, rounded up to the tenth so a sliver over never reads «+0h». */
const hoursOverText = (minutes: number) => hours(Math.ceil(minutes / 6) * 6);

/**
 * The note of a week overbooked only by its days (schedule-daily-view AC-06): its own hours are
 * within capacity, so it names the days and their hours over instead (design V3): «Wed +8h»,
 * «Wed +8h, Fri +2h», «Over on 3 days». Without the days' hours (an older read) it names the days
 * alone: «Over on Wed».
 */
const overOnDays = (cell: BoardCell): string | null => {
  const days = cell.overbookedDays ?? [];
  if (days.length === 0) return null;
  if (days.length > 2) return `Over on ${days.length} days`;
  const over = new Map((cell.daysOver ?? []).map((day) => [day.date, day.overMinutes]));
  if (days.every((day) => over.has(day))) {
    return days
      .map((day) => `${weekdayShort(day)} +${hoursOverText(over.get(day) ?? 0)}h`)
      .join(', ');
  }
  return `Over on ${days.map(weekdayShort).join(', ')}`;
};

export function cellView(cell: BoardCell): CellView {
  const allocated = hours(cell.allocatedMinutes);
  const capacity = cell.capacityMinutes === null ? null : hours(cell.capacityMinutes);
  const kind: CellKind =
    cell.state === 'partly-booked' &&
    cell.capacityMinutes !== null &&
    cell.allocatedMinutes >= cell.capacityMinutes
      ? 'fully-booked'
      : cell.state;
  const label = STATE_LABEL[kind];
  const away = cell.leaveDays > 0 ? `Away · ${cell.leaveDays}d` : null;
  let figure = `${allocated}/${capacity ?? '?'}`;
  let note: string | null = null;
  if (kind === 'non-working') figure = '—';
  if (kind === 'incomplete-record') {
    figure = '?';
    note = 'Capacity unknown';
  }
  if (kind === 'overbooked' && cell.capacityMinutes !== null) {
    note =
      cell.allocatedMinutes > cell.capacityMinutes
        ? `+${hours(cell.allocatedMinutes - cell.capacityMinutes)}h over`
        : overOnDays(cell);
  }
  if (kind === 'needs-attention') note = 'Past end date';
  const fill =
    cell.capacityMinutes && cell.capacityMinutes > 0
      ? Math.min(100, Math.round((cell.allocatedMinutes / cell.capacityMinutes) * 100))
      : 0;
  const parts = [
    label,
    kind === 'non-working' || kind === 'incomplete-record' ? null : `${allocated}h of ${capacity}h`,
    note && kind !== 'incomplete-record' ? note : null,
    kind === 'incomplete-record' ? 'capacity unknown' : null,
    cell.leaveDays > 0 ? `away ${cell.leaveDays} ${cell.leaveDays === 1 ? 'day' : 'days'}` : null,
  ];
  return {
    kind,
    label,
    figure,
    note,
    away,
    fill,
    description: parts.filter(Boolean).join(' · '),
  };
}

/** Minutes of one allocation in one week. */
export const minutesIn = (allocation: BoardAllocation, weekStart: string) =>
  allocation.minutesPerWeek.find((w) => w.weekStart === weekStart)?.minutes ?? 0;

/** The name an allocation shows: its project, or «Away» for leave the viewer may not name (AC-29). */
export const allocationName = (allocation: BoardAllocation) => allocation.project?.name ?? 'Away';

// ---------- by people (AC-01) ----------

export const NO_TEAM = 'No team';

/** A team's total in one week: «120/160», and how many people are overbooked. */
export type GroupTotal = { readonly figure: string; readonly over: number; readonly title: string };

/** What grouping by team reads of a person row: the person and their week cells. */
type TeamRow = Pick<BoardRow, 'employee' | 'cells'>;

export type TeamGroup<R extends TeamRow = BoardRow> = {
  readonly name: string;
  readonly rows: ReadonlyArray<R>;
  readonly totals: ReadonlyArray<GroupTotal>;
};

/** Rows by team, teams by name, «No team» last (AC-06: the team is optional). */
export function groupByTeam<R extends TeamRow>(board: {
  readonly weeks: ReadonlyArray<string>;
  readonly rows: ReadonlyArray<R>;
}): ReadonlyArray<TeamGroup<R>> {
  const byTeam = new Map<string, R[]>();
  for (const row of board.rows) {
    const name = row.employee.team?.name ?? NO_TEAM;
    byTeam.set(name, [...(byTeam.get(name) ?? []), row]);
  }
  return [...byTeam.entries()]
    .sort(([a], [b]) =>
      a === NO_TEAM ? 1 : b === NO_TEAM ? -1 : a.localeCompare(b, 'en', { sensitivity: 'base' }),
    )
    .map(([name, rows]) => ({
      name,
      rows: [...rows].sort((a, b) => a.employee.fullName.localeCompare(b.employee.fullName, 'en')),
      totals: board.weeks.map((week, i) => {
        let allocated = 0;
        let capacity = 0;
        let over = 0;
        let unknown = 0;
        for (const row of rows) {
          const cell = row.cells[i];
          if (!cell) continue;
          allocated += cell.allocatedMinutes;
          if (cell.capacityMinutes === null) unknown++;
          else capacity += cell.capacityMinutes;
          if (cell.state === 'overbooked') over++;
        }
        return {
          figure: `${hours(allocated)}/${hours(capacity)}`,
          over,
          title: `${name}, ${weekName(week)}: ${hours(allocated)}h booked of ${hours(capacity)}h${
            unknown ? ` (${unknown} with unknown capacity)` : ''
          }`,
        };
      }),
    }));
}

// ---------- by project (AC-02b) ----------

export const TYPE_ORDER: ReadonlyArray<ProjectType> = [
  'client',
  'internal',
  'bench',
  'training',
  'leave',
];

export const TYPE_LABEL: Record<ProjectType, string> = {
  client: 'Client',
  internal: 'Internal',
  bench: 'Bench',
  training: 'Training',
  leave: 'Leave',
};

/** One resource's week in a project group: hours on the project beside the whole-week state. */
export type ProjectCell = {
  /** Hours on this project, or null when none this week. */
  readonly hours: string | null;
  /** For leave groups: «Away · 2d» (or hours when the days can't be told apart). */
  readonly away: string | null;
  readonly week: CellView;
};

export type ProjectGroupRow = {
  readonly row: BoardRow;
  readonly cells: ReadonlyArray<ProjectCell>;
};

export type ProjectGroup = {
  /** A project id, or «away» for the one group of leave the viewer may not name. */
  readonly key: string;
  readonly name: string;
  readonly type: ProjectType | null;
  readonly leave: boolean;
  readonly rows: ReadonlyArray<ProjectGroupRow>;
  /** Hours per week (leave excluded: leave groups show days away instead). */
  readonly totals: ReadonlyArray<string>;
};

const AWAY_KEY = 'away';

/**
 * The same board response regrouped by project (AC-02b): work projects by type then name, leave
 * after them; leave the viewer may not name (`project: null`) all goes into one «Away» group
 * (AC-29). Grouping is a view of the board's data, not another query.
 */
export function groupByProject(board: Board): ReadonlyArray<ProjectGroup> {
  type Acc = {
    key: string;
    name: string;
    type: ProjectType | null;
    leave: boolean;
    byRow: Map<BoardRow, BoardAllocation[]>;
  };
  const groups = new Map<string, Acc>();
  for (const row of board.rows) {
    for (const allocation of row.allocations) {
      const key = allocation.project?.id ?? AWAY_KEY;
      let group = groups.get(key);
      if (!group) {
        group = {
          key,
          name: allocationName(allocation),
          type: allocation.project?.type ?? null,
          leave: allocation.away,
          byRow: new Map(),
        };
        groups.set(key, group);
      }
      group.byRow.set(row, [...(group.byRow.get(row) ?? []), allocation]);
    }
  }

  // Leave groups a resource has in each week: when more than one, days can't be split by type.
  const leaveGroupsIn = (row: BoardRow, week: string) =>
    [...groups.values()].filter(
      (g) => g.leave && (g.byRow.get(row) ?? []).some((a) => minutesIn(a, week) > 0),
    ).length;

  const rank = (g: Acc) => (g.type === null ? TYPE_ORDER.length : TYPE_ORDER.indexOf(g.type));
  return [...groups.values()]
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'en'))
    .map((group) => {
      const rows = [...group.byRow.entries()]
        .sort(([a], [b]) => a.employee.fullName.localeCompare(b.employee.fullName, 'en'))
        .map(([row, allocations]) => ({
          row,
          cells: board.weeks.map((week, i): ProjectCell => {
            const cell = row.cells[i];
            const minutes = allocations.reduce((sum, a) => sum + minutesIn(a, week), 0);
            const weekView = cell ? cellView(cell) : cellView(emptyCell(week));
            if (!group.leave) {
              return {
                hours: minutes > 0 ? `${hours(minutes)}h` : null,
                away: null,
                week: weekView,
              };
            }
            const days = cell?.leaveDays ?? 0;
            const away =
              minutes <= 0 && days === 0
                ? null
                : days > 0 && leaveGroupsIn(row, week) <= 1
                  ? `Away · ${days}d`
                  : `Away · ${hours(minutes)}h`;
            return { hours: null, away, week: weekView };
          }),
        }));
      const totals = board.weeks.map((week, i) => {
        if (group.leave) {
          const days = rows.reduce(
            (sum, r) => sum + (r.cells[i]?.away ? (r.row.cells[i]?.leaveDays ?? 0) : 0),
            0,
          );
          return days > 0 ? `${days}d away` : '';
        }
        const minutes = [...group.byRow.values()]
          .flat()
          .reduce((sum, a) => sum + minutesIn(a, week), 0);
        return minutes > 0 ? `${hours(minutes)}h` : '';
      });
      return {
        key: group.key,
        name: group.name,
        type: group.type,
        leave: group.leave,
        rows,
        totals,
      };
    });
}

const emptyCell = (weekStart: string): BoardCell => ({
  weekStart,
  state: 'non-working',
  allocatedMinutes: 0,
  capacityMinutes: 0,
  leaveDays: 0,
});

// ---------- project rows on the weeks board (schedule-effort-allocations D-15, AC-14) ----------

/** Every day of the window, the first week's Monday to the last week's Sunday: 7 per week column. */
export const windowDays = (weeks: ReadonlyArray<string>): ReadonlyArray<string> =>
  weeks.flatMap((monday) => Array.from({ length: 7 }, (_, i) => addDays(monday, i)));

/** Where a bar lies on the window's days: the first day's index and how many days it covers. */
export type DayPlace = { readonly start: number; readonly span: number };

/** The last day a span works on: an end at midnight belongs to the day before. */
export const lastWorkDay = (span: Pick<AllocationBar, 'startsAt' | 'endsAt'>) =>
  span.endsAt.minute === 0 && span.endsAt.date > span.startsAt.date
    ? addDays(span.endsAt.date, -1)
    : span.endsAt.date;

/** Days `first` … `last` clipped to the window; null when none of them is in it. */
export function placeDays(
  days: ReadonlyArray<string>,
  first: string,
  last: string,
): DayPlace | null {
  const from = days[0];
  const to = days[days.length - 1];
  if (from === undefined || to === undefined || last < from || first > to) return null;
  const start = days.indexOf(first < from ? from : first);
  const end = days.indexOf(last > to ? to : last);
  return start < 0 || end < start ? null : { start, span: end - start + 1 };
}

/**
 * A work bar on the weeks board: from its start's day to its last working day, clipped to the
 * window. Positions count days, so a bar from Wednesday to the next Tuesday starts 2/7 into its
 * first week and ends 2/7 into the next; the gesture layer steps it by working days (D-13).
 */
export const workPlace = (days: ReadonlyArray<string>, bar: AllocationBar) =>
  placeDays(days, bar.startsAt.date, lastWorkDay(bar));

/** A leave bar on the weeks board: its whole days, clipped to the window (D-11). */
export const leavePlace = (days: ReadonlyArray<string>, leave: LeaveBar) =>
  placeDays(days, leave.startsOn, leave.endsOn);

/**
 * The part of a work bar past the employment end or the project close date (D-17, AC-08): from its
 * first marked piece in the window to the bar's end, as a share of the bar (0–1 from its left
 * edge). Null when no piece in the window is marked, or the viewer may not see the mark (AC-22).
 */
export function overflowShare(
  days: ReadonlyArray<string>,
  bar: AllocationBar,
): { readonly left: number } | null {
  const place = workPlace(days, bar);
  const first = bar.pieces.find((p) => p.needsAttention === true);
  if (!place || !first) return null;
  const index = days.indexOf(first.date);
  if (index < 0) return null;
  return { left: Math.min(1, Math.max(0, (index - place.start) / place.span)) };
}

/** Placed items in lanes: an item takes the first lane free on all its days (old date-range rows can overlap). */
export function dayLanes<T>(
  placed: ReadonlyArray<{ readonly item: T; readonly place: DayPlace }>,
): ReadonlyArray<ReadonlyArray<{ readonly item: T; readonly place: DayPlace }>> {
  const sorted = [...placed].sort(
    (a, b) => a.place.start - b.place.start || b.place.span - a.place.span,
  );
  const lanes: Array<Array<{ readonly item: T; readonly place: DayPlace }>> = [];
  for (const p of sorted) {
    const lane = lanes.find((l) => {
      const last = l[l.length - 1];
      return last !== undefined && last.place.start + last.place.span <= p.place.start;
    });
    if (lane) lane.push(p);
    else lanes.push([p]);
  }
  return lanes;
}

/** «16 Nov» chip on a row whose employment ends in or before the window's end (AC-21). */
export const endsWithin = (row: Pick<BoardRow, 'employmentEnd'>, board: Pick<Board, 'to'>) =>
  row.employmentEnd !== null && row.employmentEnd <= board.to ? row.employmentEnd : null;
