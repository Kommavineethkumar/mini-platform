import { defineConfig } from "vite";
import preact from "@preact/preset-vite";

// The host embeds ui/shell/dist. For `pnpm --filter @mini/shell dev` the API and app assets are proxied to a host
// started with `mini serve --dev` (default port 7410).
const HOST = process.env.MINI_HOST ?? "http://127.0.0.1:7410";

export default defineConfig({
  base: "/",
  plugins: [preact()],
  build: { outDir: "dist", emptyOutDir: true, target: "es2022", sourcemap: false, chunkSizeWarningLimit: 400 },
  server: {
    proxy: {
      "/api": { target: HOST, ws: true, changeOrigin: true },
      "/apps": { target: HOST, changeOrigin: true },
    },
  },
  test: { environment: "node", include: ["src/**/*.test.ts"] },
} as any);
