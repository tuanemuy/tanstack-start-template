# Runtime: Node.js + libSQL (standalone)

Single-process runtime backed by an embedded libSQL file. No Docker, no Cloudflare account required. The full Outbox / domain-event lifecycle (relay → consumer → pruner) runs inside the same process as the HTTP server.

Its scripts carry the `:node` suffix. The default and recommended runtime is D1 ([`runtime_cloudflare.md`](./runtime_cloudflare.md)); keep this one when, for example, staging lives on a shared server. It does not guarantee D1 behaviour, so check on D1 before going to production (see [`storage_design.md`](./storage_design.md)).

## Table of contents

- [Quick start](#quick-start)
- [Environment variables](#environment-variables)
- [The libSQL data file](#the-libsql-data-file)
- [SQLite PRAGMAs applied at boot](#sqlite-pragmas-applied-at-boot)
- [Worker runner (relay / consumer / pruner)](#worker-runner-relay--consumer--pruner)
- [Migrations](#migrations)
- [Graceful shutdown](#graceful-shutdown)
- [Single-process operational constraints](#single-process-operational-constraints)
- [Logging and observability](#logging-and-observability)
- [Known limitations](#known-limitations)

## Quick start

```bash
pnpm install
cp apps/web/.env.example apps/web/.env
pnpm db:generate:node      # generate SQL from the Drizzle schema
pnpm db:migrate:node       # creates apps/web/data/ and applies migrations
pnpm dev:node              # http://localhost:3000
```

For a production build:

```bash
pnpm build:node            # vite build with the Node target (vite.config.node.ts)
pnpm start:node            # tsx apps/web/scripts/listen.node.ts — boots @hono/node-server
```

The flow:

1. `vite build --config vite.config.node.ts` writes a fetch-handler bundle to `apps/web/dist/server/server.node.js` and the client build to `apps/web/dist/client`.
2. `apps/web/scripts/listen.node.ts` dynamically imports the bundle, calls its `boot()` to construct the libSQL client + DI container + worker runner, then registers the handler with `@hono/node-server`. The handler is wrapped by `apps/web/scripts/staticAssets.mjs`, which serves `dist/client` ahead of it: the bundle itself serves no files, and a plain Node process has no asset layer in front of it (the ASSETS binding on Cloudflare, CloudFront + S3 on AWS). Files under `/assets/` are content-hashed by Vite and sent as `immutable`; put a CDN or reverse proxy in front if you want them off the app process.
3. SIGTERM / SIGINT triggers the shutdown sequence described below.

## Environment variables

The launchers and the migrator read `process.env` only — env injection happens at the invocation, uniformly across runtimes. The `start:node` / `start:node:prod` / `db:migrate:node` scripts pass `--env-file-if-exists=.env` (resolved against `apps/web`, the scripts' cwd), so copy `apps/web/.env.example` to `apps/web/.env` and edit it; variables already present in the environment win over the file. The schema is validated at boot in `packages/core/src/application/di/serverNode.ts`.

For `pnpm dev:node` the vite dev server does not load `.env` files into `process.env`; export the variables in your shell (e.g. via direnv — see `.envrc.example`).

| Variable                  | Required | Default                  | Purpose                                                                                              |
| ------------------------- | -------- | ------------------------ | ---------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`            | yes      | `file:./data/app.db`     | libSQL URL. `file:` opens an embedded SQLite file; `:memory:` is ephemeral; `libsql://` is remote.   |
| `APP_URL`                 | yes      | `http://localhost:3000`  | Public origin. Builds absolute URLs (canonical / OG image / OAuth callbacks), and the CSRF check on server functions accepts it as an origin. |
| `PORT`                    | no       | `3000`                   | HTTP listener port.                                                                                  |
| `HOSTNAME`                | no       | `0.0.0.0`                | HTTP listener bind address.                                                                          |
| `DATABASE_AUTH_TOKEN`     | no       | (unset)                  | Bearer token for remote libSQL / Turso. Leave unset for local files.                                 |
| `DATABASE_ENCRYPTION_KEY` | no       | (unset)                  | Encryption key for encrypted libSQL databases. Leave unset for plaintext.                            |
| `OUTBOX_BATCH_SIZE`       | no       | `100`                    | Max outbox rows claimed per relay tick.                                                              |
| `OUTBOX_LEASE_MS`         | no       | `300000`                 | Lease window (ms) before a stuck claim becomes reclaimable.                                          |
| `OUTBOX_MAX_ATTEMPTS`     | no       | `2`                      | Per-event max attempts before quarantine (`failed_at` stamp).                                        |
| `OUTBOX_RETENTION_MS`     | no       | `604800000` (7 days)     | Retention window before processed outbox rows are pruned.                                            |

The outbox tuning variables share their names and defaults with the Cloudflare runtime (`packages/core/src/application/di/env.ts`). `serverNode.ts` accepts them, but `server.node.ts` does not pass them to the worker runner, so setting one has no effect and the defaults above apply.

## The libSQL data file

`DATABASE_URL=file:./data/app.db` is resolved from the `@repo/web` workspace directory, so the default produces three files under `apps/web/data/`:

```
apps/web/data/
├─ app.db        # main database file
├─ app.db-wal    # write-ahead log (created when PRAGMA journal_mode = WAL is on)
└─ app.db-shm    # shared memory file used by WAL
```

`apps/web/data/` is gitignored, and `apps/web/scripts/migrate.node.ts` + `apps/web/app/server.node.ts` both create the parent directory at boot — libSQL's embedded driver does not create it automatically.

### Backup

The database is plain SQLite. Two options:

- **Cold copy** while the process is stopped:

  ```bash
  # Stop the process and wait for graceful shutdown, then:
  cp apps/web/data/app.db apps/web/data/backup-$(date +%Y%m%d).db
  ```

- **Online backup** while the process is running, via the SQLite CLI's `.backup` command:

  ```bash
  sqlite3 apps/web/data/app.db ".backup apps/web/data/backup-$(date +%Y%m%d).db"
  ```

  `.backup` is concurrency-safe under WAL — readers and writers continue uninterrupted.

The `*-wal` / `*-shm` sidecar files do **not** need to be copied; SQLite reconstructs them from the main file on next open. Restore by stopping the process, replacing `apps/web/data/app.db` with the backup, and starting again.

## SQLite PRAGMAs applied at boot

`packages/core/src/adapters/libsql/client.ts#openDatabase` runs three statements (`applyPragmas`) after the client is constructed (`journal_mode` is skipped when `wal: false` is passed for `:memory:` / read-only test databases):

| PRAGMA                  | Why                                                                                                                                                                                                       |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `journal_mode = WAL`    | Readers do not block the single writer. Matches the throughput model the deferred-batch UoW assumes.                                                                                                      |
| `foreign_keys = ON`     | SQLite ships with FK enforcement off; D1 has it on by default. Without this PRAGMA the libSQL adapter would silently diverge for any future FK relation.                                                  |
| `busy_timeout = 5000`   | Gives a 5-second wait before a write contended by **another process** (`migrate.node.ts`, the `sqlite3` CLI) surfaces as `SQLITE_BUSY`. The binding is synchronous, so the wait blocks the event loop. It plays no part inside the process — see below. |

### Write contention

SQLite admits one writer at a time, and the web handler shares the file with all four worker roles. Writes inside the process never contend, by construction rather than by waiting:

- Every atomic write is a single `db.batch()` — the unit of work's commit and the outbox `finalize` — and every other write is a single statement. The embedded driver runs a batch (`BEGIN` … `COMMIT`) as one synchronous call on the client's only connection, so no other write can start in the middle of it.
- The `Database` type omits Drizzle's `transaction`. An interactive transaction stays open across `await`s, so a second writer would find the lock taken; `busy_timeout` cannot help, because the synchronous wait blocks the very event loop the lock holder needs in order to commit. The driver also hands its connection over to each interactive transaction and opens a fresh one without the PRAGMAs.

When the `busy_timeout` wait on another process runs out, the write fails with `SystemError("DATABASE_ERROR")`. With libsql 0.5, a connection that has returned `SQLITE_BUSY` fails every later `COMMIT` with `cannot commit transaction - SQL statements in progress`, so `openDatabase` reopens the connection and re-applies the PRAGMAs before the error surfaces.

## Worker runner (relay / consumer / pruner)

`apps/web/app/worker/node/runner.ts#createNodeWorkerRunner` is the same-process orchestrator for the background roles that the D1 Worker runs from its `queue` and `scheduled` handlers.

| Role     | Cloudflare (D1)                                | Node                                                                                                               |
| -------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Relay    | `waitUntil` behind the request + 5-minute cron | 60-second `setInterval` fallback + `InProcessRelayTrigger.kick()` from the request-path UoW (`setImmediate` fan)   |
| Consumer | Queue subscriber                               | `InMemoryQueueDispatcher` — relay hands a decoded batch to the dispatcher, which invokes the consumer handler      |
| Pruner   | Daily cron                                     | 24-hour `setInterval`                                                                                              |
| DLQ      | Queue consumer of `events-dlq`                 | `processOutboxEvents` already logs `[outbox] quarantining event …` when `failed_at` is stamped — no separate sweep |

`runner.start()`:

- Fires an immediate relay tick so a freshly-started process drains any backlog from a previous crash without waiting a full interval.
- Registers the two intervals and `process.on("SIGTERM" | "SIGINT", …)` handlers.
- Returns synchronously; the timers `unref` so short-lived scripts and tests can exit naturally.

At most one kicked run is in flight; kicks that arrive meanwhile collapse into one re-run after it. The periodic fallback runs on its own and may overlap a kicked run; the claim keeps the two from taking the same outbox row. Lease semantics still apply across process restarts — a crashed worker's claim is reclaimable once the lease (5 minutes) lapses.

### Consumer handler

`consumerHandler` is a required dependency on `createNodeWorkerRunner` so wiring is explicit at the type level. `apps/web/app/server.node.ts` passes an inline `async () => {}` as the template default — replace it with your application-specific subscriber. An event is recorded as processed only after the handler succeeds, and later deliveries of it are skipped. A failed delivery (the processed check, the handler or the record) leaves the outbox row to be retried with backoff, and the row's second failed attempt quarantines it (`DEFAULT_MAX_ATTEMPTS`). The handler must be idempotent.

## Migrations

The canonical schema lives at `packages/core/src/adapters/d1/schema.ts`; `packages/core/src/adapters/libsql/schema.ts` re-exports it so both runtimes share an identical type-level surface.

```bash
pnpm db:generate:cf        # drizzle-kit generate → packages/core/src/adapters/d1/migrations/
pnpm db:generate:node      # drizzle-kit generate → packages/core/src/adapters/libsql/migrations/ (mirror)
pnpm db:migrate:node       # tsx apps/web/scripts/migrate.node.ts — applies libSQL migrations
```

Workflow:

1. Edit `packages/core/src/adapters/d1/schema.ts`.
2. `pnpm db:generate:cf` to author the SQL (this is the source of truth).
3. `pnpm db:generate:node` to mirror it under `packages/core/src/adapters/libsql/migrations/`.
4. `pnpm db:migrate:node` to apply against the local libSQL file.

Drizzle's programmatic migrator writes its bookkeeping into the `__drizzle_migrations` table inside the database, so re-running `pnpm db:migrate:node` is idempotent.

## Graceful shutdown

`apps/web/scripts/listen.node.ts` and `apps/web/app/server.node.ts` both register SIGTERM / SIGINT handlers. The shutdown sequence:

1. `@hono/node-server` stops accepting new HTTP connections.
2. `runner.stop()`:
   1. Clears the relay / prune `setInterval`s and removes signal handlers.
   2. `relayTrigger.stop()` rejects further `kick()` calls.
   3. Awaits all tracked in-flight relay / prune ticks via the `pendingSweeps` set.
   4. Calls the cleanup hook supplied at construction time, which `client.close()`s the libSQL handle.
3. `process.exit(0)`.

The shutdown promise is memoised — calling `stop()` repeatedly (e.g. from a signal handler and again from a test teardown) is safe.

### `*.db-wal` / `*.db-shm` after shutdown

These sidecar files may remain on disk even after a clean shutdown; SQLite reclaims them lazily and reuses them on next open. This is normal — do not delete them while the process is running.

## Single-process operational constraints

The Node runtime is **single-writer, single-process**. libSQL's embedded driver does not coordinate across OS processes (multiple processes opening the same `file:` URL race against each other on the WAL).

Implications:

- Run exactly one instance of `pnpm start:node` against a given `apps/web/data/app.db` path.
- Horizontal scaling (multiple Node processes behind a load balancer sharing one DB file) is **not supported** in this template. Promote to the Cloudflare runtime, or front the libSQL data with a Turso remote URL (see *Known limitations* below).
- Vertical scaling (a single beefier machine) works fine — WAL allows many concurrent readers against the single writer.

## Logging and observability

The application uses the `ConsoleLogger` port (`packages/core/src/application/ports/logger.ts`) — every log line is `console.log` / `console.error` formatted as JSON-ish objects. On Cloudflare this is picked up by `wrangler tail` / Logpush; on Node the lines go straight to stdout / stderr and can be piped into any aggregator (journald, vector, etc).

Structured logging via `pino` or similar is a deliberate non-goal of the current template (the Cloudflare runtime constrains the choices). It is on the open-issues list in `plan.md`.

## Known limitations

- **Single-process only.** No clustering / multi-process worker fanout. If you need that, deploy the Cloudflare runtime.
- **Turso remote mode is not exercised.** The libSQL client can in principle open a `libsql://` URL with `DATABASE_AUTH_TOKEN`, and the env schema accepts it, but the template does not ship operational guidance for remote mode (replication, embedded replica, sync strategy). Treat it as experimental.
- **No application-level encryption-at-rest helper.** `DATABASE_ENCRYPTION_KEY` is passed straight to the driver; key management is your responsibility.
- **No built-in DLQ surface.** Quarantined outbox rows (`failed_at IS NOT NULL`) are visible only through the log line `[outbox] quarantining event …` and direct SQL inspection. The CF runtime consumes a DLQ; the Node runtime intentionally does not duplicate it.
