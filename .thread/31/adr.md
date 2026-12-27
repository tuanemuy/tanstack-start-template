# Issue #31 の設計判断

## ADR-001: `eslint-plugin-react-hooks` を足さない

### Context

Biome は `useHookAtTopLevel` と `useExhaustiveDependencies` を持つ。`eslint-plugin-react-hooks` 7.1.1 の `recommended-latest` は、これに React Compiler の検査を加える。

変更前の main に当てると、違反は `CreateTodoForm` の 1 件（`react-hooks/immutability`）だった。Compiler が飛ばすもう 1 つの `TodoBoard` は検出しない。変更後のコードでは 0 件。

### Decision

足さない。hooks のルールは Biome で見る。

- 足すと `eslint`・プラグイン・TypeScript のパーサーの依存と、設定ファイルと、CI の手順が増える。`typescript-eslint` は `typescript <6.1.0` を求め、リポジトリの TypeScript 7 では使えないので、2 つ目の TypeScript も要る。
- 飛ばされたコンポーネントは、メモ化されないだけで動作は変わらない。

### Consequences

Compiler に飛ばされる書き方は CI で見つからない。`docs/frontend_implementation_example.md` に書き方と、React DevTools での見分け方を置く。

## ADR-002: Babel は 7 を使う

### Context

`@rolldown/plugin-babel` は Babel 7 と 8 の両方を受け入れる。`babel-plugin-react-compiler` 1.0.0 を Babel 8.1.9 で動かすと、props に既定値を持つ `Skeleton` が飛ばされる（`Expected object property value to be an LVal, got: AssignmentPattern`）。7.29 では飛ばされない。

### Decision

`@babel/core` は `^7.29.7` にする。`@rolldown/plugin-babel` は、`@vitejs/plugin-react` 6.1 の peer の範囲（`^0.1.7 || ^0.2.0`）に合わせて `^0.2.4` にする。

### Consequences

`@babel/core` を 8 に上げるのは、Compiler のプラグインが対応してからになる。

## ADR-003: テストの設定には Compiler を入れない

### Context

`apps/web/vitest.config.ts` は `tanstackStart()` と `viteReact()` を使う。Issue が対象にするのは 5 つの `vite.config.*.ts`。

### Decision

入れない。コンポーネントのテストが見るのはエラーの文言の分岐で、Compiler はそれを変えない。Compiler を通したコードは、build を動かす E2E が確かめる。入れると、そろえて保守する設定が 6 つになる。

## ADR-004: `CreateTodoForm` の action に、画面に出ている失敗を渡す

### Context

`create` は、画面に出ている失敗（`failure`）を外側から読み、`failedIds` の ref にも書く。この組み合わせを Compiler は `Cannot access variable before it is declared` として飛ばす。`TodoItem` は同じように `error` を読むが、ref に書かないので最適化される。

### Decision

`failure` を `dispatch` の引数で渡す。`TodoItem` は変えない。

代わりに `create` を関数宣言にして `useActionState` の下へ移しても最適化されるが、宣言の順序に頼る形になり、並べ替えると黙って外れる。
