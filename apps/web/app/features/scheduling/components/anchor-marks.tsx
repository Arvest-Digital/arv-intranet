import { Link2Icon } from 'lucide-react';
import { cn } from '~/shared/lib/utils';
import { type AnchorMarks, FOLLOWS_TEXT, pushedLabel, pushedWords } from '../anchor';

// The anchor marks on a work bar (planner-tracker D-04, D-05, AC-10, AC-11; T08), alike on the
// timeline, the week view and the weeks board: the link mark at the left edge of a bar that
// follows the one before it, and «+1h 30m» on a bar the queue pushed past where it was put.

const MARK =
  'absolute top-1/2 -left-1.5 z-[3] inline-flex size-4 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-background text-foreground';

/**
 * The link mark, straddling the bar's left edge, between it and the one it follows. It only says
 * so: following is automatic, and there is no unlinking by hand (planner-tracker D-11). A press on
 * it is a press on the bar.
 */
export function FollowsMark() {
  return (
    <span
      data-mark="follows"
      role="img"
      aria-label={FOLLOWS_TEXT}
      title={FOLLOWS_TEXT}
      className={MARK}
    >
      <Link2Icon aria-hidden="true" className="size-3" />
    </span>
  );
}

/**
 * A bar with its link mark when it follows the one before it (`show`), else the bar as it is. The
 * mark is the bar's sibling, never inside its details button.
 */
export function WithFollowsMark({
  bar,
  show = true,
  children,
}: {
  bar: AnchorMarks;
  /** False where the bar's left edge is not its start (a later day on the timeline). */
  show?: boolean;
  children: React.ReactNode;
}) {
  if (bar.follows !== true || !show) return <>{children}</>;
  return (
    <div className="relative w-full">
      {children}
      <FollowsMark />
    </div>
  );
}

/** «+1h 30m» on a pushed bar, its words in the tooltip (D-04); nothing at its anchor. */
export function PushedLabel({ bar, className }: { bar: AnchorMarks; className?: string }) {
  const label = pushedLabel(bar);
  if (!label) return null;
  return (
    <span
      data-mark="pushed"
      title={pushedWords(bar) ?? undefined}
      className={cn('num relative shrink-0 text-xs font-normal', className)}
    >
      {label}
    </span>
  );
}
