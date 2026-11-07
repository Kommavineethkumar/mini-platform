// Worker: one ES module, no imports (runs headless in the host's QuickJS runtime).
import { resolve } from "node:path";
import { defineConfig } from "vite";

export default defineConfig({
  build: {
    outDir: "dist",
    emptyOutDir: false,
    target: "es2020",
    minify: true,
    lib: { entry: resolve(__dirname, "src/worker.ts"), formats: ["es"], fileName: () => "worker.js" },
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
