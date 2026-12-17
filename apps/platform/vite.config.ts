import { defineMiniApp } from "@mini/sdk/vite";

// No UI to build: the preset bundles src/worker.ts (if there is one) and copies manifest.json, the icon and static/ into dist/.
export default defineMiniApp({ root: import.meta.dirname, headless: true });
