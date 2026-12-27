# Issue #33 設計判断

## ADR-001: 追加ボタンを入力が空でも有効にする

### Context

追加ボタンは、入力の state が空のとき `disabled` になる。送信と同時に入力欄を空にすると、ボタンから送信した人のフォーカスが、`disabled` になったボタンから外れる。サーバーが返す HTML でも state は空なので、ボタンは `disabled` で、hydration の前は Enter でもクリックでも送信できない。

### Decision

空のときの `disabled` をやめる。空の送信は `required` が止め、空白だけの送信は `formAction` が何もせずに返す。

### Consequences

空のままボタンを押すと、ブラウザが入力を求める。

## ADR-002: まだ見せていないエラーを、後の成功で消さない

### Context

React は、重なった非同期の transition をまとめて commit する。続けた操作の 1 つ目が失敗して 2 つ目が成功し、成功で `null` を返すと、1 つ目のエラーは一度も表示されずに消える。

### Decision

成功したとき、操作した時点で表示していたエラーだけを消す。`useActionState` は `dispatch` した時点の action を実行するので、action の中の `error`（追加では `failure`）は操作した時点の表示にあたる。

### Consequences

`CreateTodoForm`・`TodoItem`・`TodoBoard` が同じ 1 行の比較を持つ。

## ADR-003: 同じ項目の切り替えと削除の順序は保証しない

### Context

Issue は、削除を `useTransition` のままにすると決めている。同じ項目の切り替えの応答を待つ間に削除すると、2 つは並行する。

### Decision

順序をそろえる仕組みは足さない。

### Consequences

競合すると、削除は失敗して行が戻り、エラーが出る。もう一度削除できる。

## ADR-004: 失敗したタイトルを、後に続く追加でも戻す

### Context

変える前の案は、失敗した追加の `catch` の中でだけ、入力欄が空ならタイトルを戻していた。戻す更新は、列のすべての追加が終わるまで commit されない。待つ間に次の追加を入力して送信すると、React は「戻す・入力・空にする」の順に適用し直すので、入力欄は空で終わる。

### Decision

失敗したタイトルをエラーと一緒に `useActionState` の state に持ち、まだ見せていない失敗があれば、後に続く追加もタイトルを戻す更新を積む。

### Consequences

`CreateTodoForm` の state は、エラーとタイトルの組になる。
