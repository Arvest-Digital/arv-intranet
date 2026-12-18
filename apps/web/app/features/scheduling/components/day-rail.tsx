import type { TimeSpan } from '@arv/contracts/scheduling';
import { CircleIcon, ClockFadingIcon, TriangleAlertIcon } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { projectColorStyle } from '~/shared/lib/project-color';
import { cn } from '~/shared/lib/utils';
import { SegmentedFilter } from '~/shared/ui/segmented-filter';
import type { DayRail, RailPart } from '../day-rail';
import { type DayCellView, halfHours } from '../day-view';
import { clockOf, timeSpanText } from '../timeline';
import { plaqueDetail, plaqueHeadline, plaqueTone, StateIcon } from './board-cell';

// ---------- the rail's colour: neutral or the projects' (owner, 2026-12-18) ----------

export type RailColour = 'neutral' | 'project';

const STORAGE_KEY = 'arv.schedule.rail-colour';
const listeners = new Set<() => void>();

const readColour = (): RailColour => {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === 'project' ? 'project' : 'neutral';
  } catch {
    return 'neutral';
  }
};

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) listener();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

/**
 * The rail's colour, kept in this browser (a look, not data): neutral on the server and until the
 * reader picks projects. Every rail and the legend's switch read the same value.
 */
export function useRailColour(): readonly [RailColour, (colour: RailColour) => void] {
  const colour = useSyncExternalStore(subscribe, readColour, () => 'neutral' as const);
  const set = (next: RailColour) => {
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Storage may be off (private mode): the choice still holds until the page reloads.
    }
    for (const listener of listeners) listener();
  };
  return [colour, set] as const;
}

/** The switch under the timeline: the rail in one neutral tone or in its projects' colours. */
export function RailColourSwitch() {
  const [colour, setColour] = useRailColour();
  return (
    <SegmentedFilter
      label="Rail colour"
      choices={[
        ['neutral', 'Neutral'],
        ['project', 'Projects'],
      ]}
      value={colour}
      onChange={setColour}
    />
  );
}

// ---------- the rail ----------

type Place = (span: TimeSpan) => { left: string; width: string };

/** A span shorter than this has no room for its words: its time stays in the title. */
const LABEL_MINUTES = 45;

const hoursText = (minutes: number) => `${halfHours(minutes)}h`;

/** The look of a piece of work on the rail: one neutral tone, or its project's edge colour. */
function partLook(part: RailPart, colour: RailColour) {
  if (part.kind === 'over') return { className: 'top-[26px] h-2 bg-overload' };
  const style =
    colour === 'project'
      ? ({
          ...projectColorStyle(part.project.id),
          color: 'oklch(var(--project-edge-l) var(--project-edge-c) var(--project-hue, 250))',
        } as React.CSSProperties)
      : undefined;
  const tone = colour === 'project' ? undefined : 'text-chart-3';
  return part.kind === 'in'
    ? { className: cn('top-[26px] h-2 bg-current', tone), style }
    : {
        // Outside the window: the striped look the bars use for the same time.
        className: cn(
          'top-[27px] h-1.5 bg-[repeating-linear-gradient(90deg,currentColor_0_2px,transparent_2px_4px)]',
          tone,
        ),
        style,
      };
}

/**
 * The summary row's rail (variant A): the working window as a rail, the day's work on it at its
 * times (inside, outside by the clock, over the window), the free time inside it, and a notch
 * where the work reaches the day's capacity. Decoration only: the track under it keeps its
 * selection, and every mark carries its words for screen readers and in its title.
 */
export function DayRailMarks({
  rail,
  free,
  place,
}: {
  rail: DayRail;
  free: ReadonlyArray<TimeSpan>;
  place: Place;
}) {
  const [colour] = useRailColour();
  const { window } = rail;
  return (
    <>
      {window ? (
        <span
          aria-hidden="true"
          data-rail-window
          className={cn(
            'pointer-events-none absolute top-[25px] z-[1] h-2.5 rounded-sm ring-1 ring-border ring-inset',
            rail.away ? 'time-off-hatch' : 'bg-muted',
          )}
          style={place(window)}
        />
      ) : null}
      {rail.parts.map((part) => {
        const look = partLook(part, colour);
        return (
          <span
            key={`${part.startMinute}-${part.kind}`}
            aria-hidden="true"
            data-rail={part.kind}
            className={cn('pointer-events-none absolute z-[2] rounded-[2px]', look.className)}
            style={{ ...look.style, ...place(part) }}
          />
        );
      })}
      {free.map((span) => {
        const time = timeSpanText(span);
        const minutes = span.endMinute - span.startMinute;
        return (
          <span
            key={`free-${span.startMinute}`}
            data-mark="free"
            title={`Free ${time}`}
            className="pointer-events-none absolute top-1.5 z-[2] flex h-3.5 items-center justify-center gap-1 overflow-hidden text-xs leading-none whitespace-nowrap text-muted-foreground"
            style={place(span)}
          >
            <span className={minutes < LABEL_MINUTES ? 'sr-only' : 'contents'}>
              <CircleIcon aria-hidden="true" className="size-3 shrink-0" />
              Free <span className="num text-foreground">{hoursText(minutes)}</span>
            </span>
            <span className="sr-only"> {time}</span>
          </span>
        );
      })}
      {rail.runs.map((run) => {
        const minutes = run.endMinute - run.startMinute;
        const over = run.kind === 'over';
        const words = over ? `+${hoursText(minutes)} over` : `${hoursText(minutes)} outside hours`;
        const Icon = over ? TriangleAlertIcon : ClockFadingIcon;
        return (
          <span
            key={`run-${run.startMinute}`}
            data-rail-run={run.kind}
            title={`${words}, ${timeSpanText(run)}`}
            className={cn(
              'pointer-events-none absolute top-1.5 z-[2] flex h-3.5 items-center justify-center gap-1 overflow-hidden text-xs leading-none whitespace-nowrap',
              over ? 'font-medium text-overload' : 'text-muted-foreground',
            )}
            style={place(run)}
          >
            <span className={minutes < LABEL_MINUTES * 2 ? 'sr-only' : 'contents'}>
              <Icon aria-hidden="true" className="size-3 shrink-0" />
              <span className="num">{words}</span>
            </span>
          </span>
        );
      })}
      {rail.capacityAt !== null ? (
        <span
          data-capacity-at={clockOf(rail.capacityAt)}
          title={`Capacity used up at ${clockOf(rail.capacityAt)}`}
          className="pointer-events-none absolute top-[21px] z-[3] h-[18px] w-0.5 -translate-x-1/2 rounded-full bg-foreground"
          style={{ left: place({ startMinute: rail.capacityAt, endMinute: rail.capacityAt }).left }}
        >
          <span className="sr-only">Capacity used up at {clockOf(rail.capacityAt)}</span>
        </span>
      ) : null}
    </>
  );
}

/**
 * The day's figure on the rail: share and hours on the days' plaque tones («75%», «6/8», «+1h
 * over»), or the quiet figure where there is no share («0/8», «?»). It stands after the window or
 * the last work and, sticky, stays in view while the axis scrolls: never under the sticky name
 * column, never past the right edge.
 */
export function DayRailFigure({ view, left }: { view: DayCellView; left: string }) {
  const tone = plaqueTone(view.kind);
  const second = tone && view.kind !== 'away' ? plaqueDetail(view) : view.note;
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-[5] flex h-12 items-center pr-1">
      {/*
        Where the figure would stand: 8px after the window or the last work. The spacer gives way
        when the day ends too late for the figure to fit (work up to 23:00 or 24:00), so the figure
        stops at the row's right edge, over the rail's end, instead of running out of the table.
      */}
      <span
        aria-hidden="true"
        data-figure-spacer
        className="min-w-0 shrink"
        style={{ flexBasis: `calc(${left} + 8px)` }}
      />
      <span
        data-state={view.kind}
        data-day-figure
        title={view.description}
        className={cn(
          'pointer-events-auto sticky right-1 left-[calc(var(--namew)+4px)] flex h-6 w-max shrink-0 items-center gap-1.5 rounded-sm px-2 text-xs whitespace-nowrap',
          // A halo of the page's colour, so a figure over the rail's end stands apart from it.
          'shadow-[0_0_0_2px_var(--background)]',
          tone
            ? cn(tone.surface, tone.text)
            : 'bg-background text-muted-foreground ring-1 ring-border ring-inset',
          view.kind === 'needs-attention' &&
            'text-foreground ring-0 outline-1 -outline-offset-1 outline-foreground outline-dashed',
        )}
      >
        <span className="sr-only">
          {view.label}
          {view.away && view.kind !== 'away' ? ', Away' : ''}
        </span>
        <StateIcon kind={view.kind} className={cn('size-3', tone && 'text-current')} />
        <span className="num font-semibold">
          {tone && view.kind !== 'away' ? plaqueHeadline(view) : view.figure}
        </span>
        {second && !(view.kind === 'away' && second === view.figure) ? (
          <span className="num">{second}</span>
        ) : null}
      </span>
    </div>
  );
}
