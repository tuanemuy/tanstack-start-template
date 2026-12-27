import { fireEvent, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import {
  AppServerError,
  type SerializedError,
} from "@/presentation/errorResponse";
import { CreateTodoForm } from "../CreateTodoForm";
import { createTodoFn } from "../CreateTodoForm/action";
import { renderWithRouter } from "./renderWithRouter";

vi.mock("../CreateTodoForm/action");

function submitAndFailWith(error: SerializedError): void {
  vi.mocked(createTodoFn).mockRejectedValue(new AppServerError(error));
  renderWithRouter(<CreateTodoForm onOptimisticAdd={() => {}} />);
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "牛乳を買う" },
  });
  fireEvent.click(screen.getByRole("button", { name: "追加" }));
}

it("shows a title validation error once, without the field name", async () => {
  submitAndFailWith({
    kind: "validation",
    code: "INVALID_INPUT",
    message: "Invalid input",
    fieldErrors: { title: ["タイトルが長すぎます"] },
  });

  // A partial match also finds the shared "title: …" form, and throws on two.
  const message = await screen.findByText(/タイトルが長すぎます/);
  expect(message.textContent).toBe("タイトルが長すぎます");
});

it("shows the shared message for any other error", async () => {
  submitAndFailWith({
    kind: "conflict",
    code: "TODO_ID_CONFLICT",
    message: "Id already used",
  });

  await screen.findByText("他の操作と競合しました。もう一度お試しください");
});
