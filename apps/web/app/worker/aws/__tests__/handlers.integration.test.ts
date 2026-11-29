import {
  createTestContainer,
  type TestContainer,
} from "@repo/core/adapters/libsql/__tests__/helpers";
import { type DomainEvent, EventId } from "@repo/core/domain/common/event";
import { TodoEvents } from "@repo/core/domain/todo/events";
import { TodoId } from "@repo/core/domain/todo/valueObject";
import type { SQSEvent } from "aws-lambda";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __resetWorkerBootForTests, handleQueue } from "../handlers";

const event: DomainEvent = {
  ...TodoEvents.toggled(
    TodoId.create("0193e7d0-0001-7000-8000-700000000000"),
    true,
    new Date(),
  ),
  id: EventId.create("0193e7d0-0001-7000-9000-700000000000"),
};

const delivery = (): SQSEvent =>
  ({
    Records: [{ messageId: "msg", body: JSON.stringify(event) }],
  }) as unknown as SQSEvent;

describe("AWS consumer — handleQueue", () => {
  let container: TestContainer;
  beforeEach(async () => {
    container = await createTestContainer();
    vi.stubEnv("DATABASE_URL", container.url);
    vi.stubEnv("APP_URL", "http://localhost:3000");
    __resetWorkerBootForTests();
  });
  afterEach(() => {
    __resetWorkerBootForTests();
    vi.unstubAllEnvs();
    container.close();
  });

  it("reports a failed event for redrive without recording it, then records the successful redelivery and skips the next", async () => {
    const handle = vi
      .fn<(e: DomainEvent) => Promise<void>>()
      .mockRejectedValueOnce(new Error("handler failed"))
      .mockResolvedValue(undefined);

    expect(await handleQueue(delivery(), handle)).toEqual({
      batchItemFailures: [{ itemIdentifier: "msg" }],
    });
    expect(await container.idempotencyStore.isProcessed(event.id)).toBe(false);

    expect(await handleQueue(delivery(), handle)).toEqual({
      batchItemFailures: [],
    });
    expect(await container.idempotencyStore.isProcessed(event.id)).toBe(true);

    expect(await handleQueue(delivery(), handle)).toEqual({
      batchItemFailures: [],
    });
    expect(handle).toHaveBeenCalledTimes(2);
  });
});
