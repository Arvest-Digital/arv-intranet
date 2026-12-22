# Non-functional requirements

Targets for scheduling and whether anything checks them today. «Not measured» means no test or monitor in the repository checks the number.

## Latency and scale

Scale target: 100 people, 300 projects, plans up to 52 weeks ahead. Latency is p95 per `route`, computed by Workers Observability from the api's request log line (below).

| Target | Status |
|---|---|
| Weekly board, 100 people × 12 weeks: ≤ 1500 ms | Not measured |
| Days view, 100 people × 4 weeks: ≤ 1500 ms | Not measured |
| Day (timeline), 100 people: ≤ 1000 ms | Not measured |
| Free list: ≤ 1000 ms | Not measured |
| Save an allocation, gestures included: ≤ 500 ms | Not measured |
| Import preview of a 2,000-row file: ≤ 10 s | Unit smoke test with in-memory ports (`import-preview.test.ts`, «QS-8 smoke»); not measured against a database |
| Availability: 99.5 % a month | Not monitored |

- There is **no load test for the board**; the only k6 script is identity's (`e2e/load/identity.k6.js`), and its CI step runs with `continue-on-error: true`.
- Figures are computed on read ([RS ADR-0005](adr/rs-0005-compute-capacity-and-availability-on-read.md)). Revisit that choice if the company grows past about 1,000 people or a board request nears 50 % of the Workers CPU limit. A Days request at target scale reads about 2,800 person-days.

## Gesture preview budget

Gestures read the outcome table once at the start and look each step up locally ([SEA ADR-0003](adr/sea-0003-drive-gestures-on-every-view-from-one-time-scaled-layer.md)).

| Target | Status |
|---|---|
| Each preview step shows the new dates within 300 ms, Days view 100 people × 4 weeks (about 650 hour positions) | Tested: `e2e/tests/scheduling/gestures-perf.spec.ts` (Playwright, timed in the page; retries once, a failure is investigated, not muted) |
| The outcome table for 4 weeks computes in ≤ 150 ms | Tested: `modules/scheduling/src/domain/gesture-outcomes.test.ts`; the suite allows 600 ms because `pnpm test` runs workspaces in parallel; set `GESTURE_BUDGET_MS=150` to check the bare budget |

## Accuracy and concurrency

- Hours are stored as whole minutes and computed in ticks of 1/420 minute, so no figure depends on floating point ([RS ADR-0009](adr/rs-0009-store-minutes-and-compute-in-1-420-minute-ticks.md)). Only the web rounds, to half hours, for display.
- **No lost updates.** Allocations and employee records carry a `version`; a save over an older version fails with `Conflict` carrying the current values and who changed them. Open views do not refresh by themselves.
- **One writer per person.** Every allocation save takes a transaction-scoped Postgres advisory lock on the person (`AllocationRepository.lockEmployee`, `pg_advisory_xact_lock`) before reading the queue; events lock all affected people in one statement in id order (`lockEmployees`). The gesture table reads the queue without the lock.
- Projects, teams and holidays are last-write-wins (accepted debt).
- Writes that must be atomic share one `UnitOfWork`; there is no outbox ([RS ADR-0006](adr/rs-0006-implement-unit-of-work-without-outbox.md)).

## Time zone and dates

- Every business date and «now» are taken in one company time zone, `COMPANY_TIME_ZONE` (`Europe/Kyiv`, `apps/api/wrangler.jsonc`), through the kernel's `Today` (`packages/kernel/src/today.ts`). Weeks are ISO weeks, Monday to Sunday.
- Times of day are minutes from midnight, 0–1440 (1440 = 24:00).
- Known gap: some web loaders take «today» from the browser clock in UTC (`new Date().toISOString()`), so between midnight and 02:00–03:00 Kyiv time the Day view without a date opens on yesterday (see [backlog.md](backlog.md)).

## Accessibility

- Every cell state and bar state has a text label and an icon, never colour alone; contrast at least 4.5:1.
- Every gesture has a keyboard equivalent (pick up with M or E, arrows, Enter, Escape) and an `aria-live` announcement of the preview.
- The e2e specs run axe on the scheduling views (`e2e/tests/scheduling/support.ts`).

## Devices

- Desktop first.
- On a phone (390 px) the board, Days and Day are read-only; My schedule's Day becomes a vertical list; there are no gestures, and My schedule shows «Change your schedule on a larger screen.»

## Observability

- **Request log.** One JSON line per request: `{"route":"GET /scheduling/day-view","status":200,"ms":42}`, with the route pattern and never the raw path, query or personal data (`apps/api/src/middleware/request-log.ts`; see [ARCHITECTURE.md › Runtime topology](../../../ARCHITECTURE.md#runtime-topology)).
- **Purge report.** The monthly history purge logs `scheduling.history_purge` or `scheduling.history_purge_failed` ([import-and-history.md](import-and-history.md#retention-and-purge)).
- **Alerts are not configured.** Intended thresholds: p95 above its target for 1 hour; 5xx above 1 % over 15 minutes; a failed purge, or 0 entries deleted two runs in a row. `apps/api/wrangler.jsonc` only enables observability.

## Not implemented

- **Rate limiting.** There is no limit on allocation changes per minute anywhere in the api or the modules. An earlier requirement of «120 changes per minute» was never built. Accepted as debt pending the Security Lead's sign-off ([backlog.md](backlog.md#security-sign-offs-pending)).
- **Board load test** at target scale (above).
- **Alerts** (above).
- **Live updates.** Views do not refresh when someone else changes the schedule; a stale save is caught by `version`.
