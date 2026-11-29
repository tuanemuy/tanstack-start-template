import type { Clock } from "@repo/core/application/ports/clock";
import type { IdempotencyStore } from "@repo/core/application/ports/idempotencyStore";
import type { EventId } from "@repo/core/domain/common/event";
import { eq } from "drizzle-orm";
import type { Database } from "../client";
import { processedEvents } from "../schema";
import { mapDbError } from "./helpers";

export class LibsqlIdempotencyStore implements IdempotencyStore {
  constructor(
    private readonly db: Database,
    private readonly clock: Clock,
  ) {}

  async isProcessed(id: EventId): Promise<boolean> {
    return mapDbError("Failed to look up processed event", async () => {
      const rows = await this.db
        .select({ id: processedEvents.id })
        .from(processedEvents)
        .where(eq(processedEvents.id, id))
        .limit(1);
      return rows.length > 0;
    });
  }

  async markProcessed(id: EventId): Promise<void> {
    await mapDbError("Failed to record processed event", async () => {
      await this.db
        .insert(processedEvents)
        .values({ id, processedAt: this.clock.now() })
        .onConflictDoNothing({ target: processedEvents.id });
    });
  }
}
