import { Database, type DbError, query } from '@arv/db';
import { UserId } from '@arv/kernel';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { Effect, Layer, Option } from 'effect';
import { TimeEntryRepository } from '../application/ports';
import type { IsoDate } from '../domain/capacity';
import { TimeEntryNotFound, TimeEntryVersionConflict } from '../domain/errors';
import type { Instant } from '../domain/layout';
import { summaryOf, type TimeEntry, TimeEntryId } from '../domain/time-entry';
import { timeEntries } from './schema';

// Logged time (planner-tracker D-09): the `time_entries` rows of the scheduling schema.

type Row = typeof timeEntries.$inferSelect;

const toEntry = (row: Row): TimeEntry => ({
  id: TimeEntryId.make(row.id),
  allocationId: row.allocationId,
  employeeId: row.employeeId,
  start: { date: row.startsOn as IsoDate, minute: row.startsAtMinute },
  end:
    row.endsOn === null || row.endsAtMinute === null
      ? null
      : { date: row.endsOn as IsoDate, minute: row.endsAtMinute },
  version: row.version,
});

const spanColumns = (span: { readonly start: Instant; readonly end: Instant | null }) => ({
  startsOn: span.start.date,
  startsAtMinute: span.start.minute,
  endsOn: span.end?.date ?? null,
  endsAtMinute: span.end?.minute ?? null,
});

const byStart = [asc(timeEntries.startsOn), asc(timeEntries.startsAtMinute), asc(timeEntries.id)];

export const DrizzleTimeEntryRepositoryLive = Layer.effect(
  TimeEntryRepository,
  Effect.gen(function* () {
    // Resolved once, so the port's methods have no requirements. DB failures become defects.
    const database = yield* Database;
    const run = <A>(effect: Effect.Effect<A, DbError, Database>) =>
      effect.pipe(Effect.provideService(Database, database), Effect.orDie);

    /** The guarded write missed: say whether the entry is gone or moved on. */
    const missed = (
      id: string,
      expectedVersion: number,
    ): Effect.Effect<never, TimeEntryNotFound | TimeEntryVersionConflict> =>
      Effect.gen(function* () {
        const [row] = yield* run(
          query((db) =>
            db
              .select({ version: timeEntries.version })
              .from(timeEntries)
              .where(eq(timeEntries.id, id)),
          ),
        );
        if (row === undefined) return yield* new TimeEntryNotFound({ timeEntryId: id });
        return yield* new TimeEntryVersionConflict({
          timeEntryId: id,
          expectedVersion,
          currentVersion: row.version,
        });
      });

    return {
      listForEmployee: (employeeId) =>
        run(
          query((db) =>
            db
              .select()
              .from(timeEntries)
              .where(eq(timeEntries.employeeId, employeeId))
              .orderBy(...byStart),
          ),
        ).pipe(Effect.map((rows) => rows.map(toEntry))),
      listForAllocation: (allocationId) =>
        run(
          query((db) =>
            db
              .select()
              .from(timeEntries)
              .where(eq(timeEntries.allocationId, allocationId))
              .orderBy(...byStart),
          ),
        ).pipe(
          Effect.map((rows) =>
            rows.map((row) => ({
              entry: toEntry(row),
              lastChangedBy: UserId.make(row.lastChangedBy),
              lastChangedAt: row.lastChangedAt,
            })),
          ),
        ),
      find: (id) =>
        run(query((db) => db.select().from(timeEntries).where(eq(timeEntries.id, id)))).pipe(
          Effect.map(([row]) => Option.map(Option.fromNullable(row), toEntry)),
        ),
      summaries: (allocationIds) =>
        allocationIds.length === 0
          ? Effect.succeed(new Map())
          : run(
              query((db) =>
                db
                  .select()
                  .from(timeEntries)
                  .where(inArray(timeEntries.allocationId, [...allocationIds]))
                  .orderBy(...byStart),
              ),
            ).pipe(
              Effect.map((rows) => {
                const byAllocation = new Map<string, TimeEntry[]>();
                for (const row of rows) {
                  const list = byAllocation.get(row.allocationId) ?? [];
                  list.push(toEntry(row));
                  byAllocation.set(row.allocationId, list);
                }
                return new Map([...byAllocation].map(([id, list]) => [id, summaryOf(list)]));
              }),
            ),
      insert: (input, changedBy) =>
        run(
          query((db) =>
            db
              .insert(timeEntries)
              .values({
                allocationId: input.allocationId,
                employeeId: input.employeeId,
                ...spanColumns(input),
                version: 1,
                lastChangedBy: changedBy,
              })
              .returning(),
          ),
        ).pipe(
          Effect.flatMap(([row]) =>
            row === undefined
              ? Effect.dieMessage('a time entry insert returned no row')
              : Effect.succeed(toEntry(row)),
          ),
        ),
      update: (id, expectedVersion, span, changedBy) =>
        run(
          query((db) =>
            db
              .update(timeEntries)
              .set({
                ...spanColumns(span),
                version: sql`${timeEntries.version} + 1`,
                lastChangedBy: changedBy,
                lastChangedAt: sql`now()`,
              })
              .where(and(eq(timeEntries.id, id), eq(timeEntries.version, expectedVersion)))
              .returning(),
          ),
        ).pipe(
          Effect.flatMap(([row]) =>
            row === undefined ? missed(id, expectedVersion) : Effect.succeed(toEntry(row)),
          ),
        ),
      delete: (id, expectedVersion) =>
        run(
          query((db) =>
            db
              .delete(timeEntries)
              .where(and(eq(timeEntries.id, id), eq(timeEntries.version, expectedVersion)))
              .returning({ id: timeEntries.id }),
          ),
        ).pipe(
          Effect.flatMap(([row]) =>
            row === undefined ? missed(id, expectedVersion) : Effect.void,
          ),
        ),
      reassign: (from, to) =>
        run(
          query((db) =>
            db
              .update(timeEntries)
              .set({ allocationId: to })
              .where(eq(timeEntries.allocationId, from)),
          ),
        ).pipe(Effect.asVoid),
      deleteForAllocations: (allocationIds) =>
        allocationIds.length === 0
          ? Effect.void
          : run(
              query((db) =>
                db.delete(timeEntries).where(inArray(timeEntries.allocationId, [...allocationIds])),
              ),
            ).pipe(Effect.asVoid),
    };
  }),
);
