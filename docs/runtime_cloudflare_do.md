# Runtime: Cloudflare Workers (Durable Objects + Queues)

Durable-Object variant of the Cloudflare runtime. A SQLite-backed Durable Object (`TodoStateObject`) owns the todo aggregate **and** its outbox in the same private SQLite database; the DO's Alarm relays the outbox to a Queue. Compared to the [D1 runtime](./runtime_cloudflare.md) (the default), the crons and the relay behind each request disappear, because the platform's guaranteed, auto-retried Alarm plays all of those roles. Keep this runtime when you have a reason that needs Durable Objects (see [`storage_design.md`](./storage_design.md)).

The inward layers are untouched: the same usecases, the same `processOutboxEvents` drain policy, the same consumer/DLQ handlers pattern. What swaps is the adapter group (`packages/core/src/adapters/do/`) and the entry wiring (`serverCloudflareDo.ts`).

## Table of contents

- [Quick start](#quick-start)
- [Worker matrix](#worker-matrix)
- [How a unit of work commits](#how-a-unit-of-work-commits)
- [Alarm relay model](#alarm-relay-model)
- [RPC protocol and error boundary](#rpc-protocol-and-error-boundary)
- [Schema and migrations](#schema-and-migrations)
- [Scaling to multiple tenants](#scaling-to-multiple-tenants)
- [Deployment](#deployment)
- [Differences vs the D1 topology](#differences-vs-the-d1-topology)

## Quick start

```bash
pnpm install
pnpm --filter @repo/web dev:do        # vite dev backed by workerd, wrangler.do.toml
```

No database setup: there is no D1 database and no migration step. The DO applies its schema idempotently in its constructor (`applyDoSchema`), so the first request creates everything.

## Worker matrix

Three Workers; the app Worker also hosts the Durable Object class:

| Role        | Responsibility                                                          | Wrangler env     | Trigger                          |
| ----------- | ----------------------------------------------------------------------- | ---------------- | -------------------------------- |
| App (fetch) | TanStack Start HTTP + hosts `TodoStateObject` (state, relay, idempotency) | _(top level)_    | HTTP / DO Alarm                  |
| Consumer    | Consume the Queue (projections / notifications)                          | `--env consumer` | Queue consumer (`do-events`)     |
| DLQ         | Surface events that exhausted the consumer's retry budget                | `--env dlq`      | Queue consumer (`do-events-dlq`) |

There is deliberately **no relay Worker and no cron**. The DO's `alarm()` is the relay and the pruner; commit arms it, and the platform retries a failed `alarm()` with backoff, so no external safety net is required. The trigger invariant is: *the alarm is armed whenever a pending outbox row exists* — `commit` arms it when it inserts events, each tick re-arms while rows remain, and `kickRelay()` (an RPC on the DO) is the operator escape hatch after manual row edits.

## How a unit of work commits

`DoUnitOfWorkProvider` (request Worker) buffers writes as plain commands and reads through the DO stub immediately — the same deferred-write/read-through split as the D1 adapter, with a different flush:

1. The usecase callback runs in the request Worker. `findById` / `findPage` RPC to the DO; `insert` / `save` / `delete` push `TodoWriteCommand`s onto a local buffer; `collectEvents` mints `EventId`s and buffers events.
2. One `commit` RPC ships the buffer. The DO applies every command plus the outbox inserts inside a single `transactionSync` — a **real interactive transaction**, so there is no `_occ_guard` CHECK trick.
3. OCC is a per-statement conditional write (`UPDATE … WHERE id = ? AND version = ? RETURNING 1`). A zero-row result aborts the transaction and the conflict comes back **as data** naming the exact losing command; the provider rethrows it as `ConflictError("OPTIMISTIC_LOCK_FAILURE")`. Misattribution across multiple OCC writes is structurally impossible here.
4. If the commit inserted events, the DO arms its alarm before the RPC returns. There is no relay trigger port in this runtime.

Read-your-write within one UoW is unsupported by design, matching every other adapter in the template.

## Alarm relay model

`alarm()` runs `runOutboxAlarmTick` (`packages/core/src/adapters/do/alarm.ts`): relay → prune → re-arm.

- **Relay** is the shared `processOutboxEvents` worker over `DoSqliteOutboxRepository` — same batching, backoff, quarantine, and lease semantics as every other runtime. The lease is not fighting concurrent workers (a DO is single-threaded); it covers an alarm invocation that crashes between claim and finalize, whose rows become reclaimable once the lease lapses and the platform-retried alarm comes back.
- **Prune** runs on every tick instead of a daily cron — it is an indexed `DELETE` that usually matches nothing. Quarantined rows (`failed_at IS NOT NULL`) are preserved for operator inspection, as everywhere else.
- **Re-arm** computes the earliest actionable instant (`nextOutboxWakeUpAt`): unclaimed rows are due at `next_attempt_at` (or immediately), crash-orphaned claims at `claimed_at + leaseMs`. Drained outbox → no alarm.

Tuning comes from the same `OUTBOX_*` vars (`[vars]` in `wrangler.do.toml`), read by the shared `readRelayTuning` / `readPruneTuning` at the DO boundary.

## RPC protocol and error boundary

The request/consumer Workers hold the DO stub behind the structural `TodoStateClient` interface (`packages/core/src/adapters/do/protocol.ts`), so only the entry files touch platform stub types.

Workers RPC serializes thrown errors into plain `Error`s — class identity does not survive the wire. The protocol therefore carries every expected outcome **as data** (`CommitResult` is `committed | conflict`), and `mapDoError` translates anything that still throws into `SystemError(DATABASE_ERROR)`. This is the DO-runtime analogue of the D1 adapter's driver-error translation.

The consumer's idempotency record also travels over RPC: `processed_events` lives in the DO next to the data it guards (`isEventProcessed` / `markEventProcessed`), not in a shared database. The consumer container (`DoConsumerContainer`) is intentionally narrower than the shared `WorkerContainer` — worker-side code has no outbox access in this topology, and the type makes that unrepresentable.

## Schema and migrations

`applyDoSchema` runs `CREATE TABLE IF NOT EXISTS` DDL synchronously in the DO constructor, before any request is delivered. Additive changes extend the DDL list; destructive changes need a versioned migration ledger (a `_meta` table), which the template intentionally leaves out. There is no drizzle-kit step and no `wrangler d1 migrations` equivalent.

## Scaling to multiple tenants

The template pins a single instance via `DEFAULT_TODO_SCOPE` (`"default"`) because its domain is one global todo list. Deriving the scope from the authenticated principal (`user:{id}`, `workspace:{id}`) is **not** enough to split it: `DomainEvent` carries no scope, and the queue consumer is fixed to `DEFAULT_TODO_SCOPE`. Splitting needs its own design for each of:

- **Event routing** — how a consumed event finds the object it came from, so its idempotency record and any follow-up write go there.
- **Uniqueness** — a constraint inside one object says nothing about the others; a value unique across tenants needs another owner.
- **Cross-cutting reads** — listing or aggregating across tenants has no single database to query.
- **Consistency across databases** — a change touching two objects has no shared transaction.

Keep per-object storage limits in mind: quarantined outbox rows are never auto-deleted, so a long-lived poison source needs operator attention before it accumulates.

## Deployment

`wrangler.do.toml` is **local-dev shaped** (unsuffixed resource names), mirroring `wrangler.toml`'s role in the D1 runtime. To deploy, copy it to `apps/web/wrangler.do.<stage>.toml` (rename the Workers, the queues, and the consumer/DLQ `script_name` references, and set each `APP_URL`), create the two queues once per stage, then:

```bash
# app + DO
WRANGLER_CONFIG=wrangler.do.<stage>.toml pnpm --filter @repo/web build:do \
  && pnpm --filter @repo/web exec wrangler deploy

# consumer / DLQ
pnpm --filter @repo/web exec wrangler deploy --config wrangler.do.<stage>.toml --env consumer
pnpm --filter @repo/web exec wrangler deploy --config wrangler.do.<stage>.toml --env dlq
```

Add `--dry-run` to any `wrangler deploy` to check it first. The app Worker needs the Vite build, so its `wrangler deploy` takes no `--config` and ships the config the build emitted. Wrangler bundles the consumer and DLQ from source. Build and deploy the app first: the other two bind to its Durable Object class and inherit its `[assets]`, so `dist/client` must exist. The build output is left targeting that stage, so run `build:do` again before the next `start:do`.

The `[[migrations]]` block (`new_sqlite_classes = ["TodoStateObject"]`) must accompany the first deploy of the app Worker — it is what makes the DO SQLite-backed.

## Differences vs the D1 topology

| Axis            | D1 (one Worker)                                             | Durable Object                                          |
| --------------- | ----------------------------------------------------------- | ------------------------------------------------------- |
| Store           | One D1 database per application                             | Per-scope DO SQLite                                     |
| UoW atomicity   | Deferred `db.batch()` + `_occ_guard` CHECK abort            | Real `transactionSync`                                  |
| OCC attribution | Post-abort probe re-evaluation                              | Per-statement `RETURNING` check (exact by construction) |
| Relay trigger   | `waitUntil` behind the request + 5-min cron                 | DO Alarm (guaranteed, platform-retried); no cron        |
| Pruning         | Daily cron                                                  | Tail of every alarm tick                                |
| Idempotency     | `processed_events` in D1                                    | `processed_events` in the DO, reached via RPC           |
| Workers         | 1                                                           | 3 (app+DO / consumer / dlq)                             |
| Migrations      | drizzle-kit + `wrangler d1 migrations`                      | Idempotent DDL in the DO constructor                    |
| Lock-in         | D1-flavoured but adapter-swappable to any SQLite            | Deeper: state, relay, and scheduling live on DO APIs    |

The trade: the DO topology has no cron to run and is stronger on transactional semantics, in exchange for more Workers to deploy and for coupling the storage layer to Durable Objects. The hexagonal seams are what keep that coupling priced correctly — swapping back (or out to Node/AWS/GCP) is still an adapter + entry change.
