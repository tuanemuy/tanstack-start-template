import type { DomainEvent } from "@repo/core/domain/common/event";
import type { SharedDeps } from "../di/types";
import type { IdempotencyStore } from "../ports/idempotencyStore";

/** The application's domain-event subscriber. Must be idempotent. */
export type EventHandler = (event: DomainEvent) => Promise<void>;

export type ConsumeEventDeps = Pick<SharedDeps, "logger"> &
  Readonly<{ idempotencyStore: IdempotencyStore }>;

/**
 * Handles one delivery of a queued event; every runtime's consumer goes
 * through here. A rejection means the event is not recorded as processed,
 * and the caller must report the delivery as failed so it comes again.
 */
export async function consumeEvent(
  container: ConsumeEventDeps,
  event: DomainEvent,
  // The template ships no subscriber: replace with the application's.
  handle: EventHandler = async () => {},
): Promise<void> {
  const { idempotencyStore, logger } = container;
  if (await idempotencyStore.isProcessed(event.id)) {
    logger.info(`[queue] skipping redelivery of ${event.type} ${event.id}`, {
      eventId: event.id,
    });
    return;
  }
  logger.info(`[queue] received ${event.type} ${event.id}`, { event });
  await handle(event);
  // Only after success: recording first would make the redelivery of a
  // failed event skip it, and the event would be lost.
  await idempotencyStore.markProcessed(event.id);
}
