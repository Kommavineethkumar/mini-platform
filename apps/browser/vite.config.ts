// Local build config (base "./", Preact, outDir dist/ui, copies manifest + icon to dist/).
// Replace with the shared preset from @mini/sdk/vite when it lands.
import preact from "@preact/preset-vite";
import { copyFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  plugins: [
    preact(),
    {
      name: "mini-copy-package-files",
      closeBundle() {
        mkdirSync(resolve(__dirname, "dist"), { recursive: true });
        for (const f of ["manifest.json", "icon.svg"]) copyFileSync(resolve(__dirname, f), resolve(__dirname, "dist", f));
      },
    },
  ],
  build: { outDir: "dist/ui", emptyOutDir: true, target: "es2022", cssCodeSplit: false, assetsInlineLimit: 0, reportCompressedSize: true },
});
