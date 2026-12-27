import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineProject } from "vitest/config";

// Component tests. `tanstackStart` compiles the code under test for the client,
// as in the app: a server function becomes an RPC stub and server-only code is
// removed. A test replaces server functions with `vi.mock`.
export default defineProject({
  resolve: {
    tsconfigPaths: true,
  },
  plugins: [tanstackStart({ srcDirectory: "app" }), viteReact()],
  test: {
    name: "web",
    globals: true,
    environment: "happy-dom",
    include: ["app/**/*.test.tsx"],
  },
});
