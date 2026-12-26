import {
  createTestContainer,
  type TestContainer,
} from "@repo/core/adapters/libsql/__tests__/helpers";
import * as schema from "@repo/core/adapters/libsql/schema";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { boot, type NodeServerBoot } from "@/server.node";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

let container: TestContainer;
let server: NodeServerBoot | null = null;

beforeEach(async () => {
  container = await createTestContainer();
});

afterEach(async () => {
  await server?.shutdown();
  server = null;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  container.close();
});

it("applies the OUTBOX_* variables to the relay and the pruner", async () => {
  const now = Date.now();
  const row = (id: string, ageMs: number) => ({
    id: `0193e7d0-0000-7000-9000-${id.padStart(12, "0")}`,
    // No decoder is registered for this type, so every attempt fails.
    eventType: "unknown",
    aggregateId: "aggregate",
    payload: {},
    occurredAt: new Date(now - ageMs),
    createdAt: new Date(now - ageMs),
  });
  const processed = {
    ...row("1", 60 * MINUTE),
    processedAt: new Date(now - 60 * MINUTE),
  };
  const claimed = {
    ...row("2", 2 * MINUTE),
    claimedAt: new Date(now - MINUTE),
    claimedBy: "crashed-worker",
  };
  const waiting = row("3", MINUTE);
  await container.db
    .insert(schema.outboxEvents)
    .values([processed, claimed, waiting]);
  const rows = async () =>
    new Map(
      (await container.db.select().from(schema.outboxEvents)).map((r) => [
        r.id,
        r,
      ]),
    );

  vi.stubEnv("DATABASE_URL", container.url);
  vi.stubEnv("APP_URL", "http://localhost:3000");
  vi.stubEnv("OUTBOX_BATCH_SIZE", "1");
  vi.stubEnv("OUTBOX_LEASE_MS", "1000");
  vi.stubEnv("OUTBOX_MAX_ATTEMPTS", "1");
  vi.stubEnv("OUTBOX_RETENTION_MS", String(30 * MINUTE));
  const setIntervalSpy = vi.spyOn(globalThis, "setInterval");
  server = await boot();

  // The first tick reclaims the row whose 1 s lease has lapsed and quarantines
  // it on its only attempt. A batch of one leaves the next row for a later tick.
  await vi.waitFor(async () => {
    expect((await rows()).get(claimed.id)?.failedAt).toBeInstanceOf(Date);
  });
  expect((await rows()).get(waiting.id)?.attempts).toBe(0);

  const prune = setIntervalSpy.mock.calls.find(([, ms]) => ms === DAY)?.[0];
  prune?.();
  await vi.waitFor(async () => {
    expect((await rows()).has(processed.id)).toBe(false);
  });
});
