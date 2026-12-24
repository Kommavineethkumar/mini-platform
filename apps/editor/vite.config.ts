import { defineMiniApp } from "@mini/sdk/vite";

export default defineMiniApp({ root: import.meta.dirname, vite: { test: { setupFiles: ["./test/patience.ts"], testTimeout: 40_000 } } });
