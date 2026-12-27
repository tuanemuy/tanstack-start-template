# Issue #27 契約: フロントの約束を E2E で守る

## 目的

`AGENTS.md` の Frontend の節が定める mutation と streaming の約束を、Chromium の回帰テストで守り、依存の更新で壊れたら CI で分かるようにする。

## 要求の項目と AC

| # | 要求の項目 | AC |
| --- | --- | --- |
| R1 | 追加が応答の前に一覧に出る。失敗すると消え、エラーが出る | AC1 |
| R2 | 完了の切り替えが応答の前に反映され、reconcile が終わるまで元に戻らない | AC2 |
| R3 | 削除が応答の前に一覧から消える。失敗すると戻り、`TodoBoard` のエラーが出る | AC3 |
| R4 | 応答だけが失われた作成の再送が同じ id を送り、Todo は 1 件のまま | AC4 |
| R5 | mutation の reconcile 中に `TodoListSkeleton` が出ない | AC5 |
| R6 | タイトルの変更が応答の前に反映される。失敗すると戻り、エラーが出る（コメントの追加） | AC6 |
| R7 | 遅延と失敗は `page.route` で作り、固定時間の待機を使わない。mutation は POST、loader は GET で分ける（止めるのは mutation だけ） | AC7 |
| R8 | 応答の消失は `route.fetch()` の後の `route.abort()` で作る | AC4 |
| R9 | 一瞬の状態は `MutationObserver` で記録する | AC2, AC5 |
| R10 | テストごとに固有のタイトル、`fullyParallel`。件数と並び順を検証に使わない | AC7 |
| R11 | 既定の Cloudflare（D1）だけ。build した成果物を `wrangler dev` で動かす | AC8 |
| R12 | `--persist-to` で E2E 専用の D1 を使い、`.wrangler/state` に触れない | AC8 |
| R13 | Chromium だけ | AC8 |
| R14 | リトライは CI だけ 1 回、`trace: "on-first-retry"` | AC8 |
| R15 | ルートに `pnpm test:e2e`。`pnpm test` に含めない | AC9 |
| R16 | `vitest.config.ts` の `exclude` に `apps/web/e2e/**` | AC9 |
| R17 | `test-results/`、`playwright-report/` を `.gitignore` に足す | AC9 |
| R18 | `ci.yml` の E2E ジョブが既存のジョブと並列に動く | AC10 |
| R19 | `docs/`・`infra/`・Markdown だけの変更では E2E を飛ばし、他のジョブは動かす | AC10 |
| R20 | 失敗したら HTML report と trace を artifact に上げる | AC10 |
| R21 | `docs/test.md` に E2E の節: 書く範囲、5 分以内と超えたときの順序、flaky の扱い | AC11 |
| R22 | `AGENTS.md` の Development Commands に `pnpm test:e2e` | AC11 |
| R23 | 使わないランタイムを CI の matrix からも外すことを `AGENTS.md` の Reference runtimes に書く（コメントの追加） | AC11 |
| R24 | 他のランタイム・ブラウザ、スクリーンショットの比較、`e2e-inc/e2e`、TanStack Oracles を入れない | AC12 |

| AC | 内容 | 観測方法 |
| --- | --- | --- |
| AC1〜AC6 | R1〜R6 をそれぞれ 1 つのテストが固定する。応答前の反映・失敗で戻ること・エラーの表示のどれを壊しても赤くなる。AC2・AC5 は、reconcile が終わるまで記録し続ける | 自動テスト（`pnpm test:e2e`）と変異 |
| AC7 | テストに固定時間の待機と、`Todos (n)` の表示・並び順の検証が無く、並列に繰り返しても通る | 差分の読み、`--repeat-each` |
| AC8 | `pnpm test:e2e` が build、専用 D1 への migration、`wrangler dev`、Chromium での実行までを行い、`.wrangler/state` を作らない・変えない | コマンド出力 |
| AC9 | `pnpm test:unit` が E2E を拾わず、`pnpm test` は E2E を動かさない。Playwright の出力が `git status` に出ない | コマンド出力 |
| AC10 | CI で E2E が他のジョブを待たずに動く。`docs/`・`infra/`・Markdown だけの差分では E2E だけが飛ぶと判定し、コードを含む差分・比べる元が無い push では動くと判定する。失敗時だけ artifact を上げる。ジョブは 5 分以内 | CI の結果、判定の `git diff` を手元で実行、差分の読み |
| AC11 | `docs/test.md` と `AGENTS.md` が R21〜R23 を述べ、コマンドと一致する | 差分の読み |
| AC12 | R24 のものが差分に無い | 差分の読み |

## 決めたこと

- `docs/test.md`・`README.md`・`AGENTS.md` への追記は、既存の文書にそろえて英語。
- `README.md` はコマンドの一覧に `pnpm test:e2e` の 1 行だけを足す。
- 差分の種類の判定は外部の action を足さず `git diff` で行う。

## 画面の文言・対象の画面幅

アプリのコードは変えない。画面の文言は無い。テストは Playwright の Desktop Chrome（1280px）で動かす。

## スコープ外

React Compiler（#31）、続けて操作できるようにする変更（#33）、依存の更新（#28）、下の層のテスト（#32）。

## ユーザーの答え

テンプレートなので作り込みすぎない。
