import { Buffer } from "node:buffer";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin, ViteDevServer } from "vite";

/**
 * First paint with a theme pack. The pack's colours are written by the shell's own code (src/state/themePack.ts), which arrives
 * with the bundle, so until then a page would paint Classic and flip to the pack a few frames later. This plugin renders every
 * built-in pack with that same code (no second copy of the colours) and writes the result into index.html, where a small
 * synchronous script puts the chosen pack's stylesheet and marks on the root before the first paint. A pack of the person's own
 * (not known at build time) comes from the copy `applyThemePack` keeps in localStorage: `mini.packBoot.v2` for a format 2 pack and
 * `mini.packBoot` for a format 1 pack (two keys so a shell from before format 2 never finds a format 2 sheet; spec 5.4).
 */
const TOKEN = "/*__MINI_BOOT_PACKS__*/{}";

type Boot = { css: string; attrs: Record<string, string> };

export interface PackModule {
  BUILTIN_PACKS: readonly { id: string }[];
  themePackCss(pack: unknown): string;
  paintPack(pack: unknown, root: unknown, style: unknown, wrote: readonly string[]): string[];
}

/** Every built-in pack's sheet and marks, as `paintPack` writes them (stand-ins for the root and the style, so a page cannot differ). */
export function bootTable(m: PackModule): Record<string, Boot> {
  const out: Record<string, Boot> = {};
  for (const pack of m.BUILTIN_PACKS) {
    const attrs: Record<string, string> = {};
    const root = { setAttribute: (k: string, v: string) => { attrs[k] = v; }, removeAttribute: (k: string) => { delete attrs[k]; } };
    const style: { textContent: string } = { textContent: "" };
    m.paintPack(pack, root, style, []);
    out[pack.id] = { css: style.textContent, attrs };
  }
  return out;
}

export async function renderBootPacks(server: Pick<ViteDevServer, "ssrLoadModule">): Promise<Record<string, Boot>> {
  return bootTable((await server.ssrLoadModule("/src/state/themePack.ts")) as unknown as PackModule);
}

/**
 * Fast production loader: bundles `src/state/themePack.ts` with esbuild (~80ms) instead of spinning up
 * a full second ViteDevServer (~420ms). Produces byte-for-byte identical output to `renderBootPacks`.
 */
export async function renderBootPacksFast(shellRoot: string): Promise<Record<string, Boot>> {
  const req = createRequire(join(shellRoot, "package.json"));
  const esbuild = createRequire(req.resolve("vite/package.json"))("esbuild");
  const built = await esbuild.build({
    entryPoints: [join(shellRoot, "src/state/themePack.ts")],
    bundle: true,
    format: "esm",
    platform: "node",
    write: false,
    logLevel: "silent",
    plugins: [
      {
        name: "mini-boot-packs-ignore-assets",
        setup(build: {
          onResolve: (opts: { filter: RegExp }, cb: (args: { path: string; kind: string }) => { path: string; namespace?: string; external?: boolean } | undefined) => void;
          onLoad: (opts: { filter: RegExp; namespace: string }, cb: () => { contents: string; loader: string }) => void;
        }) {
          // What is loaded only later never runs here: `keepDamaged` loads the store that way, and with it the whole window.
          build.onResolve({ filter: /.*/ }, (args: { path: string; kind: string }) => (args.kind === "dynamic-import" ? { path: args.path, external: true } : undefined));
          build.onResolve({ filter: /\.(?:css|woff2?|png|jpe?g|webp|avif|svg\?raw)$/ }, (args: { path: string }) => ({
            path: args.path,
            namespace: "empty-asset",
          }));
          build.onLoad({ filter: /.*/, namespace: "empty-asset" }, () => ({
            contents: 'export default "";',
            loader: "js",
          }));
        },
      },
    ],
  });
  const source = Buffer.from(built.outputFiles[0].contents).toString("base64");
  const mod = (await import(`data:text/javascript;base64,${source}`)) as unknown as PackModule;
  return bootTable(mod);
}

/** `<` is escaped so no pack text can close the script it sits in. */
const asScriptJson = (v: unknown): string => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

export function bootPacks(): Plugin {
  const shellRoot = dirname(fileURLToPath(import.meta.url));
  return {
    name: "mini-boot-packs",
    async transformIndexHtml(html, ctx) {
      if (!html.includes(TOKEN)) return html;
      const table = ctx.server ? await renderBootPacks(ctx.server) : await renderBootPacksFast(shellRoot);
      return html.replace(TOKEN, asScriptJson(table));
    },
  };
}
