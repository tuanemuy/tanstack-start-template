import {
  createExecutionContext,
  createMessageBatch,
  env,
  getQueueResult,
} from "cloudflare:test";
import {
  DEFAULT_TODO_SCOPE,
  type TodoStateClient,
} from "@repo/core/adapters/do/protocol";
import { type DomainEvent, EventId } from "@repo/core/domain/common/event";
import { TodoEvents } from "@repo/core/domain/todo/events";
import { TodoId } from "@repo/core/domain/todo/valueObject";
import { describe, expect, it, vi } from "vitest";
import { type ConsumerEnv, handleQueue } from "../handlers";

const state = (): TodoStateClient =>
  env.TODO_STATE.get(
    env.TODO_STATE.idFromName(DEFAULT_TODO_SCOPE),
  ) as unknown as TodoStateClient;

async function deliver(
  event: DomainEvent,
  handle: (e: DomainEvent) => Promise<void>,
) {
  const batch = createMessageBatch<DomainEvent>(
    "tanstack-start-template-events",
    [{ id: "msg", timestamp: new Date(), body: event, attempts: 1 }],
  );
  const ctx = createExecutionContext();
  await handleQueue(batch, env as unknown as ConsumerEnv, ctx, handle);
  return getQueueResult(batch, ctx);
}

describe("DO consumer Worker — handleQueue", () => {
  it("retries a failed event without recording it, then records the successful redelivery and skips the next", async () => {
    const event: DomainEvent = {
      ...TodoEvents.toggled(
        TodoId.create("0193e7d0-0001-7000-8000-600000000000"),
        true,
        new Date(),
      ),
      id: EventId.create("0193e7d0-0001-7000-9000-600000000000"),
    };
    const handle = vi
      .fn<(e: DomainEvent) => Promise<void>>()
      .mockRejectedValueOnce(new Error("handler failed"))
      .mockResolvedValue(undefined);

    const failed = await deliver(event, handle);
    expect(failed.explicitAcks).toEqual([]);
    expect(failed.retryMessages).toEqual([{ msgId: "msg" }]);
    expect(await state().isEventProcessed(event.id)).toBe(false);

    const succeeded = await deliver(event, handle);
    expect(succeeded.explicitAcks).toEqual(["msg"]);
    expect(await state().isEventProcessed(event.id)).toBe(true);

    const redelivered = await deliver(event, handle);
    expect(redelivered.explicitAcks).toEqual(["msg"]);
    expect(handle).toHaveBeenCalledTimes(2);
  });
});
