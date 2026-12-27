# Issue #24 根拠

## 実測（`pnpm build:node` の成果物を `scripts/listen.node.mjs` で起動）

変数ごとに結果が分かれる outbox の行を置き、起動から約 4 秒後の行を読んだ。24 時間の prune の間隔だけ、観測用の preload で 2 秒に縮めた。

| 設定 | 変更前 | 変更後 |
| --- | --- | --- |
| 未設定 | 既定値で動く | 変更前と同じ |
| `OUTBOX_MAX_ATTEMPTS=1` | 1 回の失敗では隔離されない | 1 回の失敗で隔離される |
| `OUTBOX_LEASE_MS=1000` | 60 秒前に claim された行が残る | その行を取り直す |
| `OUTBOX_BATCH_SIZE=1` | 失敗する 2 行を同じ tick で処理する | 1 行だけ処理する |
| `OUTBOX_RETENTION_MS=60000` | 1 時間前に処理済みの行が残る | その行が消える |
| `OUTBOX_BATCH_SIZE=abc` と空文字の `OUTBOX_LEASE_MS=` | 起動する | `ZodError` で起動に失敗する（終了コード 1） |

## テストと変異

`apps/web/app/worker/node/__tests__/boot.node.integration.test.ts` が 4 つの変数を守る。`server.node.ts` で変数を 1 つずつ落とした 4 通りと、`tuning` ごと消した 1 通りのどれでも赤くなった。

## 届く箇所

| 箇所 | 確かめ方 |
| --- | --- |
| `runner.ts` の relay と pruner | 上のテストと実測 |
| `listen.node.mjs`（`boot()` の失敗を受ける） | 上の実測 |
| `listen.node.ts`（同上） | `pnpm start:node` に `OUTBOX_BATCH_SIZE=abc` を渡すと終了コード 1 |
| `server.node.ts` の `getOrStartBoot`（同上。`pnpm dev:node` が通る） | `OUTBOX_BATCH_SIZE=abc` ではリクエストに 500 を返し、ログに `ZodError` が出る |
| 消した `nodeServerEnvToTuningEnv` の参照 | `grep` で 0 件、`pnpm typecheck` |

`listen.node.ts` と `dev:node` でも、`OUTBOX_MAX_ATTEMPTS=1` で 1 回の失敗が隔離されることを実測した。

## 自動検証

`pnpm typecheck` / `pnpm lint` / `pnpm format:check` / `pnpm test:unit` と、`vitest.config.integration.node.ts` の `apps/web/app/worker/node` が通った。
