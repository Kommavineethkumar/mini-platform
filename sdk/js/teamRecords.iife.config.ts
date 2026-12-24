// Builds shared records as one self-contained IIFE (dist/team-records.iife.js, gitignored) for pages Builder
// makes. `pnpm --filter @mini/sdk build:team-records`.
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
      entry: fileURLToPath(new URL("./src/teamRecordsIife.ts", import.meta.url)),
      name: "miniTeamRecordsBundle",
      formats: ["iife"],
      fileName: () => "team-records.iife.js",
    },
  },
});
