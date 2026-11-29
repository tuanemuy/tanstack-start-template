import {
  createTestContainer,
  type TestContainer,
} from "@repo/core/adapters/libsql/__tests__/helpers";
import { type DomainEvent, EventId } from "@repo/core/domain/common/event";
import { TodoEvents } from "@repo/core/domain/todo/events";
import { TodoId } from "@repo/core/domain/todo/valueObject";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __resetWorkerBootForTests, handleQueue } from "../handlers";

const event: DomainEvent = {
  ...TodoEvents.toggled(
    TodoId.create("0193e7d0-0001-7000-8000-800000000000"),
    true,
    new Date(),
  ),
  id: EventId.create("0193e7d0-0001-7000-9000-800000000000"),
};

const delivery = () => ({
  message: {
    messageId: "msg",
    data: Buffer.from(JSON.stringify(event)).toString("base64"),
  },
});

describe("GCP consumer — handleQueue", () => {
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

  it("answers 500 for a failed event without recording it, then records the successful redelivery and skips the next", async () => {
    const handle = vi
      .fn<(e: DomainEvent) => Promise<void>>()
      .mockRejectedValueOnce(new Error("handler failed"))
      .mockResolvedValue(undefined);

    expect((await handleQueue(delivery(), handle)).status).toBe(500);
    expect(await container.idempotencyStore.isProcessed(event.id)).toBe(false);

    expect((await handleQueue(delivery(), handle)).status).toBe(204);
    expect(await container.idempotencyStore.isProcessed(event.id)).toBe(true);

    expect((await handleQueue(delivery(), handle)).status).toBe(204);
    expect(handle).toHaveBeenCalledTimes(2);
  });
});
