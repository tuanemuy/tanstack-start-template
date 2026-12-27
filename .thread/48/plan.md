# Issue #48 契約: AWS 版の app の Lambda を起動できるようにする

## 目的

app の Lambda の成果物と `Handler` を、Lambda の読み込み方に合わせ、CI で守る。

## 要求の項目と AC

| # | 要求の項目 | AC |
| --- | --- | --- |
| R1 | 入口のファイル名と `handler` を、Lambda が解決できる組にする | AC1 |
| R2 | 入口と、入口から動的に読む chunk（`assets/`・`rsc/`）を、Lambda が ESM として読める | AC1, AC2 |
| R3 | CI の AWS の読み込みの確認を、Lambda の読み込み方（`Handler` の解釈・無効にされた Node の機能）に合わせる。`Handler` は CDK のテンプレートから読む | AC3 |
| R4 | `docs/runtime_aws.md` と、`server.aws.js` の名前に触れるコメントを合わせる | AC4 |
| R5 | 起動を妨げるほかの原因を `appStack.ts` の環境変数・権限まで読み、小さなものは直す | AC5 |

| AC | 内容 | 観測方法 |
| --- | --- | --- |
| AC1 | `aws-lambda-ric` 3.2.1 と 4.0.2 の読み込みの処理が、テンプレートの `Handler` で app の成果物を読める。`detect-module` と `require-module` は無効にする。同じ条件で、成果物のすべての `.js` を読める | コマンド出力 |
| AC2 | 同じ条件で、読み込んだ `handler` に API Gateway の event を渡すと、`/todo?page=1&limit=20` が 200 で一覧を返す。TODO の追加・切り替え・削除もできる | コマンド出力・`browser` |
| AC3 | CI の確認が直した設定で通る。`main` の設定・`Handler`・入口の名前・`package.json`・worker の形式・`relay` の循環参照の修正（環境変数と権限）のどれを外しても失敗する | コマンド出力（CI） |
| AC4 | `docs/runtime_aws.md` が、入口の名前と形式・CI の確認を述べる。出力の名前としての `server.aws.js` がリポジトリに残らない（`.thread/` を除く） | 差分・コマンド出力 |
| AC5 | 5 つの Lambda が、起動時に読む環境変数とシークレットの読み取り権限を持つ。`relay` は自分を呼び出す権限と自分の名前の環境変数を持つ。`main` のテンプレートにある循環参照が無い | コマンド出力（テンプレート・`cfn-lint`） |

R5 で見つかった原因は `relay` の循環参照だけで、この PR で直す。

画面と文言の変更は無い。

## スコープ外

- 実際の Lambda への deploy は、使える環境が無いので確かめない
- リモートの libSQL の `UNIQUE_VIOLATION`（#49）
