import { Effect } from 'effect';
import type { PersonRows } from './board';
import { TimeEntryRepository } from './ports';

/**
 * `rows` with each work bar's logged time (planner-tracker D-09): the closed minutes and a running
 * timer, read in one query for every bar shown. Bars without logged time stay as they are.
 */
export const withLoggedTime = <R extends PersonRows>(rows: ReadonlyArray<R>) =>
  Effect.gen(function* () {
    const ids = rows.flatMap((row) => row.projects.flatMap((p) => p.allocations.map((b) => b.id)));
    const summaries = yield* (yield* TimeEntryRepository).summaries(ids);
    if (summaries.size === 0) return rows;
    return rows.map((row) => ({
      ...row,
      projects: row.projects.map((p) => {
        const [first, ...rest] = p.allocations.map((bar) => {
          const logged = summaries.get(bar.id);
          return logged === undefined ? bar : { ...bar, logged };
        });
        return { ...p, allocations: [first ?? p.allocations[0], ...rest] as typeof p.allocations };
      }),
    }));
  });
