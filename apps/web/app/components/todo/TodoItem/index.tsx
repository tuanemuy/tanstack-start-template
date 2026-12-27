"use client";

import type { TodoStatus, TodoView } from "@repo/core/application/todo/view";
import { useServerFn } from "@tanstack/react-start";
import {
  startTransition,
  useActionState,
  useId,
  useOptimistic,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { displayError } from "@/presentation/errorDisplay";
import {
  extractSerializedError,
  type SerializedError,
} from "@/presentation/errorResponse";
import { useReconcile } from "@/presentation/reconcile";
import { TODO_TITLE_MAX_LENGTH } from "../schema";
import { changeTodoStatusFn, renameTodoFn } from "./action";

type Props = {
  todo: TodoView;
  // Delete is a list-membership change, so the owner (TodoBoard) runs the
  // server function and owns the optimistic removal + its error display. The
  // leaf only signals intent — it can't keep an error visible because the
  // optimistic removal unmounts it before the request settles.
  onDelete: () => void;
};

type Command =
  | { type: "changeStatus"; status: TodoStatus }
  | { type: "rename"; title: string }
  | { type: "dismissError" };

function todoErrorMessage(error: SerializedError): string {
  if (error.kind === "notFound") return "このTodoは既に削除されています";
  return displayError(error);
}

export function TodoItem({ todo, onDelete }: Props) {
  const reconcile = useReconcile();
  const changeStatus = useServerFn(changeTodoStatusFn);
  const rename = useServerFn(renameTodoFn);

  const runCommand = async (
    previous: SerializedError | null,
    command: Command,
  ): Promise<SerializedError | null> => {
    // `error` is what was on screen at dispatch. An earlier command that was
    // still queued then may have failed since; success must not hide that
    // failure.
    const unseenError = previous === error ? null : previous;
    if (command.type === "dismissError") return unseenError;
    try {
      if (command.type === "changeStatus") {
        await changeStatus({ data: { id: todo.id, status: command.status } });
      } else {
        await rename({ data: { id: todo.id, title: command.title } });
      }
      await reconcile();
    } catch (e) {
      return extractSerializedError(e);
    }
    return unseenError;
  };
  // One queue for every mutation of this item: commands run one at a time in
  // dispatch order, so rapid operations cannot overtake each other.
  const [error, dispatch, isPending] = useActionState(runCommand, null);
  const [optimisticCompleted, setOptimisticCompleted] = useOptimistic(
    todo.status === "completed",
    (_current, next: boolean) => next,
  );
  const [optimisticTitle, setOptimisticTitle] = useOptimistic(
    todo.title,
    (_current, next: string) => next,
  );

  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState(todo.title);

  const checkboxId = useId();
  const titleInputId = useId();
  const errorId = useId();

  const editButtonRef = useRef<HTMLButtonElement>(null);

  // The optimistic update goes here, not in `runCommand`, which waits for the
  // earlier commands to settle.
  const onToggle = (checked: boolean) => {
    startTransition(() => {
      setOptimisticCompleted(checked);
      dispatch({
        type: "changeStatus",
        status: checked ? "completed" : "active",
      });
    });
  };

  const onStartEdit = () => {
    setDraft(optimisticTitle);
    setIsEditing(true);
  };

  const closeEditor = () => {
    // The edit button is only rendered while the editor is closed.
    flushSync(() => setIsEditing(false));
    editButtonRef.current?.focus();
  };

  const onCancelEdit = () => {
    startTransition(() => dispatch({ type: "dismissError" }));
    closeEditor();
  };

  const onSubmitEdit = () => {
    const trimmed = draft.trim();
    if (trimmed.length > 0 && trimmed !== optimisticTitle) {
      startTransition(() => {
        setOptimisticTitle(trimmed);
        dispatch({ type: "rename", title: trimmed });
      });
    }
    closeEditor();
  };

  const titleFieldErrors =
    error?.kind === "validation" ? error.fieldErrors?.title : undefined;
  const errorMessage =
    titleFieldErrors !== undefined && titleFieldErrors.length > 0
      ? titleFieldErrors[0]
      : error !== null && titleFieldErrors === undefined
        ? todoErrorMessage(error)
        : "";

  return (
    <li tabIndex={-1} aria-busy={isPending}>
      <input
        id={checkboxId}
        type="checkbox"
        checked={optimisticCompleted}
        onChange={(event) => onToggle(event.target.checked)}
        disabled={isEditing}
      />
      <label htmlFor={checkboxId}>
        {isEditing ? (
          <span className="sr-only">{optimisticTitle}</span>
        ) : (
          <span
            className={optimisticCompleted ? "line-through" : "no-underline"}
          >
            {optimisticTitle}
          </span>
        )}
      </label>
      {isEditing ? (
        <>
          <label htmlFor={titleInputId} className="sr-only">
            タイトル
          </label>
          <input
            id={titleInputId}
            type="text"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                onSubmitEdit();
              } else if (event.key === "Escape") {
                event.preventDefault();
                onCancelEdit();
              }
            }}
            maxLength={TODO_TITLE_MAX_LENGTH}
            aria-invalid={titleFieldErrors !== undefined}
            aria-describedby={errorMessage !== "" ? errorId : undefined}
            // biome-ignore lint/a11y/noAutofocus: focus inline-edit field on open
            autoFocus
          />
        </>
      ) : null}
      {isEditing ? (
        <>
          <button type="button" onClick={onSubmitEdit}>
            保存
          </button>
          <button type="button" onClick={onCancelEdit}>
            キャンセル
          </button>
        </>
      ) : (
        <>
          <button ref={editButtonRef} type="button" onClick={onStartEdit}>
            編集
          </button>
          <button type="button" onClick={onDelete}>
            削除
          </button>
        </>
      )}
      <span id={errorId} aria-live="polite">
        {errorMessage}
      </span>
    </li>
  );
}
