import { describe, expect, it, vi } from "vitest";

// Re-evaluating the modules yields a second set of classes, which is what the
// SSR and RSC module graphs hold in one process.
async function loadGraph() {
  vi.resetModules();
  return {
    ...(await import("@repo/core/domain/error")),
    ...(await import("@repo/core/application/errors")),
  };
}

const thrower = await loadGraph();
const catcher = await loadGraph();

describe("error guards across module graphs", () => {
  it.each([
    [new thrower.NotFoundError("X", "x"), ["Application", "NotFound"]],
    [new thrower.ConflictError("X", "x"), ["Application", "Conflict"]],
    [new thrower.UnauthorizedError("X", "x"), ["Application", "Unauthorized"]],
    [new thrower.ForbiddenError("X", "x"), ["Application", "Forbidden"]],
    [
      new thrower.SystemError(thrower.SystemErrorCode.DatabaseError, "x"),
      ["Application", "System"],
    ],
    [new thrower.BusinessRuleError<string>("X", "x"), ["BusinessRule"]],
    [new thrower.RehydrationError("x"), ["Rehydration"]],
    [new Error("x"), []],
    [null, []],
  ])("%s", (error, expected) => {
    const guards = {
      Application: catcher.isApplicationError,
      NotFound: catcher.isNotFoundError,
      Conflict: catcher.isConflictError,
      Unauthorized: catcher.isUnauthorizedError,
      Forbidden: catcher.isForbiddenError,
      System: catcher.isSystemError,
      BusinessRule: catcher.isBusinessRuleError,
      Rehydration: catcher.isRehydrationError,
    };
    const matched = Object.entries(guards)
      .filter(([, guard]) => guard(error))
      .map(([name]) => name);
    expect(matched).toEqual(expected);
  });
});
