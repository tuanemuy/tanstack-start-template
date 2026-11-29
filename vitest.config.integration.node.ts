import { defineConfig } from "vitest/config";

// Node-pool integration tests for the libSQL adapter, the node runner,
// and the consumers of the libSQL-backed runtimes (AWS, GCP).
// Each test provisions its own temp libSQL file via `createTestContainer()`.
export default defineConfig({
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    globals: true,
    environment: "node",
    include: [
      "packages/core/src/adapters/libsql/__tests__/**/*.integration.test.ts",
      "packages/core/src/adapters/node/__tests__/**/*.integration.test.ts",
      "apps/web/app/worker/node/__tests__/**/*.integration.test.ts",
      "apps/web/app/worker/aws/__tests__/**/*.integration.test.ts",
      "apps/web/app/worker/gcp/__tests__/**/*.integration.test.ts",
    ],
    exclude: ["**/node_modules/**", "**/dist/**", "**/.direnv/**"],
  },
});
