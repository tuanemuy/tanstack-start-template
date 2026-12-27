import { expect, test } from "@playwright/test";
import {
  expectFormSettled,
  holdMutation,
  openWithTodo,
  submitNewTodo,
  todoRow,
  uniqueTitle,
} from "./helpers";

const ERROR_MESSAGE = "エラーが発生しました";

test("an added todo shows before the response and is removed on failure", async ({
  page,
}) => {
  const title = uniqueTitle();
  await page.goto("/todo");
  const { held } = await holdMutation(page);

  await submitNewTodo(page, title);
  await expect(todoRow(page, title)).toBeVisible();

  await (await held).abort();
  await expect(todoRow(page, title)).toHaveCount(0);
  await expect(page.getByText(ERROR_MESSAGE)).toBeVisible();
});

test("a toggle shows before the response and never reverts while reconciling", async ({
  page,
}) => {
  const title = uniqueTitle();
  await openWithTodo(page, title);
  const checkbox = todoRow(page, title).getByRole("checkbox");
  const { held } = await holdMutation(page);

  await checkbox.click();
  await expect(checkbox).toBeChecked();

  // `checked` is a property, so the observer fires on the title's class, which
  // React updates in the same commit.
  const checkedStates = await page.evaluateHandle((title) => {
    const states: (boolean | undefined)[] = [];
    new MutationObserver(() => {
      const row = [...document.querySelectorAll("li")].find((li) =>
        li.textContent?.includes(title),
      );
      states.push(row?.querySelector("input")?.checked);
    }).observe(document.body, {
      attributes: true,
      childList: true,
      subtree: true,
    });
    return states;
  }, title);

  await (await held).continue();
  await expect(checkbox).toBeEnabled();
  expect(new Set(await checkedStates.jsonValue())).toEqual(new Set([true]));
});

test("a rename shows before the response and is reverted on failure", async ({
  page,
}) => {
  const title = uniqueTitle();
  const renamed = uniqueTitle();
  await openWithTodo(page, title);
  const { held } = await holdMutation(page);

  await todoRow(page, title).getByRole("button", { name: "編集" }).click();
  const editor = page.getByRole("listitem").getByLabel("タイトル");
  await editor.fill(renamed);
  await editor.press("Enter");
  await expect(todoRow(page, renamed)).toBeVisible();
  await expect(todoRow(page, title)).toHaveCount(0);

  await (await held).abort();
  await expect(todoRow(page, title)).toContainText(ERROR_MESSAGE);
  await expect(todoRow(page, renamed)).toHaveCount(0);
});

test("a deleted todo disappears before the response and is restored on failure", async ({
  page,
}) => {
  const title = uniqueTitle();
  await openWithTodo(page, title);
  const { held } = await holdMutation(page);

  await todoRow(page, title).getByRole("button", { name: "削除" }).click();
  await expect(todoRow(page, title)).toHaveCount(0);

  await (await held).abort();
  await expect(todoRow(page, title)).toBeVisible();
  await expect(page.getByText(ERROR_MESSAGE)).toBeVisible();
});

test("resubmitting a create whose response was lost adds only one todo", async ({
  page,
}) => {
  const title = uniqueTitle();
  await page.goto("/todo");
  const { held } = await holdMutation(page);

  await submitNewTodo(page, title);
  const lost = await held;
  expect((await lost.fetch()).ok()).toBe(true);
  await lost.abort();
  await expect(page.getByText(ERROR_MESSAGE)).toBeVisible();

  const resent = page.waitForRequest((request) => request.method() === "POST");
  await submitNewTodo(page, title);
  // The body is the id and the title, so an equal body means the same id.
  expect((await resent).postData()).toBe(lost.request().postData());
  await expectFormSettled(page);
  await expect(todoRow(page, title)).toHaveCount(1);
});

test("the list skeleton stays hidden while a mutation reconciles", async ({
  page,
}) => {
  const title = uniqueTitle();
  await openWithTodo(page, title);

  const skeletonStates = await page.evaluateHandle(() => {
    const states: boolean[] = [];
    new MutationObserver(() => {
      states.push(document.body.innerText.includes("Todo を読み込み中"));
    }).observe(document.body, { childList: true, subtree: true });
    return states;
  });

  await submitNewTodo(page, uniqueTitle());
  await expectFormSettled(page);
  expect(new Set(await skeletonStates.jsonValue())).toEqual(new Set([false]));
});
