import {
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from "@tanstack/react-router";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";

/** `useServerFn` and `useReconcile` read the router from context. */
export function renderWithRouter(ui: ReactNode): void {
  const router = createRouter({ routeTree: createRootRoute() });
  render(<RouterContextProvider router={router}>{ui}</RouterContextProvider>);
}
