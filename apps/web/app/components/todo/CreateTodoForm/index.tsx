"use client";

import type { TodoView } from "@repo/core/application/todo/view";
import { useServerFn } from "@tanstack/react-start";
import {
  startTransition,
  useActionState,
  useId,
  useRef,
  useState,
} from "react";
import { displayError } from "@/presentation/errorDisplay";
import {
  extractSerializedError,
  type SerializedError,
} from "@/presentation/errorResponse";
import { newId } from "@/presentation/newId";
import { useReconcile } from "@/presentation/reconcile";
import { TODO_TITLE_MAX_LENGTH } from "../schema";
import { createTodoFn } from "./action";

type Props = {
  // Dispatched into the parent's optimistic list so the new row shows before
  // the server confirms; reverts automatically if the create fails.
  onOptimisticAdd: (todo: TodoView) => void;
};

export function CreateTodoForm({ onOptimisticAdd }: Props) {
  const reconcile = useReconcile();
  const createTodo = useServerFn(createTodoFn);
  const [title, setTitle] = useState("");
  const titleId = useId();
  const titleErrorId = useId();
  const summaryErrorId = useId();
  // Ids of failed creates, by title. A failed attempt may have committed
  // server-side with only its response lost, so resubmitting the same title
  // resends the same id and `createTodo` answers it as a replay instead of
  // adding a second todo.
  const failedIds = useRef(new Map<string, string>());

  const create = async (
    previous: SerializedError | null,
    todo: { id: string; title: string },
  ): Promise<SerializedError | null> => {
    // `error` is what was on screen at submit. An earlier submit that was still
    // queued then may have failed since; success must not hide that failure.
    const unseenError = previous === error ? null : previous;
    try {
      await createTodo({ data: todo });
      await reconcile();
    } catch (e) {
      const failure = extractSerializedError(e);
      // On `TODO_ID_CONFLICT` the id belongs to a different todo; resending it
      // can never succeed.
      if (failure.kind !== "conflict" || failure.code !== "TODO_ID_CONFLICT") {
        failedIds.current.set(todo.title, todo.id);
      }
      startTransition(() => {
        setTitle((current) => (current === "" ? todo.title : current));
      });
      return failure;
    }
    return unseenError;
  };
  const [error, dispatch, isPending] = useActionState(create, null);

  // The optimistic row is added here, not in `create`, which waits for the
  // earlier submits to settle.
  const formAction = (formData: FormData) => {
    const submitted = String(formData.get("title") ?? "").trim();
    if (submitted === "") return;
    const id = failedIds.current.get(submitted) ?? newId();
    failedIds.current.delete(submitted);
    // Shown until `reconcile()` brings the server's record. Both carry the
    // same id, so the row keeps its `key` and is not remounted.
    const now = new Date().toISOString();
    onOptimisticAdd({
      id,
      title: submitted,
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
    dispatch({ id, title: submitted });
  };

  const titleFieldErrors =
    error?.kind === "validation" ? error.fieldErrors?.title : undefined;
  const titleErrorMessage =
    titleFieldErrors !== undefined && titleFieldErrors.length > 0
      ? titleFieldErrors[0]
      : "";
  const summaryMessage =
    error !== null && titleFieldErrors === undefined ? displayError(error) : "";

  return (
    <form
      action={formAction}
      // Not in `formAction`: its updates only show once the request settles.
      onSubmit={() => setTitle("")}
      aria-busy={isPending}
    >
      <label htmlFor={titleId}>タイトル</label>
      <input
        id={titleId}
        name="title"
        type="text"
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        maxLength={TODO_TITLE_MAX_LENGTH}
        required
        aria-invalid={titleFieldErrors !== undefined}
        aria-describedby={titleErrorMessage !== "" ? titleErrorId : undefined}
      />
      <p id={titleErrorId} className="text-red-500" aria-live="polite">
        {titleErrorMessage}
      </p>
      <button type="submit">追加</button>
      <p id={summaryErrorId} className="text-red-500" aria-live="polite">
        {summaryMessage}
      </p>
    </form>
  );
}
