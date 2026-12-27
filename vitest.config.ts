import { defineConfig } from "vitest/config";

// `unit` is the Node-pool project for unit tests (domain logic, fakes,
// property-based, pure usecases). Component tests (`*.test.tsx`) run in the
// `apps/web` project. Anything that needs a real D1 binding lives in
// `*.integration.test.ts` and runs through `vitest.config.integration.ts`
// (the `@cloudflare/vitest-plugin` Workers pool).
export default defineConfig({
  test: {
    projects: [
      {
        resolve: {
          tsconfigPaths: true,
        },
        test: {
          name: "unit",
          globals: true,
          environment: "node",
          exclude: [
            "**/node_modules/**",
            "**/dist/**",
            "**/.direnv/**",
            "**/.stryker-tmp/**",
            "**/*.integration.test.ts",
            "**/*.test.tsx",
            "spec/**",
            "apps/web/e2e/**",
          ],
        },
      },
      "apps/web",
    ],
  },
});
