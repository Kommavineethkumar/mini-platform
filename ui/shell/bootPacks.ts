import { fileURLToPath } from "node:url";
import { createServer, type Plugin, type ViteDevServer } from "vite";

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

/** `<` is escaped so no pack text can close the script it sits in. */
const asScriptJson = (v: unknown): string => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

export function bootPacks(): Plugin {
  let own: ViteDevServer | undefined;
  return {
    name: "mini-boot-packs",
    async transformIndexHtml(html, ctx) {
      if (!html.includes(TOKEN)) return html;
      let server = ctx.server;
      if (!server) {
        own ??= await createServer({
          configFile: false, root: fileURLToPath(new URL(".", import.meta.url)), appType: "custom", logLevel: "silent",
          server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true },
        });
        server = own;
      }
      return html.replace(TOKEN, asScriptJson(await renderBootPacks(server)));
    },
    async closeBundle() { const s = own; own = undefined; await s?.close(); },
  };
}
