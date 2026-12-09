import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { describe, expect, it } from 'vitest';
import { requestLog } from './request-log';

// Mirrors the host: the log middleware is registered app-wide before other middleware, and a
// module router is mounted with `.route('/', …)`.
const makeApp = () => {
  const lines: string[] = [];
  const scheduling = new Hono()
    .get('/scheduling/day-view', (c) =>
      c.json({ resource: 'Jane Doe', date: '2026-11-25', leaveType: 'sick-leave' }),
    )
    .get('/scheduling/resources/:resourceId/timeline', (c) => c.json({}));
  const app = new Hono()
    .use(requestLog((line) => lines.push(line)))
    .use(createMiddleware(async (_c, next) => next()))
    .get('/health', (c) => c.json({ ok: true }))
    .route('/', scheduling);
  app.notFound((c) => c.json({}, 404));
  return { app, lines };
};

describe('requestLog', () => {
  it('writes one JSON line with the handler route pattern, status and duration', async () => {
    const { app, lines } = makeApp();

    const res = await app.request(
      '/scheduling/resources/jane-doe-0193/timeline?from=2026-11-25&name=Jane%20Doe&leaveType=sick-leave',
    );

    expect(res.status).toBe(200);
    expect(lines).toHaveLength(1);
    const line = JSON.parse(lines[0] ?? '');
    expect(Object.keys(line).sort()).toEqual(['ms', 'route', 'status']);
    expect(line).toEqual({
      route: 'GET /scheduling/resources/:resourceId/timeline',
      status: 200,
      ms: expect.any(Number),
    });
    expect(Number.isInteger(line.ms) && line.ms >= 0).toBe(true);
  });

  it('logs no personal data: no query string, path values, names, dates or leave types', async () => {
    const { app, lines } = makeApp();

    await app.request(
      '/scheduling/day-view?week=2026-W48&resource=Jane%20Doe&leaveType=sick-leave',
    );

    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({ route: 'GET /scheduling/day-view' });
    for (const personal of ['?', 'Jane', 'Doe', '2026', 'W48', 'sick', 'leave', 'resource=']) {
      expect(lines[0]).not.toContain(personal);
    }
  });

  it('logs the status the app answered with, including not-found, without the raw path', async () => {
    const { app, lines } = makeApp();

    const res = await app.request('/no-such/route-for-Jane-Doe');

    expect(res.status).toBe(404);
    expect(lines).toHaveLength(1);
    const line = JSON.parse(lines[0] ?? '');
    expect(line.status).toBe(404);
    expect(line.route).not.toContain('Jane');
    expect(line.route).not.toContain('no-such');
  });
});
