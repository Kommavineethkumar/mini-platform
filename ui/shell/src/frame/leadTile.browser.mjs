// The accent tile on the lead of an entry-point row, in real Chrome with the real compiled Mist pack (not values copied by hand).
//
// The page mounts the real `LeadTile` around the kit `Tile`, applies the theme the way the shell does (`applyThemePack`, the
// pack found in BUILTIN_PACKS by id, so a change to Mist's theme file changes what is measured here) and asserts what Chrome computes:
//  - no look, or a look that has no `tile-accent`: the lead tile computes exactly what the bare `.mini-tile` computes;
//  - Mist: the lead tile draws the compiled accent fill, a one-pixel inset hairline and the two-pixel foot, a glyph that reads at 3:1,
//    while a plain Tile beside it keeps the kit's own look;
//  - an inline background or radius the caller set still wins.
// Set LEAD_TILE_SHOTS=<dir> to also write one PNG per look and mode. Run: pnpm --filter @mini/shell test:browser (needs CHROME_PATH).
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const BASE = process.env.TEST_BASE_URL;
const SHELL = fileURLToPath(new URL("../../", import.meta.url)); // ui/shell/
const DIR = ".lead-tile-e2e";
const THEME = "mist";
const SHOTS = process.env.LEAD_TILE_SHOTS;

let failures = 0;
const check = (name, ok, why) => {
  if (ok) console.log(`ok   ${name}`);
  else { failures++; console.log(`FAIL ${name}: ${why}`); }
};
const same = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>lead tile</title></head><body style="margin:0"><div id="g" style="width:360px;padding:16px;display:flex;flex-direction:column;gap:12px"></div><script type="module" src="./entry.js"></script></body></html>\n`;
const ENTRY = `import { h, render } from "preact";
import { Tile } from "@mini/kit";
import { BUILTIN_PACKS, applyThemePack } from "../src/state/themePack.ts";
import { LeadTile } from "../src/frame/LeadTile.tsx";

const theme = BUILTIN_PACKS.find((p) => p.id === ${JSON.stringify(THEME)});
if (!theme) throw new Error("the theme is not a built-in pack");
const row = (id, tile, label) => h("div", { "data-fx": id, style: { display: "flex", alignItems: "center", gap: "10px", color: "var(--ink)" } }, tile, label);
const fixtures = [
  ["lead", h(LeadTile, null, h(Tile, { icon: "zap", size: 28, radius: 8 })), "Run an action"],
  ["bare", h(Tile, { icon: "zap", size: 28, radius: 8 }), "Plain tile"],
  ["inline", h(LeadTile, null, h(Tile, { icon: "key", size: 30, radius: 8, bg: "rgb(171, 205, 239)", color: "rgb(1, 2, 3)" })), "Own colour"],
];
const st = (fx) => { const el = document.querySelector('[data-fx="' + fx + '"] .mini-tile'); const s = getComputedStyle(el); return { bg: s.backgroundColor, shadow: s.boxShadow, color: s.color, radius: s.borderRadius }; };
const lum = (rgb) => { const [r, g, b] = rgb.map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
// Chrome writes a colour-mix result as color(srgb r g b) with channels in 0..1
const nums = (c) => c.match(/[\\d.]+/g).slice(0, 3).map((v) => (c.startsWith("color(") ? Number(v) * 255 : Number(v)));
window.__e2e = {
  mount() { const g = document.getElementById("g"); for (const [id, t, l] of fixtures) { const w = document.createElement("div"); g.appendChild(w); render(row(id, t, l), w); } },
  async run(look, dark) {
    document.documentElement.classList.toggle("dark", dark);
    applyThemePack(look === "theme" ? theme : look === "nolook" ? { ...theme, look: undefined } : null);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const root = getComputedStyle(document.documentElement);
    const probe = document.createElement("i"); probe.style.background = root.getPropertyValue("--c-tilea-c") || "transparent"; document.body.appendChild(probe);
    const filled = getComputedStyle(probe).backgroundColor; probe.remove();
    const lead = st("lead"), bare = st("bare");
    const ratio = (a, b) => { const x = lum(nums(a)), y = lum(nums(b)); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    return { lead, bare, inline: st("inline"), filled, hooked: root.getPropertyValue("--c-tilea-c").trim() !== "", contrast: ratio(lead.color, lead.bg) };
  },
};
`;

if (!BASE) throw new Error("TEST_BASE_URL is missing: run this through apps/editor/test/run-browser.mjs");
if (!process.env.CHROME_PATH) throw new Error("Set CHROME_PATH to a Chromium executable");

const dir = join(SHELL, DIR);
const cleanup = () => rmSync(dir, { recursive: true, force: true });
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => { cleanup(); process.exit(1); });

let browser;
try {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "index.html"), PAGE);
  writeFileSync(join(dir, "entry.js"), ENTRY);
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });

  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  const page = await (await browser.newContext({ viewport: { width: 400, height: 200 }, deviceScaleFactor: 4 })).newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`${BASE}/${DIR}/index.html`);
  await page.waitForFunction(() => window.__e2e, undefined, { timeout: 30000 });
  await page.addStyleTag({ content: "*, *::before, *::after { transition: none !important; }" });
  await page.evaluate(() => window.__e2e.mount());

  for (const mode of ["light", "dark"]) {
    for (const look of ["none", "nolook", "theme"]) {
      const r = await page.evaluate(([l, d]) => window.__e2e.run(l, d), [look, mode === "dark"]);
      if (SHOTS) await page.screenshot({ path: join(SHOTS, `lead-${look}-${mode}.png`) });
      const tag = `${mode}, ${look === "none" ? "no look" : look === "nolook" ? "a look without tile-accent" : "Mist"}`;
      if (look !== "theme") {
        same(`${tag}: the lead tile computes what the bare tile computes`, r.lead, r.bare);
        check(`${tag}: no accent variable is set`, !r.hooked, "--c-tilea-c is set");
        continue;
      }
      check(`${tag}: the accent fill is on`, r.hooked, "--c-tilea-c is not set by the pack");
      same(`${tag}: the lead tile draws the compiled accent fill`, r.lead.bg, r.filled);
      check(`${tag}: the bare tile keeps the kit's own fill`, r.bare.bg !== r.filled, `bare ${r.bare.bg}`);
      const layers = r.lead.shadow.split(/,(?![^(]*\))/).map((s) => s.trim());
      check(`${tag}: a one-pixel inset hairline and a two-pixel foot`, layers.length === 2 && layers.every((s) => s.includes("inset")) && layers.some((s) => /\s0px 0px 0px 1px/.test(s)) && layers.some((s) => /\s0px -2px 0px 0px/.test(s)), r.lead.shadow);
      check(`${tag}: the glyph reads at 3:1 on the tint (${r.contrast.toFixed(2)}:1)`, r.contrast >= 3, `${r.contrast.toFixed(2)}:1`);
      same(`${tag}: a plain tile beside it is not drawn as the accent tile`, r.bare.shadow === r.lead.shadow, false);
      same(`${tag}: a caller's inline background and ink win`, [r.inline.bg, r.inline.color], ["rgb(171, 205, 239)", "rgb(1, 2, 3)"]);
    }
  }
  if (errors.length) throw new Error(`the page threw: ${errors[0]}`);
} catch (e) {
  failures++;
  console.log(`FAIL the lead tile page did not run: ${e instanceof Error ? e.stack : e}`);
} finally {
  await browser?.close().catch(() => {});
  cleanup();
}
console.log(failures ? `\n${failures} failure(s)` : "\nthe lead tile passed");
process.exit(failures ? 1 : 0);
