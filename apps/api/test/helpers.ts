import { env } from 'cloudflare:test';
import { exports } from 'cloudflare:workers';
import { createDb } from '@arv/db';
import { resetDatabase } from '@arv/db/testing';
import pg from 'pg';

/**
 * Runs `fn` with a DB client on the test Hyperdrive binding (for setup/assertions).
 * Clients are reused, not closed: workerd keeps every socket open until the test file ends (and
 * closing one rejects with "socket has been closed"), so a client per call runs a long file out of
 * Postgres connections. Overlapping calls still get a client each.
 */
export async function withDb<A>(fn: (db: ReturnType<typeof createDb>) => Promise<A>) {
  let client = idleClients.pop();
  if (!client) {
    client = new pg.Client({ connectionString: env.HYPERDRIVE.connectionString });
    await client.connect();
  }
  try {
    return await fn(createDb(client));
  } finally {
    idleClients.push(client);
  }
}

const idleClients: pg.Client[] = [];

export const resetDb = () => withDb(resetDatabase);

/** Sends a request to the Worker under test. */
export const api = (path: string, init?: RequestInit) =>
  exports.default.fetch(new Request(`http://api.test${path}`, init));

export const postJson = (path: string, body: unknown) =>
  api(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
