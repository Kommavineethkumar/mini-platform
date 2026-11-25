import { defineConfig, type Plugin } from "vite";
import preact from "@preact/preset-vite";

// The host embeds ui/shell/dist. For `pnpm --filter @mini/shell dev` the API and app assets are proxied to a host
// started with `mini serve --dev` (default port 7410).
const HOST = process.env.MINI_HOST ?? "http://127.0.0.1:7410";

const SHARED_FONT_RE = /(?:\.\/)?fonts\/(GoogleSans(?:Code)?-Variable-Latin\.woff2)/g;
const sharedFonts: Plugin = {
  name: "mini-shell-shared-fonts",
  apply: "build",
  enforce: "pre",
  transform(code, id) {
    const cleanId = id.split("?", 1)[0];
    if (!cleanId.endsWith(".css") || !code.includes("GoogleSans")) return null;
    const rewritten = code.replace(SHARED_FONT_RE, "/shared/v1/fonts/$1");
    return rewritten === code ? null : { code: rewritten, map: null };
  },
};

export default defineConfig({
  base: "/",
  plugins: [sharedFonts, preact()],
  build: { outDir: "dist", emptyOutDir: true, target: "es2022", sourcemap: false, chunkSizeWarningLimit: 400 },
  server: {
    proxy: {
      "/api": { target: HOST, ws: true, changeOrigin: true },
      "/apps": { target: HOST, changeOrigin: true },
      "/shared": { target: HOST, changeOrigin: true },
    },
  },
  test: { environment: "node", include: ["src/**/*.test.ts"] },
} as any);
