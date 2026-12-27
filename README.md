# tanstack-start-template

A reference template for building applications with **TanStack Start + React 19 (RSC)** on a **DDD / Hexagonal architecture** foundation.

The goal is to give you a worked example of:

- file-based routing and server components as the default data-fetching path,
- a strict inward dependency flow (`domain → application → adapters → presentation`),
- side effects pushed to the boundary via port / adapter separation,
- structured, layer-tagged error serialization across the stack.

## Features

- **TanStack Start + React 19 / RSC** — File-based routing (TanStack Router), server components as the default for data fetching, mutations driven through server functions.
- **Interactive by default** — Server functions are only the transport; `useActionState` / `useTransition` / `useOptimistic` sit on top for instant feedback. The `/todo` route is the worked example (optimistic toggle, optimistic inline edit, optimistic list add/remove). Skipping this layer is what produces a round-trip-only, sluggish UI.
- **Hexagonal architecture + DDD** — Enforces a one-way dependency flow `domain → application → adapters → presentation`. Side effects are confined to the boundary via port / adapter separation.
- **Drizzle ORM + SQLite dialect** — Schema, migrations, and repositories share a single Drizzle definition. Adapter classes translate driver-specific errors into the shared error contracts.
- **Outbox pattern** — Domain events are persisted in the same transaction as aggregate writes, then a relay publishes them to consumers. At-least-once delivery, no ordering guarantees, idempotency is the subscriber's responsibility.
- **TypeScript / Biome / Vitest / fast-check** — Type checking with `tsc` (TypeScript 7, native compiler), lint and format via Biome, two-tier Vitest setup (unit / integration).
- **Structured error serialization** — Each layer carries its own `kind`-tagged serialized form; presentation composes the union structurally. HTTP status mapping lives only in presentation.

## Directory layout

```
packages/
└─ core/              # @repo/core — framework-free, imported as @repo/core/*
   └─ src/
      ├─ domain/      # entities, value objects, port interfaces, domain events
      ├─ application/ # use cases, UoW, cross-cutting ports (clock / id / logger), DTO projection
      ├─ adapters/    # concrete port implementations (DB, workers, external services)
      └─ lib/         # structural primitives shared by every layer (e.g. CodedError)
apps/
└─ web/               # @repo/web — the TanStack Start app + its runtime configs
   ├─ app/
   │  ├─ presentation/ # server-function entry, error responses, input validation
   │  ├─ routes/       # TanStack Router (file-based)
   │  ├─ components/
   │  ├─ styles/
   │  ├─ worker/       # background-worker entries (relay / consumer / pruner / dlq)
   │  └─ server.*.ts   # server fetch entries
   └─ scripts/         # migration and production launcher scripts
infra/                # aws (CDK, workspace member), cloudflare (Pulumi), gcp (Terraform)
docs/                 # implementation pattern examples + runtime guides
spec/                 # entry point for the /spec workflow
```

For the deeper rationale, see [`AGENTS.md`](AGENTS.md), [`docs/backend_implementation_example.md`](docs/backend_implementation_example.md), and [`docs/frontend_implementation_example.md`](docs/frontend_implementation_example.md).

## Reference runtimes

The template ships **five reference runtime wirings** as worked examples of how the adapter and entry-point layers can be swapped while the inward layers stay intact:

- **Cloudflare Workers + D1 + Queues** — the recommended standard and the default for `pnpm dev` / `pnpm build` / `pnpm start`. One Worker serves HTTP, the queues and the crons. Reached via the `:cf` script suffix too.
- **Node.js + libSQL** — single-process, no Docker or cloud account required. The data file lives at `apps/web/data/app.db`. Reached via the `:node` script suffix.
- **Cloudflare Workers + Durable Objects + Queues** — a SQLite-backed DO owns the aggregate and a DO-local outbox relayed from its Alarm; no cron, no D1. Reached via the `:do` script suffix.
- **AWS Lambda + Turso + SQS** — Lambda entries and CDK infrastructure. Reached via the `:aws` script suffix.
- **GCP Cloud Run + Turso + Pub/Sub** — one container image serving five roles, with Terraform examples. Reached via the `:gcp` script suffix.

How to choose, and what D1 does not do for you: [`docs/storage_design.md`](docs/storage_design.md).

**Pick one and delete the others** when you start a real project. Or, if you genuinely need multiple targets, keep them. The template does not assume you maintain a multi-runtime deployment.

To target a different runtime (Bun, Fly Machines, etc.), add a new adapter group under `packages/core/src/adapters/{provider}/` and a paired entry point — the inward layers stay put.

Per-runtime operational guidance: [`docs/runtime_node.md`](docs/runtime_node.md) / [`docs/runtime_cloudflare.md`](docs/runtime_cloudflare.md) / [`docs/runtime_cloudflare_do.md`](docs/runtime_cloudflare_do.md) / [`docs/runtime_aws.md`](docs/runtime_aws.md) / [`docs/runtime_gcp.md`](docs/runtime_gcp.md).

## Requirements

- Node.js (the `flake.nix` / `.envrc` direnv environment is recommended)
- pnpm
- The matching cloud CLI/account only for runtimes you keep

## Quick Start

The default scripts target Cloudflare Workers + D1, run locally — no Cloudflare account is needed.

```bash
pnpm install
pnpm db:generate           # generate SQL from the Drizzle schema
pnpm db:migrate            # apply it to the local D1
pnpm dev                   # vite dev (workerd) on http://localhost:3000
```

For a production build:

```bash
pnpm build
pnpm start
```

Deploying and operating it: [`docs/runtime_cloudflare.md`](docs/runtime_cloudflare.md). To run on Node instead, see [`docs/runtime_node.md`](docs/runtime_node.md).

## Development commands

```bash
pnpm dev                         # alias of pnpm dev:cf
pnpm dev:cf                      # vite dev (Cloudflare / workerd)
pnpm dev:node                    # vite dev (Node)
pnpm dev:gcp                     # vite dev with the GCP server entry

pnpm build                       # alias of pnpm build:cf
pnpm build:cf
pnpm build:node
pnpm build:aws
pnpm build:gcp

pnpm start                       # alias of pnpm start:cf
pnpm start:cf                    # wrangler dev over the build output
pnpm start:node                  # @hono/node-server

pnpm typecheck                   # tsc (TypeScript 7 native compiler)
pnpm lint                        # Biome lint
pnpm lint:fix                    # Biome check --write
pnpm format                      # Biome format --write
pnpm format:check

pnpm test                        # unit + integration
pnpm test:unit                   # Vitest (unit)
pnpm test:integration            # integration suites
pnpm test:e2e                    # Playwright (Chromium, Cloudflare D1)
```

Recommended routine after changes:

```bash
pnpm typecheck && pnpm lint:fix && pnpm format
```

## Database migrations

The template ships no migrations — `schema.ts` is the artefact, and the SQL is yours to generate once the schema is yours. Commit what you generate from then on.

```bash
pnpm db:generate                       # generate D1 SQL (alias of db:generate:cf)
pnpm db:migrate                        # wrangler d1 migrations apply, local D1 (alias of db:migrate:cf)
pnpm db:generate:node                  # generate libSQL SQL
pnpm db:migrate:node                   # apply to local libSQL via Drizzle's programmatic migrator
```

For per-stage D1 migration management, see [`docs/runtime_cloudflare.md`](docs/runtime_cloudflare.md).

## License

Undecided (private).
