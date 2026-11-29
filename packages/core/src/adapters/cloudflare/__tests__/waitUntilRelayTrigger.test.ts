import { describe, expect, it, vi } from "vitest";
import { WaitUntilRelayTrigger } from "../waitUntilRelayTrigger";

const logger = () => ({
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
});

describe("WaitUntilRelayTrigger", () => {
  it("hands the relay to waitUntil without waiting for it", async () => {
    const scheduled: Promise<unknown>[] = [];
    let finish = () => {};
    const relay = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );

    new WaitUntilRelayTrigger((p) => scheduled.push(p), relay, logger()).kick();

    expect(relay).toHaveBeenCalledTimes(1);
    expect(scheduled).toHaveLength(1);
    finish();
    await scheduled[0];
  });

  it.each([
    ["rejects", async () => Promise.reject(new Error("boom"))],
    [
      "throws",
      () => {
        throw new Error("boom");
      },
    ],
  ])("logs and swallows a relay that %s", async (_name, relay) => {
    const scheduled: Promise<unknown>[] = [];
    const log = logger();
    const trigger = new WaitUntilRelayTrigger(
      (p) => scheduled.push(p),
      relay,
      log,
    );

    expect(() => trigger.kick()).not.toThrow();
    await expect(scheduled[0]).resolves.toBeUndefined();
    expect(log.error).toHaveBeenCalledTimes(1);
  });
});
