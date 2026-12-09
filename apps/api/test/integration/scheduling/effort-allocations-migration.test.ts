import { env } from 'cloudflare:test';
import pg from 'pg';
import { beforeEach, describe, expect, it } from 'vitest';
import migration from '../../../../../packages/migrations/drizzle/0008_scheduling_effort_allocations.sql?raw';
import { resetDb } from '../../helpers';

// Migration 0008 (schedule-effort-allocations ADR-0001, ADR-0002) adds start, estimate and title
// to allocations and the split origin to history. Its hand-added guard refuses to run while any
// work allocation exists, and it deletes the history of deleted test work allocations while
// keeping leave and its history. Global setup has already applied it, so each test rewinds the
// tables to their 0007 shape inside a transaction, runs the migration's statements and rolls back.

beforeEach(resetDb);

const statements = migration
  .split('--> statement-breakpoint')
  .map((s) => s.trim())
  .filter((s) => s.length > 0);

const EMPLOYEE = '0190a0b0-0000-7000-8000-000000000101';
const PROJECT = '0190a0b0-0000-7000-8000-000000000201';
const CHANGER = '0190a0b0-0000-7000-8000-000000000301';
const REMOVED = '0190a0b0-0000-7000-8000-00000000aaaa';

/** Runs `fn` in a transaction on the 0007 schema of the scheduling tables, then rolls back. */
const on0007Schema = async <A>(fn: (client: pg.Client) => Promise<A>): Promise<A> => {
  const client = new pg.Client({ connectionString: env.HYPERDRIVE.connectionString });
  await client.connect();
  await client.query('BEGIN');
  try {
    await client.query(`
      ALTER TABLE scheduling.allocations
        DROP COLUMN starts_on, DROP COLUMN starts_at_minute,
        DROP COLUMN estimate_minutes, DROP COLUMN title`);
    await client.query('ALTER TABLE scheduling.allocation_history DROP COLUMN split_of');
    return await fn(client);
  } finally {
    await client.query('ROLLBACK');
  }
};

/** An allocation with one segment from 2026-12-01 to 2026-12-04: work with a time, or leave. */
const seedAllocation = async (client: pg.Client, time: [number, number] | null) => {
  const {
    rows: [allocation],
  } = await client.query<{ id: string }>(
    `INSERT INTO scheduling.allocations (employee_id, project_id, version, last_changed_by)
     VALUES ($1, $2, 1, $3) RETURNING id`,
    [EMPLOYEE, PROJECT, CHANGER],
  );
  await client.query(
    `INSERT INTO scheduling.allocation_segments
       (allocation_id, starts_on, ends_on, starts_at_minute, ends_at_minute)
     VALUES ($1, '2026-12-01', '2026-12-04', $2, $3)`,
    [allocation!.id, time?.[0] ?? null, time?.[1] ?? null],
  );
  return allocation!.id;
};

const seedHistory = async (
  client: pg.Client,
  allocationId: string,
  before: unknown,
  after: unknown,
) => {
  await client.query(
    `INSERT INTO scheduling.allocation_history
       (allocation_id, employee_id, project_id, change_kind, before_values, after_values, changed_by)
     VALUES ($1, $2, $3, 'changed', $4, $5, $6)`,
    [
      allocationId,
      EMPLOYEE,
      PROJECT,
      before === null ? null : JSON.stringify(before),
      after === null ? null : JSON.stringify(after),
      CHANGER,
    ],
  );
};

const migrate = async (client: pg.Client) => {
  for (const statement of statements) await client.query(statement);
};

const columnsOf = async (client: pg.Client, table: string) => {
  const { rows } = await client.query<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'scheduling' AND table_name = $1 ORDER BY column_name`,
    [table],
  );
  return rows.map((r) => r.column_name);
};

const leaveSegment = {
  startsOn: '2026-12-01',
  endsOn: '2026-12-04',
  startsAtMinute: null,
  endsAtMinute: null,
};
const rateLeaveSegment = {
  startsOn: '2026-12-01',
  endsOn: '2026-12-04',
  rateMinutes: null,
  ratePeriod: 'full-day',
};
const workSegment = {
  startsOn: '2026-12-01',
  endsOn: '2026-12-04',
  startsAtMinute: 540,
  endsAtMinute: 780,
};
const rateWorkSegment = {
  startsOn: '2026-12-01',
  endsOn: '2026-12-04',
  rateMinutes: 480,
  ratePeriod: 'day',
};

describe('migration 0008: start + estimate + title (ADR-0001, ADR-0002)', () => {
  it('starts with the guard and adds the columns', async () => {
    expect(statements[0]).toMatch(/^-- schedule-effort-allocations/);
    expect(statements[0]).toContain('RAISE EXCEPTION');
    const columns = await on0007Schema(async (client) => {
      await migrate(client);
      return {
        allocations: await columnsOf(client, 'allocations'),
        history: await columnsOf(client, 'allocation_history'),
      };
    });
    expect(columns.allocations).toEqual(
      expect.arrayContaining(['starts_on', 'starts_at_minute', 'estimate_minutes', 'title']),
    );
    expect(columns.history).toContain('split_of');
  });

  it('keeps leave and its history, old shapes included, with no start, estimate or title', async () => {
    const outcome = await on0007Schema(async (client) => {
      const leaveId = await seedAllocation(client, null);
      await seedHistory(client, leaveId, null, [rateLeaveSegment]);
      await seedHistory(client, leaveId, [rateLeaveSegment], [leaveSegment]);
      // A removed leave allocation's history stays too.
      await seedHistory(client, REMOVED, [leaveSegment], null);
      await migrate(client);
      const { rows: allocations } = await client.query(
        'SELECT starts_on, starts_at_minute, estimate_minutes, title FROM scheduling.allocations',
      );
      const { rows: history } = await client.query(
        'SELECT count(*)::int AS n FROM scheduling.allocation_history',
      );
      return { allocations, history: history[0].n };
    });
    expect(outcome.allocations).toEqual([
      { starts_on: null, starts_at_minute: null, estimate_minutes: null, title: null },
    ]);
    expect(outcome.history).toBe(3);
  });

  it('deletes the history of deleted work allocations, in the stage 3 and the rate shape', async () => {
    const remaining = await on0007Schema(async (client) => {
      await seedHistory(client, REMOVED, null, [workSegment]);
      await seedHistory(client, REMOVED, [workSegment], null);
      await seedHistory(client, REMOVED, [rateWorkSegment], [workSegment]);
      await seedHistory(client, REMOVED, null, [rateWorkSegment]);
      await seedHistory(client, REMOVED, null, null);
      await migrate(client);
      const { rows } = await client.query(
        'SELECT before_values, after_values FROM scheduling.allocation_history',
      );
      return rows;
    });
    // Only the entry with no work snapshot is left.
    expect(remaining).toEqual([{ before_values: null, after_values: null }]);
  });

  it('aborts while a work allocation exists, and changes nothing', async () => {
    const outcome = await on0007Schema(async (client) => {
      await seedAllocation(client, [540, 780]);
      await seedHistory(client, REMOVED, null, [workSegment]);
      await client.query('SAVEPOINT before_migration');
      const error = await migrate(client).then(
        () => null,
        (e: unknown) => e,
      );
      await client.query('ROLLBACK TO SAVEPOINT before_migration');
      const { rows } = await client.query(
        'SELECT count(*)::int AS n FROM scheduling.allocation_history',
      );
      return { error, columns: await columnsOf(client, 'allocations'), history: rows[0].n };
    });
    expect((outcome.error as Error | null)?.message).toBe(
      'effort allocations: work allocations still exist; delete the test work allocations first (ADR-0002)',
    );
    expect(outcome.columns).not.toContain('estimate_minutes');
    expect(outcome.history).toBe(1);
  });
});
