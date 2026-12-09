import { IdentityApi } from '@arv/identity';
import { Actor } from '@arv/kernel';
import { Effect, Layer } from 'effect';
import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppEnv, Bindings } from '../env';
import { authenticate } from './authenticate';

// A stand-in identity that answers Anonymous, so the request ends in 401 without a database.
const anonymousIdentity = () =>
  Layer.succeed(IdentityApi, {
    resolveActor: () => Effect.succeed(Actor.Anonymous()),
  } as unknown as IdentityApi['Type']);

const env = { HYPERDRIVE: { connectionString: 'postgres://unused' } } as unknown as Bindings;

describe('authenticate', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reports dbConnect as 0 without a token however long the check takes (T30)', async () => {
    // Every clock read is 5ms after the last, so anything timed reads above 0.
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => (now += 5));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const app = new Hono<AppEnv>()
      .use(authenticate(anonymousIdentity))
      .get('/identity/me', (c) => c.json({}));

    const res = await app.request('/identity/me', {}, env);

    expect(res.status).toBe(401);
    expect(res.headers.get('server-timing')).toBe('accessCheck;dur=5, dbConnect;dur=0');
    expect(JSON.parse(vi.mocked(console.log).mock.calls[0]?.[0] as string)).toEqual({
      event: 'api.access_check',
      accessCheckMs: 5,
      dbConnectMs: 0,
    });
  });
});
