import type { Logger } from "@repo/core/application/ports/logger";
import type { RelayTrigger } from "@repo/core/application/ports/relayTrigger";

/**
 * {@link RelayTrigger} for a Worker that relays its own outbox: `kick()`
 * runs `relay` under `ExecutionContext.waitUntil`, without holding up the
 * response.
 * A failure is logged and swallowed; the cron picks the rows up.
 */
export class WaitUntilRelayTrigger implements RelayTrigger {
  constructor(
    private readonly waitUntil: (promise: Promise<unknown>) => void,
    private readonly relay: () => Promise<unknown>,
    private readonly logger: Logger,
  ) {}

  kick(): void {
    this.waitUntil(
      (async () => {
        try {
          await this.relay();
        } catch (cause) {
          this.logger.error("[relay-trigger] post-commit relay failed", {
            cause,
          });
        }
      })(),
    );
  }
}
