// Local build config. Replace with the shared preset from "@mini/sdk/vite" once the SDK ships it
// (same options: base "./", Preact, outDir dist/ui, copy manifest.json and icon.svg to dist/).
import { defineConfig, type Plugin } from "vite";
import preact from "@preact/preset-vite";
import { copyFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

function copyPackageFiles(): Plugin {
  return {
    name: "mini-copy-package-files",
    apply: "build",
    closeBundle() {
      const dist = resolve(__dirname, "dist");
      mkdirSync(dist, { recursive: true });
      for (const f of ["manifest.json", "icon.svg"]) copyFileSync(resolve(__dirname, f), resolve(dist, f));
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [preact(), copyPackageFiles()],
  build: { outDir: "dist/ui", emptyOutDir: true, target: "es2022", sourcemap: false },
  test: { include: ["src/**/*.test.ts"], environment: "node" },
} as any);
