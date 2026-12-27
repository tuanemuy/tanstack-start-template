# Issue #8 契約: エラーの判定を module graph の分割に影響されないものにする

## 目的

SSR と RSC の別の module graph で投げられたエラーでも、`isXxx` ガードと `AppServerError` のシリアライズアダプターが正しく判定する。

## 要求の項目と AC

| # | 要求の項目 | 覆う AC |
| --- | --- | --- |
| R1〜R6 | `application/errors.ts` のガードを構造判定にする: `isApplicationError` / `isNotFoundError` / `isConflictError` / `isUnauthorizedError` / `isForbiddenError` / `isSystemError` | AC1, AC3 |
| R7, R8 | `domain/error.ts` のガードを構造判定にする: `isBusinessRuleError` / `isRehydrationError` | AC1 |
| R9 | `appServerErrorAdapter.ts` の `test` を構造判定にする | AC2, AC4 |
| R10 | `name` の文字列ではなく `Symbol.for()` のブランドで同定する | AC8 |
| R14 | ガードを通さない `instanceof ApplicationError`（`adapters/{d1,libsql}/repositories/helpers.ts`・`adapters/do/helpers.ts`）と `instanceof AppServerError`（`errorResponse.ts`・`errorResponseMiddleware.ts`）もガードに置き換える | AC6 |
| R11 | `AGENTS.md` に、`instanceof` を使わない規約と module graph の理由を 1〜2 文で書く | AC5 |
| R12 | エラー系クラスへの `instanceof` を Biome で禁止できるか調査する | AC6 |
| R13 | クラスのファクトリ化と、graph ごとのコンテナ構築は採らない | AC7 |

| AC | 内容 | 観測方法 |
| --- | --- | --- |
| AC1 | 別の graph で作ったエラーに、各ガードが自分の種類のときだけ true を返す。素の `Error` と `null` には全ガードが false を返す | 自動テスト（`packages/core/src/application/__tests__/errors.test.ts`） |
| AC2 | アダプターの `test` が、別の graph の `AppServerError` に true、素の `Error` に false を返す | 自動テスト（`apps/web/app/presentation/__tests__/serverErrorDisplay.test.ts`） |
| AC3 | アダプターが投げた `ConflictError` を、server function から動くユースケースで `isConflictError` が true と判定する。同じ所の `instanceof` は false で、graph をまたいでいる | コマンド出力。`createTodo` に一時的に、同じ Todo の 2 度目の `insert` と、捕まえたエラーの判定のログを足し、確認後に戻す |
| AC4 | 別のタブで削除した Todo を切り替えると「このTodoは既に削除されています」が出る。入力欄の `maxlength` を外して 141 文字以上のタイトルに変えると、`fieldErrors.title` の文言が出る | `browser` |
| AC5 | `AGENTS.md` への追記が 2 文以内で、規約と理由を述べている。`docs/` のエラーの説明がコードと一致している | 差分 |
| AC6 | 調査の結果を `adr.md` と PR に書く。Biome の標準の機能で小さく書けるなら入れ、`pnpm lint` が違反を error にし、既存のコード全体は通る | コマンド出力 |
| AC7 | 差分に、ファクトリ化とコンテナ構築の変更が無い | 差分 |
| AC8 | ガードと `test` は `Symbol.for()` のブランドを使い、`name` を見ない | 差分 |

AC3 と AC4 は、既定の Cloudflare（D1）と、Issue が実測した Node で、開発サーバーと本番ビルドの両方を確かめる。

## 画面の文言

文言は変えない。既にある文言が、想定された条件で出るようになる。

- 「このTodoは既に削除されています」: Todo 一覧の利用者（`TodoItem`）
- `fieldErrors.title` の文言: 同上。Zod の既定の文言で、本番ビルドの D1 では「Invalid input」、ほかでは「Too big: expected string to have <=140 characters」（`main` も同じ）

## 対象の画面幅

プロジェクトに定めが無いため、375px と 1280px。

## スコープ外

- `apps/web/app/start.ts`（変更は要らない）
- 外部のドライバーのエラー（`LibsqlError` など）と、1 ファイル内で投げて捕まえるクラス（`adapters/do/stateStore.ts`）への `instanceof`

## ユーザーの指定

- テンプレートなので作り込みすぎない。Issue に無い機能・抽象化・互換の層を足さず、`AGENTS.md` への追記は 1〜2 文にとどめる

## 観測の結果

`main` の 93dbc9a を取り込んだ版で、D1 と Node の開発サーバーと本番ビルドの 4 環境を確かめた。

- AC3: 4 環境とも `{ name: 'ConflictError', instanceOf: false, guard: true }`
- AC4: 「別のタブで削除」と長すぎるタイトルは 4 環境とも PASS。応答は `$TSR/t/AppServerError` で `kind` と `code` を持つ。「別のタブで削除」は 1280px と 375px、長すぎるタイトルは 375px で撮った
- `pnpm test:e2e` の 6 件が通る（Chromium のパスだけ手元で指定）
- 変異: ブランドの判定 4 つを `instanceof` に戻す、`kind` の比較 5 つを反転する、`hasBrand` の `null` の確認と `in` の判定を消す、`isAppServerError` を常に true にする。どれも AC1 か AC2 のテストが落ちる
