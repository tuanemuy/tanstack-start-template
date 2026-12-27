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

test("todos added in a row all show before the response and are saved", async ({
  page,
}) => {
  const title = uniqueTitle();
  const twice = uniqueTitle();
  const input = page.getByLabel("タイトル");
  await page.goto("/todo");
  const { held } = await holdMutation(page);

  for (const added of [title, twice, twice]) {
    await submitNewTodo(page, added);
    await expect(input).toHaveValue("");
    await expect(input).toBeFocused();
  }
  await expect(todoRow(page, title)).toHaveCount(1);
  await expect(todoRow(page, twice)).toHaveCount(2);

  const rowCounts = await page.evaluateHandle(
    (titles) => {
      const counts: number[] = [];
      new MutationObserver(() => {
        const rows = [...document.querySelectorAll("li")];
        counts.push(
          rows.filter((li) => titles.some((t) => li.textContent?.includes(t)))
            .length,
        );
      }).observe(document.body, {
        attributes: true,
        childList: true,
        subtree: true,
      });
      return counts;
    },
    [title, twice],
  );

  await (await held).continue();
  await expectFormSettled(page);
  expect(new Set(await rowCounts.jsonValue())).toEqual(new Set([3]));
  await page.reload();
  await expect(todoRow(page, title)).toHaveCount(1);
  await expect(todoRow(page, twice)).toHaveCount(2);
});

test("a failed add is removed and reported even if a later add succeeds", async ({
  page,
}) => {
  const failed = uniqueTitle();
  const added = uniqueTitle();
  await page.goto("/todo");
  const { held } = await holdMutation(page);

  await submitNewTodo(page, failed);
  // Once the request is out, React has hydrated and sees what is typed.
  const request = await held;
  await submitNewTodo(page, added);
  await page.getByLabel("タイトル").fill("typed while pending");

  await request.abort();
  await expect(todoRow(page, failed)).toHaveCount(0);
  await expect(page.getByText(ERROR_MESSAGE)).toBeVisible();
  await expect(todoRow(page, added)).toBeVisible();
  await expect(page.getByLabel("タイトル")).toHaveValue("typed while pending");
});

test("a failed title returns to the input after the adds submitted meanwhile", async ({
  page,
}) => {
  const failed = uniqueTitle();
  await page.goto("/todo");
  const { held: first } = await holdMutation(page);
  await submitNewTodo(page, failed);
  const failing = await first;
  await submitNewTodo(page, uniqueTitle());

  const { held: second } = await holdMutation(page);
  await failing.abort();
  await second;
  await submitNewTodo(page, uniqueTitle());

  await (await second).continue();
  await expect(page.getByText(ERROR_MESSAGE)).toBeVisible();
  await expect(page.getByLabel("タイトル")).toHaveValue(failed);
});

test("a todo submitted before hydration is added", async ({ page }) => {
  const title = uniqueTitle();
  let hydrate = () => {};
  const submitted = new Promise<void>((resolve) => {
    hydrate = resolve;
  });
  await page.route("**/*.js", async (route) => {
    await submitted;
    await route.continue();
  });

  await page.goto("/todo", { waitUntil: "commit" });
  await submitNewTodo(page, title);
  await expect(todoRow(page, title)).toHaveCount(0);

  hydrate();
  await expect(todoRow(page, title)).toBeVisible();
  await expectFormSettled(page);
});

test("toggles in a row apply in order and never revert while reconciling", async ({
  page,
}) => {
  const title = uniqueTitle();
  await openWithTodo(page, title);
  const checkbox = todoRow(page, title).getByRole("checkbox");
  const { held } = await holdMutation(page);

  await checkbox.click();
  await expect(checkbox).toBeChecked();
  await checkbox.click();
  await expect(checkbox).not.toBeChecked();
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
  await expect(todoRow(page, title)).toHaveAttribute("aria-busy", "false");
  expect(new Set(await checkedStates.jsonValue())).toEqual(new Set([true]));
  await page.reload();
  await expect(checkbox).toBeChecked();
});

test("closing the editor returns the focus to the edit button", async ({
  page,
}) => {
  const title = uniqueTitle();
  const renamed = uniqueTitle();
  await openWithTodo(page, title);
  const editor = page.getByRole("listitem").getByLabel("タイトル");

  for (const [key, shown] of [
    ["Escape", title],
    ["Enter", renamed],
  ] as const) {
    await todoRow(page, title).getByRole("button", { name: "編集" }).click();
    await editor.fill(renamed);
    await editor.press(key);
    await expect(
      todoRow(page, shown).getByRole("button", { name: "編集" }),
    ).toBeFocused();
  }
});

test("editing during a rename starts from the new title and applies in order", async ({
  page,
}) => {
  const title = uniqueTitle();
  const renamed = uniqueTitle();
  await openWithTodo(page, title);
  const editor = page.getByRole("listitem").getByLabel("タイトル");
  const { held } = await holdMutation(page);

  await todoRow(page, title).getByRole("button", { name: "編集" }).click();
  await editor.fill(renamed);
  await editor.press("Enter");
  await todoRow(page, renamed).getByRole("button", { name: "編集" }).click();
  await expect(editor).toHaveValue(renamed);
  await editor.fill(title);
  await editor.press("Enter");

  await (await held).continue();
  await expect(todoRow(page, title)).toHaveAttribute("aria-busy", "false");
  await page.reload();
  await expect(todoRow(page, title)).toBeVisible();
});

test("deleting moves the focus to the next todo, or to the heading", async ({
  page,
}) => {
  const last = uniqueTitle();
  const first = uniqueTitle();
  // A page past the end has no todos of other tests, and holding the first add
  // keeps both todos in it.
  await page.goto("/todo?page=10000");
  const { held } = await holdMutation(page);
  await submitNewTodo(page, last);
  await held;
  await submitNewTodo(page, first);

  await todoRow(page, first).getByRole("button", { name: "削除" }).click();
  await expect(todoRow(page, last)).toBeFocused();
  await todoRow(page, last).getByRole("button", { name: "削除" }).click();
  await expect(page.getByRole("heading", { name: "Todos" })).toBeFocused();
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
  await todoRow(page, renamed).getByRole("checkbox").click();

  // The error stays even though the toggle queued behind the rename succeeds.
  await (await held).abort();
  await expect(todoRow(page, title)).toContainText(ERROR_MESSAGE);
  await expect(todoRow(page, title).getByRole("checkbox")).toBeChecked();
  await expect(todoRow(page, renamed)).toHaveCount(0);

  await todoRow(page, title).getByRole("button", { name: "編集" }).click();
  await editor.press("Escape");
  await expect(todoRow(page, title)).not.toContainText(ERROR_MESSAGE);
});

test("a deleted todo disappears before the response and is restored on failure", async ({
  page,
}) => {
  const title = uniqueTitle();
  const other = uniqueTitle();
  await openWithTodo(page, title);
  await submitNewTodo(page, other);
  await expectFormSettled(page);
  const { held } = await holdMutation(page);

  await todoRow(page, title).getByRole("button", { name: "削除" }).click();
  await expect(todoRow(page, title)).toHaveCount(0);

  // The error stays even though the parallel delete succeeds.
  const deleted = page.waitForResponse((r) => r.request().method() === "POST");
  await todoRow(page, other).getByRole("button", { name: "削除" }).click();
  await deleted;
  await (await held).abort();
  await expect(todoRow(page, title)).toBeVisible();
  await expect(todoRow(page, other)).toHaveCount(0);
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

  await expect(page.getByLabel("タイトル")).toHaveValue(title);

  // Adding another title in between must not lose the id.
  await submitNewTodo(page, uniqueTitle());
  await expectFormSettled(page);
  await expect(page.getByText(ERROR_MESSAGE)).toHaveCount(0);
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
