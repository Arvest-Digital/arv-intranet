import { ChevronsDownUpIcon, ChevronsUpDownIcon } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Button } from '~/shared/ui/button';

// Folding a grid's rows one at a time or all at once (owner, 2026-12-18 on the day timeline;
// 2026-12-19 on the weeks board and the days): a person folds their project and leave rows, a
// project group its people. The grid keeps who is folded, so «Collapse all» in the name column's
// header folds every row that can fold; each name block still folds its own. Everything starts
// unfolded and nothing is remembered.

type FoldAll = {
  readonly isOpen: (key: string) => boolean;
  readonly toggle: (key: string) => void;
  /** A foldable row joins the header's «Collapse all» while it is drawn. */
  readonly register: (key: string) => () => void;
};

const FoldAllContext = createContext<FoldAll | null>(null);

/** Gives a grid's rows its fold state: `<FoldAllProvider value={folds.value}>`. */
export const FoldAllProvider = FoldAllContext.Provider;

/** The header's button: what it does next, folding all or unfolding all. */
export type FoldAllControl = { readonly anyOpen: boolean; readonly onToggle: () => void } | null;

/**
 * A grid's fold state: the value for its rows' provider and the header's control (none while
 * nothing can fold).
 */
export function useFoldAll(): { readonly value: FoldAll; readonly control: FoldAllControl } {
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set());
  const [keys, setKeys] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = useCallback(
    (key: string) =>
      setFolded((current) => {
        const next = new Set(current);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      }),
    [],
  );
  const register = useCallback((key: string) => {
    setKeys((current) => (current.has(key) ? current : new Set(current).add(key)));
    return () =>
      setKeys((current) => {
        if (!current.has(key)) return current;
        const next = new Set(current);
        next.delete(key);
        return next;
      });
  }, []);
  const value = useMemo<FoldAll>(
    () => ({ isOpen: (key) => !folded.has(key), toggle, register }),
    [folded, toggle, register],
  );
  const anyOpen = [...keys].some((key) => !folded.has(key));
  return {
    value,
    control:
      keys.size === 0
        ? null
        : { anyOpen, onToggle: () => setFolded(anyOpen ? new Set(keys) : new Set()) },
  };
}

/**
 * One foldable row's state, `key` unique in its grid: from the grid's fold state when it has one,
 * else its own. Not foldable (nothing under it): always open, and not in «Collapse all».
 */
export function useFold(key: string, foldable: boolean) {
  const all = useContext(FoldAllContext);
  const [ownOpen, setOwnOpen] = useState(true);
  const register = all?.register;
  useEffect(() => (foldable && register ? register(key) : undefined), [foldable, register, key]);
  const open = !foldable || (all ? all.isOpen(key) : ownOpen);
  const onToggle = () => (all ? all.toggle(key) : setOwnOpen(!ownOpen));
  return { open, onToggle };
}

/** «Collapse all / Expand all» beside the name column's title and count. */
export function FoldAllButton({ control }: { control: FoldAllControl }) {
  if (!control) return null;
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-xs"
      data-fold-all
      aria-label={control.anyOpen ? 'Collapse all' : 'Expand all'}
      title={control.anyOpen ? 'Collapse all' : 'Expand all'}
      onClick={control.onToggle}
    >
      {control.anyOpen ? (
        <ChevronsDownUpIcon aria-hidden="true" />
      ) : (
        <ChevronsUpDownIcon aria-hidden="true" />
      )}
    </Button>
  );
}
