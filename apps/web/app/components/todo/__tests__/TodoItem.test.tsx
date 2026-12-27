import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, it, vi } from "vitest";
import { AppServerError } from "@/presentation/errorResponse";
import { TodoItem } from "../TodoItem";
import { changeTodoStatusFn, renameTodoFn } from "../TodoItem/action";
import { renderWithRouter } from "./renderWithRouter";

vi.mock("../TodoItem/action");

beforeEach(() => {
  renderWithRouter(
    <TodoItem
      todo={{
        id: "todo-1",
        title: "牛乳を買う",
        status: "active",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      }}
      onDelete={() => {}}
    />,
  );
});

it("says the todo is already deleted when it is not found", async () => {
  vi.mocked(changeTodoStatusFn).mockRejectedValue(
    new AppServerError({
      kind: "notFound",
      code: "TODO_NOT_FOUND",
      message: "Todo not found",
    }),
  );
  fireEvent.click(screen.getByRole("checkbox"));

  await screen.findByText("このTodoは既に削除されています");
});

it("shows the shared message for any other error", async () => {
  vi.mocked(changeTodoStatusFn).mockRejectedValue(
    new AppServerError({
      kind: "conflict",
      code: "OPTIMISTIC_LOCK_FAILURE",
      message: "Version mismatch",
    }),
  );
  fireEvent.click(screen.getByRole("checkbox"));

  await screen.findByText("他の操作と競合しました。もう一度お試しください");
});

it("shows a title validation error without the field name", async () => {
  vi.mocked(renameTodoFn).mockRejectedValue(
    new AppServerError({
      kind: "validation",
      code: "INVALID_INPUT",
      message: "Invalid input",
      fieldErrors: { title: ["タイトルが長すぎます"] },
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "編集" }));
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "卵を買う" },
  });
  fireEvent.click(screen.getByRole("button", { name: "保存" }));

  await screen.findByText("タイトルが長すぎます");
});
