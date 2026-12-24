/// <reference types="vitest/config" />
import { defineMiniApp } from "@mini/sdk/vite";

export default defineMiniApp({ root: import.meta.dirname, vite: { test: { setupFiles: ["./test/patient.ts"], testTimeout: 30_000, hookTimeout: 30_000 } } });
