// Same as `vite.config.cloudflare.ts` minus `@cloudflare/vite-plugin`,
// so the SSR environment falls back to Node's runnable default.
import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact, { reactCompilerPreset } from "@vitejs/plugin-react";
import rsc from "@vitejs/plugin-rsc";
import { defineConfig } from "vite";
import { serverFnDiscovery } from "./vite/serverFnDiscovery.ts";

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
  },
  plugins: [
    tailwindcss(),
    tanstackStart({
      srcDirectory: "app",
      // Path is resolved relative to `srcDirectory`; an `app/` prefix
      // makes the plugin silently fall back to the default CF entry.
      server: { entry: "server.node.ts" },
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
  // libSQL ships a native addon; letting vite pre-bundle it breaks dev with
  // `target is not defined` (500 on every route). Keep it external on both the
  // SSR graph and the client optimizer so Node `require`s the real binary.
  ssr: {
    external: ["@libsql/client", "libsql"],
  },
  optimizeDeps: {
    exclude: ["@libsql/client", "libsql"],
  },
});
