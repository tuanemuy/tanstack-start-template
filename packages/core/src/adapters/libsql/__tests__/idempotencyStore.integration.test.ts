import { EventId } from "@repo/core/domain/common/event";
import { afterEach, describe, expect, it } from "vitest";
import { createTestContainer, type TestContainer } from "./helpers";

let counter = 0;
const nextEventId = (): EventId => {
  counter += 1;
  return EventId.create(
    `0193e7d0-${counter.toString(16).padStart(4, "0")}-7000-9000-700000000000`,
  );
};

describe("LibsqlIdempotencyStore", () => {
  let container: TestContainer | null = null;
  const openContainer = async () => {
    container = await createTestContainer();
    return container;
  };
  afterEach(() => {
    container?.close();
    container = null;
  });

  it("reports an event as processed only after it was recorded", async () => {
    const c = await openContainer();
    const id = nextEventId();

    expect(await c.idempotencyStore.isProcessed(id)).toBe(false);
    await c.idempotencyStore.markProcessed(id);
    expect(await c.idempotencyStore.isProcessed(id)).toBe(true);
  });

  it("treats different event ids independently", async () => {
    const c = await openContainer();
    const a = nextEventId();
    const b = nextEventId();

    await c.idempotencyStore.markProcessed(a);

    expect(await c.idempotencyStore.isProcessed(a)).toBe(true);
    expect(await c.idempotencyStore.isProcessed(b)).toBe(false);
  });

  it("accepts repeated and overlapping records of one id", async () => {
    const c = await openContainer();
    const id = nextEventId();

    await Promise.all([
      c.idempotencyStore.markProcessed(id),
      c.idempotencyStore.markProcessed(id),
      c.idempotencyStore.markProcessed(id),
    ]);
    await c.idempotencyStore.markProcessed(id);

    expect(await c.idempotencyStore.isProcessed(id)).toBe(true);
  });
});
