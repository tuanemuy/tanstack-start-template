# Issue #25 契約: Durable Objects 版の deploy 手順を通す

## 目的

`docs/runtime_cloudflare_do.md` の手順で、app + DO・consumer・dlq の 3 つの Worker を stage ごとに出せるようにする。

## 要求の項目と AC

| # | 要求の項目 | 覆う AC |
| --- | --- | --- |
| R1 | app + DO の deploy が bundle に失敗しない | AC1 |
| R2 | stage の設定で `vite build --config vite.config.do.ts` し、出力された設定で deploy する | AC1 |
| R3 | `vite.config.do.ts` に stage の設定を指定できる | AC1, AC2 |
| R4 | consumer の出し方を手順にする | AC3 |
| R5 | dlq の出し方を手順にする | AC3 |

| AC | 内容 | 観測方法 |
| --- | --- | --- |
| AC1 | 手順どおり stage の設定で build して `wrangler deploy --dry-run` すると成功し、Worker と queue の名前が stage のものになる | コマンド出力 |
| AC2 | `WRANGLER_CONFIG` を指定しない `build:do` は `wrangler.do.toml` を使う | コマンド出力 |
| AC3 | 手順の consumer と dlq の `wrangler deploy --dry-run` が成功し、`script_name` が stage の app Worker を指す。dry-run なしの deploy は、app だけが export する `TodoStateObject` の作成を求めない | コマンド出力（dry-run なしは手元の偽の API が受けた内容） |
| AC4 | Issue には無いが、同じ原因（`--config` でソースを直接 bundle する）で起動しない `start:do` が、`build:do` の出力を配信する | コマンド出力（HTTP） |

## スコープ

- 実際の Cloudflare への deploy は確かめない。この環境からは実行できない。queue を先に作ることと app を先に出すことは、手順に書くだけにする。
- `deploy:do:*` のスクリプト、stage 用の `.tpl`、Pulumi の対応は足さない。

## 根拠

stage の設定は、`wrangler.do.toml` の `tanstack-start-template-do` をすべて `tanstack-start-template-do-staging` に置き換えて作った。

| AC | 変更前 | 変更後 |
| --- | --- | --- |
| AC1 | `Could not resolve "tanstack-start-manifest:v"` など 3 件で失敗 | 成功。`dist/server/wrangler.json` の `name` は `…-do-staging`、`EVENTS_QUEUE` は `…-do-staging-events` |
| AC2 | `name` は `tanstack-start-template-do` | 同じ |
| AC3 | dry-run は成功。dry-run なしでは、どちらも `new_sqlite_classes: ["TodoStateObject"]` を送る | dry-run は成功し、`TODO_STATE` は `defined in …-do-staging`。dry-run なしでは migration を送らない（app は送る） |
| AC4 | AC1 と同じ 3 件で起動しない | `/todo` が 200 で画面の HTML を返す |

`dist/` が無いと consumer の dry-run は `assets.directory` が無いエラーで止まる。手順は app の build を先に置く。

自動テストは足していない。変えたのは build と deploy の設定、コマンドだけで、上のコマンドが直接確かめる。
