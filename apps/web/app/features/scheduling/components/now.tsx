import { createContext, useContext, useEffect, useState } from 'react';
import { advance, type Instant } from '../now';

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
export function NowLine({ left }: { left: string }) {
  return (
    <span
      aria-hidden="true"
      data-now-line=""
      className="pointer-events-none absolute inset-y-0 z-[4] w-0.5 -translate-x-1/2 bg-primary"
      style={{ left }}
    />
  );
}
