// Shared parts of the screenshot harness: the matrix, the dev server, the browser and the deterministic page set-up.
// See README.md in this folder for why each setting is here.
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";

export const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ what is captured
/** Pages, all host-free: the kit gallery and the two shell lab pages that already exist. `width` is the fixed viewport width. */
export const PAGES = [
  { id: "kit", path: "/lab/kit/index.html", width: 1100, height: 900, mode: "sections", ready: "__ready" },
  { id: "band", path: "/lab/band/index.html", width: 1440, height: 900, mode: "page", ready: null },
  { id: "widgets", path: "/lab/widgets/index.html", width: 1440, height: 900, mode: "page", ready: "__ready" },
];

/** The axes: scheme x density x look. "quick" is the three that matter most while iterating. */
export function matrix(kind) {
  const themes = ["light", "dark"];
  const densities = kind === "quick" ? ["comfortable"] : ["comfortable", "compact"];
  const looks = kind === "quick" ? ["classic"] : ["classic", "liquid"];
  const out = [];
  for (const theme of themes) for (const density of densities) for (const look of looks) out.push({ theme, density, look, name: `${theme}-${density}-${look}` });
  return out;
}

// ------------------------------------------------------------------ dev server
const freePort = () => new Promise((res, rej) => {
  const s = createServer();
  s.once("error", rej);
  s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => res(port)); });
});

/** Starts `vite` (the existing ui/shell config) in `root` and resolves with its URL and a stop function. */
export async function startVite(root) {
  const shell = join(root, "ui/shell");
  const bin = join(shell, "node_modules/vite/bin/vite.js");
  if (!existsSync(bin)) throw new Error(`vite is not installed under ${shell} (run pnpm install in that tree)`);
  const port = await freePort();
  const child = spawn(process.execPath, [bin, "--port", String(port), "--strictPort", "--host", "127.0.0.1", "--clearScreen", "false"], {
    cwd: shell, env: { ...process.env, NO_COLOR: "1" }, stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  child.stdout.on("data", (d) => { log += d; });
  child.stderr.on("data", (d) => { log += d; });
  let exited = false;
  child.on("exit", () => { exited = true; });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 300; i++) {
    if (exited) throw new Error(`vite exited early:\n${log.slice(-1500)}`);
    try { if ((await fetch(`${url}/lab/kit/index.html`)).ok) break; } catch { /* not up yet */ }
    await sleep(100);
    if (i === 299) throw new Error(`vite did not start:\n${log.slice(-1500)}`);
  }
  return { url, stop: () => new Promise((r) => { if (exited) return r(); child.once("exit", r); child.kill("SIGTERM"); setTimeout(() => child.kill("SIGKILL"), 3000).unref(); }) };
}

// ------------------------------------------------------------------ browser
// Every flag removes one source of drift between two runs or two machines of the same kind:
//   force-color-profile=srgb      colours do not depend on the display profile
//   font-render-hinting=none      glyph outlines do not depend on OS hinting
//   disable-lcd-text              greyscale anti-aliasing, no sub-pixel colour fringes
//   hide-scrollbars               no scrollbar gutter or overlay scrollbar fade
//   force-device-scale-factor=1   one device pixel per CSS pixel whatever the display
//   disable-gpu / disable-gpu-rasterization   software raster, same on every GPU
//   disable-font-subpixel-positioning         glyph advances snap to whole pixels
export const CHROME_ARGS = [
  "--force-color-profile=srgb", "--font-render-hinting=none", "--disable-lcd-text", "--hide-scrollbars",
  "--force-device-scale-factor=1", "--disable-gpu", "--disable-gpu-rasterization", "--disable-font-subpixel-positioning",
  "--no-sandbox", "--disable-background-timer-throttling", "--disable-renderer-backgrounding",
];

export const launch = () => chromium.launch({ executablePath: chromePath(), headless: true, args: CHROME_ARGS });

/** The clock and the random numbers the page sees. Runs before any page script. Timers keep running (the kit needs rAF). */
const INIT = ({ theme, density, look, fixedNow, seed }) => {
  const RealDate = Date;
  class FixedDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(fixedNow); else super(...a); }
    static now() { return fixedNow; }
  }
  window.Date = FixedDate;
  let s = seed >>> 0;
  Math.random = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  try {
    const set = (k, v) => localStorage.setItem(k, JSON.stringify(v));
    set("mini.theme", theme); set("mini.density", density); set("mini.motion", "reduced");
    set("mini.accent", "system"); set("mini.contrast", "system"); set("mini.transparency", "system"); set("mini.textSize", 100);
  } catch { /* storage unavailable */ }
  const apply = () => {
    const r = document.documentElement;
    if (!r) return;
    r.classList.toggle("dark", theme === "dark");
    if (density === "compact") r.setAttribute("data-density", "compact");
    if (look === "liquid") r.setAttribute("data-material", "liquid");
    r.setAttribute("data-motion", "reduced");
  };
  apply();
  document.addEventListener("DOMContentLoaded", apply);
  // A browser has no native glass layer: tell the page what the desktop host would say, as tools/shell-shots.mjs does.
  if (look === "liquid") { window.__MINI_SHELL__ = window.__MINI_SHELL__ ?? {}; }
};

/** Finishes any animation, stops carets, and keeps scrollbars out. Added to the page as a stylesheet. */
const FREEZE_CSS = `
*, *::before, *::after { animation-duration: 0s !important; animation-delay: 0s !important; animation-iteration-count: 1 !important;
  transition-duration: 0s !important; transition-delay: 0s !important; caret-color: transparent !important; scroll-behavior: auto !important; }
::-webkit-scrollbar { display: none !important; }
`;

export const FIXED_NOW = Date.UTC(2026, 0, 15, 9, 30, 0);

/** A new page with every known source of non-determinism switched off. Resolves with the page and the console errors it collects. */
export async function newPage(browser, { width, height }, variant, origin) {
  const context = await browser.newContext({
    viewport: { width, height }, deviceScaleFactor: 1, locale: "en-US", timezoneId: "UTC",
    colorScheme: variant.theme, reducedMotion: "reduce", forcedColors: "none", serviceWorkers: "block",
  });
  await context.addInitScript(INIT, { theme: variant.theme, density: variant.density, look: variant.look, fixedNow: FIXED_NOW, seed: 20260115 });
  // No network beyond the dev server itself: nothing remote can change a pixel.
  await context.route((url) => !url.href.startsWith(origin) && !url.protocol.startsWith("data") && !url.protocol.startsWith("blob") && url.protocol !== "about:", (route) => route.abort());
  const page = await context.newPage();
  const problems = [];
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error") problems.push(`console: ${m.text()}`.slice(0, 300)); });
  return { page, context, problems };
}

/** Loads a page and waits until it is settled: the ready flag, fonts, images, and a DOM that stops changing. */
export async function loadSettled(page, url, def, variant) {
  await page.goto(url, { waitUntil: "load" });
  if (def.ready) await page.waitForFunction((k) => window[k] === true, def.ready, { timeout: 20000 });
  await page.addStyleTag({ content: FREEZE_CSS });
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map((i) => (i.complete ? null : new Promise((r) => { i.onload = i.onerror = r; }))));
  });
  // The DOM must be unchanged for 400 ms (lab pages fill themselves after a tick, e.g. the widgets lab).
  let last = "";
  for (let i = 0, same = 0; i < 60 && same < 4; i++) {
    await sleep(100);
    const now = await page.evaluate(() => document.body.innerHTML.length + ":" + document.querySelectorAll("*").length);
    same = now === last ? same + 1 : 0;
    last = now;
  }
  // The look's glass state: the shell labs read it from the host; here the page is told, as the old harness did.
  if (variant.look === "liquid") await page.evaluate(() => { try { window.__MINI_SHELL__?.glass?.({ supported: true, enabled: true, increaseContrast: false }); } catch { /* none */ } });
  await page.evaluate(() => { const a = document.activeElement; if (a && a !== document.body) a.blur(); window.scrollTo(0, 0); });
  await page.mouse.move(0, 0);
  const fonts = await page.evaluate(() => [...document.fonts].map((f) => `${f.family}:${f.status}`).sort());
  return { fonts };
}

/** Forces the pseudo-state named by every [data-force] wrapper onto its first interactive element (Chrome DevTools protocol). */
export async function forceStates(page) {
  const count = await page.evaluate(() => {
    let n = 0;
    for (const w of document.querySelectorAll("[data-force]")) {
      const t = w.querySelector('button, input, textarea, select, [role="tab"], [role="option"], [role="menuitem"], [role="switch"], [tabindex]:not([tabindex="-1"]), label, a') ?? w.firstElementChild;
      if (t) { t.setAttribute("data-forced", w.getAttribute("data-force")); n++; }
    }
    return n;
  });
  if (!count) return 0;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  const { root } = await cdp.send("DOM.getDocument", { depth: 0 });
  const { nodeIds } = await cdp.send("DOM.querySelectorAll", { nodeId: root.nodeId, selector: "[data-forced]" });
  for (const nodeId of nodeIds) {
    const { attributes } = await cdp.send("DOM.getAttributes", { nodeId });
    const state = attributes[attributes.indexOf("data-forced") + 1];
    await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: state === "focus-visible" ? ["focus-visible", "focus"] : [state] });
  }
  // Let the forced styles paint before anything is captured.
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 250)))));
  return nodeIds.length;
}
