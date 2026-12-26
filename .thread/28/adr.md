# Issue #28 の設計判断

## ADR-001: CSRF の `origin` は、受け取った URL と `APP_URL` の両方を許す

- Context: プロキシの後ろでは受け取った URL の origin が公開 URL と食い違う。`APP_URL` だけを許すと、`APP_URL` と違う URL を HTTP で開いた開発時（LAN の端末など、`Sec-Fetch-Site` が付かない接続）に 403 になる
- Decision: どちらかに一致すれば通す。AWS では CloudFront に `ALL_VIEWER_EXCEPT_HOST_HEADER` を付け、検証に使うヘッダーをオリジンへ渡す
- Consequences: シェアードサーバーを `http://` で開くとどちらとも一致せず 403 になるので、README の手順で HTTPS への転送を求める。scheme を無視して比べる案は、平文のページからの要求を通すため採らない。受け取った URL の origin を許すのは TanStack Start の既定と同じ。設定項目は増えない

## ADR-002: `serialized` が届かない既存の破れを、この変更で直す

- Context: Issue は「`serialized` がこれまでどおり届く」ことと「エラーの表示が動く」ことを求める。更新前の版では `serialized` が届かず、どのエラーも「エラーが発生しました」になる。原因は 2 つ。server function が動く RSC と、アダプターが動く SSR は、別々の `AppServerError` クラスを持つので `instanceof` が偽になる。`displayError` は、呼び出し元が渡す `SerializedError` を例外として扱い `unknown` に変える
- Decision: アダプターは `name` で判定する。`displayError` は `SerializedError` を受け取る
- Consequences: 例外をそのまま `displayError` に渡すと型エラーになる
