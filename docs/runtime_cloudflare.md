# Runtime: Cloudflare Workers (D1 + Queues)

The default and recommended runtime: `pnpm dev` / `pnpm build` / `pnpm start` all alias to the `:cf` variants. One Worker per application serves HTTP, consumes the queues and runs the crons, over one D1 database. See [`storage_design.md`](./storage_design.md) for when to pick another runtime and for D1's limits.

[`runtime_node.md`](./runtime_node.md) runs the same code on a single Node process, and [`runtime_cloudflare_do.md`](./runtime_cloudflare_do.md) is the Durable-Object variant that replaces D1 with a DO-local store and outbox.

## Table of contents

- [Quick start](#quick-start)
- [The Worker](#the-worker)
- [Wrangler config layout](#wrangler-config-layout)
- [One-time Cloudflare resource creation](#one-time-cloudflare-resource-creation)
- [Secrets and vars](#secrets-and-vars)
- [Deployment](#deployment)
- [D1 migrations](#d1-migrations)
- [Queues](#queues)
- [Outbox relay and cron triggers](#outbox-relay-and-cron-triggers)
- [Retry budget](#retry-budget)
- [D1-specific behaviour and the libSQL diff](#d1-specific-behaviour-and-the-libsql-diff)

## Quick start

```bash
pnpm install
pnpm db:generate                       # generate SQL from the Drizzle schema
pnpm db:migrate                        # apply migrations to the local D1
pnpm dev                               # vite dev backed by workerd, http://localhost:3000
```

For a production build, run locally:

```bash
pnpm build
pnpm start                             # wrangler dev over the build output
```

`dev` and `start` share the local D1 state under `apps/web/.wrangler/`, and the local queues run inside the same process.

Secrets for local dev go in `apps/web/.dev.vars` (copy `apps/web/.dev.vars.example`), mirroring `wrangler secret put` in production. Without that file, wrangler reads `apps/web/.env` instead, so a `.env` kept for the Node runtime overrides `[vars]` such as `APP_URL`. Non-secret config belongs in the matching `apps/web/wrangler*.toml` `[vars]`.

## The Worker

`apps/web/app/server.cloudflare.ts` exports every handler; the work is in `apps/web/app/worker/cloudflare/handlers.ts`.

| Handler     | Input                   | Responsibility                                            |
| ----------- | ----------------------- | --------------------------------------------------------- |
| `fetch`     | HTTP                    | TanStack Start; relays the committed events               |
| `queue`     | `events`                | Consume events (projections / notifications)              |
| `queue`     | `events-dlq`            | Log events that exhausted the consumer's retry budget     |
| `scheduled` | every 5 minutes         | Relay the outbox rows the request path missed             |
| `scheduled` | daily at 03:00 UTC      | Prune processed outbox rows beyond retention              |

`queue` tells the two queues apart by name (`EVENTS_QUEUE_NAME` / `EVENTS_DLQ_NAME`), and `scheduled` tells the crons apart by expression (`RELAY_CRON` / `PRUNE_CRON`).

The template ships no subscriber. Pass yours as the `handle` argument of `handleQueue` in `server.cloudflare.ts`; it must be idempotent (see the delivery contract in [`backend_implementation_example.md`](./backend_implementation_example.md#delivery-contract-pitfalls-the-consumer-implementation-must-guard-against)).

## Wrangler config layout

| File                                | Purpose                                                                                                        |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `apps/web/wrangler.toml`            | **Local only** — `pnpm dev` / `pnpm build` discover it via `@cloudflare/vite-plugin`. Do not deploy from it.    |
| `apps/web/wrangler.staging.toml`    | Generated staging config (`pnpm cf:render:staging`).                                                           |
| `apps/web/wrangler.production.toml` | Generated production config (`pnpm cf:render:production`).                                                     |

Each stage file is rendered from its `.tpl` and suffixes every Cloudflare resource name (Worker, D1 database, queues) so the stages never collide inside one account. A config holds two kinds of repetition to keep in step:

- `EVENTS_QUEUE_NAME` / `EVENTS_DLQ_NAME` in `[vars]` equal the queue names in `[[queues.*]]`.
- `[triggers] crons` equals `RELAY_CRON` / `PRUNE_CRON` in the handlers.

`pnpm cf:types` (re)generates `worker-configuration.d.ts` from `wrangler.toml`; it also runs on `postinstall` and before `pnpm dev`.

## One-time Cloudflare resource creation

Cloudflare Queues and D1 databases are provisioned by the `@repo/infra-cloudflare` Pulumi package. Update the matching `infra/cloudflare/pulumi/resources/Pulumi.<stage>.yaml`, authenticate the Pulumi and Cloudflare CLIs, then create the persistent resources:

```bash
pnpm --filter @repo/infra-cloudflare exec pulumi -C resources -s staging up
pnpm --filter @repo/infra-cloudflare exec pulumi -C resources -s production up
```

Render the ignored, stage-specific Wrangler configs from those Pulumi outputs:

```bash
pnpm cf:render:staging
pnpm cf:render:production
```

Rerun the matching render command whenever a persistent-resource output or public URL changes.

## Secrets and vars

Secrets are scoped per `--config`, so set them per stage:

```bash
pnpm --filter @repo/web exec wrangler secret put MY_SECRET --config wrangler.staging.toml
pnpm --filter @repo/web exec wrangler secret put MY_SECRET --config wrangler.production.toml
```

The outbox tuning variables (`OUTBOX_BATCH_SIZE`, `OUTBOX_LEASE_MS`, `OUTBOX_MAX_ATTEMPTS`, `OUTBOX_RETENTION_MS`) live in `[vars]`; their schema is shared with the other runtimes via `packages/core/src/application/di/env.ts`. Keep `OUTBOX_BATCH_SIZE` at 100 or below: the relay publishes a batch with one `sendBatch`, which takes at most 100 messages.

## Deployment

```bash
pnpm deploy:staging:dry                # build and dry run
pnpm deploy:staging

pnpm deploy:production:dry
pnpm deploy:production
```

These name the stage config to the build (`WRANGLER_CONFIG`), and `wrangler deploy` ships the config the build emitted. Passing `--config wrangler.<stage>.toml` to `wrangler deploy` would bundle the sources without the Vite build and fail. The build output is left targeting that stage, so run `pnpm build` again before the next `pnpm start`.

## D1 migrations

SQL lands in `packages/core/src/adapters/d1/migrations/`, which the template ships empty — generate it with `pnpm db:generate` from `packages/core/src/adapters/d1/schema.ts` before applying anything.

```bash
pnpm db:migrate                        # apply to the local D1 (alias of db:apply:local)
pnpm db:apply:staging                  # apply to the staging D1
pnpm db:apply:production               # apply to the production D1
pnpm db:execute:local --file=...       # run an arbitrary SQL file locally
pnpm db:execute:staging --file=...     # run an arbitrary SQL file against staging
pnpm db:execute:production --file=...  # run an arbitrary SQL file against production
```

## Queues

Two queues per stage:

- `events` — the main event stream, produced by the relay.
- `events-dlq` — receives messages that the consumer's `1 + max_retries` budget could not deliver.

Queue parameters (`max_retries`, `max_batch_size`, `max_batch_timeout`) live in the `[[queues.consumers]]` blocks of each config; redeploy to apply them. A message waits up to `max_batch_timeout` (30 s) for its batch to fill, locally too.

## Outbox relay and cron triggers

A request that commits events relays them under `ctx.waitUntil`, without holding up its response. The platform cancels that work 30 seconds after the response, so this path drains a single batch. The relay cron picks up whatever it missed — a failed or cancelled run, or a backlog — draining several batches per tick.

Local crons do not fire on their own. Trigger them against the running `pnpm dev` / `pnpm start`:

```bash
curl "http://localhost:3000/cdn-cgi/local/scheduled?cron=*%2F5+*+*+*+*"   # relay
curl "http://localhost:3000/cdn-cgi/local/scheduled?cron=0+3+*+*+*"       # prune
```

## Retry budget

A message reaches the DLQ only after the consumer's budget is exhausted; a row the relay cannot publish is quarantined instead:

| Budget                       | Default | Source                                                  |
| ---------------------------- | ------- | ------------------------------------------------------- |
| Relay publish attempts       | 2       | `DEFAULT_MAX_ATTEMPTS` / `OUTBOX_MAX_ATTEMPTS` var      |
| Consumer subscriber attempts | 4       | `1 + max_retries` from the `[[queues.consumers]]` block |

The two budgets cover different failures: relay attempts are spent on publishes that failed, consumer attempts on handler runs that failed. The handler therefore sees a published message up to 4 times by default; a relay that dies between publishing and marking the row publishes it again. Once the relay budget is exhausted on a row, `processOutboxEvents` stamps `failed_at`, and the row stays out of the queue until manually re-driven.

## D1-specific behaviour and the libSQL diff

The SQLite schema and SQL are shared verbatim across runtimes — both adapters consume `packages/core/src/adapters/d1/schema.ts` (libSQL re-exports it). What differs:

| Concern                       | D1                                                      | libSQL                                                             |
| ----------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------ |
| Transactional UoW             | `db.batch(stmts)` — pre-collected `PendingBatch`        | `db.batch(stmts)` — pre-collected `PendingBatch`                   |
| Bound parameters per statement | 100                                                    | Far higher (SQLite's own limit)                                    |
| Error mapping                 | Driver errors are parsed from message strings           | `LibsqlError.code` is a structured enum — more robust matching     |
| Relay trigger                 | `WaitUntilRelayTrigger` (`ctx.waitUntil`)               | `InProcessRelayTrigger` (`setImmediate` in the same process)       |
| Queue                         | Cloudflare Queues, durable                              | `InMemoryQueueDispatcher`, in-process only                         |
| Cron                          | Cloudflare Cron Triggers                                | `setInterval` inside the runner                                    |
| OCC `CHECK` constraints       | Shared — works identically                              | Shared — works identically                                         |
| `RETURNING` clauses           | Supported                                               | Supported (fuller coverage than D1, but kept to the shared subset) |

D1 cannot run an interactive transaction inside a Worker invocation: the only atomic primitive is `db.batch`, which is why the UoW pre-collects statements into a `PendingBatch`. libSQL offers an interactive transaction, and its UoW flushes through `db.batch` all the same: on a local file an interactive transaction contends with every other write in the process (`docs/runtime_node.md`), and on Turso it holds the write lock across round trips. Both produce the same observable semantics — including OCC failures, FK enforcement, and the at-least-once outbox dispatch — at the application layer.
