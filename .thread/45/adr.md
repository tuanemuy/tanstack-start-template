# Issue #45 設計判断

## ADR-001: `noExternal` を `ssr` から `resolve` へ移す

### Context

libSQL の差し替えだけでは、app の成果物は `import` できても `/todo` が 500 になる。`ssr.noExternal` は RSC の環境に効かず、`dist/server/rsc/assets/` のチャンクが `zod` を外から読み込もうとする。Issue が求める「`node_modules` なしで読み込める」を満たさない。

### Decision

`ssr` の `noExternal` と `external` を、すべての環境の既定になる `resolve` へ移す。CI の確認は RSC のチャンクも読み込む。

### Consequences

SSR のバンドルの出力は変わらない。

## ADR-002: esbuild の差し替え先をパッケージ名で書く

### Context

`NodejsFunction` は esbuild をリポジトリのルートで動かし、esbuild は alias の差し替え先をそこから解決する。ルートは `@libsql/client` に依存しない。

### Decision

`@libsql/client/web` をパッケージ名のまま渡す。pnpm が作る `esbuild` の起動スクリプトは `NODE_PATH` に `node_modules/.pnpm/node_modules` を入れるので、esbuild はそこから見つける。絶対パスを組み立てるコードと、ルートへの依存の追加は要らない。

### Consequences

見つからなくなると、`cdk synth` と CI がエラーで止まる。
