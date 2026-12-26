# Issue #32 契約: ユースケース層の property test とミューテーションテスト

## 目的

ユースケース層の振る舞いを property test で守り、テストがバグを捕まえるかをミューテーションテストで測る。

## 要求の項目と AC

| # | 要求の項目 | 覆う AC |
| --- | --- | --- |
| R1 | `todo.property.integration.test.ts` を足し、作成・名前変更・状態の変更・削除のランダムな列をモデル（`Map`）と比べる | AC1 |
| R2 | `todos` の行（タイトル・状態・`version`）がモデルと一致する | AC1 |
| R3 | `outbox_events` の種類と件数が、実際に変わった操作の分だけある | AC1 |
| R4 | 削除した Todo への操作が `NotFoundError` になる | AC1 |
| R5 | 試行ごとに行を消す | AC1 |
| R6 | 試行回数を環境変数で変えられる。PR では少なく、定期実行では多く | AC2 |
| R7 | `docs/test.md` に書き方のルールを足す: 仕様から書く | AC3 |
| R8 | 同上: 具体例で固め、property にまとめ、読ませたい例だけ残す | AC3 |
| R9 | 同上: 縮小された入力を具体例のテストとして固定する | AC3 |
| R10 | `AGENTS.md` から `docs/test.md` を参照する | AC3 |
| R11 | Stryker の 2 パッケージを入れ、`pnpm test:mutation` を足す | AC4 |
| R12 | 対象は `packages/core/src/domain` だけで、unit テストを使う | AC4 |
| R13 | 文字列の変更は対象から外す | AC4 |
| R14 | 夜間の定期実行と手動で動かし、PR では動かさない | AC5 |
| R15 | `EventId.create` が空の id を拒否することのテスト | AC6 |
| R16 | `version` の 0 を受け付けることのテスト | AC6 |
| R17 | `completed` の Todo を復元できることのテスト | AC6 |
| R18 | スコアで CI を落とすかを決める | AC7 |

| AC | 内容 | 観測方法 |
| --- | --- | --- |
| AC1 | property test が通る。`renameTodo` から `collectEvents(eventDrafts)` を消すと、縮小された反例を出して落ちる。行の更新・イベント・`NotFoundError`・試行ごとの削除を壊した変異でも落ちる。イベントは、消す変異と余分に出す変異の両方で確かめる。削除した id での名前変更・状態の変更・削除は `NotFoundError` になり、作成は `version` 0 の新しい Todo になる | 自動テスト、変異 |
| AC2 | 環境変数 `FC_NUM_RUNS` で試行回数が変わる。未指定は少ない既定値で、夜間のワークフローは多い値を渡し、その値で完走する | コマンド出力 |
| AC3 | `docs/test.md` に 3 つのルールがあり、`AGENTS.md` が `docs/test.md` を参照する。`docs/test.md` の既存の記述は変えず、追記だけにする | 差分の読み |
| AC4 | `pnpm test:mutation` が `packages/core/src/domain` だけを対象に unit テストで動き、文字列の mutant を作らず、スコアと生き残りを出す。作業ディレクトリは git に入らない | コマンド出力 |
| AC5 | ワークフローの起動条件が `schedule` と `workflow_dispatch` だけ | 差分の読み（`schedule` は main へのマージ後にしか動かない） |
| AC6 | 3 つのテストが通り、`EventId.create`・`raw <= 0`・`raw !== "completed"`・`completed` 側のオブジェクトの mutant が生き残らない。`reconstruct` の三項演算子の条件の mutant は、両側が同じ値を返して動きが変わらないので残る | 自動テスト、AC4 の出力 |
| AC7 | スコアの下限を置かず、理由を PR に書く | 差分の読み |

UI の変更と画面の文言は無い。

## 決めたこと

- スコアで CI を落とさない。下限の値は、コードを変えるたびに見直す物になる。生き残った mutant の一覧は夜間の実行のログで読む
- Vitest は main の 4 系のまま。Vitest 5 への更新は #29 が行う

## スコープ外

- E2E（#27）、フロントのテスト環境（#29）
- ドメイン以外へのミューテーションテスト、残りの mutant を消すためのテスト

## 根拠

- AC1: ユースケースの行の保存・イベント・再送と衝突の判定・`NotFoundError`、`Version.next`、試行ごとの削除を 1 つずつ壊した 12 種類の変異が、既定の 100 回で各 5 回とも赤。`collectEvents(eventDrafts)` を消すと `create` → `rename` の 2 操作まで縮む
- AC2: テスト本体の時間は 100 回で 1.4 秒、1000 回で 13.5 秒
- AC4・AC6: スコアは、穴を埋める前が 85.95%、後が 92.56%（Vitest 4.1.11、文字列の変更を除く）
- 失敗したテストや中断で `.stryker-tmp` が残っても、続く `pnpm test:unit` は元の 17 ファイル 100 件だけを動かす

既定の試行回数は 100。20 回では、行の保存を消す変異や、同じ状態への変更でイベントを出す変異を見逃す回があった。いちばん見つけにくい「completed への変更を 2 回続けるとイベントが余分に出る」変異に届く割合は、生成だけを 400 回ずつ試すと、100 回の試行で `size` 無しが 68%、`size: "max"` が 85%。残りは夜間の 1000 回が拾う。
