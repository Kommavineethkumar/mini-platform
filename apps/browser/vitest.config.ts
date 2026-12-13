import { defineConfig } from "vitest/config";

// The app entry can be tested without building the unrelated lazy site-layout script.
const layoutEditFixture = "\0browser-test-layout-edit";
export default defineConfig({
  plugins: [{
    name: "browser-test-layout-edit",
    resolveId: id => id === "@mini/sdk/layout-edit.iife?raw" ? layoutEditFixture : undefined,
    load: id => id === layoutEditFixture ? 'export default ""' : undefined,
  }],
  // The storage setup gives DOM tests a working `localStorage` on every Node version (see the file).
  test: { environment: "happy-dom", include: ["src/**/*.test.ts", "src/**/*.test.tsx"], setupFiles: ["@mini/types/testStorage.ts"] },
});
