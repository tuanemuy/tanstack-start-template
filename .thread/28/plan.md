# Issue #28 の契約

目的: TanStack Start を安定版に上げ、RSC と Hono の脆弱性の修正と CSRF 対策を取り込む。

ユーザーの指定: 「テンプレートなので作り込みすぎない」。Issue に無い機能・抽象化・互換の層を足さない。

## 要求の項目と AC

| # | 要求の項目 | AC | 観測方法 |
| --- | --- | --- | --- |
| 1 | 表の 6 パッケージの更新 | `pnpm-lock.yaml` が `@tanstack/react-start` 1.170.3、`@tanstack/react-router` 1.172.1、`@vitejs/plugin-rsc` 0.5.41、`react`・`react-dom` 19.3.1、`hono` 4.13.28 に解決し、それより古い版が残らない | コマンド出力 |
| 2 | `hono` は 4 系を指定する | `apps/web/package.json` の範囲が `^4.13.28` | コマンド出力 |
| 3 | server function に CSRF の検証を足す。対象は server function に絞る | 同一オリジンと確かめられない server function の要求は 403。同一オリジンの操作とページの表示は通る | 自動テスト、`browser` |
| 4 | プロキシの後ろのランタイム（AWS・GCP・シェアードサーバー）で正しいリクエストが 403 にならない | 受け取った URL が公開 URL と食い違い、`Sec-Fetch-Site` がない要求でも、`Origin`（または `Referer`）が `APP_URL` の origin と一致すれば通り、`APP_URL` とも受け取った URL とも一致しなければ 403。AWS では CloudFront がこれらのヘッダーをオリジンへ渡す | 自動テスト、build した成果物への要求、CDK の synth |
| 5 | `.inputValidator()` を `.validator()` に変える（5 か所） | `apps/web/app` に `inputValidator` が残らない | コマンド出力 |
| 6 | 文書とコメントの `inputValidator` を直す | `docs/`・`AGENTS.md`・コメントに `inputValidator` と「`.validator()` は古い API」の指示が残らない | コマンド出力 |
| 7 | エラーの HTTP ステータスと `serialized` がこれまでどおり届く | validation・business・notFound・conflict・system のそれぞれで、ステータスは更新前と同じ。`serialized` は新たにクライアントに届き、種類ごとの文言が出る（更新前の版で届かない理由は `adr.md` の ADR-002） | 更新前後の成果物の比較、自動テスト、`browser` |
| 8 | `serverFnDiscovery` が新しい版でも効く | 5 つのランタイムの build が通る。client だけが参照する server function が manifest に載る | コマンド出力 |
| 9 | `pnpm typecheck`・`pnpm lint`・`pnpm test` が通る | 同左 | コマンド出力、CI |
| 10 | `cf`・`node`・`do`・`aws`・`gcp` の build が通る | 同左 | コマンド出力 |
| 11 | build した成果物で、追加・名前変更・完了の切り替え・削除と、エラーの表示が動く | 5 つのランタイムの成果物を手元で起動し、4 つの操作が再読み込み後も残り、失敗時にメッセージが出る | `browser` |

## 対象外

- このテンプレートから作ったプロジェクトの版を確かめて上げる 2 項目。リポジトリの外の作業で、Issue に残す。PR は `Closes` ではなく `Refs #28` で Issue を指す
- Vitest 5（#29）、遅延ハイドレーションと `ssr.streaming`（#30）、E2E の追加（#27）

## 画面

足す・変える文言は無い。エラー時に、`errorDisplay.ts` と `TodoItem` が定める既存の文言が出るようになる。読み手は Todo の画面の利用者。画面幅はプロジェクトが定めていないため、1280px と 375px で観測する。

## 根拠

- 版: `pnpm-lock.yaml`。`serverFnDiscovery` の `discover` を外すと node と cf の build が 4 つの欠落で失敗し、付けると 5 つの build で client が参照する 6 つがすべて manifest に載る
- テスト: `apps/web/app/__tests__/start.test.ts`、`apps/web/app/presentation/__tests__/serverErrorDisplay.test.ts`。`filter` の反転と削除、`APP_URL`・受け取った URL それぞれの照合の削除、`origin` の条件反転、middleware の削除、アダプターの `instanceof` への差し戻し、文言の変更で赤になる
- 画面: 5 つのランタイムの build した成果物を手元で起動し、1280px と 375px で追加・完了の切り替え・名前変更・削除と、validation（空の題名・不正な id）・conflict・notFound の表示を観測した。system は node・gcp・aws、business は node で観測し、cf と do では未観測。DO は `dist/server/wrangler.json` を指定して起動した
- プロキシ: Host を書き換える前段（シェアードサーバー、GCP）と、CloudFront と API Gateway を模した前段（AWS）を置き、`Sec-Fetch-*` を落とした要求で同じ操作が通る。外部の `Origin` と、`Sec-Fetch-Site: cross-site` は 403。実クラウドでは確かめていない
- AWS: `cdk synth` の `DefaultCacheBehavior` に `OriginRequestPolicyId` が出る。viewer のヘッダーを落とす前段では、同一オリジンの要求も 403 になる
