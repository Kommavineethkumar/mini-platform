// Builds the layout editor runtime as one self-contained IIFE (dist/layout-edit.iife.js, gitignored) for pages the Mini
// browser injects it into. `pnpm --filter @mini/sdk build:layout-edit`.
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
  publicDir: false,
  build: {
    outDir: fileURLToPath(new URL("./dist", import.meta.url)),
    emptyOutDir: false,
    target: "es2022",
    minify: true,
    sourcemap: false,
    lib: {
      entry: fileURLToPath(new URL("./src/layoutEditIife.ts", import.meta.url)),
      name: "miniLayoutEditBundle",
      formats: ["iife"],
      fileName: () => "layout-edit.iife.js",
    },
  },
});
