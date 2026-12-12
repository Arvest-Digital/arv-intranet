// Anchor and «follows» on the bars (planner-tracker D-04, D-05, AC-10, AC-11; T08). Every
// allocation remembers where it was put (its anchor); the queue may push it later and it returns
// when room frees up. An allocation placed right after another follows it both ways. The api says
// both on each bar: `follows: true`, and `pushedMinutes`, the clock minutes it sits past its anchor.

/** What a bar says about its anchor. */
export type AnchorMarks = {
  readonly follows?: true | undefined;
  readonly pushedMinutes?: number | undefined;
};

/** The mark's words: the link mark's accessible name, and part of a bar's description. */
export const FOLLOWS_TEXT = 'Follows the previous allocation';

/** «1h 30m», «45m», «2h»: a push in hours and minutes. */
export function durationText(minutes: number): string {
  const total = Math.abs(Math.round(minutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

/** The minutes the queue pushed the bar past its anchor; 0 when it sits at its anchor. */
export const pushedOf = (bar: AnchorMarks): number =>
  bar.pushedMinutes !== undefined && bar.pushedMinutes > 0 ? bar.pushedMinutes : 0;

/** «+1h 30m» on a pushed bar; empty when it sits at its anchor. */
export const pushedLabel = (bar: AnchorMarks): string => {
  const pushed = pushedOf(bar);
  return pushed > 0 ? `+${durationText(pushed)}` : '';
};

/** «Pushed 1h 30m from where it was put»; null when it sits at its anchor. */
export const pushedWords = (bar: AnchorMarks): string | null => {
  const pushed = pushedOf(bar);
  return pushed > 0 ? `Pushed ${durationText(pushed)} from where it was put` : null;
};

/**
 * What a bar's description adds for its anchor, in the order the bar shows its marks: «follows
 * the previous allocation», «pushed 1h 30m from where it was put».
 */
export const anchorDescription = (bar: AnchorMarks): ReadonlyArray<string> =>
  [bar.follows === true ? FOLLOWS_TEXT : null, pushedWords(bar)]
    .filter((part): part is string => part !== null)
    .map((part) => part.charAt(0).toLowerCase() + part.slice(1));

const DAY = 24 * 60;

const shiftDate = (date: string, days: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/**
 * Where a pushed bar was put: its start less the push, by the clock (D-04). Null when it sits at
 * its anchor.
 */
export function anchorOf(
  bar: AnchorMarks & { readonly startsAt: { readonly date: string; readonly minute: number } },
): { readonly date: string; readonly minute: number } | null {
  const pushed = pushedOf(bar);
  if (pushed === 0) return null;
  const at = bar.startsAt.minute - pushed;
  const days = Math.floor(at / DAY);
  return { date: shiftDate(bar.startsAt.date, days), minute: at - days * DAY };
}
