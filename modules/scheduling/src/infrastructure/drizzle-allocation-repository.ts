import { Database, type DbError, type Executor, query } from '@arv/db';
import { EmployeeId, ProjectId, UserId } from '@arv/kernel';
import { and, asc, eq, gte, inArray, isNotNull, lte, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { Effect, Layer, Option } from 'effect';
import {
  type AllocationInWindow,
  AllocationRepository,
  type StoredAllocation,
  type StoredEffortAllocation,
  type WorkInWindow,
} from '../application/ports';
import { Allocation, AllocationId, Segment } from '../domain/allocation';
import {
  type AllocationWrite,
  type Allocation as EffortAllocation,
  LeaveAllocation,
  WorkAllocation,
} from '../domain/effort-allocation';
import { AllocationNotFound, AllocationVersionConflict } from '../domain/errors';
import { allocationSegments, allocations } from './schema';

type AllocationRow = typeof allocations.$inferSelect;

/** Rows per batched INSERT in `insertMany`: 5 bind parameters each, far below the 65,535 limit. */
const BATCH_SIZE = 1000;
/** Rows per guarded batch UPDATE / DELETE in `applyWrites`: 7 bind parameters each. */
const GUARDED_BATCH_SIZE = 500;
type SegmentRow = typeof allocationSegments.$inferSelect;
type SegmentField = 'startsOn' | 'endsOn' | 'startsAtMinute' | 'endsAtMinute';

/** A row as the domain segment; a row the domain refuses is a defect (the domain owns the rules). */
const toSegment = (row: Pick<SegmentRow, SegmentField>) =>
  new Segment({
    startsOn: row.startsOn,
    endsOn: row.endsOn,
    startsAtMinute: row.startsAtMinute,
    endsAtMinute: row.endsAtMinute,
  });

const toStored = (row: AllocationRow, segments: ReadonlyArray<SegmentRow>): StoredAllocation => {
  const [first, ...rest] = segments.map(toSegment);
  if (first === undefined) throw new Error(`allocation ${row.id} has no segments`);
  return {
    allocation: new Allocation({
      id: AllocationId.make(row.id),
      employeeId: EmployeeId.make(row.employeeId),
      projectId: ProjectId.make(row.projectId),
      version: row.version,
      segments: [first, ...rest],
    }),
    lastChangedBy: UserId.make(row.lastChangedBy),
    lastChangedAt: row.lastChangedAt,
    createdAt: row.createdAt,
  };
};

// ─── Start + estimate (schedule-effort-allocations ADR-0001) ─────────────────────────────────

/**
 * Rows as the start + estimate aggregate. Work: start, estimate and title on the allocation and one
 * segment per laid-out day. Leave: no estimate and one whole-day segment with no time. Anything
 * else is a defect, including a work allocation written by the date range model (estimate null,
 * segments with a time), which only exists until its use cases move (T08).
 */
const toEffort = (row: AllocationRow, segments: ReadonlyArray<SegmentRow>): EffortAllocation => {
  const common = {
    id: AllocationId.make(row.id),
    employeeId: EmployeeId.make(row.employeeId),
    projectId: ProjectId.make(row.projectId),
    version: row.version,
  };
  if (row.estimateMinutes !== null && row.startsOn !== null && row.startsAtMinute !== null) {
    return new WorkAllocation({
      ...common,
      startsOn: row.startsOn,
      startsAtMinute: row.startsAtMinute,
      estimateMinutes: row.estimateMinutes,
      title: row.title,
      splitRoot: row.splitRoot === null ? null : AllocationId.make(row.splitRoot),
      byClock: row.byClock,
      anchor:
        row.anchorOn === null || row.anchorAtMinute === null
          ? null
          : { date: row.anchorOn, minute: row.anchorAtMinute },
      ...(row.follows === null ? {} : { follows: row.follows }),
      pieces: segments.map((s) => {
        if (s.startsOn !== s.endsOn || s.startsAtMinute === null || s.endsAtMinute === null)
          throw new Error(`work allocation ${row.id} has a segment that is not one laid-out day`);
        return { date: s.startsOn, startsAtMinute: s.startsAtMinute, endsAtMinute: s.endsAtMinute };
      }),
    });
  }
  const [leave, ...more] = segments;
  if (
    row.startsOn !== null ||
    row.startsAtMinute !== null ||
    row.estimateMinutes !== null ||
    row.title !== null ||
    row.byClock ||
    leave === undefined ||
    more.length > 0 ||
    leave.startsAtMinute !== null ||
    leave.endsAtMinute !== null
  )
    throw new Error(`allocation ${row.id} is neither start + estimate work nor leave`);
  return new LeaveAllocation({ ...common, startsOn: leave.startsOn, endsOn: leave.endsOn });
};

/** The allocation columns of a start + estimate aggregate; null (and not by the clock) for leave. */
const termsColumns = (a: EffortAllocation) =>
  a.kind === 'work'
    ? {
        startsOn: a.startsOn,
        startsAtMinute: a.startsAtMinute,
        estimateMinutes: a.estimateMinutes,
        title: a.title,
        byClock: a.byClock,
        anchorOn: a.anchor?.date ?? null,
        anchorAtMinute: a.anchor?.minute ?? null,
        follows: a.follows ?? null,
      }
    : {
        startsOn: null,
        startsAtMinute: null,
        estimateMinutes: null,
        title: null,
        byClock: false,
        anchorOn: null,
        anchorAtMinute: null,
        follows: null,
      };

/** Lineage is set once, when a split inserts the part (D-20); an update never changes it. */
const splitRootColumn = (a: EffortAllocation) => (a.kind === 'work' ? a.splitRoot : null);

/**
 * The terms and whole layout of a start + estimate work row (T12); `undefined` for leave and for a
 * work row of the date range model (estimate null), which the reads still show by its segments.
 */
const workInWindow = (
  row: AllocationRow,
  segments: ReadonlyArray<SegmentRow>,
): WorkInWindow | undefined => {
  if (row.estimateMinutes === null || row.startsOn === null || row.startsAtMinute === null)
    return undefined;
  return {
    startsOn: row.startsOn,
    startsAtMinute: row.startsAtMinute,
    estimateMinutes: row.estimateMinutes,
    title: row.title,
    byClock: row.byClock,
    anchor:
      row.anchorOn === null || row.anchorAtMinute === null
        ? null
        : { date: row.anchorOn, minute: row.anchorAtMinute },
    follows: row.follows,
    layout: segments.map((s) => {
      if (s.startsOn !== s.endsOn || s.startsAtMinute === null || s.endsAtMinute === null)
        throw new Error(`work allocation ${row.id} has a segment that is not one laid-out day`);
      return { date: s.startsOn, startsAtMinute: s.startsAtMinute, endsAtMinute: s.endsAtMinute };
    }),
  };
};

/** Its stored layout: a segment per laid-out day for work, one whole-day segment for leave. */
type LayoutRow = Pick<
  typeof allocationSegments.$inferInsert,
  'allocationId' | 'startsOn' | 'endsOn' | 'startsAtMinute' | 'endsAtMinute'
>;
const layoutRows = (a: EffortAllocation): LayoutRow[] =>
  a.kind === 'work'
    ? a.pieces.map((p) => ({
        allocationId: a.id,
        startsOn: p.date,
        endsOn: p.date,
        startsAtMinute: p.startsAtMinute,
        endsAtMinute: p.endsAtMinute,
      }))
    : [
        {
          allocationId: a.id,
          startsOn: a.startsOn,
          endsOn: a.endsOn,
          startsAtMinute: null,
          endsAtMinute: null,
        },
      ];

/** Work by start date and minute, leave by its first day; ids break ties. */
const byStart = (a: EffortAllocation, b: EffortAllocation) =>
  a.startsOn.localeCompare(b.startsOn) ||
  (a.kind === 'work' ? a.startsAtMinute : -1) - (b.kind === 'work' ? b.startsAtMinute : -1) ||
  a.id.localeCompare(b.id);

/** The rows of `rows`' allocations, grouped by allocation, segments by date. */
const withSegments = async (db: Executor, rows: ReadonlyArray<AllocationRow>) => {
  if (rows.length === 0) return [];
  const segments = await db
    .select()
    .from(allocationSegments)
    .where(
      inArray(
        allocationSegments.allocationId,
        rows.map((r) => r.id),
      ),
    )
    .orderBy(asc(allocationSegments.startsOn));
  const byAllocation = new Map<string, SegmentRow[]>();
  for (const s of segments) {
    const list = byAllocation.get(s.allocationId) ?? [];
    list.push(s);
    byAllocation.set(s.allocationId, list);
  }
  return rows.map((row) => ({ row, segments: byAllocation.get(row.id) ?? [] }));
};

/** Identifies a segment by its values, so an unchanged stored segment keeps its row. */
const segmentKey = (s: Pick<SegmentRow, SegmentField>) =>
  `${s.startsOn}|${s.endsOn}|${s.startsAtMinute ?? ''}|${s.endsAtMinute ?? ''}`;

const segmentValues = (allocationId: string, segments: ReadonlyArray<Segment>) =>
  segments.map((s) => ({
    allocationId,
    startsOn: s.startsOn,
    endsOn: s.endsOn,
    startsAtMinute: s.startsAtMinute,
    endsAtMinute: s.endsAtMinute,
  }));

const selectSegments = (db: Executor, allocationId: string) =>
  db
    .select()
    .from(allocationSegments)
    .where(eq(allocationSegments.allocationId, allocationId))
    .orderBy(asc(allocationSegments.startsOn));

/** Returned from inside a guarded write when no row was at the expected version. */
type Missed = { readonly missed: { readonly currentVersion: number | null } };
const isMissed = (value: unknown): value is Missed =>
  typeof value === 'object' && value !== null && 'missed' in value;

/** The stored version, or null when the allocation is gone; read after a guarded write missed. */
const missed = async (db: Executor, id: string): Promise<Missed> => {
  const [row] = await db
    .select({ version: allocations.version })
    .from(allocations)
    .where(eq(allocations.id, id));
  return { missed: { currentVersion: row?.version ?? null } };
};

const byVersion = (id: AllocationId, expectedVersion: number) =>
  and(eq(allocations.id, id), eq(allocations.version, expectedVersion));

export const DrizzleAllocationRepositoryLive = Layer.effect(
  AllocationRepository,
  Effect.gen(function* () {
    // Resolved once, so the port's methods have no requirements. DB failures become defects.
    const database = yield* Database;
    const run = <A>(effect: Effect.Effect<A, DbError, Database>) =>
      effect.pipe(Effect.provideService(Database, database), Effect.orDie);

    /** Like `run`, failing `AllocationVersionConflict` / `AllocationNotFound` when the write missed. */
    const runGuarded = <A>(
      id: AllocationId,
      expectedVersion: number,
      effect: Effect.Effect<A | Missed, DbError, Database>,
    ): Effect.Effect<A, AllocationVersionConflict | AllocationNotFound> =>
      run(effect).pipe(
        Effect.flatMap(
          (result): Effect.Effect<A, AllocationVersionConflict | AllocationNotFound> => {
            if (!isMissed(result)) return Effect.succeed(result as A);
            const { currentVersion } = result.missed;
            return currentVersion === null
              ? Effect.fail(new AllocationNotFound({ allocationId: id }))
              : Effect.fail(
                  new AllocationVersionConflict({
                    allocationId: id,
                    expectedVersion,
                    currentVersion,
                  }),
                );
          },
        ),
      );

    const listInWindow: AllocationRepository['Type']['listInWindow'] = (window, filter = {}) => {
      if (filter.employeeIds !== undefined && filter.employeeIds.length === 0)
        return Effect.succeed([]);
      const inWindow = alias(allocationSegments, 'in_window');
      return run(
        query((db) =>
          db
            .select({ allocation: allocations, segment: allocationSegments })
            .from(allocationSegments)
            .innerJoin(allocations, eq(allocations.id, allocationSegments.allocationId))
            .where(
              and(
                // Every segment of an allocation with one in the window, so a start + estimate bar
                // shows its whole span (T12). The window overlap
                // `idx_allocation_segments_ends_on_starts_on` serves the inner read,
                // `idx_allocation_segments_allocation_id` the outer one.
                inArray(
                  allocationSegments.allocationId,
                  db
                    .selectDistinct({ id: inWindow.allocationId })
                    .from(inWindow)
                    .where(
                      and(gte(inWindow.endsOn, window.from), lte(inWindow.startsOn, window.to)),
                    ),
                ),
                filter.employeeIds === undefined
                  ? undefined
                  : inArray(allocations.employeeId, [...new Set(filter.employeeIds)]),
                filter.projectId === undefined
                  ? undefined
                  : eq(allocations.projectId, filter.projectId),
              ),
            )
            .orderBy(
              asc(allocations.employeeId),
              asc(allocations.projectId),
              asc(allocations.id),
              asc(allocationSegments.startsOn),
            ),
        ),
      ).pipe(
        Effect.map((rows) => {
          type Group = { row: AllocationRow; segments: SegmentRow[] };
          const groups: Group[] = [];
          for (const { allocation, segment } of rows) {
            const last = groups[groups.length - 1];
            if (last === undefined || last.row.id !== allocation.id)
              groups.push({ row: allocation, segments: [segment] });
            else last.segments.push(segment);
          }
          return groups.map(({ row, segments }): AllocationInWindow => {
            const windowed = segments
              .filter((s) => s.endsOn >= window.from && s.startsOn <= window.to)
              .map(toSegment);
            const work = workInWindow(row, segments);
            return {
              id: AllocationId.make(row.id),
              employeeId: EmployeeId.make(row.employeeId),
              projectId: ProjectId.make(row.projectId),
              version: row.version,
              lastChangedBy: UserId.make(row.lastChangedBy),
              lastChangedAt: row.lastChangedAt,
              segments: windowed,
              ...(work === undefined ? {} : { work }),
            };
          });
        }),
      );
    };

    return {
      // A transaction-scoped advisory lock keyed by the employee id (BRIEF §3 «Concurrency»): two
      // saves for one person queue up here, and the lock goes with the caller's unit of work. The
      // key is a 64-bit hash of a namespaced id; a collision only makes two people wait for each
      // other, never lets one person's saves interleave.
      lockEmployee: (employeeId) =>
        run(
          query((db) =>
            db.execute(
              sql`SELECT pg_advisory_xact_lock(hashtextextended(${`scheduling.employee:${employeeId}`}, 0))`,
            ),
          ),
        ).pipe(Effect.asVoid),

      // One statement, ids in a fixed order: two events locking overlapping sets of people take
      // the locks in the same order, so they wait for each other instead of deadlocking.
      lockEmployees: (employeeIds) => {
        const ids = [...new Set(employeeIds)].sort();
        if (ids.length === 0) return Effect.void;
        // A VALUES list is scanned in the order written, one lock per row.
        const rows = sql.join(
          ids.map((id) => sql`(${`scheduling.employee:${id}`})`),
          sql`, `,
        );
        return run(
          query((db) =>
            db.execute(
              sql`SELECT pg_advisory_xact_lock(hashtextextended(t.k, 0)) FROM (VALUES ${rows}) AS t(k)`,
            ),
          ),
        ).pipe(Effect.asVoid);
      },

      // `idx_allocation_segments_ends_on_starts_on` finds the days, the join their owners.
      employeesWithWorkFrom: (from, filter = {}) =>
        run(
          query((db) =>
            db
              .selectDistinct({ employeeId: allocations.employeeId })
              .from(allocationSegments)
              .innerJoin(allocations, eq(allocations.id, allocationSegments.allocationId))
              .where(
                and(
                  gte(allocationSegments.endsOn, from),
                  isNotNull(allocations.estimateMinutes),
                  filter.projectId === undefined
                    ? undefined
                    : eq(allocations.projectId, filter.projectId),
                ),
              )
              .orderBy(asc(allocations.employeeId)),
          ),
        ).pipe(Effect.map((rows) => rows.map((r) => EmployeeId.make(r.employeeId)))),

      listForEmployees: (employeeIds) => {
        const ids = [...new Set(employeeIds)];
        if (ids.length === 0) return Effect.succeed([]);
        return run(
          query(async (db) => {
            const rows = await db
              .select()
              .from(allocations)
              .where(inArray(allocations.employeeId, ids));
            const found = await withSegments(db, rows);
            return found.map(({ row, segments }) => toEffort(row, segments)).sort(byStart);
          }),
        );
      },

      findAllocation: (id) =>
        run(
          query(async (db) => {
            const rows = await db.select().from(allocations).where(eq(allocations.id, id));
            const [found] = await withSegments(db, rows);
            if (found === undefined) return Option.none<StoredEffortAllocation>();
            return Option.some<StoredEffortAllocation>({
              allocation: toEffort(found.row, found.segments),
              lastChangedBy: UserId.make(found.row.lastChangedBy),
              lastChangedAt: found.row.lastChangedAt,
              createdAt: found.row.createdAt,
            });
          }),
        ),

      // `idx_allocations_employee_id`; a person's queue is small, so it is sorted here.
      listForEmployee: (employeeId) =>
        run(
          query(async (db) => {
            const rows = await db
              .select()
              .from(allocations)
              .where(eq(allocations.employeeId, employeeId));
            const found = await withSegments(db, rows);
            return found.map(({ row, segments }) => toEffort(row, segments)).sort(byStart);
          }),
        ),

      // Inserts in one statement, guarded updates and deletes in batched statements; segments of
      // every updated allocation in one DELETE, the new layouts in batched INSERTs.
      applyWrites: (writes, changedBy) => {
        type Miss = { id: AllocationId; expectedVersion: number; currentVersion: number | null };
        const apply = async (db: Executor): Promise<Miss | null> => {
          const inserts = writes.filter((w) => w.before === null && w.after !== null);
          if (inserts.length > 0) {
            await db.insert(allocations).values(
              inserts.map((w) => {
                const after = w.after as EffortAllocation;
                return {
                  id: after.id,
                  employeeId: after.employeeId,
                  projectId: after.projectId,
                  ...termsColumns(after),
                  splitRoot: splitRootColumn(after),
                  version: after.version,
                  lastChangedBy: changedBy,
                };
              }),
            );
          }
          // Guarded updates and deletes in batched statements (an event writes hundreds, T09):
          // each matches only rows still at the expected version; the first write whose row did
          // not match is then named by `missed`.
          const updates = writes.filter((w) => w.before !== null && w.after !== null);
          const deletes = writes.filter((w) => w.before !== null && w.after === null);
          const matched = new Set<string>();
          for (let i = 0; i < updates.length; i += GUARDED_BATCH_SIZE) {
            const rows = sql.join(
              updates.slice(i, i + GUARDED_BATCH_SIZE).map((w) => {
                const after = w.after as EffortAllocation;
                const t = termsColumns(after);
                return sql`(${(w.before as EffortAllocation).id}::uuid, ${(w.before as EffortAllocation).version}::int, ${t.startsOn}::date, ${t.startsAtMinute}::int, ${t.estimateMinutes}::int, ${t.title}::varchar, ${t.byClock}::boolean, ${t.anchorOn}::date, ${t.anchorAtMinute}::int, ${t.follows}::boolean, ${after.version}::int)`;
              }),
              sql`, `,
            );
            const { rows: hit } = await db.execute<{ id: string }>(
              sql`UPDATE ${allocations} AS a SET starts_on = v.starts_on, starts_at_minute = v.starts_at_minute, estimate_minutes = v.estimate_minutes, title = v.title, by_clock = v.by_clock, anchor_on = v.anchor_on, anchor_at_minute = v.anchor_at_minute, follows = v.follows, version = v.version, last_changed_by = ${changedBy}::uuid, last_changed_at = now() FROM (VALUES ${rows}) AS v(id, expected, starts_on, starts_at_minute, estimate_minutes, title, by_clock, anchor_on, anchor_at_minute, follows, version) WHERE a.id = v.id AND a.version = v.expected RETURNING a.id`,
            );
            for (const r of hit) matched.add(r.id);
          }
          for (let i = 0; i < deletes.length; i += GUARDED_BATCH_SIZE) {
            const rows = sql.join(
              deletes
                .slice(i, i + GUARDED_BATCH_SIZE)
                .map(
                  (w) =>
                    sql`(${(w.before as EffortAllocation).id}::uuid, ${(w.before as EffortAllocation).version}::int)`,
                ),
              sql`, `,
            );
            const { rows: hit } = await db.execute<{ id: string }>(
              sql`DELETE FROM ${allocations} AS a USING (VALUES ${rows}) AS v(id, expected) WHERE a.id = v.id AND a.version = v.expected RETURNING a.id`,
            );
            for (const r of hit) matched.add(r.id);
          }
          for (const w of writes) {
            if (w.before === null || matched.has(w.before.id)) continue;
            const { currentVersion } = (await missed(db, w.before.id)).missed;
            return { id: w.before.id, expectedVersion: w.before.version, currentVersion };
          }
          const replaced = updates.map((w) => (w.before as EffortAllocation).id);
          // Deleted allocations lose their segments by ON DELETE CASCADE.
          if (replaced.length > 0)
            await db
              .delete(allocationSegments)
              .where(inArray(allocationSegments.allocationId, replaced));
          const layout = writes.flatMap((w: AllocationWrite) =>
            w.after === null ? [] : layoutRows(w.after),
          );
          for (let i = 0; i < layout.length; i += BATCH_SIZE)
            await db.insert(allocationSegments).values(layout.slice(i, i + BATCH_SIZE));
          return null;
        };
        return run(query(apply)).pipe(
          Effect.flatMap(
            (miss): Effect.Effect<void, AllocationVersionConflict | AllocationNotFound> => {
              if (miss === null) return Effect.void;
              const { currentVersion } = miss;
              return currentVersion === null
                ? Effect.fail(new AllocationNotFound({ allocationId: miss.id }))
                : Effect.fail(
                    new AllocationVersionConflict({
                      allocationId: miss.id,
                      expectedVersion: miss.expectedVersion,
                      currentVersion,
                    }),
                  );
            },
          ),
        );
      },

      findById: (id) =>
        run(
          query(async (db) => {
            const [row] = await db.select().from(allocations).where(eq(allocations.id, id));
            if (row === undefined) return Option.none();
            return Option.some(toStored(row, await selectSegments(db, row.id)));
          }),
        ),

      listInWindow,

      // The import (flow 13): ids are drawn first, so each segment row knows its allocation without
      // relying on the order of RETURNING rows; then batched INSERTs, well under Postgres's 65,535
      // bind parameters per statement.
      insertMany: (inputs, changedBy) =>
        inputs.length === 0
          ? Effect.succeed([])
          : run(
              query(async (db) => {
                const drawn = await db
                  .select({ id: sql<string>`uuidv7()` })
                  .from(sql`generate_series(1, ${inputs.length})`);
                const ids = drawn.map((row) => row.id);
                if (ids.length !== inputs.length) throw new Error('uuidv7() drew too few ids');
                const pairs = inputs.map((input, i) => ({ id: ids[i] as string, input }));
                for (let i = 0; i < pairs.length; i += BATCH_SIZE) {
                  const batch = pairs.slice(i, i + BATCH_SIZE);
                  await db.insert(allocations).values(
                    batch.map(({ id, input }) => ({
                      id,
                      employeeId: input.employeeId,
                      projectId: input.projectId,
                      version: 1,
                      lastChangedBy: changedBy,
                    })),
                  );
                  await db
                    .insert(allocationSegments)
                    .values(batch.flatMap(({ id, input }) => segmentValues(id, input.segments)));
                }
                return ids.map((id) => AllocationId.make(id));
              }),
            ),

      // `UPDATE … WHERE version = $n`: a stale version matches no row (AC-07b). Stored segments
      // that the new list keeps unchanged stay as they are (the past, AC-09b); the rest go.
      update: (id, expectedVersion, segments, changedBy) =>
        runGuarded(
          id,
          expectedVersion,
          query(async (db): Promise<StoredAllocation | Missed> => {
            const [row] = await db
              .update(allocations)
              .set({
                version: sql`${allocations.version} + 1`,
                lastChangedBy: changedBy,
                lastChangedAt: sql`now()`,
              })
              .where(byVersion(id, expectedVersion))
              .returning();
            if (row === undefined) return missed(db, id);

            const wanted = new Map<string, number>();
            for (const s of segments)
              wanted.set(segmentKey(s), (wanted.get(segmentKey(s)) ?? 0) + 1);
            const stale: string[] = [];
            for (const stored of await selectSegments(db, id)) {
              const left = wanted.get(segmentKey(stored)) ?? 0;
              if (left > 0) wanted.set(segmentKey(stored), left - 1);
              else stale.push(stored.id);
            }
            if (stale.length > 0)
              await db.delete(allocationSegments).where(inArray(allocationSegments.id, stale));
            const added = segments.filter((s) => {
              const left = wanted.get(segmentKey(s)) ?? 0;
              if (left === 0) return false;
              wanted.set(segmentKey(s), left - 1);
              return true;
            });
            if (added.length > 0)
              await db.insert(allocationSegments).values(segmentValues(id, added));
            return toStored(row, await selectSegments(db, id));
          }),
        ),

      // Segments go with the allocation (ON DELETE CASCADE); history has no FK and stays (AC-07a).
      delete: (id, expectedVersion) =>
        runGuarded(
          id,
          expectedVersion,
          query(async (db): Promise<undefined | Missed> => {
            const [row] = await db
              .delete(allocations)
              .where(byVersion(id, expectedVersion))
              .returning({ id: allocations.id });
            return row === undefined ? missed(db, id) : undefined;
          }),
        ),
    };
  }),
);
