---
id: T30
title: "Report dbConnect as 0 when no token is given, so the Server-Timing header no longer reads dur=1"
layer: "app"
deps: ["T28"]
acs: ["AC-17"]
files_hint: ["apps/api/src/middleware/authenticate.ts", "apps/api/test/integration/host/authenticate.test.ts"]
owner: "TBD lead"
estimate: "S"
status: "todo"
---

# T30 — Report dbConnect as 0 when no token is given, so the Server-Timing header no longer reads dur=1

> layer `app` · estimate S · after T28 · finding G-4

## Why

Flaky integration test «opens no connection without a token: dbConnect is 0 (T28)» (`apps/api/test/integration/host/authenticate.test.ts:89`): the header sometimes reads `dbConnect;dur=1` ([findings](../../../findings.md) G-4). It is a host bug, not a test bug: without a token nothing connects, but `connectedAt` still takes `performance.now()` after the Effect runtime has started (`apps/api/src/middleware/authenticate.ts:75`), and that startup time sometimes rounds to 1ms.

## What

- Take `connectedAt` only when a connection was made: without a token `dbConnectMs` is 0 by construction, not by timing. The log line and `Server-Timing` keep their shape.
- Keep the test as it is: it now holds without depending on timing.

## Definition of Done

- [ ] `dbConnect;dur=0` without a token, by construction.
- [ ] The T28 test passes in repeated runs (for example 20 runs of the host file).
- [ ] `docs/findings.md` row G-4 points to T30.
- [ ] `pnpm lint && pnpm typecheck && pnpm test && pnpm test:integration` clean.
