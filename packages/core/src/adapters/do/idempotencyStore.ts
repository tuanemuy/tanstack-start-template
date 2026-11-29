import type { IdempotencyStore } from "@repo/core/application/ports/idempotencyStore";
import type { EventId } from "@repo/core/domain/common/event";
import { mapDoError } from "./helpers";
import type { TodoStateClient } from "./protocol";

/**
 * Consumer-Worker face of the DO-local `processed_events` table. The
 * reads and writes run inside the DO (`DoSqliteIdempotencyStore`); this
 * class is only the RPC hop.
 */
export class DoIdempotencyStore implements IdempotencyStore {
  constructor(
    private readonly client: Pick<
      TodoStateClient,
      "isEventProcessed" | "markEventProcessed"
    >,
  ) {}

  isProcessed(id: EventId): Promise<boolean> {
    return mapDoError("Failed to look up processed event", () =>
      this.client.isEventProcessed(id),
    );
  }

  markProcessed(id: EventId): Promise<void> {
    return mapDoError("Failed to record processed event", () =>
      this.client.markEventProcessed(id),
    );
  }
}
