# Running worktrees side by side

A git worktree isolates files, not the environment. Two checkouts that run at once share the
machine's ports and the docker Postgres. Without setup they collide like this:

| Shared thing | What goes wrong |
|---|---|
| `docker compose up` in a worktree | Compose names the project after the folder, so a worktree starts a second Postgres on 5432 and fails. `pnpm check:changed` then reported integration as "Postgres not available — NOT run" |
| `arv_test` | Every integration and e2e test truncates all tables (`resetDatabase`) before it runs. Two runs at once wipe each other's data and fail at random |
| `arv` (dev DB) | A worktree's `pnpm db:migrate` would apply its branch's migrations to the main checkout's DB |
| Web dev port 5173 | Vite moves the second server to 5174, 5175… without a warning. 5175 is the e2e port, so an e2e run then fails |
| e2e port 5175 | Fixed and `--strictPort`: a second e2e run fails at start |
| Workers inspector 9229 | No collision: the vite plugin takes the next free port and logs it |

## How a worktree gets its env

1. **Files.** Claude Code copies the gitignored files listed in [`.worktreeinclude`](../.worktreeinclude)
   (`.env`, `apps/api/.dev.vars`) from the main checkout into a new worktree. For a worktree made
   with plain `git worktree add`, copy them by hand.
2. **Ports and databases.** Run inside the worktree:

   ```sh
   pnpm worktree:setup
   ```

   It (`scripts/worktree-env.mts`):
   - picks a port slot from the worktree's folder name, skipping ports that are in use or written
     down by another worktree: web `52xx`, e2e `53xx`;
   - writes `.worktree.env` (gitignored) with `ARV_DEV_PORT`, `ARV_E2E_PORT`, `DATABASE_URL`
     (`arv_wt_<name>_<hash>`) and `TEST_DATABASE_URL` (`arv_test_wt_<name>_<hash>`), where
     `<name>` is the folder name cut to 30 characters and `<hash>` 8 hex characters of the
     worktree's absolute path, so two worktrees never share a database;
   - starts the shared Postgres and creates both databases. The dev DB is a copy of `arv` when
     nobody is connected to `arv`, otherwise empty;
   - runs `pnpm install --frozen-lockfile` and `pnpm db:migrate` on the worktree's dev DB.

   Running it again keeps the values already written.

3. **Who reads `.worktree.env`.** `apps/web/vite.config.ts` (port, strict; api Hyperdrive → the
   worktree's dev DB), `e2e/db.ts` (e2e port, test DB), `apps/api/vitest.integration.config.ts`
   (test DB) and `packages/migrations` (`db:migrate`, `db:status`, `db:studio`). A variable set in
   the shell wins over the file. The main checkout has no `.worktree.env` and keeps 5173, 5175,
   `arv` and `arv_test`.

All checkouts use one Postgres container: `pnpm db:up`, `pnpm dev`, `make up`/`make down` and
`pnpm check:changed` run `docker compose` with the main checkout's `docker-compose.yml`
(`scripts/compose.mts`). `make down` stops it for every worktree.

The container allows 300 connections (`max_connections` in `docker-compose.yml`), and workerd keeps
every socket of an integration test file open until the file ends: `identity/users.test.ts` alone
peaks at about 160. Two heavy files running at once in two checkouts can fail with
`sorry, too many clients already`; rerun one of them.

Google sign-in on a worktree's port only works if that redirect URI is registered with Google and
in `SIGN_IN_RETURN_URL`; e2e and integration tests do not need it (sessions are seeded).

## Cleaning up

Inside the worktree, before removing it:

```sh
pnpm worktree:drop        # drops the two DBs named in .worktree.env, deletes the file
```

`drop` takes the names from `.worktree.env`, never recomputes them, and drops only `arv_wt_*` /
`arv_test_wt_*` databases.

Then, from the main checkout:

```sh
git worktree remove .claude/worktrees/<name>
git worktree prune
```

A worktree removed without `worktree:drop` leaves its databases behind. List them with
`pnpm db:up && node scripts/compose.mts exec -T postgres psql -U arv -d postgres -c '\l arv_*wt_*'`
and drop them with `DROP DATABASE … WITH (FORCE)`.
