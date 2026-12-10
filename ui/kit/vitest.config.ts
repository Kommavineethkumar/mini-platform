import { defineConfig } from "vitest/config";

// The storage setup gives DOM tests a working `localStorage` on every Node version (see the file).
export default defineConfig({ test: { setupFiles: ["@mini/types/testStorage.ts"] } });
