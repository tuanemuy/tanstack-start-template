# Issue #30 の契約

目的: 遅延ハイドレーション（`<Hydrate>`）と `ssr.streaming` を実測し、テンプレートに入れるかを決めて文書に残す。

ユーザーの指定: 「テンプレートなので作り込みすぎない」。どちらも実験的なので、保守する物が少ない文書だけを基本にする。文書には規則・採否・理由だけを短く書き、測定値はこの記録に置く。測定の結果で入れると決めたら、この契約を先に直す。

## 要求の項目と AC

| # | 要求の項目 | AC | 観測方法 |
| --- | --- | --- | --- |
| 1 | 遅延ハイドレーションの手本にする画面を決める（重い部品の例を足すか、文書だけにする） | 採否と理由が `docs/frontend_implementation_example.md` にあり、理由が 2〜4 の観測と食い違わない | コマンド出力（文書と「根拠」の照合） |
| 2 | `renderServerComponent` で流し込む内容の中で使えるかを確かめる | server component に直接置いた場合と、`"use client"` の部品の中に置いた場合のそれぞれで、条件を満たすまで hydration されず、重い部品の JavaScript も読み込まれず、満たすと操作できるかどうかを build した成果物で観測し、使える置き方を文書に書く | `browser` |
| 3 | `Deferred` で流し込む内容の中で使えるかを確かめる | 2 と同じ観測を、`Deferred` で流す内容で行う。内容が hydration の前に届く場合と後に届く場合の両方を見る | `browser` |
| 4 | 導入の前後で、最初に読み込む JavaScript の量を比べる | 同じ重い部品を置いた画面で、通常の route・`renderServerComponent`・`Deferred` の置き方ごとに、`<Hydrate>` の有無それぞれの、スクロール前に読み込む JavaScript の量を測り、差を「根拠」に書く | `browser` |
| 5 | クライアントでの遷移の後に現れる部分は普通に描画される | 遷移して開いた画面で、条件を満たす前の表示と操作を観測し、項目の記述と違えば文書に書く | `browser` |
| 6 | `ssr.streaming` の既定の動作で足りない場面があるかを調べる | ブラウザ、検出される bot、検出されない User-Agent で、枠と内容が届く時刻・ステータス・HTML の中身を測る。応答を溜めて返す AWS と、JavaScript を実行しないクライアントでの見え方も見る。既定で足りない場面の有無と、その根拠を書く | コマンド出力、`browser` |
| 7 | 足りない場面がなければ、入れずに文書で触れるだけにする | 採否と理由が `docs/frontend_implementation_example.md` にある。リクエスト単位の指定の書き方を示すなら、`server.*.ts` の `fetch` に渡して効くことを確かめてある | コマンド出力 |
| 8 | 試作をリポジトリに残さない | `git diff origin/main` の変更が `docs/` と `.thread/30/` だけ | コマンド出力 |

## 対象外

- `/todo` の一覧とフォームへの適用。すぐに操作する部分なので、Issue が対象から外している
- 5 つのランタイムすべてでの測定。Node の成果物で測り、応答の返し方が違う AWS（`server.aws.ts` は応答を溜めて返す）だけ `ssr.streaming` を別に見る

## 画面

画面に出る変更は無い。測定に使う試作の画面は 1280×800 で開く。

## 根拠

試作は、リポジトリの外に置いた `origin/main`（93dbc9a）の複製に画面を足し、`build:node` の成果物を起動して測った。重い部品は `highlight.js`（948 kB）を読み込むカウンター付きの部品で、3000px 下に置いた。User-Agent は、bot と判定される HeadlessChrome を避けて通常の Chrome にした。

### 遅延ハイドレーション

`visible({ rootMargin: "0px" })` で、スクロール前と後を観測した。JavaScript の量は、スクロール前に読み込んだ分の圧縮前 / gzip。

| 置き方 | `<Hydrate>` なし | `<Hydrate>` あり | スクロール前 | スクロール後 |
| --- | --- | --- | --- | --- |
| 通常の route | 1,401 kB / 460 kB | 454 kB / 146 kB | HTML はあり、hydration なし | 操作できる |
| `renderServerComponent` を待つ route、`"use client"` の部品の中 | 1,401 kB / 460 kB | 455 kB / 146 kB | 同上 | 操作できる |
| `Deferred` で流す内容、`"use client"` の部品の中 | 1,401 kB / 460 kB | 455 kB / 146 kB（届くまで 0 秒と 2 秒で同じ） | 同上 | 操作できる |
| `Deferred` を `<Hydrate>` で囲む | 1,401 kB / 460 kB | 1,403 kB / 461 kB | 同上 | 操作できる |
| server component に直接 | - | - | `Unexpectedly client reference export 'visible' is called on server` で失敗し、内容が出ない | - |

- 同じ server component が重い部品も import していると（描画しなくても）、`"use client"` の部品の中に置いても 1,403 kB / 461 kB を最初に読み込む。重い部品がほかの server component からも import され、サーバー側で別の chunk に分かれた build では 455 kB / 146 kB のまま
- `/todo` は 461 kB / 149 kB。一覧の画面に固有の chunk（`TodoList-*.js`）は 7 kB で、分けて減る量が小さい
- `visible()` の既定の `rootMargin`（600px）では、画面の 424px 下の部品は最初の表示で hydration され、824px 下の部品はされない
- 遷移して開いた画面では、一致しない `media()` はすぐに描画されて操作できる。`visible()` は条件を満たすまで `fallback`（なければ空）のままで、項目 5 の記述と違う

### `ssr.streaming`

内容が 1.5 秒後に届く画面で測った。

| 要求 | 最初の byte | 内容 | HTML |
| --- | --- | --- | --- |
| Chrome、空の User-Agent（検出されない） | 4 ms | 1.5 秒 | スケルトンと、`hidden` の内容 |
| Googlebot、Slackbot | 1.5 秒 | 1.5 秒 | 内容だけ |
| Chrome で `render: false` を `fetch` に渡す | 1.5 秒 | 1.5 秒 | 内容だけ |

- ステータスは選択で変わらない。server component の描画中の `notFound()` と例外は、既定・bot・`render: false` のどれでも 200
- JavaScript を切った Chrome は、既定ではスケルトンのまま、`render: false` では内容が見える
- 応答を溜める中継を挟むと、既定ではスケルトンが 30〜45 ms 見えてから内容に変わり、`render: false` では最初から内容が見える。`build:aws` の成果物の `handler` を手元で呼ぶと、既定の応答にはスケルトンが入り、`render: false` を渡すと入らない

### 採否

どちらも入れない。遅延ハイドレーションは、今の画面に重い部品が無く、減らせる量が小さい。`ssr.streaming` の既定で足りないのは、JavaScript を実行しない検出されないクライアントと、AWS でのスケルトンの一瞬の表示だけで、テンプレートの画面は JavaScript を前提にしており、内容が見える時刻もほぼ変わらない。
