import type { DomainEvent } from "@repo/core/domain/common/event";
import { EventId } from "@repo/core/domain/common/event";
import { TodoEvents } from "@repo/core/domain/todo/events";
import { TodoId } from "@repo/core/domain/todo/valueObject";
import { describe, expect, it, vi } from "vitest";
import type { IdempotencyStore } from "../../ports/idempotencyStore";
import { consumeEvent } from "../consumeEvent";

const event: DomainEvent = {
  ...TodoEvents.toggled(
    TodoId.create("0193e7d0-0001-7000-8000-200000000000"),
    true,
    new Date(0),
  ),
  id: EventId.create("0193e7d0-0001-7000-9000-200000000000"),
};

function setup() {
  const processed = new Set<string>();
  const idempotencyStore: IdempotencyStore = {
    isProcessed: async (id) => processed.has(id),
    markProcessed: async (id) => {
      processed.add(id);
    },
  };
  const logger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  };
  return { processed, deps: { idempotencyStore, logger } };
}

describe("consumeEvent", () => {
  it("records the event only after the handler has resolved", async () => {
    const { processed, deps } = setup();
    let recordedWhileHandling: boolean | null = null;

    await consumeEvent(deps, event, async () => {
      await Promise.resolve();
      recordedWhileHandling = processed.has(event.id);
    });

    expect(recordedWhileHandling).toBe(false);
    expect(processed.has(event.id)).toBe(true);
  });

  it("leaves a failed event unrecorded, so the redelivery runs it again", async () => {
    const { processed, deps } = setup();
    const handle = vi
      .fn<(e: DomainEvent) => Promise<void>>()
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValue(undefined);

    await expect(consumeEvent(deps, event, handle)).rejects.toThrow("boom");
    expect(processed.has(event.id)).toBe(false);

    await consumeEvent(deps, event, handle);
    expect(handle).toHaveBeenCalledTimes(2);
    expect(processed.has(event.id)).toBe(true);
  });

  it("skips the handler for an event already recorded", async () => {
    const { deps } = setup();
    const handle = vi.fn(async () => {});

    await consumeEvent(deps, event, handle);
    await consumeEvent(deps, event, handle);

    expect(handle).toHaveBeenCalledTimes(1);
  });

  it("rejects without running the handler when the record cannot be read", async () => {
    const { deps } = setup();
    deps.idempotencyStore.isProcessed = async () => {
      throw new Error("db down");
    };
    const handle = vi.fn(async () => {});

    await expect(consumeEvent(deps, event, handle)).rejects.toThrow("db down");
    expect(handle).not.toHaveBeenCalled();
  });

  it("rejects when the record cannot be written, so the delivery fails", async () => {
    const { deps } = setup();
    deps.idempotencyStore.markProcessed = async () => {
      throw new Error("db down");
    };

    await expect(consumeEvent(deps, event)).rejects.toThrow("db down");
  });
});
