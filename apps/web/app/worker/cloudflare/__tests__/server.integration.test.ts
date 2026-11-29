import {
  createExecutionContext,
  createMessageBatch,
  env,
  getQueueResult,
  waitOnExecutionContext,
} from "cloudflare:test";
import { getDatabase } from "@repo/core/adapters/d1/client";
import { outboxEvents, processedEvents } from "@repo/core/adapters/d1/schema";
import { getContainer } from "@repo/core/application/di/containerStore";
import { UuidV7Generator } from "@repo/core/application/ports/idGenerator";
import type { DomainEvent } from "@repo/core/domain/common/event";
import { Todo } from "@repo/core/domain/todo/entity";
import { describe, expect, it, vi } from "vitest";
import worker from "../../../server.cloudflare";
import { PRUNE_CRON, RELAY_CRON, type WorkerEnv } from "../handlers";

// The entry only forwards to `../handlers`; what can break here is a
// handler that is not exported or not wired. TanStack Start's entry
// needs its build pipeline, so a stand-in commits one todo per request.
vi.mock("@tanstack/react-start/server-entry", () => ({
  default: {
    fetch: async () => {
      const { unitOfWorkProvider } = await getContainer();
      await unitOfWorkProvider.run(
        async ({ todoRepository, collectEvents }) => {
          const { entity, eventDrafts } = Todo.create(
            { id: UuidV7Generator.next(), title: "from a request" },
            new Date(),
          );
          await todoRepository.insert(entity);
          collectEvents(eventDrafts);
        },
      );
      return new Response("ok");
    },
  },
}));

const workerEnv = env as unknown as WorkerEnv;
const outboxRows = () => getDatabase(env.DB).select().from(outboxEvents);
const unsentCount = async () =>
  (await outboxRows()).filter((r) => r.processedAt === null).length;

const request = async (vars: WorkerEnv) => {
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request("http://localhost/"),
    vars,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
};

const fire = (cron: string) =>
  worker.scheduled(
    { cron } as Parameters<typeof worker.scheduled>[0],
    workerEnv,
  );

describe("server.cloudflare", () => {
  it("fetch serves within a request container that relays what it commits", async () => {
    const response = await request(workerEnv);

    expect(response.status).toBe(200);
    expect(await outboxRows()).toHaveLength(1);
    expect(await unsentCount()).toBe(0);
  });

  it("queue consumes the events queue", async () => {
    const id = UuidV7Generator.next();
    const batch = createMessageBatch<DomainEvent>(workerEnv.EVENTS_QUEUE_NAME, [
      {
        id,
        timestamp: new Date(),
        attempts: 1,
        body: { id, type: "todo.created" } as unknown as DomainEvent,
      },
    ]);

    await worker.queue(batch, workerEnv);

    const result = await getQueueResult(batch, createExecutionContext());
    expect(result.explicitAcks).toEqual([id]);
    expect(await getDatabase(env.DB).select().from(processedEvents)).toEqual([
      expect.objectContaining({ id }),
    ]);
  });

  it("scheduled runs the task of the cron that fired", async () => {
    // A queue that rejects keeps the request's relay from sending.
    const rejecting = {
      ...workerEnv,
      EVENTS_QUEUE: {
        sendBatch: async () => {
          throw new Error("queue unavailable");
        },
      } as unknown as WorkerEnv["EVENTS_QUEUE"],
    };
    await request(rejecting);
    expect(await unsentCount()).toBe(1);
    // The failed attempt backed the row off; make it due again.
    await getDatabase(env.DB).update(outboxEvents).set({ nextAttemptAt: null });

    await fire(RELAY_CRON);
    expect(await unsentCount()).toBe(0);
    expect(await outboxRows()).toHaveLength(1);

    // Put the sent row past retention for the other cron to delete.
    await getDatabase(env.DB)
      .update(outboxEvents)
      .set({ processedAt: new Date(0) });
    await fire(PRUNE_CRON);
    expect(await outboxRows()).toHaveLength(0);
  });
});
