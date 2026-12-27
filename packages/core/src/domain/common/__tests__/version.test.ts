import { describe, expect, it } from "vitest";
import { Version } from "../version";

describe("Version.create", () => {
  it("accepts 0, the version of a new aggregate", () => {
    expect(Version.create(0)).toBe(Version.initial());
  });
});
