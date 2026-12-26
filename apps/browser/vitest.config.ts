import { existsSync } from "node:fs";
import { join } from "node:path";
import { defineConfig } from "vitest/config";

// The app entry can be tested without building the unrelated lazy site-layout script.
const layoutEditFixture = "\0browser-test-layout-edit";
const preDir = process.env.MINI_TEST_PREBUNDLE_DIR || "";
const preAliases = preDir
  ? ([[/^@mini\/types$/, join(preDir, "types.mjs")], [/^@mini\/sdk$/, join(preDir, "sdk.mjs")], [/^@mini\/kit$/, join(preDir, "kit.mjs")]] as [RegExp, string][])
      .filter(([, p]) => existsSync(p))
      .map(([find, replacement]) => ({ find, replacement }))
  : [];

export default defineConfig({
  plugins: [{
    name: "browser-test-layout-edit",
    resolveId: id => id === "@mini/sdk/layout-edit.iife?raw" ? layoutEditFixture : undefined,
    load: id => id === layoutEditFixture ? 'export default ""' : undefined,
  }],
  esbuild: { sourcemap: false },
  ...(preAliases.length ? { resolve: { alias: preAliases } } : {}),
  // The storage setup gives DOM tests a working `localStorage` on every Node version (see the file).
  test: {
    environment: "happy-dom",
    css: false,
    ...(preAliases.length ? { server: { deps: { external: [/mini-test-bundles/] } } } : {}),
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    setupFiles: ["@mini/types/testStorage.ts"],
  },
});
