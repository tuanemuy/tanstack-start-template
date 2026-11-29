import type {
  ExecutionContext,
  MessageBatch,
  Queue,
  ScheduledController,
} from "@cloudflare/workers-types";
import { WaitUntilRelayTrigger } from "@repo/core/adapters/cloudflare/waitUntilRelayTrigger";
import {
  createRequestContainer,
  createWorkerContainer,
  readPruneTuning,
  readRelayTuning,
  readRequestServerConfig,
  type ServerEnv,
} from "@repo/core/application/di/serverCloudflare";
import type { RequestContainer } from "@repo/core/application/di/types";
import { ConsoleLogger } from "@repo/core/application/ports/logger";
import {
  consumeEvent,
  type EventHandler,
} from "@repo/core/application/workers/consumeEvent";
import {
  type EventDispatcher,
  type ProcessOutboxEventsOptions,
  processOutboxEvents,
} from "@repo/core/application/workers/eventRelayWorker";
import {
  type PruneOutboxOptions,
  pruneOutbox,
} from "@repo/core/application/workers/outboxPrune";
import type { DomainEvent } from "@repo/core/domain/common/event";

/**
 * Bindings of the one Worker that serves the request path, both queues
 * and the cron triggers. The queue names repeat the `[[queues.*]]`
 * entries of the wrangler config so `queue()` can tell them apart.
 */
export type WorkerEnv = ServerEnv &
  Readonly<{
    EVENTS_QUEUE: Queue<DomainEvent>;
    EVENTS_QUEUE_NAME: string;
    EVENTS_DLQ_NAME: string;
  }>;

// `[triggers] crons` of the wrangler config must list exactly these.
export const RELAY_CRON = "*/5 * * * *";
export const PRUNE_CRON = "0 3 * * *";

// `waitUntil` is cancelled 30 seconds after the response, so the relay
// behind a request drains one batch; the cron takes the backlog.
const REQUEST_RELAY_MAX_ITERATIONS = 1;

/**
 * `sendBatch` is all-or-nothing — on rejection every event is reported
 * as a failure so `processOutboxEvents` reschedules the whole batch
 * uniformly rather than splitting success/failure mid-flight.
 *
 * `override` bypasses the env-derived tuning (`[vars]`).
 */
export async function runRelayTick(
  env: WorkerEnv,
  override?: ProcessOutboxEventsOptions,
): Promise<{ processed: number }> {
  const container = createWorkerContainer(env);
  const dispatch: EventDispatcher = async (events) => {
    if (events.length === 0) return [];
    try {
      await env.EVENTS_QUEUE.sendBatch(events.map((body) => ({ body })));
      return events.map((event) => ({
        kind: "success" as const,
        id: event.id,
      }));
    } catch (error) {
      return events.map((event) => ({
        kind: "failure" as const,
        id: event.id,
        error,
      }));
    }
  };
  return processOutboxEvents(container, dispatch, {
    ...readRelayTuning(env),
    ...override,
  });
}

/**
 * Request-path container: committed events are relayed under `waitUntil`,
 * without holding up the response.
 */
export function createWorkerRequestContainer(
  env: WorkerEnv,
  ctx: Pick<ExecutionContext, "waitUntil">,
): RequestContainer {
  const relayTrigger = new WaitUntilRelayTrigger(
    (promise) => ctx.waitUntil(promise),
    () => runRelayTick(env, { maxIterations: REQUEST_RELAY_MAX_ITERATIONS }),
    ConsoleLogger,
  );
  return createRequestContainer(readRequestServerConfig(env, relayTrigger));
}

/**
 * Quarantined rows (`failed_at IS NOT NULL`) are intentionally
 * preserved for operator inspection.
 */
export async function runPruneTick(
  env: WorkerEnv,
  override?: Partial<PruneOutboxOptions>,
): Promise<{ deleted: number }> {
  const container = createWorkerContainer(env);
  return pruneOutbox(container, { ...readPruneTuning(env), ...override });
}

export async function handleScheduled(
  controller: Pick<ScheduledController, "cron">,
  env: WorkerEnv,
): Promise<void> {
  switch (controller.cron) {
    case RELAY_CRON:
      await runRelayTick(env);
      return;
    case PRUNE_CRON:
      await runPruneTick(env);
      return;
    default:
      ConsoleLogger.error(`[cron] no task for "${controller.cron}"`, {
        cron: controller.cron,
      });
  }
}

export async function handleEvents(
  batch: MessageBatch<DomainEvent>,
  env: WorkerEnv,
  handle?: EventHandler,
): Promise<void> {
  const container = createWorkerContainer(env);
  for (const message of batch.messages) {
    try {
      await consumeEvent(container, message.body, handle);
      message.ack();
    } catch (error) {
      container.logger.error(
        `[queue] handler failed for ${message.body.type} ${message.body.id}`,
        { eventId: message.body.id, cause: error },
      );
      message.retry();
    }
  }
}

/**
 * Always acks: the DLQ has no further dead-letter target, so a
 * re-failure would loop. Re-driving is a manual operator action once
 * the upstream cause is resolved.
 */
export async function handleDlq(
  batch: MessageBatch<DomainEvent>,
  env: WorkerEnv,
): Promise<void> {
  const container = createWorkerContainer(env);
  for (const message of batch.messages) {
    container.logger.error(
      `[dlq] event quarantined after retries: ${message.body.type} ${message.body.id}`,
      {
        eventId: message.body.id,
        eventType: message.body.type,
        attempts: message.attempts,
        event: message.body,
      },
    );
    message.ack();
  }
}

export async function handleQueue(
  batch: MessageBatch<DomainEvent>,
  env: WorkerEnv,
  handle?: EventHandler,
): Promise<void> {
  switch (batch.queue) {
    case env.EVENTS_QUEUE_NAME:
      await handleEvents(batch, env, handle);
      return;
    case env.EVENTS_DLQ_NAME:
      await handleDlq(batch, env);
      return;
    default:
      // Not an ack: nothing handled these. Retries are bounded, though —
      // after `max_retries` the events queue dead-letters them, and the
      // DLQ, having no further target, deletes them.
      ConsoleLogger.error(`[queue] unknown queue "${batch.queue}"`, {
        queue: batch.queue,
      });
      batch.retryAll();
  }
}
