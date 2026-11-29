# Production deploy config TEMPLATE — rendered to `wrangler.production.toml` by
# `pnpm cf:render:production`, which substitutes `${...}`
# placeholders with outputs from the `cf-resources/production` Pulumi stack.
#
# Source of truth: this `.tpl` file (committed) + Pulumi state.
# The rendered `wrangler.production.toml` is git-ignored — do not edit it
# directly; re-run the render script instead.
#
# === Before first deploy =================================================
#   1. `pulumi -C infra/cloudflare/pulumi/resources -s production up`
#   2. `pnpm cf:render:production`
#   3. `pnpm db:apply:production`
#   4. `pnpm deploy:production`
#   5. `wrangler secret put <NAME> --config wrangler.production.toml` (if any)
#   6. `pulumi -C infra/cloudflare/pulumi/routes -s production up`
# =========================================================================
name = "${RESOURCE_PREFIX}"
main = "app/server.cloudflare.ts"
compatibility_date = "2026-05-01"
compatibility_flags = ["nodejs_compat"]

[assets]
directory = "./dist/client"
binding = "ASSETS"

[vars]
APP_URL = "${APP_URL}"
EVENTS_QUEUE_NAME = "${EVENTS_QUEUE_NAME}"
EVENTS_DLQ_NAME = "${DLQ_QUEUE_NAME}"
OUTBOX_BATCH_SIZE = "100"
OUTBOX_LEASE_MS = "300000"   # 5 min — covers worst-case single-batch dispatch
OUTBOX_MAX_ATTEMPTS = "2"    # multiplied by the consumer's max_retries — keep low
OUTBOX_RETENTION_MS = "604800000"   # 7 days

[[d1_databases]]
binding = "DB"
database_name = "${D1_DATABASE_NAME}"
database_id = "${D1_DATABASE_ID}"
migrations_dir = "../../packages/core/src/adapters/d1/migrations"

[[queues.producers]]
binding = "EVENTS_QUEUE"
queue = "${EVENTS_QUEUE_NAME}"

[[queues.consumers]]
queue = "${EVENTS_QUEUE_NAME}"
max_batch_size = 25
max_batch_timeout = 30 # seconds
max_retries = 3
dead_letter_queue = "${DLQ_QUEUE_NAME}"

[[queues.consumers]]
queue = "${DLQ_QUEUE_NAME}"
max_batch_size = 25
max_batch_timeout = 30 # seconds
max_retries = 1

# Must match `RELAY_CRON` / `PRUNE_CRON` in app/worker/cloudflare/handlers.ts.
[triggers]
crons = ["*/5 * * * *", "0 3 * * *"]
