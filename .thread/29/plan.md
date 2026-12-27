# Issue #29 の契約

目的: Vitest を 5 に上げ、server function を含むフロントのコードを、本番の client と同じ変換でテストできるようにする。

ユーザーの指定: 「テンプレートなので作り込みすぎない」。

## 要求の項目と AC

| # | 要求の項目 | AC | 観測方法 |
| --- | --- | --- | --- |
| 1 | `package.json` と `apps/web/package.json` の `@cloudflare/vitest-pool-workers` を `@cloudflare/vitest-plugin` に替える | 両方が `@cloudflare/vitest-plugin` を指定し、`pnpm-lock.yaml` に旧名が残らない | コマンド出力 |
| 2 | `vitest.config.integration.ts` の import と、3 つの `env.d.ts` の参照を直す | `pnpm typecheck` と `pnpm test:integration:cf` が通る | コマンド出力 |
| 3 | `vitest` を 5.1.1 以上にする（ルートと `packages/core`） | 両方の範囲が 5.1.1 以上で、lockfile の `vitest` が 1 つの 5 系だけになる | コマンド出力 |
| 4 | コメントと `docs/test.md` の旧名を直す | `.thread/` を除いて `vitest-pool-workers` が残らない | コマンド出力 |
| 5 | 更新後も既存のテストと道具が動く | `test:unit`・`test:integration:node`・`test:integration:cf` が通り、`test:mutation` のスコアが更新前（92.56%）と同じ。`FC_NUM_RUNS` が property test に届く | コマンド出力、CI |
| 6 | `tanstackStart()` を含むフロント用の project を足す | `pnpm test:unit` が `unit` と `web` の 2 つを動かす。`web` では server function が呼び出し用のコードになり、handler とサーバーだけの import が消える。テストの実行で `routeTree.gen.ts` は変わらない | コマンド出力 |
| 7 | `TodoItem` のエラー表示の出し分けをテストする | 見つからないときの専用の文言、`title` の検証エラーの文言、それ以外の共通の文言が、それぞれ画面に出る | 自動テスト、変異 |
| 8 | `CreateTodoForm` のエラー表示の出し分けをテストする | `title` の検証エラーは文言だけが 1 か所に出て、それ以外は共通の文言が出る | 自動テスト、変異 |
| 9 | server function は `vi.mock` で置き換える | テストが `action.ts` を `vi.mock` で置き換える | 差分の読み |
| 10 | テストの環境を決める | `happy-dom`。理由は「決めたこと」に書く | 差分の読み |
| 11 | E2E との分担を `docs/test.md` に書く | optimistic の表示と reconcile の約束は E2E、E2E に書かない分岐とエラーの出し分けは component test と書く | 差分の読み |

## 決めたこと

- 環境は `happy-dom`。対象はエラーの文言の出し分けで、レイアウトも実際のブラウザの挙動も要らない。browser mode は unit のジョブに Chromium の導入が要る。`jsdom` は依存が多く、必要な Node（22.22.2 以上）がこのリポジトリの `engines`（22.12.0 以上）より新しい
- `web` の project は `apps/web/vitest.config.ts` に置く。Start の plugin と `srcDirectory` が `apps/web` を基準に解決されるため
- component test は `*.test.tsx`。`pnpm test:unit` と CI の既存のジョブがそのまま動かす
- テストは画面に出る文言だけを見る。#33 が 2 つのコンポーネントの内部を書き換えるため

## 画面の文言・対象の画面幅

アプリのコードは変えない。画面の文言と `browser` の AC は無い。

## スコープ外

`TodoItem`・`CreateTodoForm`・`TodoBoard` の変更（#33）、エラーの判定（#8）、サーバー側の変換を使うテスト。
