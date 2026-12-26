import { describe, expect, it } from "vitest";
import { EventId } from "../event";

describe("EventId.create", () => {
  it.each(["", "   "])("rejects an empty id: %j", (raw) => {
    expect(() => EventId.create(raw)).toThrow(
      expect.objectContaining({ code: "INVALID_EVENT_ID" }),
    );
  });

  it("returns a non-empty id unchanged", () => {
    expect(EventId.create("event-1")).toBe("event-1");
  });
});
