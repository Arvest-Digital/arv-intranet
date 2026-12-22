import { useMemo, useSyncExternalStore } from 'react';
import { cn } from '~/shared/lib/utils';
import { type GestureState, gestureOf, outcomeOf, type Span, stepOutlines } from '../gesture';
import { type GestureControls, useGestureControls } from './gesture-island';

// The grid preview of a gesture step (planner-tracker AC-09): every allocation the step writes is
// outlined on its project row at its new place, with how far its start moves («+30m», «−1h»); a
// part joined away or removed is outlined where it was, crossed out. The bars stay where they are,
// dimmed (`GestureBar`). The bottom preview panel stays the text and accessibility channel, so the
// outlines are hidden from assistive technology. Each grid places a span its own way.

/** Where a grid draws a span on the row: CSS left and width, or null when it is not shown. */
export type OutlinePlace = (span: Span) => { readonly left: string; readonly width: string } | null;

/**
 * The step's outlines on one project row of one person. Renders nothing without the gesture layer
 * or while no gesture of that person shows a step.
 */
export function StepOutlines(props: {
  employeeId: string;
  projectId: string;
  place: OutlinePlace;
  /** The outline's vertical place in the row, such as `inset-y-1`. */
  className?: string;
}) {
  const controls = useGestureControls();
  if (!controls) return null;
  return <Outlines controls={controls} {...props} />;
}

function Outlines({
  controls,
  employeeId,
  projectId,
  place,
  className,
}: {
  controls: GestureControls;
  employeeId: string;
  projectId: string;
  place: OutlinePlace;
  className?: string | undefined;
}) {
  const { store } = controls;
  // Only rows of the person whose bar is dragged follow the steps.
  const state = useSyncExternalStore(
    store.subscribe,
    (): GestureState | null => {
      const current = store.get();
      return gestureOf(current)?.employeeId === employeeId ? current : null;
    },
    () => null,
  );
  const outlines = useMemo(() => {
    const gesture = state ? gestureOf(state) : null;
    if (!state || !gesture) return [];
    return stepOutlines(gesture, outcomeOf(state)).filter((o) => o.projectId === projectId);
  }, [state, projectId]);
  return (
    <>
      {outlines.map((outline) => {
        const style = place(outline.span);
        if (!style) return null;
        return (
          <span
            key={outline.key}
            aria-hidden="true"
            data-step-outline={outline.gone ? 'gone' : 'moved'}
            className={cn(
              'pointer-events-none absolute z-[3] flex min-w-2 items-center overflow-hidden rounded-sm border border-dashed border-ring bg-background/60 px-1',
              'transition-[left,width] duration-100 ease-out motion-reduce:transition-none',
              outline.gone && 'opacity-60',
              className,
            )}
            style={style}
          >
            {outline.label ? (
              <span
                className={cn(
                  'num truncate text-xs leading-4 font-medium text-foreground',
                  outline.gone && 'line-through',
                )}
              >
                {outline.label}
              </span>
            ) : null}
          </span>
        );
      })}
    </>
  );
}
