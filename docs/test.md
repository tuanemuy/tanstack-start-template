# Testing

Tests are classified along two axes: **layer × purpose**. By separating a fast unit layer from an integration layer that verifies concurrent / OCC behavior against a real DB, we keep the day-to-day development loop light while continuously covering adapter pitfalls.

## Test layer classification

### Unit (`pnpm test:unit`)

- **Targets**: domain-layer + application-layer logic (the pure parts).
- **Dependencies**: the only fakes kept on hand are the two under `packages/core/src/application/__tests__/fakes/`: `FakeIdGenerator` (a deterministic UUIDv7 stream) and `FakeLogger` (a recording Logger). `Clock` can simply be passed to the usecase as a freestanding `now: Date`, and repository-style fakes are intentionally absent (the judgment being that imitating transaction / OCC with an in-memory fake is no substitute for integration). We don't aim to exhaustively cover application-layer logic with fakes; behavior verification is pushed onto integration tests.
- **Aim**: invariants of the domain layer (value object / entity / events decoding), error-code branching, and the behavior of application-layer helpers like `pruneOutbox()`.
- **Speed**: a few to a dozen-or-so milliseconds. Vitest's `--exclude '**/*.integration.test.ts'` skips integration.
- **Naming**: `**/__tests__/<target>.test.ts` (e.g. `entity.test.ts`, `eventDecoders.test.ts`, `outboxPrune.test.ts`).

### Component (part of `pnpm test:unit`)

- **Targets**: what a client component shows in the branches E2E leaves out, such as which error message appears.
- **Dependencies**: Testing Library on `happy-dom`. The `web` project (`apps/web/vitest.config.ts`) includes TanStack Start's Vite plugin, which compiles the code for the client as in the app: a server function becomes a request to the server, and server-only code is removed. The plugin's Vitest support is experimental.
- **Naming**: `apps/web/app/**/__tests__/<Component>.test.tsx`. The `.tsx` extension puts the file in the `web` project.
- See the "Component test policy" section for how to write one.

### Integration (`pnpm test:integration`)

- **Targets**: the Drizzle SQLite adapter implementation, adapter × application integration, concurrent / OCC (optimistic concurrency control) scenarios, and outbox poll / dispatch behavior.
- **Dependencies**: real SQLite through two pools. Cloudflare tests use an in-memory Miniflare D1 binding; Node tests create isolated temporary libSQL databases and close each client during teardown.
- **Aim**: realistically verify batch rollback, write contention (`SQLITE_BUSY`), `OptimisticLockFailure`, and the outbox's `claimPending` / `finalize`.
- **Speed**: roughly 10× unit. Day to day you run `pnpm test:unit`, and run `pnpm test:integration` when you touch an adapter or before a PR.
- **Naming**: `**/__tests__/<target>.integration.test.ts` (e.g. `todo.integration.test.ts`, `todoRepository.integration.test.ts`, `outboxRepository.integration.test.ts`).

### Property-based (fast-check)

- **Targets**: value-object invariants, entity state transitions, and edge cases that fail under random input.
- **Dependencies**: `fast-check` (devDependency).
- **Aim**: automatically verify properties such as "if the post-trim length is 1-140 it is always accepted", "`complete` → `reopen` returns to the original active state", and "change status is idempotent for the same input" over hundreds of samples.
- **When to use**: boundary values (TitleEmpty / TitleTooLong), state transitions (active ⇄ completed), invariants (monotonic increase of `version`). Keep custom arbitraries to the bare minimum, and use combinations of `fc.string()` / `fc.integer()` for anything that can be written that way.
- **Naming**: `**/__tests__/<target>.property.test.ts` (e.g. `valueObject.property.test.ts`, `entity.property.test.ts`).

### E2E (`pnpm test:e2e`)

- **Targets**: the mutation and streaming promises in the Frontend section of `AGENTS.md`, checked in Chromium against the default runtime (Cloudflare D1).
- **Dependencies**: Playwright Test. The script builds the app, migrates a fresh local D1 under `apps/web/.wrangler/e2e`, and serves the build output with `wrangler dev`. Install the browser once with `pnpm --filter @repo/web exec playwright install chromium`.
- **Naming**: `apps/web/e2e/<feature>/<target>.spec.ts`. See the "E2E policy" section for what belongs here.

## Fake policy

Currently the following two are the only fakes kept under `packages/core/src/application/__tests__/fakes/`:

- **`FakeIdGenerator`** — returns deterministic ids by embedding a counter into a UUIDv7 template. The output is shaped to pass the adapter-side rehydration check (`IdGenerator.parse`), so it won't fail format checks even in round-trip tests through storage. The starting number can be fixed via `seed`, and the prefix is set to `f0...` so that generated ids sort after the test's outbox rows (they come after the test-fixed `01950000-...` series when sorting by `(createdAt, id)`).
- **`FakeLogger`** — merely records each `info` / `warn` / `error` call into an `entries` array. Use `byLevel("error")` to extract them and assert on the observability behavior of the relay worker / usecase.

Fakes for repositories, the UoW, and the Clock are intentionally not kept.

- Even if you fake repositories / the UoW in-memory, you can't reproduce the essential adapter-derived behaviors like atomic batches, write contention (`SQLITE_BUSY`), or `OptimisticLockFailure`. Logic tests for application services are better done at the integration layer (real SQLite), where they cover actual harm.
- `Clock` is just a `() => Date`, so it's enough to construct a constant like `new Date(0)` within a test and pass it to the usecase / domain. There's no need to fake it as a port object.

## Real DB test (integration) policy

- `pnpm test:integration:cf` runs D1/application/Cloudflare-worker tests against a **Workers isolate + Miniflare D1 binding** via `@cloudflare/vitest-plugin`. `vitest.config.integration.ts` handles the pool configuration, and `packages/core/src/adapters/d1/__tests__/setup.ts` handles applying migrations and the `beforeEach` TRUNCATE. The plugin's miniflare needs Node 22.19 or newer, above the `engines` floor the app runs on.
- `pnpm test:integration:node` runs the libSQL adapter, the Node worker runner, and the AWS / GCP consumer tests through `vitest.config.integration.node.ts`; each test owns an isolated temporary database.
- `setupTestContainer()` (`packages/core/src/application/__tests__/helpers.ts`) returns a production-equivalent, D1-backed container from `env.DB`. Cross-test state cleanup is handled by the global setup, so the helper is just a factory + getter.
- File names are `*.integration.test.ts`. The `unit` project in `vitest.config.ts` excludes this pattern.
- When writing tests that are conscious of concurrent / OCC, use patterns such as firing `run` simultaneously with `Promise.all` and observing `OptimisticLockFailure`. In D1's deferred-batch UoW, a race branches such that one side hits a CHECK violation on `_occ_guard` and the other gets an empty batch, so keep assertions loose enough to pass under either failure shape for stability.

## Component test policy

- Component tests own the branches and the choice of error message. The optimistic display and the reconcile promises belong to E2E.
- Replace server functions with `vi.mock` on their `action.ts`; there is no server to answer them. Make one fail with an `AppServerError`, which is what the client receives.
- Assert on the text on screen, not on state or props.
- `happy-dom` does no layout. Don't assert on size, position, or visibility that depends on CSS.

## E2E policy

- Write an E2E test only for a promise of a frontend pattern, or for one happy path per scenario category. Branches, validation, and which error is shown belong to component, unit, and integration tests.
- Keep the E2E job on a PR within 5 minutes. When it goes over, apply these in order: shard it; run only `@smoke` tests on PRs and the full suite after merge or on a schedule; remove tests.
- A test that passes only on retry is flaky: open an issue for it and quarantine it with `test.fixme` until it is fixed.
- Create delays and failures with `page.route`, never with a fixed wait. Record states that last only a moment with a `MutationObserver`; `expect(locator)` retries and misses them.
- All tests share one list and run in parallel. Give each todo a unique title, and don't assert on the `Todos (n)` count or the order.

## Property-based policy

- fast-check is adopted mainly to verify **boundary values + invariants**.
- It's useful for property checks such as each domain value-object factory, entity state transitions (`complete` → `reopen` returns to the active state, the idempotency where repeating `rename` with the same value doesn't increment version, etc.), and the idempotency of set-style usecases.
- Before writing a custom arbitrary, consider whether existing `fc.string()` / `fc.integer()` plus `filter` suffice. Don't make the domain overly dependent on fast-check.

## Timeout / flakiness

- The configs currently use Vitest's default timeouts. Unit tests finish in a few hundred milliseconds; if an integration test needs a longer ceiling, set it in the runtime-specific integration config rather than slowing the unit suite.
- The exception is `vitest.config.integration.ts`, which raises the timeout to 120 s, for property tests with a large run count.
- No adapter retries. On libSQL, a write that waits on a lock held by another connection blocks the event loop for `busy_timeout` (5 s by default) before it fails with `SQLITE_BUSY`; a test that exercises that path passes a short `busyTimeoutMs` to `createTestContainer`.

## Commands

| Purpose | Command |
| --- | --- |
| Unit + integration | `pnpm test` |
| Unit only | `pnpm test:unit` |
| Integration only | `pnpm test:integration` |
| E2E (not part of `pnpm test`) | `pnpm test:e2e` |
| Mutation (not part of `pnpm test`) | `pnpm test:mutation` |
| Todo application unit tests | `pnpm exec vitest run packages/core/src/application/todo` |
| Todo domain unit tests | `pnpm exec vitest run packages/core/src/domain/todo` |

## Coverage

Coverage numbers are not enforced. Rules of thumb:

- **Domain**: aim for ~100%. Logic is local and easy to fully cover, and a missing test translates directly into a broken invariant.
- **Application + Adapter (integration)**: per "representative path". Provide at least one for each route, such as OCC success / OCC failure, same-tx placement of the outbox, per-row isolation of relay-worker decode failures, and the race of a concurrent delete. For usecase orchestration coverage, prioritize confirming it "ran on a real DB" via integration over exhaustive coverage with fakes.
- **Frontend**: the bare minimum. E2E covers the pattern promises and component tests the choice of error message; the server function's wire-type boundary and UI logic are broadly covered by the behavior of Conform / Zod and `useActionState` / `useOptimistic`.

## Writing tests

- Write a test from the spec, before reading the implementation. A test fitted to the implementation shares its assumptions and misses the same mistakes.
- Pin the spec down with example tests first. Once several examples say the same thing, fold them into a property and keep only the examples worth reading as the spec.
- When a property test fails, add the shrunk input as an example test before fixing the bug.

## Usecase property tests

`packages/core/src/application/todo/__tests__/todo.property.integration.test.ts` runs random sequences of usecases against real D1 and compares the rows and outbox events with a plain `Map` model.

- **Naming**: `**/__tests__/<target>.property.integration.test.ts`. The suite is part of `pnpm test:integration:cf`.
- **Cleanup**: the global `beforeEach` runs once per test, not once per fast-check run. Delete the rows in `asyncProperty(...).beforeEach(...)`.
- **Run count**: `FC_NUM_RUNS` sets it. The default is 100, and `.github/workflows/nightly.yml` uses 1000.

```bash
FC_NUM_RUNS=1000 pnpm test:integration:cf property.integration
```

## Mutation tests

`pnpm test:mutation` runs Stryker: it breaks `packages/core/src/domain` in small ways (mutants) and reruns the unit tests for each one. A mutant that survives is a change no test notices.

- It runs nightly and on demand (`.github/workflows/nightly.yml`), not on pull requests. The survivors are listed in the job log.
- The score is not enforced, and 100% is not the goal. Add a test when a survivor breaks the spec; leave the ones that do not change behavior.
- Changes to string literals are excluded in `stryker.config.json`.
