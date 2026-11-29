import { describe, expect, it, vi } from "vitest";

// The Worker that serves requests imports the relay, and workerd refuses
// to start one that generates random values at module load.
describe("eventRelayWorker module", () => {
  it("generates no random value while being imported", async () => {
    const randomUUID = vi.spyOn(crypto, "randomUUID");
    vi.resetModules();

    await import("../eventRelayWorker");

    expect(randomUUID).not.toHaveBeenCalled();
    randomUUID.mockRestore();
  });
});
