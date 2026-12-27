# Issue #48 設計判断

## ADR-001: ESM であることを `package.json` で伝える

### Context

Issue の方針は入口を `index.mjs` にする案。app の成果物は chunk も ESM の `.js` で出るので、入口だけを直しても chunk が読めない。Lambda は、`"type": "module"` の `package.json` が無い `.js` を CommonJS として読む。すべての拡張子を `.mjs` にそろえる案は、`@vitejs/plugin-rsc` が `__vite_rsc_assets_manifest.js` の名前を固定しているので成り立たない。

### Decision

`build:aws` が `dist/server/package.json` を書く。入口の名前は `index.js` にし、`Handler` を worker と同じ `index.handler` にする。

### Consequences

`vite build --config vite.config.aws.ts` を直接実行すると `package.json` が付かない。deploy のスクリプトはすべて `build:aws` を通る。

## ADR-002: `relay` が自分を名前で参照する

### Context

`relay` の環境変数と権限が、`relay` のリソース自身への参照（`Ref`・`Arn`）を持ち、テンプレートが循環参照になる。CloudFormation は循環参照のあるスタックを作らない。

### Decision

`functionName` に渡す文字列を環境変数にも使い、権限は `LambdaFunction.fromFunctionName` で付ける。

### Consequences

環境変数と権限の値は、deploy の後の実際の名前と ARN に一致する。
