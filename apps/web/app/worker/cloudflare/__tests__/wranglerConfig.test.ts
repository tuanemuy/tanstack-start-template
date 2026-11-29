import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PRUNE_CRON, RELAY_CRON } from "../handlers";

// `queue()` and `scheduled()` dispatch on strings that the wrangler
// configs repeat. A mismatch only shows up once deployed, so pin it here.
const webRoot = path.resolve(import.meta.dirname, "../../../..");

describe.each([
  "wrangler.toml",
  "wrangler.staging.toml.tpl",
  "wrangler.production.toml.tpl",
])("%s", (file) => {
  const toml = readFileSync(path.join(webRoot, file), "utf8").replace(
    /^\s*#.*$/gm,
    "",
  );
  const valuesOf = (key: string) =>
    [...toml.matchAll(new RegExp(`^${key} = "([^"]*)"`, "gm"))].map(
      (match) => match[1],
    );
  const [eventsQueue] = valuesOf("EVENTS_QUEUE_NAME");
  const [dlq] = valuesOf("EVENTS_DLQ_NAME");

  it("consumes the two queues the Worker routes by, dead-lettering into the second", () => {
    expect(eventsQueue).not.toBe(dlq);
    // One `queue = ` for the producer, then one per consumer.
    expect(valuesOf("queue")).toEqual([eventsQueue, eventsQueue, dlq]);
    expect(valuesOf("dead_letter_queue")).toEqual([dlq]);
  });

  it("schedules exactly the crons the Worker has a task for", () => {
    expect(toml).toContain(`crons = ["${RELAY_CRON}", "${PRUNE_CRON}"]`);
  });

  it("declares a single Worker", () => {
    expect(toml).not.toMatch(/^\[\[?(env|services)\b/m);
  });
});
