# Issue #22 契約: D1 をおすすめの標準にする

## 目的

派生プロジェクトが D1 を標準として始められるようにする。outbox と consumer の不具合を直し、D1 版を 1 つの Worker にまとめて `pnpm dev` / `build` / `start` の既定にし、ランタイムの選び方と限界を文書にする。

## 要求の項目と AC

| # | 要求の項目 | 覆う AC |
| --- | --- | --- |
| R1 | relay の `finalize` が D1 のバインド変数の上限 100 を超えない（送信済みの行が処理済みになる） | AC1 |
| R2 | 1 つの UoW で 15 イベント以上を `save` できる | AC2 |
| R3 | 分割か `json_each(?)` を使い、上限を超える件数のテストを追加する | AC1, AC2 |
| R4 | consumer は成功後に記録する: Cloudflare（D1） | AC3, AC4 |
| R5 | 同上: Durable Objects | AC3, AC4 |
| R6 | 同上: Node | AC3, AC4 |
| R7 | 同上: AWS | AC3, AC4 |
| R8 | 同上: GCP | AC3, AC4 |
| R9 | `docs/backend_implementation_example.md` の説明を直す | AC5 |
| R10 | D1 版の relay / consumer / pruner / dlq を 1 つの Worker にまとめる | AC6, AC7 |
| R11 | Queues は残す | AC6 |
| R12 | 応答後の relay は `ctx.waitUntil` で動かす | AC8 |
| R13 | 取りこぼしは Cron で拾う | AC9 |
| R14 | `waitUntil` は 30 秒で打ち切られるため、バッチの回数を絞る | AC8 |
| R15 | `pnpm dev` の既定を Cloudflare（D1）にする | AC10 |
| R16 | `pnpm build` の既定を Cloudflare（D1）にする | AC10 |
| R17 | `pnpm start` の既定を Cloudflare（D1）にする | AC10 |
| R18 | `docs/storage_design.md` を 1 ページ程度で追加する | AC11 |
| R19 | 選び方: 通常は D1。アプリごとに 1 つで、分割しない | AC11 |
| R20 | 選び方: ステージングをレンタルサーバーに置くなら Node も残す。検証用で D1 の動作は保証せず、本番前に D1 でも確認する | AC11 |
| R21 | 選び方: DO は必要な理由があるときに選ぶ | AC11 |
| R22 | 限界: 「読んで判断して書く」は 1 トランザクションにならない。守れるのは書き込む集約の OCC と一意制約で、他の条件は条件つき書き込みを個別に設計する | AC11 |
| R23 | 限界: バインド変数は 100 | AC11 |
| R24 | 限界: database は 10GB まで（公式の値は Workers Paid が 10 GB、Free が 500 MB。両方を書く） | AC11 |
| R25 | 限界: 大きいファイルや本文は R2 に置く | AC11 |
| R26 | PostgreSQL への移行は adapter と schema の書き直しに加えて並行制御の見直しが要る。アダプターは用意しない | AC11 |
| R27 | DO の文書: 分割にはイベントの routing、一意性、横断する読み取り、DB をまたぐ整合の設計が別に要ることを書く（`DomainEvent` に scope がなく consumer が `DEFAULT_TODO_SCOPE` 固定という現状を含む） | AC12 |
| R28 | AWS、GCP、DO を含むランタイムは例として残し、削除しない | AC13 |
| R29 | 条件つきコミットの port と適合テスト、PostgreSQL アダプター、R2 の port は追加しない | AC13 |

### AC

| AC | 内容 | 観測方法 |
| --- | --- | --- |
| AC1 | D1 の `finalize` は、成功 id が上限 100 を超えても（relay のバッチ 100 件、および 101 件以上）すべて `processed_at` を立てる | 自動テスト（Miniflare D1。修正前に赤になる） |
| AC2 | D1 の UoW は、15 件以上（上限を大きく超える件数を含む）のイベントを、集約の書き込みと原子的に保存する | 自動テスト（同上） |
| AC3 | 5 ランタイムの consumer は、処理・処理済みの確認・記録のどれが失敗した配送も ack せず、配送側が再配送できる形（retry / `batchItemFailures` / 500 / relay の失敗）で返す。処理が失敗した event は処理済みにならず、再配送で処理がもう一度走る | 自動テスト |
| AC4 | 5 ランタイムの consumer は、処理が成功した event を処理済みに記録し、その後の再配送では処理を走らせずに成功（ack）を返す | 自動テスト |
| AC5 | `docs/backend_implementation_example.md` が「処理済みか確かめる → 処理 → 成功後に記録」の順序と、重複して走り得る（処理は冪等であること）を述べ、実装と一致する | 差分の読み |
| AC6 | D1 版は 1 つの Worker（`apps/web/app/server.cloudflare.ts`）が HTTP、events queue、DLQ、Cron を受ける。DLQ の配送は consumer の処理を走らせず、ログを出して ack する。再試行を使い切った配送は DLQ に移る。queue 名に stage の接尾辞が付いても振り分けが成り立つ。兄弟 Worker のエントリ・wrangler の `[env.*]`・Service Binding・role ごとの deploy script は無い。local / staging / production の wrangler 設定がそろい、`deploy:{staging,production}:dry` がその stage の設定で build したものを出す | 自動テスト（振り分け、設定とコードの対応）、コマンド出力（ダミー値で展開した tpl で dry-run） |
| AC7 | ローカルで実際に Worker を起動すると、todo の作成 → outbox → events queue → consumer のログまでが 1 プロセスで流れる。Cron の手動起動で relay と prune が走る | コマンド出力 |
| AC8 | イベントを集めた UoW の確定後、relay が応答を待たせずに `ctx.waitUntil` で走る。イベントの無い UoW と確定に失敗した UoW では走らない。この経路のバッチ回数は 1 回に絞る。relay の失敗はログに残り、応答に影響しない | 自動テスト、コマンド出力 |
| AC9 | リクエストの relay が取りこぼした outbox の行を、Cron が送る。処理済みで保持期間（既定 7 日）を過ぎた行の prune も Cron が行い、保持期間内の処理済み行・未送信の行・隔離行は残る。relay と prune は別の Cron で、片方の失敗がもう片方を止めない | 自動テスト、コマンド出力 |
| AC10 | リポジトリのルートと `apps/web` の `pnpm dev` / `build` / `start` が D1 版を動かす。`db:generate` / `db:migrate` の既定も D1 で、README の手順どおりに起動して todo の追加・切り替え・削除ができ、再読み込み後も残る。Node は `:node` 付きで動く。README / docs / AGENTS.md の既定の記述が一致する | browser、コマンド出力 |
| AC11 | `docs/storage_design.md`（1 ページ程度）が R19–R26 をすべて述べ、記述がコードと Cloudflare の公式の上限に合っている | 差分の読み |
| AC12 | `docs/runtime_cloudflare_do.md` が、scope の導出だけでは分割できず R27 の 4 つの設計が要ることを述べる。コードのコメントが逆を述べない | 差分の読み |
| AC13 | 5 ランタイムのエントリが残り、`pnpm build:{cf,node,aws,gcp}` と `build:do` が通る。「やらないこと」のものが差分に無い | コマンド出力、差分の読み |

## 決めたこと（実装の方針）

- Worker の構成は `tuanemuy/lane` にそろえる: HTTP・queue・Cron を 1 Worker。jobs queue や consumer の registry は持ち込まない。
- 設計判断の経緯は `adr.md`。
- 文書は既存の `docs/` にそろえて英語。
- エッジケースの考慮とフォールバックを増やし続けない（Issue の備考）。
- `deploy:{staging,production}` は基準コミットでも stage の設定で build しておらず、AC6 の dry-run と deploy の手順の文書が成り立つように直す。
- ローカルの `dev` / `start` は同じ URL（http://localhost:3000、`APP_URL` も同じ）にする。

## 画面の文言

変更が足す・変える画面の文言は無い。UI のコードは変えない。

## 対象の画面幅

UI は変えないため、ブラウザ観測は「既定のランタイムでアプリが動くこと」の確認で、1280px。

## スコープ

- 含む: 上の AC と、それで事実でなくなる記述（README、docs、AGENTS.md、コメント、設定のコメント）の更新
- 含まない: ランタイムの削除、条件つきコミットの port と適合テスト、PostgreSQL アダプター、R2 の port、本番 D1 での確認

## ユーザーの答え

- AGENTS.md: 事実でなくなる記述（既定ランタイム、Cloudflare のエントリ一覧など）だけを直す。原則や規約の文は触らない。
