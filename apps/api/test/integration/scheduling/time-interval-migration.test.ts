import { env } from 'cloudflare:test';
import pg from 'pg';
import { beforeEach, describe, expect, it } from 'vitest';
import migration from '../../../../../packages/migrations/drizzle/0006_scheduling_time_interval.sql?raw';
import { resetDb } from '../../helpers';

// The stage 3 migration (schedule-daily-view ADR-0002, ADR-0003) replaces the rate with the daily
// time interval and refuses to run while a work segment exists (SAD §7 release steps 0–1). Global
// setup has already applied it, so each test rewinds `allocation_segments` to its 0005 shape inside
// a transaction, runs the migration's statements on it and rolls everything back.

beforeEach(resetDb);

const statements = migration
  .split('--> statement-breakpoint')
  .map((s) => s.trim())
  .filter((s) => s.length > 0);

const EMPLOYEE = '0190a0b0-0000-7000-8000-000000000101';
const PROJECT = '0190a0b0-0000-7000-8000-000000000201';
const CHANGER = '0190a0b0-0000-7000-8000-000000000301';

/** Runs `fn` in a transaction on the 0005 schema of `allocation_segments`, then rolls back. */
const onRateSchema = async <A>(fn: (client: pg.Client) => Promise<A>): Promise<A> => {
  const client = new pg.Client({ connectionString: env.HYPERDRIVE.connectionString });
  await client.connect();
  await client.query('BEGIN');
  try {
    await client.query(`
      ALTER TABLE scheduling.allocation_segments
        DROP COLUMN starts_at_minute,
        DROP COLUMN ends_at_minute,
        ADD COLUMN rate_minutes integer,
        ADD COLUMN rate_period varchar(8) NOT NULL DEFAULT 'full-day'`);
    await client.query(
      'ALTER TABLE scheduling.allocation_segments ALTER COLUMN rate_period DROP DEFAULT',
    );
    return await fn(client);
  } finally {
    await client.query('ROLLBACK');
  }
};

const seedSegment = async (
  client: pg.Client,
  rateMinutes: number | null,
  ratePeriod: string,
): Promise<void> => {
  const {
    rows: [allocation],
  } = await client.query<{ id: string }>(
    `INSERT INTO scheduling.allocations (employee_id, project_id, version, last_changed_by)
     VALUES ($1, $2, 1, $3) RETURNING id`,
    [EMPLOYEE, PROJECT, CHANGER],
  );
  await client.query(
    `INSERT INTO scheduling.allocation_segments
       (allocation_id, starts_on, ends_on, rate_minutes, rate_period)
     VALUES ($1, '2026-12-01', '2026-12-04', $2, $3)`,
    [allocation!.id, rateMinutes, ratePeriod],
  );
};

const migrate = async (client: pg.Client) => {
  for (const statement of statements) await client.query(statement);
};

const segmentColumns = async (client: pg.Client) => {
  const { rows } = await client.query<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'scheduling' AND table_name = 'allocation_segments'
      ORDER BY column_name`,
  );
  return rows.map((r) => r.column_name);
};

describe('migration 0006: the daily time interval replaces the rate', () => {
  it('starts with the guard and leaves the interval columns in place of the rate', async () => {
    expect(statements[0]).toMatch(/^-- schedule-daily-view stage 3/);
    expect(statements[0]).toContain('RAISE EXCEPTION');
    const columns = await onRateSchema(async (client) => {
      await migrate(client);
      return segmentColumns(client);
    });
    expect(columns).toEqual(
      [
        'allocation_id',
        'created_at',
        'ends_at_minute',
        'ends_on',
        'id',
        'starts_at_minute',
        'starts_on',
      ].sort(),
    );
  });

  it('keeps leave: a full-day segment migrates to one with no interval', async () => {
    const rows = await onRateSchema(async (client) => {
      await seedSegment(client, null, 'full-day');
      await migrate(client);
      const { rows } = await client.query(
        'SELECT starts_at_minute, ends_at_minute FROM scheduling.allocation_segments',
      );
      return rows;
    });
    expect(rows).toEqual([{ starts_at_minute: null, ends_at_minute: null }]);
  });

  it.each([
    ['a daily rate', 480, 'day'],
    ['a weekly rate', 1200, 'week'],
  ])(
    'aborts while a work segment with %s exists, and changes nothing',
    async (_name, minutes, period) => {
      const outcome = await onRateSchema(async (client) => {
        await seedSegment(client, minutes, period);
        await client.query('SAVEPOINT before_migration');
        const error = await migrate(client).then(
          () => null,
          (e: unknown) => e,
        );
        await client.query('ROLLBACK TO SAVEPOINT before_migration');
        return { error, columns: await segmentColumns(client) };
      });
      expect((outcome.error as Error | null)?.message).toBe(
        'stage 3: work allocation segments still exist; run SAD §7 release steps 0-1 first (ADR-0003)',
      );
      expect(outcome.columns).toContain('rate_period');
      expect(outcome.columns).not.toContain('starts_at_minute');
    },
  );
});
