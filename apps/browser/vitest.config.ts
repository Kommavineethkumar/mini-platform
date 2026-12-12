import { defineConfig } from "vitest/config";

export default defineConfig({
  // The storage setup gives DOM tests a working `localStorage` on every Node version (see the file).
  test: { environment: "happy-dom", include: ["src/**/*.test.ts", "src/**/*.test.tsx"], setupFiles: ["@mini/types/testStorage.ts"] },
});
