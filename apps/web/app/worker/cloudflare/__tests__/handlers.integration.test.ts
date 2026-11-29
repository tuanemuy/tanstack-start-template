import {
  createExecutionContext,
  createMessageBatch,
  env,
  getQueueResult,
  waitOnExecutionContext,
} from "cloudflare:test";
import { getDatabase } from "@repo/core/adapters/d1/client";
import { PendingBatch } from "@repo/core/adapters/d1/pendingBatch";
import { D1OutboxRepository } from "@repo/core/adapters/d1/repositories/outboxRepository";
import { outboxEvents, processedEvents } from "@repo/core/adapters/d1/schema";
import { UuidV7Generator } from "@repo/core/application/ports/idGenerator";
import {
  type DomainEvent,
  type EventDraft,
  EventId,
} from "@repo/core/domain/common/event";
import { Todo } from "@repo/core/domain/todo/entity";
import { TodoEvents } from "@repo/core/domain/todo/events";
import { TodoId, TodoTitle } from "@repo/core/domain/todo/valueObject";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createWorkerRequestContainer,
  handleQueue,
  handleScheduled,
  PRUNE_CRON,
  RELAY_CRON,
  runPruneTick,
  runRelayTick,
  type WorkerEnv,
} from "../handlers";

// End-to-end integration of the Worker's handlers against a real D1
// binding and a real Miniflare queue. Tests target the functions in
// `../handlers` directly; `server.cloudflare.ts` only forwards to them
// and is gated on TanStack Start's build pipeline.

const EVENTS_QUEUE_NAME = "tanstack-start-template-events";
const EVENTS_DLQ_NAME = "tanstack-start-template-events-dlq";

let counter = 0;
const nextEventId = (): EventId => {
  counter += 1;
  return EventId.create(
    `0193e7d0-${counter.toString(16).padStart(4, "0")}-7000-a000-400000000000`,
  );
};
const nextTodoId = () => {
  counter += 1;
  return TodoId.create(
    `0193e7d0-${counter.toString(16).padStart(4, "0")}-7000-a000-500000000000`,
  );
};
const withId = <TEvent extends DomainEvent>(
  draft: EventDraft<TEvent>,
): TEvent => ({ ...draft, id: nextEventId() }) as TEvent;
const createdEvent = (title: string, occurredAt = new Date()) =>
  withId(TodoEvents.created(nextTodoId(), TodoTitle.create(title), occurredAt));

async function seedOutbox(events: readonly DomainEvent[]): Promise<void> {
  const db = getDatabase(env.DB);
  const pending = new PendingBatch(db);
  const repo = new D1OutboxRepository(
    db,
    UuidV7Generator,
    { now: () => new Date() },
    pending,
  );
  await repo.save(events);
  if (!pending.isEmpty()) {
    await db.batch(pending.build());
  }
}

const workerEnv = (overrides: Partial<WorkerEnv> = {}): WorkerEnv =>
  ({ ...(env as unknown as WorkerEnv), ...overrides }) as WorkerEnv;

const outboxRows = () => getDatabase(env.DB).select().from(outboxEvents);
const processedIds = async () =>
  (await getDatabase(env.DB).select().from(processedEvents)).map((r) => r.id);
const unsentCount = async () =>
  (await outboxRows()).filter((r) => r.processedAt === null).length;

async function deliver(
  queue: string,
  events: readonly DomainEvent[],
  options: {
    env?: WorkerEnv;
    handle?: (event: DomainEvent) => Promise<void>;
  } = {},
) {
  const batch = createMessageBatch<DomainEvent>(
    queue,
    events.map((body) => ({
      id: body.id,
      timestamp: new Date(),
      body,
      attempts: 1,
    })),
  );
  const ctx = createExecutionContext();
  await handleQueue(batch, options.env ?? workerEnv(), options.handle);
  return getQueueResult(batch, ctx);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("runRelayTick", () => {
  it("claims pending outbox rows, sends them to the queue, and marks processed", async () => {
    const event = createdEvent("relay");
    await seedOutbox([event]);

    const result = await runRelayTick(workerEnv());
    expect(result.processed).toBe(1);

    const rows = await outboxRows();
    expect(rows[0]?.processedAt).not.toBeNull();
    expect(rows[0]?.attempts).toBe(0);
  });

  it("is a no-op when the outbox has no pending rows", async () => {
    const result = await runRelayTick(workerEnv());
    expect(result.processed).toBe(0);
  });
});

describe("runPruneTick", () => {
  const daysAgo = (days: number) =>
    new Date(Date.now() - days * 24 * 60 * 60 * 1000);

  it("deletes only the processed rows older than the retention window", async () => {
    const old = createdEvent("old");
    const recent = createdEvent("recent");
    const unsent = createdEvent("unsent", daysAgo(30));
    const quarantined = createdEvent("quarantined", daysAgo(30));
    await seedOutbox([old, recent, unsent, quarantined]);

    const db = getDatabase(env.DB);
    const stamp = (
      id: string,
      values: Partial<typeof outboxEvents.$inferInsert>,
    ) => db.update(outboxEvents).set(values).where(eq(outboxEvents.id, id));
    await stamp(old.id, { processedAt: daysAgo(8) });
    await stamp(recent.id, { processedAt: daysAgo(6) });
    await stamp(quarantined.id, { failedAt: daysAgo(30) });

    const result = await runPruneTick(workerEnv());

    expect(result.deleted).toBe(1);
    expect((await outboxRows()).map((r) => r.id).sort()).toEqual(
      [recent.id, unsent.id, quarantined.id].sort(),
    );
  });
});

describe("handleScheduled", () => {
  const seedOneOfEach = async () => {
    const prunable = createdEvent("prunable");
    await seedOutbox([prunable, createdEvent("unsent")]);
    await getDatabase(env.DB)
      .update(outboxEvents)
      .set({ processedAt: new Date(0) })
      .where(eq(outboxEvents.id, prunable.id));
  };

  it("relays without pruning on the relay cron", async () => {
    await seedOneOfEach();

    await handleScheduled({ cron: RELAY_CRON }, workerEnv());

    expect(await outboxRows()).toHaveLength(2);
    expect(await unsentCount()).toBe(0);
  });

  it("prunes without relaying on the prune cron", async () => {
    await seedOneOfEach();

    await handleScheduled({ cron: PRUNE_CRON }, workerEnv());

    expect(await outboxRows()).toHaveLength(1);
    expect(await unsentCount()).toBe(1);
  });

  it("does neither on a cron it has no task for", async () => {
    await seedOneOfEach();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    await handleScheduled({ cron: "1 1 1 1 1" }, workerEnv());

    expect(await outboxRows()).toHaveLength(2);
    expect(await unsentCount()).toBe(1);
    expect(error).toHaveBeenCalled();
  });
});

describe("handleQueue — events queue", () => {
  it("acks the message and records the event", async () => {
    const event = createdEvent("queue-ack");

    const result = await deliver(EVENTS_QUEUE_NAME, [event]);

    expect(result.explicitAcks).toEqual([event.id]);
    expect(await processedIds()).toEqual([event.id]);
  });

  it("retries only the failed message, then runs it again on redelivery and skips it afterwards", async () => {
    const ok = createdEvent("ok");
    const fail = createdEvent("fail");
    const handled: string[] = [];
    let failing = true;
    const handle = async (event: DomainEvent) => {
      handled.push(event.id);
      if (failing && event.id === fail.id) throw new Error("handler failed");
    };

    const first = await deliver(EVENTS_QUEUE_NAME, [ok, fail], { handle });
    expect(first.explicitAcks).toEqual([ok.id]);
    expect(first.retryMessages).toEqual([{ msgId: fail.id }]);
    expect(await processedIds()).toEqual([ok.id]);

    failing = false;
    const second = await deliver(EVENTS_QUEUE_NAME, [fail], { handle });
    expect(second.explicitAcks).toEqual([fail.id]);
    expect((await processedIds()).sort()).toEqual([ok.id, fail.id].sort());

    const third = await deliver(EVENTS_QUEUE_NAME, [fail], { handle });
    expect(third.explicitAcks).toEqual([fail.id]);
    expect(handled).toEqual([ok.id, fail.id, fail.id]);
  });
});

describe("handleQueue — routing", () => {
  it("acks DLQ messages without running the consumer", async () => {
    const event = createdEvent("dlq");
    const handle = vi.fn(async () => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await deliver(EVENTS_DLQ_NAME, [event], { handle });

    expect(result.explicitAcks).toEqual([event.id]);
    expect(handle).not.toHaveBeenCalled();
    expect(await processedIds()).toEqual([]);
    expect(error).toHaveBeenCalled();
  });

  it("routes by the configured queue names, whatever their suffix", async () => {
    const event = createdEvent("staging");
    const handle = vi.fn(async () => {});

    await deliver("app-staging-events", [event], {
      env: workerEnv({ EVENTS_QUEUE_NAME: "app-staging-events" }),
      handle,
    });

    expect(handle).toHaveBeenCalledTimes(1);
  });

  it("retries the whole batch of a queue it does not know", async () => {
    const handle = vi.fn(async () => {});
    vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await deliver(
      "app-staging-events",
      [createdEvent("unknown")],
      { handle },
    );

    expect(result.retryBatch.retry).toBe(true);
    expect(result.explicitAcks).toEqual([]);
    expect(handle).not.toHaveBeenCalled();
  });
});

describe("createWorkerRequestContainer — relay behind the request", () => {
  const createTodos = async (workerVars: WorkerEnv, count: number) => {
    const ctx = createExecutionContext();
    const container = createWorkerRequestContainer(workerVars, ctx);
    await container.unitOfWorkProvider.run(
      async ({ todoRepository, collectEvents }) => {
        for (let i = 0; i < count; i++) {
          const { entity, eventDrafts } = Todo.create(
            { id: nextTodoId(), title: `request-${i}` },
            new Date(),
          );
          await todoRepository.insert(entity);
          collectEvents(eventDrafts);
        }
      },
    );
    await waitOnExecutionContext(ctx);
  };

  it("sends the committed events under waitUntil", async () => {
    await createTodos(workerEnv(), 1);

    expect(await outboxRows()).toHaveLength(1);
    expect(await unsentCount()).toBe(0);
  });

  it("drains a single batch and leaves the rest to the cron", async () => {
    const small = workerEnv({ OUTBOX_BATCH_SIZE: "2" });

    await createTodos(small, 5);
    expect(await unsentCount()).toBe(3);

    await handleScheduled({ cron: RELAY_CRON }, small);
    expect(await unsentCount()).toBe(0);
  });

  it("does not relay when the unit of work collected no event", async () => {
    const waitUntil = vi.fn();
    const container = createWorkerRequestContainer(workerEnv(), { waitUntil });

    await container.unitOfWorkProvider.run(async () => {});

    expect(waitUntil).not.toHaveBeenCalled();
  });

  it("does not relay when the commit fails", async () => {
    const waitUntil = vi.fn();
    const container = createWorkerRequestContainer(workerEnv(), { waitUntil });
    const { entity, eventDrafts } = Todo.create(
      { id: nextTodoId(), title: "duplicate" },
      new Date(),
    );

    // The second insert of one id breaks the batch.
    const insertTwice = container.unitOfWorkProvider.run(
      async ({ todoRepository, collectEvents }) => {
        await todoRepository.insert(entity);
        await todoRepository.insert(entity);
        collectEvents(eventDrafts);
      },
    );

    await expect(insertTwice).rejects.toThrow();
    expect(waitUntil).not.toHaveBeenCalled();
  });
});
