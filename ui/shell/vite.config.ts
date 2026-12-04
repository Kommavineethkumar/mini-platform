/// <reference types="vitest/importMeta" />
import { defineConfig, type Plugin, type ProxyOptions } from "vite";
import preact from "@preact/preset-vite";
import { configDefaults } from "vitest/config";

// The host embeds ui/shell/dist. For `pnpm --filter @mini/shell dev` the API and app assets are proxied to a host
// started with `mini serve --dev` (default port 7410).
const HOST = process.env.MINI_HOST ?? "http://127.0.0.1:7410";

/**
 * The `Referer` to forward for a proxied request. The host serves token-less app files only to its own pages, judged
 * by the Referer, and a page of this dev server names this server (the request's own `host`). Only that origin is
 * replaced with `target`'s, keeping path and query; any other Referer, a malformed one, or none passes through as is,
 * so the host still refuses a foreign page.
 */
export function ownReferer(referer: string | undefined, host: string | undefined, target: string): string | undefined {
  if (!referer || !host) return referer;
  let url: URL;
  try {
    url = new URL(referer);
  } catch {
    return referer;
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.host !== host.toLowerCase()) return referer;
  return `${new URL(target).origin}${url.pathname}${url.search}`;
}

/** Rewrites the outgoing `Referer` of a proxied request with [`ownReferer`]. */
const forwardOwnReferer: NonNullable<ProxyOptions["configure"]> = (proxy) => {
  proxy.on("proxyReq", (proxyReq, req) => {
    const referer = req.headers.referer;
    const rewritten = ownReferer(referer, req.headers.host, HOST);
    if (rewritten !== undefined && rewritten !== referer) proxyReq.setHeader("referer", rewritten);
  });
};

const PROXY: Record<string, ProxyOptions> = {
  "/api": { target: HOST, ws: true, changeOrigin: true },
  // App files are token-less: the host serves them only to a page that names it in the Referer.
  "/apps": { target: HOST, changeOrigin: true, configure: forwardOwnReferer },
  // The shell's frame navigation to an app page is redirected (relatively) to a grant path, whose files the app's
  // sandboxed frame then loads with no Referer: the grant in the path is their only authority.
  "/_grant/": { target: HOST, changeOrigin: true },
  // Shared assets (fonts) are token-less too, so they get the same Referer treatment as app files.
  "/shared": { target: HOST, changeOrigin: true, configure: forwardOwnReferer },
};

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
  server: { proxy: PROXY },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    // `ownReferer`'s tests live in this file. Vitest's default exclude names every tool's config file, this one
    // included; keep the defaults and let only `vite.config.*` through.
    includeSource: ["vite.config.ts"],
    exclude: configDefaults.exclude.map((pattern) =>
      pattern.includes("vite,") ? pattern.replace("vite,", "") : pattern,
    ),
  },
} as any);

if (import.meta.vitest) {
  const { describe, expect, it } = import.meta.vitest;
  const target = "http://127.0.0.1:7410";
  const host = "localhost:5173";
  describe("ownReferer", () => {
    it("rewrites this dev server's origin to the host's, keeping path and query", () => {
      expect(ownReferer("http://localhost:5173/apps/notes/1.0.0/index.html?view=main", host, target)).toBe(
        "http://127.0.0.1:7410/apps/notes/1.0.0/index.html?view=main",
      );
      expect(ownReferer("http://localhost:5173/", host, target)).toBe("http://127.0.0.1:7410/");
    });
    it("passes a foreign origin through untouched", () => {
      for (const foreign of ["https://evil.example/page", "http://localhost:5174/x", "http://127.0.0.1:5173/x"]) {
        expect(ownReferer(foreign, host, target)).toBe(foreign);
      }
    });
    it("leaves a missing Referer missing", () => {
      expect(ownReferer(undefined, host, target)).toBeUndefined();
      expect(ownReferer("", host, target)).toBe("");
    });
    it("passes a malformed Referer through untouched", () => {
      for (const bad of ["not a url", "localhost:5173/apps/x", "file:///apps/x"]) {
        expect(ownReferer(bad, host, target)).toBe(bad);
      }
    });
    it("rewrites nothing without the request's own host", () => {
      expect(ownReferer("http://localhost:5173/x", undefined, target)).toBe("http://localhost:5173/x");
    });
  });
  describe("proxy", () => {
    // Vite proxies a request whose path starts with one of the keys.
    const proxied = (path: string) => Object.keys(PROXY).some((prefix) => path.startsWith(prefix));
    it("sends an app page and the grant path it is redirected to on to the host", () => {
      // The host answers the shell's frame navigation with a relative redirect to the grant path, which the
      // browser then asks of this dev server.
      for (const path of ["/apps/notes/1.0.0/index.html", "/_grant/masset0123/apps/notes/1.0.0/main.js"]) {
        expect(proxied(path)).toBe(true);
      }
      expect(proxied("/src/main.tsx")).toBe(false);
    });
  });
}
