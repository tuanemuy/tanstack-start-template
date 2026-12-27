// AWS Lambda build target. Points the server entry at `server.aws.ts` so
// the bundle exposes the API Gateway / Function URL handler.
//
// Unlike `vite.config.node.ts` (which expects `node_modules/` to be
// available next to the bundle), this config forces `noExternal: true`
// so the emitted `dist/server/index.js` is self-contained and can be
// uploaded to Lambda via `Code.fromAsset("dist/server")` without any
// runtime dependency on `node_modules/`. The `build:aws` script adds a
// `package.json` with `"type": "module"`: Lambda reads a bare `.js` file as
// CommonJS.
//
// `@aws-sdk/*` is excluded from bundling: the Lambda Node.js 20+ runtime
// ships AWS SDK v3 in `/var/runtime/node_modules`, so bundling it would
// only bloat the artifact (and risk version drift).
//
// Worker Lambdas (relay / consumer / pruner / dlq) live under
// `app/worker/aws/` and are bundled via the CDK app's NodejsFunction
// constructs — they don't go through Vite.
import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact, { reactCompilerPreset } from "@vitejs/plugin-react";
import rsc from "@vitejs/plugin-rsc";
import { defineConfig } from "vite";
import { serverFnDiscovery } from "./vite/serverFnDiscovery.ts";

// Packages provided by the Lambda runtime; never bundle them. Vite's
// `resolve.external` accepts only string identifiers (Vite v8 typing), so
// the canonical list is here. `rollupOptions.external` mirrors it as a
// regex so any subpath import (`@aws-sdk/client-sqs/dist-cjs/...`) is
// also externalised — both passes are needed.
const lambdaRuntimePackages = [
  "@aws-sdk/client-lambda",
  "@aws-sdk/client-secrets-manager",
  "@aws-sdk/client-sqs",
];
const lambdaRuntimeProvidedSubpaths = [/^@aws-sdk\//];

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
    // The default entry loads a native module that a bundle cannot carry.
    alias: [{ find: /^@libsql\/client$/, replacement: "@libsql/client/web" }],
    // Force every npm dep into the server bundles (SSR and RSC) so Lambda
    // doesn't need a `node_modules/` folder at runtime. Exceptions: AWS SDK
    // packages that Lambda already provides.
    noExternal: true,
    external: lambdaRuntimePackages,
  },
  build: {
    rollupOptions: {
      external: lambdaRuntimeProvidedSubpaths,
    },
  },
  environments: {
    ssr: {
      build: {
        rollupOptions: {
          // Lambda splits `Handler` at the first dot, so the module name
          // cannot contain one.
          output: { entryFileNames: "index.js" },
        },
      },
    },
  },
  plugins: [
    tailwindcss(),
    tanstackStart({
      srcDirectory: "app",
      // Path is resolved relative to `srcDirectory`; an `app/` prefix
      // makes the plugin silently fall back to the default CF entry.
      server: { entry: "server.aws.ts" },
      rsc: { enabled: true },
    }),
    rsc(),
    serverFnDiscovery({ srcDirectory: "app" }),
    viteReact(),
    babel({ presets: [reactCompilerPreset()] }),
  ],
  server: {
    port: 3000,
    host: true,
    watch: {
      ignored: ["**/.direnv/**"],
    },
  },
});
