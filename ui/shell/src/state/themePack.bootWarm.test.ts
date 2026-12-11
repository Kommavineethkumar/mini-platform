// @vitest-environment happy-dom
// Warm start of the boot memory (spec 5.4): the first-paint script of the REAL index.html, with the boot table the build really
// injects (bootPacks() plugin, which renders every built-in pack with the shell's own pack code), and Mist chosen. The attrs and
// the sheet of Mist must be on the document on the first frame, in light and dark, and be the ones the bundle writes afterwards.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createServer, type Plugin, type ViteDevServer } from "vite";
import { bootPacks } from "../../bootPacks";
import { PACK_BOOT_LS, PACK_BOOT_V2_LS, PACK_STYLE_ID, applyThemePack, parseThemePack, type ThemePack } from "./themePack";

const SHELL = join(dirname(fileURLToPath(import.meta.url)), "../..");
const raw: unknown = JSON.parse(readFileSync(join(SHELL, "src/themes/mist/theme.json"), "utf8"));
const parsed = parseThemePack(raw);
if (!parsed.ok) throw new Error("mist/theme.json does not parse");
const mist: ThemePack = parsed.pack;

type Transform = (html: string, ctx: { server: ViteDevServer }) => Promise<string>;
const plugin: Plugin = bootPacks();
let built = "";
let server: ViteDevServer;

beforeAll(async () => {
  const hook = plugin.transformIndexHtml as unknown as { handler?: Transform } | Transform;
  const fn = typeof hook === "function" ? hook : (hook.handler as Transform);
  // The plugin builds its own server from import.meta.url, which is not a file: URL under vitest; hand it the same kind of server.
  server = await createServer({
    configFile: false, root: SHELL, appType: "custom", logLevel: "silent",
    server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true },
  });
  built = await fn.call({}, readFileSync(join(SHELL, "index.html"), "utf8"), { server });
}, 60_000);
afterAll(async () => { await server?.close(); });

/** The first inline script of the built page, run as the browser would run it. */
function firstScript(html: string): string {
  const m = /<script>([\s\S]*?)<\/script>/.exec(html);
  if (!m) throw new Error("no first-paint script");
  return m[1];
}
function clearDocument(): void {
  document.getElementById(PACK_STYLE_ID)?.remove();
  for (const a of [...document.documentElement.attributes]) document.documentElement.removeAttribute(a.name);
  document.documentElement.removeAttribute("style");
}
beforeEach(() => { localStorage.clear(); clearDocument(); });
afterEach(() => { localStorage.clear(); clearDocument(); });

describe.each([["light", false], ["dark", true]] as const)("warm start of Mist, %s", (_name, dark) => {
  function mql(q: string) { return { matches: dark && q.includes("dark") }; }
  it("the build's table holds Mist, with marks", () => {
    expect(built).not.toContain("/*__MINI_BOOT_PACKS__*/");
    const m = /var BOOT_PACKS = (\{[\s\S]*?\});\n/.exec(built);
    const table = JSON.parse((m as RegExpExecArray)[1]) as Record<string, { css: string; attrs: Record<string, string> }>;
    expect(Object.keys(table)).toContain(mist.id);
    expect(table[mist.id].css.length).toBeGreaterThan(100);
    expect(typeof table[mist.id].attrs["data-look"]).toBe("string");
  });
  it("puts Mist's sheet and attrs on the document on the first frame, with no stored copy at all", () => {
    window.matchMedia = ((q: string) => mql(q)) as never;
    localStorage.setItem("mini.themePack", JSON.stringify(mist.id));
    localStorage.setItem("mini.theme", JSON.stringify(dark ? "dark" : "light"));
    expect(localStorage.getItem(PACK_BOOT_LS)).toBeNull();
    expect(localStorage.getItem(PACK_BOOT_V2_LS)).toBeNull();
    new Function(firstScript(built))();
    const sheet = document.getElementById(PACK_STYLE_ID)?.textContent ?? "";
    expect(sheet.length).toBeGreaterThan(100);
    expect(document.documentElement.classList.contains("dark")).toBe(dark);
    expect(document.documentElement.hasAttribute("data-look")).toBe(true);
    expect(document.documentElement.getAttribute("data-theme-pack")).toBe(mist.id);
    // the bundle then writes the same sheet and marks: nothing changes when it arrives
    const attrs = Object.fromEntries([...document.documentElement.attributes].map((a) => [a.name, a.value]));
    applyThemePack(mist);
    expect(document.getElementById(PACK_STYLE_ID)?.textContent).toBe(sheet);
    for (const k of ["data-look", "data-theme-pack"]) expect(document.documentElement.getAttribute(k)).toBe(attrs[k]);
  });
});
