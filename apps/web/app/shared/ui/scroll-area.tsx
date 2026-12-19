import { ScrollArea as ScrollAreaPrimitive } from '@base-ui/react/scroll-area';
import type * as React from 'react';
import { cn } from '~/shared/lib/utils';

// The app's scroll containers (owner, 2026-12-19): native scrolling inside, so the wheel, the
// trackpad, touch, the keyboard and `position: sticky` behave as before, with thin scrollbars on
// our tokens in every browser instead of the system's. A scrollbar shows whenever its axis
// overflows, so a wide schedule reads as scrollable on a Mac too.

type Orientation = 'vertical' | 'horizontal' | 'both';

function ScrollArea({
  className,
  children,
  orientation = 'vertical',
  viewportClassName,
  viewportRef,
  viewportProps,
  ...props
}: Omit<ScrollAreaPrimitive.Root.Props, 'children'> & {
  children?: React.ReactNode;
  /** Which scrollbars to draw. The viewport itself scrolls on any axis its content overflows. */
  orientation?: Orientation;
  /**
   * The scrolling element's classes: a `max-h-…` or `min-h-…` goes here, since the root's height
   * follows its content.
   */
  viewportClassName?: string;
  /** The scrolling element, for code that reads or sets its scroll position. */
  viewportRef?: React.Ref<HTMLDivElement>;
  /** The scrolling element's other attributes: a label, `onScroll`, `data-*`. */
  viewportProps?: Omit<ScrollAreaPrimitive.Viewport.Props, 'className' | 'children' | 'ref'> &
    Record<`data-${string}`, string | boolean | undefined>;
}) {
  return (
    <ScrollAreaPrimitive.Root
      data-slot="scroll-area"
      className={cn('relative min-h-0 min-w-0', className)}
      {...props}
    >
      <ScrollAreaPrimitive.Viewport
        ref={viewportRef}
        data-slot="scroll-area-viewport"
        className={cn(
          'size-full rounded-[inherit] outline-none focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:ring-inset',
          viewportClassName,
        )}
        {...viewportProps}
      >
        {children}
      </ScrollAreaPrimitive.Viewport>
      {orientation !== 'horizontal' ? <ScrollBar orientation="vertical" /> : null}
      {orientation !== 'vertical' ? <ScrollBar orientation="horizontal" /> : null}
      <ScrollAreaPrimitive.Corner />
    </ScrollAreaPrimitive.Root>
  );
}

function ScrollBar({
  className,
  orientation = 'vertical',
  ...props
}: ScrollAreaPrimitive.Scrollbar.Props) {
  return (
    <ScrollAreaPrimitive.Scrollbar
      data-slot="scroll-area-scrollbar"
      orientation={orientation}
      className={cn(
        // Over the content's edge, as an overlay scrollbar; above the sticky header and name column.
        'z-30 flex touch-none p-0.5 select-none',
        'data-[orientation=horizontal]:h-2.5 data-[orientation=horizontal]:flex-col',
        'data-[orientation=vertical]:w-2.5',
        className,
      )}
      {...props}
    >
      <ScrollAreaPrimitive.Thumb
        data-slot="scroll-area-thumb"
        className="relative flex-1 rounded-full bg-muted-foreground/35 transition-colors duration-150 ease-out hover:bg-muted-foreground/60 active:bg-muted-foreground/60"
      />
    </ScrollAreaPrimitive.Scrollbar>
  );
}

export { ScrollArea, ScrollBar };
