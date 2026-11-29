import { EventId } from "@repo/core/domain/common/event";
import { describe, expect, it } from "vitest";
import { createTestContainer } from "./helpers";

let counter = 0;
const nextEventId = (): EventId => {
  counter += 1;
  return EventId.create(
    `0193e7d0-${counter.toString(16).padStart(4, "0")}-7000-9000-700000000000`,
  );
};

describe("D1IdempotencyStore", () => {
  it("reports an event as processed only after it was recorded", async () => {
    const container = createTestContainer();
    const id = nextEventId();

    expect(await container.idempotencyStore.isProcessed(id)).toBe(false);
    await container.idempotencyStore.markProcessed(id);
    expect(await container.idempotencyStore.isProcessed(id)).toBe(true);
  });

  it("treats different event ids independently", async () => {
    const container = createTestContainer();
    const a = nextEventId();
    const b = nextEventId();

    await container.idempotencyStore.markProcessed(a);

    expect(await container.idempotencyStore.isProcessed(a)).toBe(true);
    expect(await container.idempotencyStore.isProcessed(b)).toBe(false);
  });

  it("accepts repeated and overlapping records of one id", async () => {
    const container = createTestContainer();
    const id = nextEventId();

    await Promise.all([
      container.idempotencyStore.markProcessed(id),
      container.idempotencyStore.markProcessed(id),
      container.idempotencyStore.markProcessed(id),
    ]);
    await container.idempotencyStore.markProcessed(id);

    expect(await container.idempotencyStore.isProcessed(id)).toBe(true);
  });
});
