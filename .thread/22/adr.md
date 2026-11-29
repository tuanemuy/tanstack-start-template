## ADR-001: outbox の上限回避は save を分割 INSERT、finalize を json_each にする

**Context**: D1 は 1 クエリのバインド変数が 100 まで。`save` は 1 行あたり複数の変数、`finalize` は id ごとに 1 変数を使う。

**Decision**: `save` は列数から求めた行数ごとに INSERT を分け、同じ `PendingBatch` に積む。`finalize` は id の一覧を JSON 1 個で渡して `json_each` で展開する。

**Consequences**: `save` は分割しても `db.batch()` 1 回なので原子性は変わらず、Drizzle の型付き INSERT のまま書ける。`finalize` の成功した id の更新は件数に関係なく 1 文になる（失敗した行の更新は行ごとに 1 文）。

## ADR-002: 冪等の port は isProcessed / markProcessed の 2 操作にする

**Context**: 処理の前に記録すると、失敗した event の再配送がスキップされて失われる。

**Decision**: 「処理済みか確かめる → 処理 → 成功後に記録」を `consumeEvent` に置き、5 ランタイムが共有する。記録を取って失敗時に手放す claim / release は持たない。

**Consequences**: 記録はロックではないので、同じ event の重なった配送や、記録前のクラッシュで処理が 2 回走り得る。処理の冪等性は派生先の責務として文書に書く。claim / release は、手放す前に落ちた claim の扱い（lease）まで要り、テンプレートの範囲を超える。

## ADR-003: relay と prune は別の Cron にし、式はコードと wrangler の両方に置く

**Context**: 1 Worker の `scheduled` で 2 つの役割を走らせる。

**Decision**: `*/5 * * * *`（relay）と `0 3 * * *`（prune）を `controller.cron` で振り分ける。式は `handlers.ts` の定数と `[triggers] crons` に書き、一致をテストで確かめる。

**Consequences**: 片方の失敗がもう片方を止めない。式を変えるときは両方を直す。

## ADR-004: リクエストの relay は 1 バッチ

**Context**: `ctx.waitUntil` は応答の 30 秒後に打ち切られる。

**Decision**: `WaitUntilRelayTrigger` 経由の relay は `maxIterations: 1`。残りは後の relay（次の書き込みリクエストか、最大 10 バッチの relay の Cron）が送る。

**Consequences**: 1 バッチを超える分は、そのリクエストの relay では送られない。claim した後に打ち切られた行は lease が切れてから再送される。

## ADR-005: queue は wrangler の vars の名前で振り分ける

**Context**: stage ごとに queue 名に接尾辞が付く。

**Decision**: `EVENTS_QUEUE_NAME` / `EVENTS_DLQ_NAME` を `[vars]` に置いて `batch.queue` と比べる。知らない queue は `retryAll()` する。

**Consequences**: 名前の推測（接尾辞の判定）をしない。設定の食い違いはエラーログに出て、黙って ack されない。再配送は `max_retries` までで、それを使い切った events queue のメッセージは DLQ に移り、DLQ のメッセージは削除される。食い違い自体は `wranglerConfig.test.ts` で防ぐ。

## ADR-006: deploy は WRANGLER_CONFIG を指定して build してから出す

**Context**: `@cloudflare/vite-plugin` の build は設定を `dist/server/wrangler.json` に出し、`wrangler deploy` はそれを使う。基準コミットの `deploy:*` は `--config` を指定していて、ソースを直接 bundle して失敗した。

**Decision**: `vite.config.cloudflare.ts` が `WRANGLER_CONFIG` を `configPath` に渡し、`deploy:{staging,production}` は stage の設定で build してから `--config` なしで deploy する。

**Consequences**: deploy 後の `dist/` はその stage を向くので、`pnpm start` の前に build し直す。
