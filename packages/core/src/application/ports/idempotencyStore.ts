import type { EventId } from "@repo/core/domain/common/event";

/**
 * Record of the events a consumer has finished, keyed on `event.id`.
 *
 * `markProcessed` is called after the event was handled successfully and
 * is safe to repeat. The pair is not a lock: deliveries of one id that
 * overlap can both find it unprocessed, so handlers stay idempotent.
 */
export interface IdempotencyStore {
  isProcessed(id: EventId): Promise<boolean>;
  markProcessed(id: EventId): Promise<void>;
}
