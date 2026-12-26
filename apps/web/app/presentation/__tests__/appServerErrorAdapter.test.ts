import { expect, it, vi } from "vitest";
import { appServerErrorAdapter } from "../appServerErrorAdapter";

it("matches an AppServerError thrown in another module graph", async () => {
  vi.resetModules();
  const { AppServerError } = await import("../errorResponse");
  const error = new AppServerError({
    kind: "notFound",
    code: "TODO_NOT_FOUND",
    message: "x",
  });

  expect(appServerErrorAdapter.test(error)).toBe(true);
  expect(appServerErrorAdapter.test(new Error("x"))).toBe(false);
});
