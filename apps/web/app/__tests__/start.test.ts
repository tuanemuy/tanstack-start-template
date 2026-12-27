import { installContainerStore } from "@repo/core/application/di/containerStore";
import type { RequestContainer } from "@repo/core/application/di/types";
import { beforeAll, describe, expect, it } from "vitest";
import { startInstance } from "../start";

const PUBLIC_URL = "https://app.example.com";
// What the app sees behind a proxy that terminates TLS and rewrites the host.
const INTERNAL_URL = "http://127.0.0.1:3000/_serverFn/id";

async function send(
  headers: Record<string, string>,
  handlerType: "serverFn" | "router" = "serverFn",
): Promise<number> {
  const { requestMiddleware = [] } = await startInstance.getOptions();
  const passed = new Response("passed");
  const run = requestMiddleware[0]?.options.server as unknown as (
    ctx: unknown,
  ) => Promise<Response>;
  const response = await run({
    request: new Request(INTERNAL_URL, { method: "POST", headers }),
    handlerType,
    next: () => passed,
  });
  return response.status;
}

describe("start CSRF middleware", () => {
  beforeAll(() => {
    installContainerStore({
      getStore: () =>
        ({ config: { appUrl: `${PUBLIC_URL}/` } }) as RequestContainer,
    });
  });

  it.each([
    ["a same-origin fetch", { "Sec-Fetch-Site": "same-origin" }, 200],
    ["a cross-site fetch", { "Sec-Fetch-Site": "cross-site" }, 403],
    ["the public origin", { Origin: PUBLIC_URL }, 200],
    ["the request's own origin", { Origin: "http://127.0.0.1:3000" }, 200],
    ["a foreign origin", { Origin: "https://evil.example.com" }, 403],
  ])("answers a server function request from %s", async (_name, headers, status) => {
    expect(await send(headers)).toBe(status);
  });

  it("leaves page requests alone", async () => {
    expect(await send({ "Sec-Fetch-Site": "cross-site" }, "router")).toBe(200);
  });
});
