import { sql } from 'drizzle-orm';
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgSchema,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

/** This module's Postgres schema. Define its tables with `scheduling.table(...)`. */
export const scheduling = pgSchema('scheduling');

// The allocation aggregate root (schedule-effort-allocations ADR-0001). employee_id / project_id
// point into the org / projects schemas: no cross-schema foreign keys.
export const allocations = scheduling.table(
  'allocations',
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    employeeId: uuid().notNull(),
    projectId: uuid().notNull(),
    // A work allocation's start (date + minute of day), estimate in minutes and optional title
    // (BRIEF D-01, D-18). All four null exactly for leave, which is the whole-day range of its
    // segment (D-11); invariants live in the domain.
    startsOn: date({ mode: 'string' }),
    startsAtMinute: integer(),
    estimateMinutes: integer(),
    title: varchar({ length: 200 }),
    // A part a split made (D-06): the original the first split started from, through any later
    // splits (D-20). Parts with the same root join back when they become neighbours. Null for an
    // allocation never split off, and for leave. No foreign key: the original may be gone.
    splitRoot: uuid(),
    // Laid out by the clock (overtime D-01, D-09): clock time, past 24:00 on from 00:00. False for
    // ordinary work, for leave and for imported rows.
    byClock: boolean().notNull().default(false),
    // Where the work was put (planner-tracker D-04): the queue may push it later and brings it
    // back, never earlier. Null for work stored before anchors (its start counts) and for leave.
    anchorOn: date({ mode: 'string' }),
    anchorAtMinute: integer(),
    // Follows the allocation before it (planner-tracker D-05). Null for work stored before
    // anchors (the queue infers it from contact) and for leave.
    follows: boolean(),
    // Optimistic concurrency (AC-07b) and «last changed by» (AC-07).
    version: integer().notNull(),
    lastChangedBy: uuid().notNull(),
    lastChangedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_allocations_employee_id').on(t.employeeId),
    index('idx_allocations_project_id').on(t.projectId),
  ],
);

// The stored layout of an allocation (ADR-0001, D-03); it goes with the allocation. Work: one row
// per laid-out day (starts_on = ends_on) with that day's minutes. Leave: one row for its whole-day
// range with no minutes.
export const allocationSegments = scheduling.table(
  'allocation_segments',
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    allocationId: uuid()
      .notNull()
      .references(() => allocations.id, { onDelete: 'cascade' }),
    startsOn: date({ mode: 'string' }).notNull(),
    endsOn: date({ mode: 'string' }).notNull(),
    // Minutes from midnight, 1440 = 24:00. Both null exactly for leave, which takes the full daily
    // capacity (AC-15); invariants live in the domain.
    startsAtMinute: integer(),
    endsAtMinute: integer(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_allocation_segments_allocation_id').on(t.allocationId),
    // Window overlap reads: ends_on >= :from AND starts_on <= :to (board, free list, close preview, capacity impact).
    index('idx_allocation_segments_ends_on_starts_on').on(t.endsOn, t.startsOn),
  ],
);

// Allocation change history, kept 12 months then purged (AC-16). allocation_id has no foreign
// key on purpose: the "removed" entry must outlive a deleted allocation (AC-07a, AC-25).
export const allocationHistory = scheduling.table(
  'allocation_history',
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    allocationId: uuid().notNull(),
    employeeId: uuid().notNull(),
    projectId: uuid().notNull(),
    // created | imported | changed | split | shifted | reflowed | trimmed | joined | removed;
    // validated in the domain.
    changeKind: varchar({ length: 16 }).notNull(),
    // A part created by a split: the allocation it was cut from (AC-03). No foreign key, as above.
    splitOf: uuid(),
    // A part removed by a join (D-20, AC-23): the part it joined. No foreign key, as above.
    joinedInto: uuid(),
    effectiveFrom: date({ mode: 'string' }),
    // Opaque snapshots of the allocation before / after the change.
    beforeValues: jsonb(),
    afterValues: jsonb(),
    changedBy: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // An allocation's entries of the last 12 months, in order.
    index('idx_allocation_history_allocation_id_created_at').on(t.allocationId, t.createdAt),
    // Monthly purge: DELETE ... WHERE created_at < :cutoff.
    index('idx_allocation_history_created_at').on(t.createdAt),
  ],
);

// The one-time spreadsheet import (US-11). Only completed runs are stored.
export const importRuns = scheduling.table(
  'import_runs',
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    importedBy: uuid().notNull(),
    employeeRecordsCreated: integer().notNull(),
    projectsCreated: integer().notNull(),
    allocationsCreated: integer().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  // AC-32: at most one completed import, even if two imports commit concurrently.
  () => [uniqueIndex('import_runs_one_time_unique').on(sql`(true)`)],
);

// Logged time, the fact (planner-tracker D-09): spans of clock time on the company calendar spent
// on one work allocation, kept apart from its plan. A running timer has no end yet. The foreign key
// has no cascade: an allocation with logged time is not removed (the fact outlives the plan), and a
// join moves the entries to the part that stays before the other goes.
export const timeEntries = scheduling.table(
  'time_entries',
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    allocationId: uuid()
      .notNull()
      .references(() => allocations.id),
    // The allocation's person, for the person's entries (no shared time, one running timer).
    employeeId: uuid().notNull(),
    startsOn: date({ mode: 'string' }).notNull(),
    startsAtMinute: integer().notNull(),
    // Both null while the timer runs.
    endsOn: date({ mode: 'string' }),
    endsAtMinute: integer(),
    // Optimistic concurrency for edits and «last changed by», as for allocations.
    version: integer().notNull(),
    lastChangedBy: uuid().notNull(),
    lastChangedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_time_entries_allocation_id').on(t.allocationId),
    index('idx_time_entries_employee_id').on(t.employeeId),
  ],
);
