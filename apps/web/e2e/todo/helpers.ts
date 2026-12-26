import { expect, type Locator, type Page, type Route } from "@playwright/test";

export function uniqueTitle(): string {
  return `e2e ${crypto.randomUUID()}`;
}

export function todoRow(page: Page, title: string): Locator {
  return page.getByRole("listitem").filter({ hasText: title });
}

export async function submitNewTodo(page: Page, title: string): Promise<void> {
  const submit = page.getByRole("button", { name: "追加" });
  const input = page.getByLabel("タイトル");
  // React misses input typed before hydration, and refilling the same value
  // fires no change, so clear and refill until submit is enabled.
  await expect(async () => {
    await input.clear();
    await input.fill(title);
    await expect(submit).toBeEnabled({ timeout: 500 });
  }).toPass();
  await submit.click();
}

/** Opens `/todo` and adds a todo, returning once its reconcile has settled. */
export async function openWithTodo(page: Page, title: string): Promise<void> {
  await page.goto("/todo");
  await submitNewTodo(page, title);
  await expectFormSettled(page);
}

/** The form clears on success and is disabled until its reconcile settles. */
export async function expectFormSettled(page: Page): Promise<void> {
  const input = page.getByLabel("タイトル");
  await expect(input).toHaveValue("");
  await expect(input).toBeEnabled();
}

/**
 * Holds the next mutation (POST; loaders are GET) until the test settles the
 * route that `held` resolves to.
 */
export async function holdMutation(
  page: Page,
): Promise<{ held: Promise<Route> }> {
  let resolveHeld: (route: Route) => void;
  const held = new Promise<Route>((resolve) => {
    resolveHeld = resolve;
  });
  let isHeld = false;
  await page.route("**/_serverFn/**", async (route) => {
    if (isHeld || route.request().method() !== "POST") {
      await route.fallback();
      return;
    }
    isHeld = true;
    resolveHeld(route);
  });
  return { held };
}
