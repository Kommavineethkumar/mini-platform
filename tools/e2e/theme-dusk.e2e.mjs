// Theme pack "Dusk" (dev.mini.theme-dusk) against the real binary and Mini's own shell.
//
//   node tools/e2e/theme-dusk.e2e.mjs --binary target/release/mini   (or MINI_E2E_BINARY=...)
//
// A theme is a package of kind "pack" whose manifest carries the tokens. Installing it adds "Dusk" to Settings, Appearance, Theme
// pack; choosing it paints the shell and every app with the pack's colours in both modes; the choice survives a reload and a
// restart of the host; switching the package off or removing it puts the defaults back. The contrast of the main token pairs is
// worked out from the manifest and printed, with the shell's own floor (4.5:1 for text, 3:1 for marks) as the pass mark.
//
// Uses the original packages/.local/dev.mini.theme-dusk.minipkg and packages/.local/dev.mini.notes.minipkg (Notes is the "an app" to look at).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";
import { check, done, startRealHost } from "./lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const bi = process.argv.indexOf("--binary");
const binary = bi >= 0 ? process.argv[bi + 1] : process.env.MINI_E2E_BINARY;
if (!binary) { console.error("usage: node tools/e2e/theme-dusk.e2e.mjs --binary <mini> (or MINI_E2E_BINARY)"); process.exit(2); }

const ID = "dev.mini.theme-dusk";
const manifest = JSON.parse(readFileSync(join(here, "../../apps/theme-dusk/manifest.json"), "utf8"));
const theme = manifest.pack.theme;
const T = theme.tokens;

// WCAG 2.x contrast of two #rrggbb colours.
const lum = (h) => { const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const rgbOf = (h) => `rgb(${[1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)).join(", ")})`;
const until = async (what, fn, ms = 20000) => {
  const end = Date.now() + ms; let last;
  for (;;) { try { last = await fn(); if (last) return last; } catch (e) { last = e; } if (Date.now() > end) throw new Error(`timed out: ${what}${last instanceof Error ? ` (${last.message.split("\n")[0]})` : ""}`); await new Promise((r) => setTimeout(r, 150)); }
};

let step = "setup";
const ck = (name, fn) => { step = name; return check(name, fn); };
const host = await startRealHost(binary);
const errors = [];
let browser;
try {
  await host.install("dev.mini.notes");
  browser = await chromium.launch({ executablePath: chromePath(), args: ["--no-sandbox", "--disable-features=LocalNetworkAccessChecks,PrivateNetworkAccessSendPreflights,BlockInsecurePrivateNetworkRequests"] });
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  page.setDefaultTimeout(20000);
  let hostDown = false; // while the host is restarted on purpose the open page loses its connection and its old token is refused (401): expected, nothing else is
  page.on("console", (m) => { if (m.type() === "error" && !hostDown) errors.push(`[console] ${m.text()}`); });
  page.on("pageerror", (e) => errors.push(`[pageerror] ${e.message}`));
  page.on("response", (r) => { if (r.status() >= 400 && !hostDown) errors.push(`[http ${r.status()}] ${r.request().method()} ${r.url()} during "${step}"`); });

  const api = async (method, path) => { const r = await fetch(host.url + path, { method, headers: { Authorization: `Bearer ${host.shellToken}` } }); if (!r.ok) throw new Error(`${method} ${path}: ${r.status}`); };
  const tokens = (frame = page) => frame.evaluate(() => {
    const c = getComputedStyle(document.documentElement), v = (n) => c.getPropertyValue(n).trim().toLowerCase();
    return { pack: document.documentElement.getAttribute("data-theme-pack"), dark: document.documentElement.classList.contains("dark"), sheet: !!document.getElementById("mini-theme-pack"),
      ground: v("--ground"), raised: v("--raised"), ink: v("--ink"), muted: v("--muted"), faint: v("--faint"), accent: v("--accent"), onAccent: v("--on-accent"), body: getComputedStyle(document.body).color };
  });
  const openAppearance = async () => {
    await page.getByRole("button", { name: "Settings" }).first().click();
    await page.getByRole("button", { name: "Appearance" }).first().click();
    await page.waitForSelector('select option[value="night"]', { state: "attached" });
  };
  const picker = () => page.locator('select:has(option[value="night"])');
  const mode = async (name) => { await page.locator("button", { hasText: new RegExp(`^${name}$`) }).first().click(); await until(`${name} mode`, async () => (await tokens()).dark === (name === "Dark")); };
  const expectPalette = (got, m) => {
    const p = T[m];
    for (const [k, want] of [["ground", p.ground], ["raised", p.raised], ["ink", p.ink], ["muted", p.muted], ["faint", p.faint], ["accent", p.accent], ["onAccent", p["on-accent"]]]) {
      if (got[k] !== want) throw new Error(`${m} ${k}: ${got[k]}, the pack declares ${want}`);
    }
    if (got.body !== rgbOf(p.ink)) throw new Error(`${m} body text ${got.body}, expected ink ${rgbOf(p.ink)}`);
  };

  await page.goto(`${host.url}/`);
  await openAppearance();
  await mode("Light");
  const base = await tokens();
  const baseDark = await (async () => { await mode("Dark"); const t = await tokens(); await mode("Light"); return t; })();

  await ck("before install: Dusk is not offered and the shell wears the defaults", async () => {
    if (await page.locator('select option[value="dusk"]').count()) throw new Error("dusk is listed before it is installed");
    if (base.pack !== null || base.sheet) throw new Error(`a pack is applied: ${JSON.stringify(base)}`);
    if (base.ground === T.light.ground) throw new Error("the default ground already equals Dusk's");
  });

  await ck("installing the package adds Dusk to Theme pack, live, without applying it", async () => {
    await host.install(ID);
    await page.waitForSelector('select option[value="dusk"]', { state: "attached", timeout: 20000 });
    const label = await page.locator('option[value="dusk"]').first().textContent();
    if (!label?.trim().startsWith(theme.name)) throw new Error(`label ${label}`);
    if ((await tokens()).pack !== null) throw new Error("installing alone changed the theme");
  });

  await ck("choosing Dusk paints the shell with the light tokens", async () => {
    await picker().selectOption("dusk");
    await until("pack applied", async () => (await tokens()).pack === "dusk");
    const t = await tokens(); if (!t.sheet) throw new Error("no #mini-theme-pack stylesheet");
    expectPalette(t, "light");
    const attr = await page.evaluate(() => [document.documentElement.dataset.packWorking, document.documentElement.dataset.packNarrow]);
    if (attr[0] !== theme.layout.working || attr[1] !== theme.layout.narrow) throw new Error(`layout attributes ${attr}`);
  });

  await ck("dark mode uses the pack's dark tokens, and back to light again", async () => {
    await mode("Dark"); expectPalette(await tokens(), "dark");
    await mode("Light"); expectPalette(await tokens(), "light");
  });

  await ck("the sidebar is the rail the pack asks for", async () => {
    if (!(await page.getByRole("button", { name: "Show sidebar" }).first().isVisible())) throw new Error("rail layout not applied: no Show sidebar control");
  });

  await ck("an app (Notes) takes the pack's colours in light and dark", async () => {
    await page.getByRole("button", { name: "Notes", exact: true }).first().click();
    const frame = await until("Notes frame", () => page.frames().find((f) => f.url().includes("/apps/dev.mini.notes")));
    await frame.waitForSelector("#app *", { timeout: 20000 }).catch(() => {});
    await until("Notes light ink", async () => (await tokens(frame)).ink === T.light.ink);
    const light = await tokens(frame);
    if (light.ground !== T.light.ground || light.body !== rgbOf(T.light.ink)) throw new Error(`light: ${JSON.stringify(light)}`);
    await openAppearance();
    await mode("Dark");
    await page.getByRole("button", { name: "Notes", exact: true }).first().click();
    await until("Notes dark ink", async () => (await tokens(frame)).ink === T.dark.ink);
    const dark = await tokens(frame);
    if (dark.ground !== T.dark.ground || dark.body !== rgbOf(T.dark.ink)) throw new Error(`dark: ${JSON.stringify(dark)}`);
    await openAppearance();
    await mode("Light");
  });

  await ck("contrast of the main token pairs (printed; floor 4.5 text, 3 marks)", async () => {
    const bad = [];
    for (const m of ["light", "dark"]) {
      const p = T[m];
      for (const [fg, bg, min] of [["ink", "ground", 4.5], ["ink", "raised", 4.5], ["muted", "ground", 4.5], ["muted", "raised", 4.5], ["faint", "ground", 3], ["faint", "raised", 3], ["on-accent", "accent", 4.5], ["accent", "ground", 3], ["accent", "raised", 3]]) {
        const r = ratio(p[fg], p[bg]);
        console.log(`       ${m} ${fg} on ${bg}: ${r.toFixed(2)}:1`);
        if (r < min) bad.push(`${m} ${fg} ${p[fg]} on ${bg} ${p[bg]} = ${r.toFixed(2)}:1 (needs ${min})`);
      }
    }
    if (bad.length) throw new Error(bad.join("; "));
  });

  await ck("the choice survives a reload", async () => {
    await page.reload(); await page.waitForSelector("body");
    await until("pack back after reload", async () => (await tokens()).pack === "dusk");
    expectPalette(await tokens(), "light");
  });

  await ck("it survives a restart of the host (still installed, still chosen)", async () => {
    hostDown = true; await host.restart();
    await page.reload(); hostDown = false;
    await until("pack after restart", async () => (await tokens()).pack === "dusk");
    expectPalette(await tokens(), "light");
    await openAppearance();
    await page.waitForSelector('select option[value="dusk"]', { state: "attached" });
    if ((await picker().inputValue()) !== "dusk") throw new Error("the picker does not show Dusk as chosen");
  });

  await ck("choosing the default pack restores the default colours", async () => {
    await picker().selectOption("");
    await until("pack off", async () => (await tokens()).pack === null);
    const t = await tokens();
    if (t.ground !== base.ground || t.ink !== base.ink || t.sheet) throw new Error(`not restored: ${JSON.stringify(t)} vs ${JSON.stringify(base)}`);
    await picker().selectOption("dusk"); await until("pack on again", async () => (await tokens()).pack === "dusk");
  });

  await ck("switching the package off restores the defaults live and removes Dusk from the picker", async () => {
    await api("POST", `/api/v1/apps/${ID}/disable`);
    await until("defaults back", async () => { const t = await tokens(); return t.pack === null && !t.sheet; });
    const t = await tokens();
    if (t.ground !== base.ground || t.ink !== base.ink || t.accent === T.light.accent) throw new Error(`not default: ${JSON.stringify(t)}`);
    if (await page.locator('select option[value="dusk"]').count()) throw new Error("a disabled pack is still offered");
    await mode("Dark");
    const d = await tokens(); if (d.ground !== baseDark.ground || d.ink !== baseDark.ink) throw new Error(`dark not default: ${JSON.stringify(d)}`);
    await mode("Light");
  });

  await ck("switching it back on offers Dusk again, and it is applied again", async () => {
    await api("POST", `/api/v1/apps/${ID}/enable`);
    await until("Dusk applied", async () => (await tokens()).pack === "dusk");
    expectPalette(await tokens(), "light");
  });

  await ck("uninstalling restores the defaults and the picker, also after a reload", async () => {
    await api("DELETE", `/api/v1/apps/${ID}`);
    await until("defaults back", async () => (await tokens()).pack === null);
    await page.reload();
    await openAppearance();
    await until("settled on defaults", async () => { const t = await tokens(); return t.pack === null && t.ground === base.ground && t.ink === base.ink && !t.sheet; });
    if (await page.locator('select option[value="dusk"]').count()) throw new Error("an uninstalled pack is still offered");
  });
} finally {
  await browser?.close().catch(() => {});
  await host.close();
}
done(errors);
