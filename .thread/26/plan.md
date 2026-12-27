# Issue #26 契約: D1 の invocation あたりのクエリ上限

## 目的

派生先が、consumer の処理に D1 のクエリを足すときに、`max_batch_size` を上限に合わせて決められるようにする。

## 前提の確認

- 上限: Issue の値（Free 50、Paid 1000）は古い。公式は 2026-12-23 に Free 1,000、Paid は既定で 10,000 へ訂正した。`db.batch()` を 1 クエリと数える点は Issue のとおり（[cloudflare-docs の 2dba0ba1](https://github.com/cloudflare/cloudflare-docs/commit/2dba0ba1) と、同じリポジトリの `production` にある `src/content/docs/d1/platform/limits.mdx` を 2026-12-26 に確認）
- クエリ数: 25 件のバッチを `handleQueue` に渡し、ローカルの D1（Miniflare）への呼び出しを数えると 50 回（1 件につき 2 回）。Free の 1,000 には収まる

## 判断

Issue の 2 つの対応案のうち、文書に上限を足すほうを採る。満杯のバッチは上限の 5% なので、`max_batch_size` は変えない。

## 要求の項目と AC

| 要求の項目 | AC | 観測方法 |
| --- | --- | --- |
| `docs/storage_design.md` の上限の表にこの上限を足す | AC1: 表に invocation あたりのクエリ数の行があり、値と `db.batch()` の数え方が公式と一致する | 公式のソースとの突き合わせ |
| 派生先が調整できる | AC2: 同じ行から、consumer が 1 件に使うクエリ数と、`max_batch_size` を決める式が分かる | `consumeEvent` と `D1IdempotencyStore` の突き合わせ、クエリ数の実測 |

## スコープ外

設定・コード・テストの変更。振る舞いは変わらない。
