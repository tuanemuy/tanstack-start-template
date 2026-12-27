# Issue #45 契約: AWS 版の成果物を libSQL のネイティブモジュールなしで読み込めるようにする

## 目的

AWS の app と worker の成果物を、`node_modules` なしで読み込めるようにし、CI で守る。

## 要求の項目と AC

| # | 要求の項目 | AC |
| --- | --- | --- |
| R1 | `vite.config.aws.ts` で `@libsql/client` を `@libsql/client/web` に差し替える | AC1 |
| R2 | `appStack.ts` の worker（`relay`・`consumer`・`pruner`・`dlq`）の bundling でも差し替える | AC1 |
| R3 | worker の出力を CJS にする | AC1 |
| R4 | CI で、app と worker の成果物がリポジトリの `node_modules` なしで読み込めることを確かめる | AC2 |
| R5 | `docs/runtime_aws.md` のビルドの説明を合わせる | AC3 |
| R6 | `libsql://` の URL でクエリと batch が動く | AC4 |
| R7 | `LibsqlError`・`LibsqlBatchError` の判定が、差し替えた後も同じように働く | AC5 |
| R8 | ほかのランタイム（cf・do・node・gcp）の build が変わらない | AC6 |

| AC | 内容 | 観測方法 |
| --- | --- | --- |
| AC1 | `pnpm build:aws` と `cdk synth` が作る app（RSC のチャンクを含む）と 4 つの worker の成果物が、`@aws-sdk/*` だけを置いたリポジトリの外のフォルダで読み込める。worker は `index.js`（CJS）で、テンプレートの `Handler` は `index.handler` | コマンド出力 |
| AC2 | CI の AWS の build ジョブが、本物の設定が作る成果物で AC1 の読み込みを確かめる。app の差し替え・RSC の `noExternal`・worker の差し替え・CJS のどれを外しても失敗する | コマンド出力（CI） |
| AC3 | `docs/runtime_aws.md` が、差し替え・worker の形式・CI の確認を述べる | 差分 |
| AC4 | libSQL サーバー（`sqld`）に `libsql://` でつなぎ、app の成果物で TODO の一覧の表示と追加ができ、worker の成果物で outbox の処理が書き込まれる | コマンド出力 |
| AC5 | 同じサーバーで、一意制約の違反と OCC の違反が `ConflictError`、制約以外の失敗が `SystemError`（`DATABASE_ERROR`）になる。コードと元のエラーも差し替えの有無で同じ | コマンド出力 |
| AC6 | 差し替えは AWS の設定だけにあり、ほかのランタイムの build の出力が変更の前後で一致する | コマンド出力 |

画面と文言の変更は無い。

## スコープ外

- `scripts/migrate.aws.ts` は手元の `tsx` で動くので差し替えない
- app の Lambda の `Handler`（`server.aws.handler`）と ESM の形式は、Lambda のローダーでは読み込めない。libSQL とは別の原因なので起票する
- リモートの libSQL で一意制約の違反のコードが `CONSTRAINT_VIOLATION` になるのは、差し替えの前から同じなので起票する
- 実際の Lambda への deploy は、使える環境が無いので確かめない
