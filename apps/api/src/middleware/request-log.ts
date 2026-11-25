import { createMiddleware } from 'hono/factory';
import { routePath } from 'hono/route';

/** The one log line per api request; Workers Observability computes p95 per `route` from it. */
export interface RequestLogLine {
  /** Method plus the matched Hono route pattern, e.g. `GET /scheduling/day-view`. Never the raw path. */
  readonly route: string;
  readonly status: number;
  /** Duration of the request in whole milliseconds. */
  readonly ms: number;
}

/**
 * Writes one structured JSON line per request: `{ route, status, ms }`. It replaces `hono/logger`,
 * which printed the raw path and query string. The route is the pattern of the route that answered,
 * read after `next()` (when `routeIndex` points at it, not at this middleware), so the line carries
 * no ids, names, dates, query strings or leave types. Defects are still logged by `runEffect`.
 */
export const requestLog = (write: (line: string) => void = console.log) =>
  createMiddleware(async (c, next) => {
    const started = Date.now();
    await next();
    const line: RequestLogLine = {
      route: `${c.req.method} ${routePath(c)}`,
      status: c.res.status,
      ms: Date.now() - started,
    };
    write(JSON.stringify(line));
  });
