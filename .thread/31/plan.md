# Issue #31 契約: React Compiler と React 19.3 の書き方

## 目的

フロントを React Compiler と React 19.3 を前提にした書き方にそろえ、そのルールを lint と文書に置く。

## 要求の項目と AC

| # | 要求の項目 | AC |
| --- | --- | --- |
| R1 | React Compiler を有効にする。安定版の Babel 版（`reactCompilerPreset`）を使う | AC1 |
| R2 | 5 つの `vite.config.*.ts`（`aws`・`cloudflare`・`do`・`gcp`・`node`）に同じ設定を入れる | AC1 |
| R3 | `TodoItem` の `onToggle` の三項演算子を `try` の外に出し、最適化されるようにする | AC2 |
| R4 | Compiler を有効にしても、optimistic の表示と `Deferred` の E2E が通る | AC3 |
| R5 | `components/ui/**` を Biome の linter の対象に戻し、`Deferred` で hooks のルールが動く | AC4 |
| R6 | `eslint-plugin-react-hooks` を CI に足すかを決める | AC5 |
| R7 | 文書: 新しいコードで `useMemo`・`useCallback`・`memo` を手で書かない。例外は、Effect の依存に渡す値など、メモ化を自分で決める必要がある所 | AC6 |
| R8 | 文書: ブラウザでしか動かない部品は `use(browser())` と `<Suspense>` でサーバーの描画から外す。`useEffect` の mounted フラグと `typeof window` は使わない | AC6 |
| R9 | 文書: Server Component から `"use client"` の module の Context を直接描画する。渡すだけの Provider を作らない | AC6 |
| R10 | 文書: 進む・戻るでアニメーションを変えるときは `addTransitionType` を使う。`useOptimistic` の更新では `<ViewTransition>` が動かない | AC6 |
| R11 | 文書: `TodoItem` の例が削除の server function を呼ばない | AC7 |

| AC | 内容 | 観測方法 |
| --- | --- | --- |
| AC1 | 5 つの設定の差分が同じで、どの build もブラウザ向けの出力に Compiler のコードが入る。`pnpm dev` でも `/todo` が動く | コマンド出力、`browser` |
| AC2 | build の中で Compiler が処理するコンポーネントと hook に、飛ばされるものが無い | コマンド出力（Compiler の logger） |
| AC3 | 既存の E2E 12 件が、Compiler の入った build で通る | 自動テスト |
| AC4 | `Deferred` の依存配列から `promise` を消すと `pnpm lint` が落ちる。今のコードでは通る | コマンド出力 |
| AC5 | 決めたことと、今のコードで測り直した根拠が `adr.md` にある。足すなら CI で動く | 差分の読み |
| AC6 | `docs/frontend_implementation_example.md` に R7〜R10 のルールがあり、書いた API が入っている版で書いたとおりに動く。`addTransitionType` は画面内の更新・リンク・ブラウザの戻ると進むで観測し、効かない場面を書く。文書の既存の例と Vite の説明が実装と一致し、例が Compiler に飛ばされない | `browser`（リポジトリに入れない試作のルート） |
| AC7 | 文書の `TodoItem` の例に削除の呼び出しが無く、削除は `TodoBoard` の例にある | 差分の読み |

## 今の main で確かめた前提

- R3 は #33 で済み。`TodoItem` の `try` の中に三項演算子は無く、最適化される。代わりに `CreateTodoForm` と `TodoBoard` が最適化されないので、R3 の目的に沿ってこの 2 つを直す。
- R11 は #33 で済み。
- 既存の `useCallback` は `presentation/reconcile.ts` の 1 か所。R7 の例外に当たらないので消す。

## 画面

文言・レイアウト・操作は変えない。E2E のほか、1280px と 375px で `/todo` を操作して確かめる。

## スコープ外

`AGENTS.md` の書き換え。Compiler の Rust 版。テストの設定（`apps/web/vitest.config.ts`）への Compiler の追加（理由は `adr.md`）。

## ユーザーの答え

なし。「テンプレートなので作り込みすぎないように」という指定がある。

## 根拠

- Compiler の対象（`build:node` に logger を足して測定）: 変更前は `CreateTodoForm`（`Cannot access variable before it is declared`）と `TodoBoard`（`Expected all references to a variable to be consistently local or context references`）が飛ばされる。変更後は、処理された 17 件すべてが `CompileSuccess`。
- build: `aws`・`cf`・`do`・`gcp`・`node` のすべてで、`dist/client` に `react.memo_cache_sentinel` が入る。
- dev: Cloudflare 版の `/todo` で追加・切り替え・Fast Refresh が動き、コンソールにエラーが無い。
- E2E: 12 件が通る。`CreateTodoForm` の `shownFailure` を `null` にする、常に前の失敗を消す、常に残す変異は、それぞれ 1 件以上を赤くする。
- lint: `Deferred` の `[promise]` を `[]` にすると `useExhaustiveDependencies` がエラーを出す。変更前の設定では、ファイルごと対象外になる。
- 文書の API（試作のルート。React 19.3.1、TanStack Router 1.172.1、`node` と `cf` の build）:
  - `use(browser())`: サーバーの HTML は fallback で、ブラウザで中身に替わる。`<Suspense>` を近くに置かないと、外側の境界の中身がまとめて HTML から消える。
  - Context: Server Component で描画した値が、サーバーの HTML とブラウザの両方で読める。
  - `addTransitionType`: 画面内の更新では type とクラスが付く。`<Link>`・`navigate`・ブラウザの戻ると進むでは `<ViewTransition>` 自体が動かない。`createRouter` の `defaultViewTransition` の `types` は、そのすべてで効く。
  - `useOptimistic`: optimistic の更新では view transition が始まらない。
- `browser`: build した Cloudflare 版の `/todo` を、mutation に 0.8 秒の遅延を入れて 1280px と 375px で操作した。続けた追加・切り替え・名前変更・失敗した追加の再送・削除・再読み込みの結果は、どれも変更前の期待（`.thread/33/plan.md` の AC1〜AC4）と一致する。
