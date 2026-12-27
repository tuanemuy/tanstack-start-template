# Storage design

Which runtime to keep, and what D1 does not do for you. The recommended standard is D1, sized for a personal project up to a regional one, at low cost.

## Choosing a runtime

- **D1 by default** ([`runtime_cloudflare.md`](./runtime_cloudflare.md)). One database per application; do not split it.
- **Keep Node too if staging lives on a shared (rental) server** ([`runtime_node.md`](./runtime_node.md), [`infra/shared-server`](../infra/shared-server/README.md)). It is for trying the app out, not a guarantee of D1 behaviour: libSQL accepts statements D1 rejects. Check on D1 before going to production.
- **Durable Objects when you have a reason that needs them** ([`runtime_cloudflare_do.md`](./runtime_cloudflare_do.md)). They are not a free way to shard: see [Scaling to multiple tenants](./runtime_cloudflare_do.md#scaling-to-multiple-tenants).

The other runtimes stay as examples. Pick at the start of a project and delete the rest.

## D1 limits

### "Read, decide, write" is not one transaction

D1 has no interactive transaction. A unit of work's reads run at once, and its writes go out afterwards in one `db.batch()`. That commit protects:

- **optimistic concurrency (OCC) on the aggregates it writes** — a version that moved aborts the whole batch with a `ConflictError`;
- **unique constraints**.

Nothing else a decision rested on is protected: another row you only read, a count, the absence of a record. Any of them can change between the read and the commit. For each such rule, design its own conditional write — put the condition in the statement that writes, and abort the batch when it does not hold, as `_occ_guard` does for versions.

### Hard limits

| Limit                          | Value                           | What to do                                                                                        |
| ------------------------------ | ------------------------------- | ------------------------------------------------------------------------------------------------- |
| Bound parameters per statement | 100                             | When the count follows the data, split the statement or pass the list as one `json_each(?)` value. The outbox repository does both. |
| Queries per Worker invocation  | 10,000 by default (Workers Paid), 1,000 (Free) | A `db.batch()` counts as one. The queue consumer spends 2 per event on top of your handler's own, so keep `max_batch_size` × (2 + the handler's queries) within the limit; lower `max_batch_size` if it does not fit. |
| Size of one database           | 10 GB (Workers Paid), 500 MB (Free) | Keep large files and long bodies in R2 and store their keys in D1. The template has no R2 port.   |

The current values are in [Cloudflare's D1 limits](https://developers.cloudflare.com/d1/platform/limits/).

## Moving to PostgreSQL

It is not an adapter swap alone. Besides rewriting the adapter and the schema, the concurrency control has to be reviewed: SQLite runs one writer at a time, PostgreSQL runs writers side by side, so whatever leans on the former (claiming outbox rows, conditional writes) needs its locks or isolation level chosen again. The template ships no PostgreSQL adapter.
