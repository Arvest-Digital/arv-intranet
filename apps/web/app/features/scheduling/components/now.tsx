import { createContext, useContext, useEffect, useState } from 'react';
import { projectColorStyle } from '~/shared/lib/project-color';
import { cn } from '~/shared/lib/utils';
import { advance, factPieces, type Instant } from '../now';

// The «now» line (planner-tracker D-08): the moment the api answered, moved on by this browser's
// clock. Null on the server and before the page mounts, so the server's HTML never holds a moment
// the browser would contradict, and null where the read says none (an older api).

const NowContext = createContext<Instant | null>(null);

/** How often the line moves: twice a minute is enough for a minute-wide step. */
const TICK_MS = 30_000;

/** `serverNow` moved on by the time since it arrived, every `TICK_MS`; null before mount. */
function useTickingNow(serverNow: Instant | undefined): Instant | null {
  const [now, setNow] = useState<Instant | null>(null);
  const date = serverNow?.date;
  const minute = serverNow?.minute;
  useEffect(() => {
    if (date === undefined || minute === undefined) {
      setNow(null);
      return;
    }
    const arrived = Date.now();
    const tick = () => setNow(advance({ date, minute }, (Date.now() - arrived) / 60_000));
    tick();
    const timer = setInterval(tick, TICK_MS);
    return () => clearInterval(timer);
  }, [date, minute]);
  return now;
}

/** Gives the page's views the moment now, from the read's `now`. */
export function NowProvider({
  serverNow,
  children,
}: {
  serverNow: Instant | undefined;
  children: React.ReactNode;
}) {
  const now = useTickingNow(serverNow);
  return <NowContext.Provider value={now}>{children}</NowContext.Provider>;
}

/** The moment now on the company calendar; null before mount or outside a `NowProvider`. */
export const useNow = () => useContext(NowContext);

/**
 * The «now» line at `left` (a CSS length within a track that spans the time shown): a thin
 * `bg-primary` rule over the row (apps/web «Timeline»: today is a thin primary line).
 */
export function NowLine({ left, className }: { left: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      data-now-line=""
      className={cn(
        'pointer-events-none absolute top-0 bottom-0 z-[4] w-0.5 -translate-x-1/2 bg-primary',
        className,
      )}
      style={{ left }}
    />
  );
}

/** A bar whose logged time is drawn (planner-tracker D-09). */
type FactBar = {
  readonly id: string;
  readonly project: { readonly id: string };
  readonly loggedPieces?: ReadonlyArray<FactPiece> | undefined;
  readonly timerStartedAt?: Instant | undefined;
};
type FactPiece = {
  readonly date: string;
  readonly startMinute: number;
  readonly endMinute: number;
};

/**
 * The fact next to the plan (planner-tracker D-09): each bar's logged time as a thin strip in its
 * project's color at the hours it was logged, a running timer growing up to now. `place` puts a
 * day piece on the track (null when it lies outside it); `className` sets the strip's height and
 * place under the bars. Read only: the popover and «Logged time…» tell the numbers.
 */
export function FactStrip({
  bars,
  place,
  className,
}: {
  bars: ReadonlyArray<FactBar>;
  place: (piece: FactPiece) => { readonly left: string; readonly width: string } | null;
  className?: string;
}) {
  const now = useNow();
  return (
    <>
      {bars.flatMap((bar) =>
        factPieces(bar, now).map((piece) => {
          const at = place(piece);
          return at === null ? null : (
            <span
              key={`${bar.id}:${piece.date}:${piece.startMinute}`}
              aria-hidden="true"
              data-fact={bar.id}
              className={cn('project-edge pointer-events-none absolute z-[3] min-w-0.5', className)}
              style={{ ...projectColorStyle(bar.project.id), left: at.left, width: at.width }}
            />
          );
        }),
      )}
    </>
  );
}
