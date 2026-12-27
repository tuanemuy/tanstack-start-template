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
| 5 | 更新後も既存のテストと道具が動く | `test:unit`・`test:integration:node`・`test:integration:cf` が通り、`test:mutation` のスコアが、同じツリーで更新前の版と同じ。`FC_NUM_RUNS` が property test に届く。CI の全ジョブが通る | コマンド出力、CI |
| 6 | `tanstackStart()` を含むフロント用の project を足す | `pnpm test:unit` が `unit` と `web` の 2 つを動かす。`web` では server function が呼び出し用のコードになり、handler とサーバーだけの import が消える。テストの実行で `routeTree.gen.ts` は変わらない | コマンド出力 |
| 7 | `TodoItem` のエラー表示の出し分けをテストする | 見つからないときの専用の文言、`title` の検証エラーの文言（項目名を付けない）、それ以外の共通の文言が、それぞれ画面に出る | 自動テスト、変異 |
| 8 | `CreateTodoForm` のエラー表示の出し分けをテストする | `title` の検証エラーは文言だけが 1 か所に出て、それ以外は共通の文言が出る | 自動テスト、変異 |
| 9 | server function は `vi.mock` で置き換える | テストが `action.ts` を `vi.mock` で置き換える | 差分の読み |
| 10 | テストの環境を決める | `happy-dom`。理由は「決めたこと」に書く | 差分の読み |
| 11 | E2E との分担を `docs/test.md` に書く | optimistic の表示と reconcile の約束は E2E、E2E に書かない分岐とエラーの出し分けは component test と書き、既存の記述と食い違わない | 差分の読み |

## 決めたこと

- 環境は `happy-dom`。対象はエラーの文言の出し分けで、レイアウトも実際のブラウザの挙動も要らない。browser mode は unit のジョブに Chromium の導入が要る。`jsdom` は依存が多い
- `web` の project は `apps/web/vitest.config.ts` に置く。Start の plugin と `srcDirectory` が `apps/web` を基準に解決されるため
- component test は `*.test.tsx`。`pnpm test:unit` と CI の既存のジョブがそのまま動かす
- テストは画面に出る文言だけを見る。#33 が 2 つのコンポーネントの内部を書き換えるため

## 画面の文言・対象の画面幅

アプリのコードは変えない。画面の文言と `browser` の AC は無い。

## 根拠

- AC1・AC3・AC4: `git grep` と lockfile の検索で旧名は 0 件、`vitest` は 5.1.2 だけ
- AC2・AC5: `typecheck` と 3 つのテストのコマンドが通る。`test:mutation` は、#8 を取り込んだツリーで 4.1.11 と 5.1.2 のどちらも 91.06%（149 個の変異）。property test の時間は `FC_NUM_RUNS` を 3 と既定の 100 で変えると延びる
- AC6: `web` の project で `vi.mock` を使わずに `createTodoFn` を呼ぶと `/_serverFn/` への `fetch` になり、`errorResponseMiddleware` の `server` が消えている。`tanstackStart()` を外すと、`fetch` は起きず `server` が残る
- AC7・AC8: 2 つのコンポーネントの分岐を 1 つずつ壊す 7 通りの変異が、対応するテストを赤にする。#33 のブランチの 3 つのコンポーネントに置き換えても 5 件とも通る

## スコープ外

`TodoItem`・`CreateTodoForm`・`TodoBoard` の変更（#33）、エラーの判定（#8）、サーバー側の変換を使うテスト。
