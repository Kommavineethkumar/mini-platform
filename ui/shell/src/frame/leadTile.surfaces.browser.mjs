// The four surfaces that carry the accent tile, mounted as the real components in real Chrome, to be screenshotted per look and mode.
//
// Mounts: the real `Palette` (app and view rows), the Settings `EngineRow`, the onboarding `EngineChoice` and the onboarding
// `ModelStep` (provider choices). Nothing is stubbed but the host's HTTP answers. It imports no `LeadTile`, so the same file runs
// against any checkout of the shell, including the base commit that has none: that is how the default theme is compared before and after.
//
// Needs LEAD_SURFACES_SHOTS=<dir> (PNG output) and LEAD_SURFACES_TAG=<name> (file prefix). Run from ui/shell:
//   LEAD_SURFACES_SHOTS=... LEAD_SURFACES_TAG=head node ../../apps/editor/test/run-browser.mjs src/frame/leadTile.surfaces.browser.mjs
// Looks written: none (no theme, the default), pearl (another theme), mist. Modes: light, dark.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const BASE = process.env.TEST_BASE_URL;
const SHELL = fileURLToPath(new URL("../../", import.meta.url));
const DIR = ".lead-surfaces-e2e";
const SHOTS = process.env.LEAD_SURFACES_SHOTS;
const TAG = process.env.LEAD_SURFACES_TAG || "head";

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>surfaces</title></head><body style="margin:0"><div id="root"></div><script type="module" src="./entry.js"></script></body></html>\n`;
const ENTRY = `import { h, render } from "preact";
import { BUILTIN_PACKS, applyThemePack } from "../src/state/themePack.ts";
import { apps, paletteOpen } from "../src/state/store.ts";
import { Palette } from "../src/frame/Palette.tsx";
import { EngineRow } from "../src/pages/settings/engine.tsx";
import { EngineChoice } from "../src/pages/onboarding/EngineStep.tsx";
import { ModelStep } from "../src/pages/onboarding/index.tsx";
import "@mini/kit";
import "../src/styles.css";
import "../src/sidebar.css";
import "../src/frame/materials.css";
import "../src/motion.css";

const engine = { id: "system", family: "webkit", label: "Built-in", builtIn: true, installed: true, downloaded: true, available: true, features: {} };
const pack = { id: "dev.mini.chromium", family: "chromium", label: "Chromium", builtIn: false, installed: false, downloaded: false, available: true, downloadBytes: 120e6, features: { extensions: "chrome" } };
const card = (e, o) => ({ engine: e, title: e.label, sub: "The browser that ships with Mini.", size: "0 MB", ram: "Light on memory", disabled: false, downloads: false, recommended: !!e.builtIn, ...o });
const noop = () => {};
const rowProps = (e, status) => ({ e, status, busy: false, onDownload: noop, onStop: noop, onSwitch: noop, onRemove: noop, onGet: noop });
const view = (id, name) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } });
const ctx = { start: "me", next: noop, back: noop, toast: noop, navigate: noop, info: { index: 4, total: 5 } };
const packs = { none: null, pearl: BUILTIN_PACKS.find((p) => p.id === "pearl") ?? null, mist: BUILTIN_PACKS.find((p) => p.id === "mist") };
const SURFACES = {
  palette: () => { apps.value = [view("dev.mini.notes", "Notes"), view("dev.mini.terminal", "Terminal"), view("dev.mini.files", "Files")]; paletteOpen.value = true; return h(Palette, {}); },
  "engine-card": () => h("div", { style: { width: "560px", padding: "16px", display: "flex", flexDirection: "column", gap: "12px" } }, h(EngineRow, rowProps(engine, "current")), h(EngineRow, rowProps(pack, "unavailable"))),
  "onboarding-engine": () => h("div", { class: "onb", style: { width: "560px", padding: "16px", display: "flex", flexDirection: "column", gap: "12px" } }, h(EngineChoice, { card: card(engine), selected: true, onPick: noop }), h(EngineChoice, { card: card(pack, { title: "Chromium", sub: "For developers.", disabled: true, reason: "Not available here" }), selected: false, onPick: noop })),
  "onboarding-provider": () => h("div", { class: "onb", style: { width: "620px", padding: "16px" } }, h(ModelStep, ctx)),
};
window.__e2e = {
  names: Object.keys(SURFACES),
  mount(name) { const r = document.getElementById("root"); render(null, r); r.replaceChildren(); render(SURFACES[name](), r); },
  async look(look, dark) {
    document.documentElement.classList.toggle("dark", dark);
    applyThemePack(packs[look]);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  },
};
`;

if (!BASE) throw new Error("TEST_BASE_URL is missing: run this through apps/editor/test/run-browser.mjs, from ui/shell");
if (!process.env.CHROME_PATH) throw new Error("Set CHROME_PATH to a Chromium executable");
if (!SHOTS) throw new Error("Set LEAD_SURFACES_SHOTS=<dir>");
const probe = await fetch(`${BASE}/src/state/themePack.ts`).catch(() => undefined);
if (!probe?.ok) throw new Error("the dev server does not serve /src/state/themePack.ts: run this from ui/shell (the server root is the current directory)");

const dir = join(SHELL, DIR);
const cleanup = () => rmSync(dir, { recursive: true, force: true });
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => { cleanup(); process.exit(1); });
let failures = 0;
let browser;
try {
  mkdirSync(dir, { recursive: true });
  mkdirSync(SHOTS, { recursive: true });
  writeFileSync(join(dir, "index.html"), PAGE);
  writeFileSync(join(dir, "entry.js"), ENTRY);
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  const page = await (await browser.newContext({ viewport: { width: 900, height: 700 }, deviceScaleFactor: 2 })).newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") console.log(`console: ${m.text().slice(0, 300)}`); });
  // The host's answers: lists are empty, anything else is an empty object.
  await page.route("**/api/v1/**", (route) => {
    const u = route.request().url();
    const body = /\/(providers|actions|engines|agents)(\?|$)/.test(u) ? "[]" : "{}";
    return route.fulfill({ status: 200, contentType: "application/json", body });
  });
  await page.goto(`${BASE}/${DIR}/index.html`);
  await page.waitForFunction(() => window.__e2e, undefined, { timeout: 30000 });
  await page.addStyleTag({ content: "*, *::before, *::after { transition: none !important; animation: none !important; caret-color: transparent !important; }" });
  const names = await page.evaluate(() => window.__e2e.names);
  for (const name of names) {
    await page.evaluate((n) => window.__e2e.mount(n), name);
    await page.waitForTimeout(400);
    for (const look of ["none", "pearl", "mist"]) {
      for (const mode of ["light", "dark"]) {
        await page.evaluate(([l, d]) => window.__e2e.look(l, d), [look, mode === "dark"]);
        const tiles = await page.locator("#root .mini-tile").count();
        const lead = await page.locator("#root .lead-tile").count();
        const file = `${TAG}-${name}-${look}-${mode}.png`;
        await page.screenshot({ path: join(SHOTS, file) });
        console.log(`shot ${file}: ${tiles} tiles, ${lead} lead-tile wrappers`);
        // (The base commit's Tile has no class, so tiles are counted for information only; the surface must be on the page.)
        if (!(await page.locator("#root svg").count())) { failures++; console.log(`FAIL ${name}: nothing was drawn`); }
      }
    }
  }
  // Without a look, the wrapper must change nothing: draw each surface, take the wrappers out of the DOM, draw it again, compare bytes.
  // (Where the checkout has no LeadTile, there is nothing to take out and the check is skipped.)
  for (const name of names) {
    for (const mode of ["light", "dark"]) {
      await page.evaluate((n) => window.__e2e.mount(n), name);
      await page.waitForTimeout(400);
      await page.evaluate(([l, d]) => window.__e2e.look(l, d), ["none", mode === "dark"]);
      const wrapped = await page.locator("#root .lead-tile").count();
      if (!wrapped) continue;
      const before = await page.screenshot();
      await page.evaluate(() => document.querySelectorAll("#root .lead-tile").forEach((w) => { w.replaceWith(...w.childNodes); }));
      const after = await page.screenshot();
      const same = before.equals(after);
      console.log(`${same ? "ok  " : "FAIL"} ${name}, ${mode}, no look: ${wrapped} lead-tile wrapper(s) taken out, the page is ${same ? "byte-identical" : "different"}`);
      if (!same) failures++;
    }
  }
  if (errors.length) { failures++; console.log(`FAIL the page threw: ${errors[0]}`); }
} catch (e) {
  failures++;
  console.log(`FAIL ${e instanceof Error ? e.stack : e}`);
} finally {
  await browser?.close().catch(() => {});
  cleanup();
}
console.log(failures ? `\n${failures} failure(s)` : "\nthe surfaces were drawn");
process.exit(failures ? 1 : 0);
