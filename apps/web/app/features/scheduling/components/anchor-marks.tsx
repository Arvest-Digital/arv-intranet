import { Link2Icon } from 'lucide-react';
import { cn } from '~/shared/lib/utils';
import type { AllocationTarget } from '../allocation';
import { type AnchorMarks, FOLLOWS_TEXT, pushedLabel, pushedWords } from '../anchor';
import { useAllocationEditing } from './allocation-popover';

// The anchor marks on a work bar (planner-tracker D-04, D-05, AC-10, AC-11; T08), alike on the
// timeline, the week view and the weeks board: the link mark at the left edge of a bar that
// follows the one before it, and «+1h 30m» on a bar the queue pushed past where it was put.

const MARK =
  'absolute top-1/2 -left-1.5 z-[3] inline-flex size-4 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-background text-foreground';

/** The button's hit area: 24px (WCAG 2.5.8 target size) around the 16px mark, centred on the edge. */
const MARK_TARGET =
  'group absolute top-1/2 -left-3 z-[3] inline-flex size-6 -translate-y-1/2 items-center justify-center rounded-full';

/** The 16px mark inside the button. */
const MARK_FACE =
  'inline-flex size-4 items-center justify-center rounded-full border border-border bg-background text-foreground group-hover:bg-accent';

/**
 * The link mark, straddling the bar's left edge, between it and the one it follows. For editors
 * it is a button that unlinks (`follows: false`) through the allocation dialog, which confirms the
 * past and shows a conflict as every save does; a press on it never starts a drag of the bar.
 * Otherwise it only says so.
 */
export function FollowsMark({ target }: { target: AllocationTarget }) {
  const editing = useAllocationEditing();
  if (!editing?.canEdit) {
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
  return (
    <button
      type="button"
      data-mark="follows"
      aria-label={`${FOLLOWS_TEXT}. Unlink`}
      title={`${FOLLOWS_TEXT}. Click to unlink`}
      // The bar's gesture layer takes presses on the bar: this one is the mark's own.
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        editing.open({ mode: 'link', target, follows: false });
      }}
      className={cn(
        MARK_TARGET,
        'cursor-pointer outline-none focus-visible:ring-3 focus-visible:ring-ring/30',
      )}
    >
      <span className={MARK_FACE}>
        <Link2Icon aria-hidden="true" className="size-3" />
      </span>
    </button>
  );
}

/**
 * A bar with its link mark when it follows the one before it (`show`), else the bar as it is. The
 * mark is the bar's sibling, never inside its details button.
 */
export function WithFollowsMark({
  bar,
  target,
  show = true,
  children,
}: {
  bar: AnchorMarks;
  target: AllocationTarget;
  /** False where the bar's left edge is not its start (a later day on the timeline). */
  show?: boolean;
  children: React.ReactNode;
}) {
  if (bar.follows !== true || !show) return <>{children}</>;
  return (
    <div className="relative w-full">
      {children}
      <FollowsMark target={target} />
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
      className={cn('num relative shrink-0 text-xs opacity-80', className)}
    >
      {label}
    </span>
  );
}
