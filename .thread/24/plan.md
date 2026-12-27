# Issue #24 契約: Node ランタイムで OUTBOX_* を効かせる

## 目的

Node ランタイムで `OUTBOX_*` を設定すると、relay と pruner がその値で動く。

## 要求の項目と AC

| # | 要求の項目 | 覆う AC |
| --- | --- | --- |
| R1 | `OUTBOX_BATCH_SIZE` が relay に効く | AC1 |
| R2 | `OUTBOX_LEASE_MS` が relay に効く | AC1 |
| R3 | `OUTBOX_MAX_ATTEMPTS` が relay に効く | AC1 |
| R4 | `OUTBOX_RETENTION_MS` が pruner に効く | AC1 |
| R5 | 呼び出し元の無い `nodeServerEnvToTuningEnv` を残さない | AC3 |
| R6 | `docs/runtime_node.md` の「効かない」の記述を直す | AC4 |
| R7 | `docs/runtime_node.md` の固定値の lease（5 minutes）を直す | AC4 |
| R8 | `docs/runtime_node.md` の固定値の隔離の回数（`DEFAULT_MAX_ATTEMPTS`）を直す | AC4 |
| R9 | `apps/web/.env.example` のコメントを直す | AC4 |

- AC1: `boot()` で起動した Node サーバーが、設定した 4 つの値で relay と pruner を動かす。値を渡さなければ同じ確かめが失敗する（自動テスト、`pnpm build:node` の成果物の変更前後の実測。24 時間の prune の間隔は、テストでは登録された callback を直接呼び、実測では preload で縮める）
- AC2: 未設定なら今の既定値で動く。不正な値（空文字を含む）なら、`listen.node` で起動したサーバーが終了コード 1 で終わる（実測）
- AC3: `nodeServerEnvToTuningEnv` が `apps` と `packages` に無く、型検査が通る（コマンド出力）
- AC4: R6〜R9 の文書と、`OUTBOX_LEASE_MS` を変えるときの条件が、変更後の振る舞いと一致する（差分）

## スコープ

- 検証と既定値は、共有の `packages/core/src/application/di/env.ts` を使う
- relay / prune の間隔の環境変数化など、Issue に無い設定は足さない
- 画面の変更はない
- ユーザーの指定: テンプレートなので作り込みすぎない
