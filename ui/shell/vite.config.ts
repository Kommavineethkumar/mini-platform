/// <reference types="vitest/importMeta" />
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { defineConfig, type Plugin, type ProxyOptions } from "vite";
import preact from "@preact/preset-vite";
import { configDefaults } from "vitest/config";
import { teamRecordsFromSource } from "../../sdk/js/teamRecordsFromSource";
import { bootPacks } from "./bootPacks";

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

/** Where a Mini host serves the kit's base stylesheets, as one file shared by the shell and every app. */
const SHARED_KIT_CSS_HREF = "/shared/v1/kit.css";
/** The five stylesheets `@mini/kit` loads for every page, by resolved path. Not `widgets.css`. */
const KIT_BASE_CSS_RE = /\/(?:ui\/kit|@mini\/kit)\/src\/(?:tokens|tactile|keyboard|flow|linux)\.css$/;
const FONT_PRELOAD_RE = /([ \t]*)<link\b[^>]*\brel=["']?preload\b[^>]*\/shared\/v1\/fonts\/[^>]*>[ \t]*\r?\n?/i;
const STYLESHEET_LINK_RE = /([ \t]*)<link\b[^>]*\brel=["']?stylesheet\b[^>]*>/i;

/** True for a module id that is one of the kit's base stylesheets imported as CSS. An id with a query (`?raw`, `?inline`, `?url`) asks for the text or a URL, and keeps it. */
export function isKitBaseCss(id: string): boolean {
  return !id.includes("?") && KIT_BASE_CSS_RE.test(id.replaceAll("\\", "/"));
}

/**
 * `html` with the link to the host's shared kit stylesheet: right after the font preload, else right before the page's
 * first stylesheet link, else first in `<head>`. Each place is ahead of the shell's own stylesheet (Vite's link, at the end
 * of `<head>`), which is where the kit's rules stood when they led the shell's bundle, so the cascade is the same.
 */
export function withSharedKitCss(html: string): string {
  if (html.includes(`href="${SHARED_KIT_CSS_HREF}"`)) return html;
  const link = `<link rel="stylesheet" href="${SHARED_KIT_CSS_HREF}" />`;
  const headEnd = html.search(/<\/head\s*>/i);
  const head = headEnd < 0 ? "" : html.slice(0, headEnd);
  const preload = FONT_PRELOAD_RE.exec(head);
  if (preload) {
    const at = preload.index + preload[0].length;
    const eol = preload[0].endsWith("\n") ? "" : "\n";
    return `${html.slice(0, at)}${eol}${preload[1]}${link}\n${html.slice(at)}`;
  }
  const first = STYLESHEET_LINK_RE.exec(head);
  if (first) return `${html.slice(0, first.index)}${first[1]}${link}\n${html.slice(first.index)}`;
  return html.replace(/<head\b[^>]*>/i, (open) => `${open}\n${link}`);
}

/**
 * Keeps the kit's base stylesheets (about 77 KB) out of the shell's bundle: each one becomes an empty module, and the page
 * links the host's shared copy (the one every app links, so it is fetched and parsed once). Build only: the dev server
 * serves the kit's own files, with hot reload.
 */
function sharedKitCss(): Plugin {
  let emptied = 0;
  return {
    name: "mini-shell-shared-kit-css",
    apply: "build",
    enforce: "pre",
    buildStart() { emptied = 0; },
    transform(_code, id) {
      if (!isKitBaseCss(id)) return null;
      emptied++;
      return { code: "", map: null };
    },
    transformIndexHtml: {
      order: "post",
      handler: (html) => (emptied ? withSharedKitCss(html) : html),
    },
  };
}

const IN_VITEST = Boolean(process.env.VITEST);

/**
 * Collapses the 188 static `.svg?raw` imports in `iconPacks/<pack>/{icons,layers}.ts` into inline string constants during
 * Vitest runs. Every SVG string is byte-for-byte identical, while eliminating 188 Vite module transforms and preventing
 * dynamic `packLayers()` loads from hanging Vitest workers on RPC teardown.
 */
function inlineIconPackModules(): Plugin {
  const IMPORT_RE = /^import\s+(\w+)\s+from\s+["'](\.[^"']+\.svg)\?raw["'];?$/gm;
  return {
    name: "mini-inline-icon-packs-test",
    enforce: "pre",
    transform(code, id) {
      const clean = id.split("?", 1)[0];
      if (!/\/iconPacks\/[^/]+\/(?:icons|layers)\.ts$/.test(clean)) return null;
      const dir = dirname(clean);
      const replaced = code.replace(IMPORT_RE, (_m, ident: string, rel: string) => {
        const svg = readFileSync(resolve(dir, rel), "utf8");
        return `const ${ident} = ${JSON.stringify(svg)};`;
      });
      return { code: replaced, map: null };
    },
  };
}

function testPrebundleAliases(): { find: RegExp; replacement: string }[] {
  const dir = process.env.MINI_TEST_PREBUNDLE_DIR;
  if (!IN_VITEST || !dir) return [];
  const entries: [RegExp, string][] = [
    [/^@mini\/types$/, join(dir, "types.mjs")],
    [/^@mini\/sdk$/, join(dir, "sdk.mjs")],
    [/^@mini\/kit$/, join(dir, "kit.mjs")],
  ];
  return entries.filter(([, p]) => existsSync(p)).map(([find, replacement]) => ({ find, replacement }));
}

const prebundleAliases = testPrebundleAliases();

export default defineConfig({
  base: "/",
  plugins: IN_VITEST
    ? [inlineIconPackModules(), bootPacks(), teamRecordsFromSource()]
    : [sharedFonts, sharedKitCss(), bootPacks(), preact({ prefreshEnabled: true, devToolsEnabled: true })],
  ...(IN_VITEST
    ? {
        esbuild: { jsx: "automatic", jsxImportSource: "preact", sourcemap: false },
        resolve: {
          alias: [
            { find: "react-dom/test-utils", replacement: "preact/test-utils" },
            { find: "react-dom", replacement: "preact/compat" },
            { find: "react/jsx-runtime", replacement: "preact/jsx-runtime" },
            { find: "react", replacement: "preact/compat" },
            ...prebundleAliases,
          ],
        },
      }
    : {}),
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2022",
    sourcemap: false,
    reportCompressedSize: false,
    chunkSizeWarningLimit: 400,
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (id.includes("/node_modules/preact/") || id.includes("/node_modules/@preact/")) return "vendor-preact";
          if (id.includes("/ui/kit/")) return "vendor-kit";
        },
      },
    },
  },
  server: { proxy: PROXY },
  test: {
    environment: "node",
    css: false,
    ...(prebundleAliases.length ? { server: { deps: { external: [/mini-test-bundles/] } } } : {}),
    // A working `localStorage` for the DOM tests on every Node version, and no read shared from one test to the next (see the files).
    setupFiles: ["@mini/types/testStorage.ts", "./src/testReads.ts"],
    include: ["src/**/*.test.ts"],
    // `ownReferer`'s tests live in this file. Vitest's default exclude names every tool's config file, this one
    // included; keep the defaults and let only `vite.config.*` through.
    includeSource: ["vite.config.ts"],
    // Many files load the shell's modules in `beforeAll`, after they have set up the window those modules read. The first
    // load of a big one (AppFrame, the store) takes a few seconds, and more than vitest's 10 on a busy machine.
    hookTimeout: 60_000,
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
    it("sends the shared kit stylesheet on to the host", () => {
      expect(proxied(SHARED_KIT_CSS_HREF)).toBe(true);
    });
  });

  describe("shared kit stylesheet", () => {
    it("leaves out the kit's five base stylesheets, and nothing else", () => {
      for (const name of ["tokens", "tactile", "keyboard", "flow", "linux"]) {
        expect(isKitBaseCss(`/repo/ui/kit/src/${name}.css`)).toBe(true);
        expect(isKitBaseCss(`C:\\repo\\ui\\kit\\src\\${name}.css`)).toBe(true);
        expect(isKitBaseCss(`/repo/node_modules/@mini/kit/src/${name}.css`)).toBe(true);
      }
      expect(isKitBaseCss("/repo/ui/kit/src/widgets.css")).toBe(false);
      expect(isKitBaseCss("/repo/ui/shell/src/styles.css")).toBe(false);
      expect(isKitBaseCss("/repo/ui/shell/src/tokens.css")).toBe(false);
      for (const query of ["?raw", "?inline", "?url"]) expect(isKitBaseCss(`/repo/ui/kit/src/tokens.css${query}`)).toBe(false);
    });
    const link = `<link rel="stylesheet" href="${SHARED_KIT_CSS_HREF}" />`;
    const preload = `<link rel="preload" href="/shared/v1/fonts/GoogleSans-Variable-Latin.woff2" as="font" type="font/woff2" crossorigin />`;
    const own = `<link rel="stylesheet" crossorigin href="/assets/index-abc.css">`;
    it("links it right after the font preload, ahead of the shell's own stylesheet", () => {
      const out = withSharedKitCss(`<html>\n<head>\n<title>Mini</title>\n${preload}\n<script>var t;</script>\n${own}\n</head>\n<body></body>\n</html>`);
      expect(out).toContain(`${preload}\n${link}\n<script>`);
      expect(out.indexOf(link)).toBeLessThan(out.indexOf(own));
      expect(out.split(SHARED_KIT_CSS_HREF)).toHaveLength(2);
    });
    it("links it before the first stylesheet, or first in the head, on a page without the preload", () => {
      expect(withSharedKitCss(`<head>\n  ${own}\n</head>`)).toBe(`<head>\n  ${link}\n  ${own}\n</head>`);
      expect(withSharedKitCss(`<head><title>Mini</title></head>`)).toBe(`<head>\n${link}<title>Mini</title></head>`);
    });
    it("leaves a page that already links it alone", () => {
      const html = `<head>\n${link}\n${own}\n</head>`;
      expect(withSharedKitCss(html)).toBe(html);
    });
  });
}
