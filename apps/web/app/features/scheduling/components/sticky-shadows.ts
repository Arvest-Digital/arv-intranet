import { useEffect } from 'react';
import { cn } from '~/shared/lib/utils';

// Shadows on a schedule grid's sticky parts (owner, 2026-12-18 on the day timeline; 2026-12-19 on
// every view): the name column casts one to its right while the grid is scrolled sideways under
// it, the header row one below while the grid is scrolled down under it, so each reads as a layer
// above the rows rather than as a border. A fading strip past the cell's edge, not a box shadow:
// strips of neighbouring cells meet without the blur of one spilling over the next (the «waves»).
// The table carries `group/sticky` and the marks; `useStickyShadows` sets them.

/** The table's group, so its sticky cells see the marks. */
export const stickyGroup = 'group/sticky';

/** A sticky name column cell: its shadow to the right, while scrolled sideways (`::after`). */
export const stickyColumnShadow = cn(
  "after:pointer-events-none after:absolute after:top-0 after:-bottom-px after:left-[calc(100%+1px)] after:hidden after:w-2 after:bg-linear-to-r after:from-(--sticky-shadow) after:to-transparent after:content-['']",
  'group-data-[scrolled-x]/sticky:after:block',
);

/** A sticky header cell: its shadow below, while scrolled down (`::before`). */
export const stickyHeadShadow = cn(
  "before:pointer-events-none before:absolute before:top-full before:-right-px before:left-0 before:hidden before:h-2 before:bg-linear-to-b before:from-(--sticky-shadow) before:to-transparent before:content-['']",
  'group-data-[scrolled-y]/sticky:before:block',
);

/**
 * Marks `table` `data-scrolled-x` while its scroller is scrolled sideways and `data-scrolled-y`
 * while it is scrolled down. The scroller is the scroll area's viewport the table sits in, or else
 * its parent.
 */
export function useStickyShadows(table: React.RefObject<HTMLTableElement | null>) {
  useEffect(() => {
    const el = table.current;
    const scroller =
      el?.closest<HTMLElement>('[data-slot="scroll-area-viewport"]') ?? el?.parentElement;
    if (!el || !scroller) return;
    const mark = () => {
      el.toggleAttribute('data-scrolled-x', scroller.scrollLeft > 0);
      el.toggleAttribute('data-scrolled-y', scroller.scrollTop > 0);
    };
    mark();
    scroller.addEventListener('scroll', mark, { passive: true });
    return () => scroller.removeEventListener('scroll', mark);
  }, [table]);
}
