import { sql } from 'drizzle-orm';
import type { Executor } from '../database';

// Seeds the scheduling schema with raw SQL (data-model.md §Test fixtures): @arv/db sits below the
// modules and can't import their tables. Mirrors `modules/scheduling/src/domain/allocation.ts` and,
// with start / estimate / title set, `modules/scheduling/src/domain/effort-allocation.ts`.
// employee_id / project_id / *_by are plain UUIDs (no cross-schema FK): any UUID will do.

export type SegmentSeed = {
  /** `YYYY-MM-DD`, inclusive. */
  startsOn: string;
  /** `YYYY-MM-DD`, inclusive. */
  endsOn: string;
  /** Daily start, minutes from midnight; `null` exactly for leave (with `endsAtMinute`). */
  startsAtMinute: number | null;
  /** Daily end, minutes from midnight, 1440 = 24:00; `null` exactly for leave. */
  endsAtMinute: number | null;
};

// ---------------------------------------------------------------------------------------------
// scheduling.allocations + scheduling.allocation_segments

export type AllocationSeed = {
  id?: string;
  employeeId: string;
  projectId: string;
  /**
   * In order, never empty (the domain's invariant; not checked here). Start + estimate work: one
   * segment per laid-out day (`startsOn` = `endsOn`); leave: one whole-day segment with no time.
   */
  segments: ReadonlyArray<SegmentSeed>;
  /**
   * Start + estimate work (schedule-effort-allocations ADR-0001): start date and minute, estimate
   * in minutes, optional title. Left out (null) for leave, and for the date range model's work.
   */
  startsOn?: string | null;
  startsAtMinute?: number | null;
  estimateMinutes?: number | null;
  title?: string | null;
  version: number;
  lastChangedBy: string;
  lastChangedAt?: Date;
  createdAt?: Date;
};
export type SeededAllocation = Omit<
  Required<AllocationSeed>,
  'segments' | 'startsOn' | 'startsAtMinute' | 'estimateMinutes' | 'title'
> & {
  segments: SegmentSeed[];
  startsOn: string | null;
  startsAtMinute: number | null;
  estimateMinutes: number | null;
  title: string | null;
};

/** Version 1; pass the employee, project, segments and who changed it last. */
export function makeAllocation(
  overrides: Partial<AllocationSeed> &
    Pick<AllocationSeed, 'employeeId' | 'projectId' | 'segments' | 'lastChangedBy'>,
): AllocationSeed {
  return { version: 1, ...overrides };
}

/** Inserts the allocations and their segments; returns them in input order. */
export async function seedAllocations(db: Executor, rows: ReadonlyArray<AllocationSeed>) {
  const seeded: SeededAllocation[] = [];
  // One allocation at a time: few rows per test, and the segments need the generated id.
  for (const row of rows) {
    const {
      rows: [allocation],
    } = await db.execute<Omit<SeededAllocation, 'segments'>>(sql`
      INSERT INTO scheduling.allocations (
        id, employee_id, project_id, starts_on, starts_at_minute, estimate_minutes, title,
        version, last_changed_by, last_changed_at, created_at
      ) VALUES (
        coalesce(${row.id ?? null}::uuid, uuidv7()),
        ${row.employeeId}::uuid,
        ${row.projectId}::uuid,
        ${row.startsOn ?? null}::date,
        ${row.startsAtMinute ?? null}::integer,
        ${row.estimateMinutes ?? null}::integer,
        ${row.title ?? null}::varchar,
        ${row.version}::integer,
        ${row.lastChangedBy}::uuid,
        coalesce(${row.lastChangedAt?.toISOString() ?? null}::timestamptz, now()),
        coalesce(${row.createdAt?.toISOString() ?? null}::timestamptz, now())
      )
      RETURNING id, employee_id AS "employeeId", project_id AS "projectId",
        starts_on::text AS "startsOn", starts_at_minute AS "startsAtMinute",
        estimate_minutes AS "estimateMinutes", title, version,
        last_changed_by AS "lastChangedBy", last_changed_at AS "lastChangedAt",
        created_at AS "createdAt"
    `);
    if (allocation === undefined) throw new Error('allocation INSERT returned no row');
    if (row.segments.length > 0) {
      const values = sql.join(
        row.segments.map(
          (s) => sql`(
            ${allocation.id}::uuid,
            ${s.startsOn}::date,
            ${s.endsOn}::date,
            ${s.startsAtMinute}::integer,
            ${s.endsAtMinute}::integer
          )`,
        ),
        sql`, `,
      );
      await db.execute(sql`
        INSERT INTO scheduling.allocation_segments
          (allocation_id, starts_on, ends_on, starts_at_minute, ends_at_minute)
        VALUES ${values}
      `);
    }
    seeded.push({
      ...allocation,
      // drizzle's pg driver hands raw `execute` timestamps back as strings.
      lastChangedAt: new Date(allocation.lastChangedAt),
      createdAt: new Date(allocation.createdAt),
      segments: row.segments.map((s) => ({ ...s })),
    });
  }
  return seeded;
}

// ---------------------------------------------------------------------------------------------
// scheduling.allocation_history

type Snapshot =
  | ReadonlyArray<Readonly<Record<string, unknown>>>
  | Readonly<Record<string, unknown>>
  | null;

export type HistoryEntrySeed = {
  id?: string;
  /** No FK: may name an allocation that was removed (AC-07a). */
  allocationId: string;
  employeeId: string;
  projectId: string;
  changeKind:
    | 'created'
    | 'imported'
    | 'changed'
    | 'split'
    | 'shifted'
    | 'reflowed'
    | 'trimmed'
    | 'removed';
  effectiveFrom: string | null;
  /**
   * Opaque snapshots: a segment list (the date range model, and old leave), or a start + estimate
   * terms object (`AllocationTerms` of `effort-allocation.ts`); any other JSON to test the decoder.
   */
  beforeValues: Snapshot;
  afterValues: Snapshot;
  /** A part created by a split: the allocation it was cut from. */
  splitOf?: string | null;
  changedBy: string;
  /** Back-date it to test the 12-month window and the purge (AC-16). */
  createdAt?: Date;
};
export type SeededHistoryEntry = Required<
  Omit<HistoryEntrySeed, 'beforeValues' | 'afterValues' | 'splitOf'>
> & { splitOf: string | null };

/** A `created` entry with no before / after values; pass the ids and who made it. */
export function makeHistoryEntry(
  overrides: Partial<HistoryEntrySeed> &
    Pick<HistoryEntrySeed, 'allocationId' | 'employeeId' | 'projectId' | 'changedBy'>,
): HistoryEntrySeed {
  return {
    changeKind: 'created',
    effectiveFrom: null,
    beforeValues: null,
    afterValues: null,
    ...overrides,
  };
}

const json = (value: HistoryEntrySeed['beforeValues']) =>
  value === null ? null : JSON.stringify(value);

export async function seedAllocationHistory(db: Executor, rows: ReadonlyArray<HistoryEntrySeed>) {
  if (rows.length === 0) return [];
  const values = sql.join(
    rows.map(
      (row, ordinal) => sql`(
        ${ordinal}::int,
        coalesce(${row.id ?? null}::uuid, uuidv7()),
        ${row.allocationId}::uuid,
        ${row.employeeId}::uuid,
        ${row.projectId}::uuid,
        ${row.changeKind},
        ${row.effectiveFrom}::date,
        ${json(row.beforeValues)}::jsonb,
        ${json(row.afterValues)}::jsonb,
        ${row.splitOf ?? null}::uuid,
        ${row.changedBy}::uuid,
        coalesce(${row.createdAt?.toISOString() ?? null}::timestamptz, now())
      )`,
    ),
    sql`, `,
  );
  // INSERT … RETURNING has no guaranteed order, so the input ordinal sorts the result.
  const { rows: seeded } = await db.execute<
    Omit<SeededHistoryEntry, 'createdAt'> & { createdAt: string }
  >(sql`
    WITH input (ordinal, id, allocation_id, employee_id, project_id, change_kind, effective_from,
      before_values, after_values, split_of, changed_by, created_at) AS (VALUES ${values}),
    inserted AS (
      INSERT INTO scheduling.allocation_history (id, allocation_id, employee_id, project_id,
        change_kind, effective_from, before_values, after_values, split_of, changed_by, created_at)
      SELECT id, allocation_id, employee_id, project_id, change_kind, effective_from,
        before_values, after_values, split_of, changed_by, created_at
      FROM input ORDER BY ordinal
      RETURNING id, allocation_id AS "allocationId", employee_id AS "employeeId",
        project_id AS "projectId", change_kind AS "changeKind",
        effective_from::text AS "effectiveFrom", split_of AS "splitOf", changed_by AS "changedBy",
        created_at AS "createdAt"
    )
    SELECT inserted.* FROM inserted JOIN input USING (id) ORDER BY input.ordinal
  `);
  return seeded.map((row): SeededHistoryEntry => ({ ...row, createdAt: new Date(row.createdAt) }));
}
