import { describe, expect, it, vi } from "vitest";

// The Worker that serves requests imports the relay, and workerd refuses
// to start one that generates random values at module load.
describe("eventRelayWorker module", () => {
  it("calls no Web Crypto random source while being imported", async () => {
    const randomUUID = vi.spyOn(crypto, "randomUUID");
    const getRandomValues = vi.spyOn(crypto, "getRandomValues");
    vi.resetModules();

    await import("../eventRelayWorker");

    expect(randomUUID).not.toHaveBeenCalled();
    expect(getRandomValues).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});
