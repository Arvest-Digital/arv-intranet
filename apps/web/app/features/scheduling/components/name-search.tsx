import { SearchIcon } from 'lucide-react';
import { createContext, useContext, useMemo, useState } from 'react';
import { Button } from '~/shared/ui/button';
import { Input } from '~/shared/ui/input';
import { TableBody, TableCell, TableRow } from '~/shared/ui/table';

// Search in the name column (owner, 2026-12-19, after the first design): on the weeks board, the
// days and the day timeline, under the column's title and count, «Search people…» by people and
// «Search projects…» by project. It narrows the rows shown as you type, on this page only: it is
// not in the link and not remembered. A person's or project's figures do not change.

type NameSearch = { readonly query: string; readonly setQuery: (query: string) => void };

const NameSearchContext = createContext<NameSearch | null>(null);

/** Gives a page's grids the search field; without it a grid has none (the own schedule). */
export function NameSearchProvider({ children }: { children: React.ReactNode }) {
  const [query, setQuery] = useState('');
  const value = useMemo(() => ({ query, setQuery }), [query]);
  return <NameSearchContext.Provider value={value}>{children}</NameSearchContext.Provider>;
}

/** The page's search, or null where the grid has no field. */
export function useNameSearch(): NameSearch | null {
  return useContext(NameSearchContext);
}

const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase();

/** Every word of `query` is in `text`, in any case and with or without accents. */
export function matchesSearch(text: string, query: string): boolean {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = fold(text);
  return words.every((word) => haystack.includes(word));
}

/** `items` whose name matches the page's search; all of them without a search. */
export function useSearched<T>(items: ReadonlyArray<T>, nameOf: (item: T) => string) {
  const search = useNameSearch();
  const query = search?.query ?? '';
  return {
    query,
    shown: query.trim() === '' ? items : items.filter((item) => matchesSearch(nameOf(item), query)),
  };
}

/** The field under the name column's title, when the page has a search. */
export function NameSearchField({ title }: { title: string }) {
  const search = useNameSearch();
  if (!search) return null;
  const label = title === 'Projects' ? 'Search projects' : 'Search people';
  return (
    <span className="relative block">
      <SearchIcon
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-2 size-4 -translate-y-1/2 text-muted-foreground"
      />
      <Input
        type="search"
        aria-label={label}
        placeholder={`${label}…`}
        className="h-7 bg-background pl-7.5 font-normal text-foreground md:text-[13px]"
        value={search.query}
        onChange={(event) => search.setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && search.query !== '') {
            event.stopPropagation();
            search.setQuery('');
          }
        }}
      />
    </span>
  );
}

/** The body's one row while the search leaves nothing: the sentence and a way back. */
export function NoMatchRow({ what, colSpan }: { what: 'people' | 'projects'; colSpan: number }) {
  const search = useNameSearch();
  return (
    <TableBody>
      <TableRow className="hover:bg-transparent">
        <TableCell colSpan={colSpan} className="p-0">
          <div className="sticky left-0 flex w-max max-w-[calc(100vw-2rem)] items-center gap-3 px-4 py-3 text-sm text-muted-foreground">
            <span role="status">No {what} match this search.</span>
            <Button type="button" variant="outline" size="sm" onClick={() => search?.setQuery('')}>
              Clear search
            </Button>
          </div>
        </TableCell>
      </TableRow>
    </TableBody>
  );
}
