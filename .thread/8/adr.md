# Issue #8 設計判断

## ADR-001: ブランドは階層の根に置き、末端は `kind` で見分ける

- Context: すべてのエラークラスに `Symbol.for()` のブランドを付ける案と、根だけに付けて末端は既存の `kind` で見分ける案があった。
- Decision: `ApplicationError` / `BusinessRuleError` / `RehydrationError` / `AppServerError` にブランドを付ける。`ApplicationError` のサブクラスは `toSerialized().kind` で見分ける。
- Consequences: `kind` が見分けの正本のまま 1 つで済み、`ApplicationError` のサブクラスを足すときに新しいシンボルは要らない。

## ADR-002: `instanceof` の禁止は Biome の GritQL プラグインで行う

- Context: Biome 2.4.15 に、`instanceof` の右辺を制限する組み込みの規則は無い（`noRestricted*` は要素・グローバル・import・型だけを扱う）。標準の機能である GritQL プラグインでは書ける。
- Decision: `biome/noErrorInstanceof.grit` で、名前が `Error` で終わるクラスへの `instanceof` を error にする。`Error` 自体は対象に含めない。ガードを持たないドライバーのエラー `Libsql*` は除く。
- Consequences: 新しいエラークラスも名前の規則だけで対象に入る。`Error` で終わらない名前のクラスは検出しない。

## ADR-003: アダプターの `name` の比較をブランドに置き換える

- Context: `main` の `appServerErrorAdapter` は `value.name === "AppServerError"` で判定している（`.thread/28/adr.md`）。Issue #8 は、`name` を上書きしたサブクラスで外れるため、`name` ではなくブランドを求める。
- Decision: `test` は `isAppServerError` を使う。
- Consequences: `AppServerError` の判定は `isAppServerError` の 1 か所で決まる。
