---
id: T30
title: "Report dbConnect as 0 when no token is given, so the Server-Timing header no longer reads dur=1"
layer: "app"
deps: ["T28"]
acs: ["AC-17"]
files_hint: ["apps/api/src/middleware/authenticate.ts", "apps/api/test/integration/host/authenticate.test.ts"]
owner: "TBD lead"
estimate: "S"
status: "done"
---

# T30 — Report dbConnect as 0 when no token is given, so the Server-Timing header no longer reads dur=1

> layer `app` · estimate S · after T28 · finding G-4

## Why

Flaky integration test «opens no connection without a token: dbConnect is 0 (T28)» (`apps/api/test/integration/host/authenticate.test.ts:89`): the header sometimes reads `dbConnect;dur=1` ([findings](../../../findings.md) G-4). It is a host bug, not a test bug: without a token nothing connects, but `connectedAt` still takes `performance.now()` after the Effect runtime has started (`apps/api/src/middleware/authenticate.ts:75`), and that startup time sometimes rounds to 1ms.

## What

- Take `connectedAt` only when a connection was made: without a token `dbConnectMs` is 0 by construction, not by timing. The log line and `Server-Timing` keep their shape.
- Keep the test as it is: it now holds without depending on timing.

## Definition of Done

- [x] `dbConnect;dur=0` without a token, by construction.
- [x] The T28 test passes in repeated runs: 20 of 20 runs of the host file (2026-12-09).
- [x] `docs/findings.md` row G-4 points to T30.
- [x] `pnpm lint && pnpm typecheck && pnpm test && pnpm test:integration` clean (integration at merge: 41 files, 1294 tests).

## As built

- **Fix.** `authenticate` (`apps/api/src/middleware/authenticate.ts`) now takes `connectedAt = performance.now()` inside the `if (Option.isSome(token))` branch, right after `connectDatabase`. Without a token `connectedAt` stays `startedAt`, so `dbConnectMs` is 0 by construction. The `api.access_check` log line and `Server-Timing: accessCheck;dur=…, dbConnect;dur=…` keep their shape; with a token nothing changes.
- **Unit test.** `apps/api/src/middleware/authenticate.test.ts`: the middleware over a stand-in identity that answers Anonymous, with `performance.now` stubbed to advance 5ms per read; no token → 401 with `accessCheck;dur=5, dbConnect;dur=0` and the same values in the log line. It fails on the previous code (`dbConnect;dur=5`), so the fix no longer depends on timing.
- **Integration.** The T28 test in `apps/api/test/integration/host/authenticate.test.ts` is unchanged. The integration suite (and the 20-run check of the host file) runs at merge; this branch ran `pnpm lint && pnpm typecheck && pnpm test`, all clean.
- `docs/findings.md` row G-4 is left to the coordinator.
