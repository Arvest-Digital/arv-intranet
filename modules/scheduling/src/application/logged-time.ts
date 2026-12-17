import { Today } from '@arv/kernel';
import { Effect } from 'effect';
import type { IsoDate } from '../domain/capacity';
import { loggedPieces } from '../domain/time-entry';
import type { PersonRows } from './board';
import { TimeEntryRepository } from './ports';

/**
 * `rows` with each work bar's logged time (planner-tracker D-09): the closed minutes, a running
 * timer, and the fact's day pieces on the days `window` shows (a running timer up to now), read in
 * one query for every bar shown. Bars without logged time stay as they are.
 */
export const withLoggedTime = <R extends PersonRows>(
  rows: ReadonlyArray<R>,
  window: { readonly from: IsoDate; readonly to: IsoDate },
) =>
  Effect.gen(function* () {
    const ids = rows.flatMap((row) => row.projects.flatMap((p) => p.allocations.map((b) => b.id)));
    const summaries = yield* (yield* TimeEntryRepository).summaries(ids);
    if (summaries.size === 0) return rows;
    const now = yield* (yield* Today).now;
    const at = { date: now.date as IsoDate, minute: now.minute };
    return rows.map((row) => ({
      ...row,
      projects: row.projects.map((p) => {
        const [first, ...rest] = p.allocations.map((bar) => {
          const logged = summaries.get(bar.id);
          return logged === undefined
            ? bar
            : {
                ...bar,
                logged,
                loggedPieces: loggedPieces(logged.spans, at, window.from, window.to),
              };
        });
        return { ...p, allocations: [first ?? p.allocations[0], ...rest] as typeof p.allocations };
      }),
    }));
  });
