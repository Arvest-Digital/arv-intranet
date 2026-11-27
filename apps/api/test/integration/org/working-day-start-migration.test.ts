import { env } from 'cloudflare:test';
import pg from 'pg';
import { beforeEach, describe, expect, it } from 'vitest';
import migration from '../../../../../packages/migrations/drizzle/0007_org_working_day_start.sql?raw';
import { resetDb } from '../../helpers';

// Migration 0007 (schedule-daily-view AC-27) adds the working-day start NOT NULL in one step: a
// one-shot DEFAULT 540 backfills existing records and is dropped again. Global setup has already
// applied it, so each test rewinds `employee_records` to its 0006 shape inside a transaction, runs
// the migration's statements on it and rolls everything back.

beforeEach(resetDb);

const statements = migration
  .split('--> statement-breakpoint')
  .map((s) => s.trim())
  .filter((s) => s.length > 0);

const CHANGER = '0190a0b0-0000-7000-8000-000000000301';

/** Runs `fn` in a transaction on the 0006 schema of `employee_records`, then rolls back. */
const onPreviousSchema = async <A>(fn: (client: pg.Client) => Promise<A>): Promise<A> => {
  const client = new pg.Client({ connectionString: env.HYPERDRIVE.connectionString });
  await client.connect();
  await client.query('BEGIN');
  try {
    await client.query('ALTER TABLE org.employee_records DROP COLUMN working_day_start_minute');
    return await fn(client);
  } finally {
    await client.query('ROLLBACK');
  }
};

const seedRecord = (client: pg.Client, fullName: string) =>
  client.query(
    `INSERT INTO org.employee_records (full_name, contract_minutes, working_days, version, last_changed_by)
     VALUES ($1, 2400, '{1,2,3,4,5}', 1, $2)`,
    [fullName, CHANGER],
  );

describe('migration 0007: the working-day start on employee records', () => {
  it('backfills existing records to 09:00 and leaves the column NOT NULL with no default', async () => {
    const outcome = await onPreviousSchema(async (client) => {
      await seedRecord(client, 'Test User 1');
      await seedRecord(client, 'Test User 2');
      for (const statement of statements) await client.query(statement);
      const { rows: starts } = await client.query<{ working_day_start_minute: number }>(
        'SELECT working_day_start_minute FROM org.employee_records ORDER BY full_name',
      );
      const { rows: columns } = await client.query<{
        is_nullable: string;
        column_default: string | null;
      }>(
        `SELECT is_nullable, column_default FROM information_schema.columns
          WHERE table_schema = 'org' AND table_name = 'employee_records'
            AND column_name = 'working_day_start_minute'`,
      );
      return { starts: starts.map((r) => r.working_day_start_minute), column: columns[0] };
    });
    expect(outcome.starts).toEqual([540, 540]);
    expect(outcome.column).toEqual({ is_nullable: 'NO', column_default: null });
  });

  it('keeps no business default: an insert without a start is refused', async () => {
    const error = await onPreviousSchema(async (client) => {
      for (const statement of statements) await client.query(statement);
      return seedRecord(client, 'Test User 3').then(
        () => null,
        (e: unknown) => e as { code?: string },
      );
    });
    // 23502 not_null_violation: the org domain, not the DB, supplies 09:00 for a new record.
    expect(error?.code).toBe('23502');
  });
});
