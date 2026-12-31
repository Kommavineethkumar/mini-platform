// Every one of Mini's own labs on at once, looked at the way a person meets them: words that can be read in the light and the
// dark theme, a name on every control, nothing that only a mouse can press, no button lying over another, and menus that stay
// short. Also that an Undo stands above a request that waits. Real host, the built shell and the packed apps. Then:
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile CHROME=/path/to/chrome \
//   node tools/e2e/labs-core-look.e2e.mjs --binary target/debug/mini [--packages-dir packages/.local]
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";
import { check, done, openLabsTab, openLibrary, snap, startRealHost } from "./lib.mjs";

const arg = (key, fallback) => { const i = process.argv.indexOf(key); return i < 0 ? fallback : process.argv[i + 1]; };
process.env.MINI_ENGINE_LOCAL_DEV_MINI_ENGINE_CHROMIUM ??= process.env.CHROME || chromePath();
const MOD = process.platform === "darwin" ? "Meta" : "Control";
/** Mini's own labs, by their setting: read from the registry, so a lab added later is looked at too. */
const REGISTRY = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../ui/shell/src/state/labs.ts"), "utf8");
const CORE = [...REGISTRY.matchAll(/kind: "core", key: "(labs\.[^"]+)"/g)].map((m) => m[1]);
/** SIMPLE_FIRST's budget for a menu. */
const MENU_ROWS = 10;

const host = await startRealHost(resolve(arg("--binary", "target/debug/mini")), resolve(arg("--packages-dir", "packages/.local")));
const api = async (method, path, body, token = host.shellToken) => {
  const r = await fetch(`${host.url}/api/v1/${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  assert.ok(r.ok, `${method} ${path}: ${r.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
};
const invoke = (action, input) => api("POST", "actions/invoke", { action, input, waitMs: 20000 });

/** What a person could not read, name, reach or press, on the page as it stands. Runs in the page. */
function look() {
  const ink = (c) => {
    const cv = (window.__look ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true }));
    cv.clearRect(0, 0, 1, 1); cv.fillStyle = c; cv.fillRect(0, 0, 1, 1);
    const d = cv.getImageData(0, 0, 1, 1).data;
    return [d[0], d[1], d[2], d[3] / 255];
  };
  const over = (a, b) => { const o = a[3] + b[3] * (1 - a[3]); return o ? [0, 1, 2].map((i) => (a[i] * a[3] + b[i] * b[3] * (1 - a[3])) / o).concat(o) : [0, 0, 0, 0]; };
  const light = (c) => { const f = (v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const seen = (e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !e.closest("[inert], [aria-hidden=true]");
  const page = document.documentElement.classList.contains("dark") ? [28, 28, 30, 1] : [255, 255, 255, 1];
  const pale = new Set(), unnamed = new Set(), mouseOnly = new Set(), covered = new Set();
  const words = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = words.nextNode(); n; n = words.nextNode()) {
    const e = n.parentElement, t = n.textContent.trim();
    if (!t || !e || !seen(e) || e.closest(":disabled, [aria-disabled=true], .sr-only")) continue;
    const b = e.getBoundingClientRect();
    if (b.width < 2 || b.height < 2 || b.bottom < 0 || b.top > innerHeight) continue;
    let bg = [0, 0, 0, 0], faint = 1;
    for (let x = e; x; x = x.parentElement) { const s = getComputedStyle(x); bg = over(bg, ink(s.backgroundColor)); faint *= Number(s.opacity); }
    bg = over(bg, page);
    const cs = getComputedStyle(e), fg = ink(cs.color);
    fg[3] *= faint;
    const [a, z] = [light(over(fg, bg)), light(bg)];
    const size = Number.parseFloat(cs.fontSize), big = size >= 24 || (size >= 18.6 && Number(cs.fontWeight) >= 700);
    const ratio = (Math.max(a, z) + 0.05) / (Math.min(a, z) + 0.05);
    if (ratio < (big ? 3 : 4.5) - 0.05) pale.add(`${ratio.toFixed(2)} "${t.slice(0, 40)}"`);
  }
  const floats = (el) => { for (let x = el; x && !x.matches(".shell"); x = x.parentElement) if (/^(fixed|sticky)$/.test(getComputedStyle(x).position)) return true; return false; };
  /** Scrolled out of its own list: not on screen, whatever is drawn there. */
  const cut = (el, x, y) => { for (let p = el.parentElement; p; p = p.parentElement) { const r = p.getBoundingClientRect(); if (getComputedStyle(p).overflowY !== "visible" && (y < r.top || y > r.bottom || x < r.left || x > r.right)) return true; } return false; };
  const names = (el) => el.getAttribute("aria-label") || (el.getAttribute("aria-labelledby") ?? "").split(" ").map((i) => document.getElementById(i)?.textContent ?? "").join("").trim()
    || el.textContent.trim() || el.title || el.labels?.[0]?.textContent || el.querySelector("img[alt]")?.alt;
  for (const el of document.querySelectorAll("button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=switch], [role=tab], [role=menuitem], [role=slider]")) {
    if (!seen(el)) continue;
    if (!names(el)) unnamed.add(el.outerHTML.slice(0, 140));
    // The middle of one button under another one: a press there does the wrong thing. What floats or sticks over a page is meant to.
    const r = el.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
    const hit = el.matches("button") && !cut(el, x, y) ? document.elementFromPoint(x, y)?.closest("button") : null;
    if (hit && hit !== el && !hit.contains(el) && !el.contains(hit) && !floats(hit)) covered.add(`"${names(hit)}" lies over "${names(el)}"`);
  }
  for (const el of document.querySelectorAll("div, span, li, section, img, canvas, svg")) {
    const hand = (x) => getComputedStyle(x).cursor === "pointer";
    if (!hand(el) || !seen(el) || (el.parentElement && hand(el.parentElement))) continue;
    if (!el.closest("button, a, input, label, select, textarea, summary, [tabindex], [role=option], [role=menuitem]")) mouseOnly.add(el.outerHTML.slice(0, 140));
  }
  return { pale: [...pale], unnamed: [...unnamed], mouseOnly: [...mouseOnly], covered: [...covered], sideways: document.documentElement.scrollWidth > innerWidth };
}
const SAYS = { pale: "too pale to read", unnamed: "no name", mouseOnly: "only a mouse can press", covered: "covered", sideways: "scrolls sideways" };
/** Fails with everything found, each kind on a line of its own. */
const clean = async (page) => {
  const found = Object.entries(await page.evaluate(look)).filter(([, v]) => (Array.isArray(v) ? v.length : v));
  assert.ok(!found.length, found.map(([k, v]) => `${SAYS[k]}: ${[v].flat().slice(0, 6).join(" ; ")}`).join("\n"));
};

const errors = [];
let browser;
try {
  for (const id of ["notes", "agent", "browser", "schedule", "files", "teamboard", "dashboard"]) await host.install(`dev.mini.${id}`);
  await invoke("notes.create.v1", { text: "Alpha plan\n\n- [ ] Book the venue", pinned: true });
  await invoke("notes.create.v1", { text: "Beta follow up\n\nSee [[Alpha plan]]", pinned: true });
  browser = await chromium.launch({ executablePath: process.env.CHROME || chromePath(), args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message.slice(0, 200)}`));
  const settle = (ms = 900) => page.waitForTimeout(ms);
  await page.goto(host.url);
  await page.getByRole("complementary", { name: "Sidebar" }).waitFor();
  await settle();
  const skip = page.getByRole("button", { name: "Skip for now" });
  if (await skip.count()) await skip.first().click();

  await check("every one of Mini's own labs can be on at once", async () => {
    assert.ok(CORE.length >= 80, `only ${CORE.length} core labs were read from labs.ts: its shape changed, update the pattern in this file`);
    await api("PUT", "settings", Object.fromEntries(CORE.map((key) => [key, true])));
    await page.reload();
    await page.getByRole("complementary", { name: "Sidebar" }).waitFor();
    await settle(2000);
  });

  // Three tabs to have a menu for, and a request that waits.
  for (const n of [1, 2, 3]) await invoke("browser.open.v1", { url: `${host.url}/?look=${n}` }).catch(() => undefined);
  await page.keyboard.press(`${MOD}+1`);
  await settle();
  const tabRow = (n) => page.locator("nav.sb-scroll button.sb-r", { hasText: `look=${n}` }).first();
  const layoutTo = async (name) => {
    await page.getByRole("button", { name: /Sidebar menu: layout/ }).click();
    await page.locator("button.mi", { hasText: /^Layout: / }).click();
    await page.locator("button.mi", { hasText: new RegExp(`^${name}`) }).first().click();
    await settle();
  };
  const away = async () => { for (let i = 0; i < 4 && await page.locator(".palette, [role=menu], [role=dialog]:visible").count(); i++) { await page.keyboard.press("Escape"); await settle(300); } };
  const screens = [
    ["the home page", async () => { await page.keyboard.press(`${MOD}+2`); }],
    ["three panes", async () => { await page.keyboard.press(`${MOD}+3`); }],
    ["the command bar", async () => { await page.keyboard.press(`${MOD}+1`); await page.keyboard.press(`${MOD}+k`); await page.locator(".palette").waitFor(); }],
    ["the command bar with words in it", async () => { await page.keyboard.press(`${MOD}+k`); await page.locator(".palette").waitFor(); await page.keyboard.type("plan"); }],
    ["the Look panel", async () => { await page.keyboard.press(`${MOD}+Shift+l`); }],
    ["the keyboard map", async () => { await page.keyboard.press(`${MOD}+/`); }],
    ["the Library", async () => { await openLibrary(page); }],
    ["the Labs page", async () => { await openLabsTab(page); }],
    ["a tab's menu", async () => { await tabRow(2).click({ button: "right" }); await page.locator("[role=menu]").first().waitFor(); }],
  ];
  for (const theme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: theme });
    for (const name of ["Classic", "Rooms", "Journal", "Day"]) {
      await check(`${theme}, the ${name} sidebar: every word can be read, every control has a name and a key`, async () => {
        await away(); await layoutTo(name);
        await clean(page);
      });
    }
    for (const [name, open] of screens) {
      await check(`${theme}, ${name}: every word can be read, every control has a name and a key, and none lies over another`, async () => {
        await away(); await open(); await settle();
        await snap(page, `labs-core-look-${theme}-${name.replace(/\W+/g, "-")}`);
        await clean(page);
      });
    }
  }

  await check(`a tab's menu shows ${MENU_ROWS} rows at most, and the rest behind More…`, async () => {
    await away(); await tabRow(2).click({ button: "right" });
    const rows = page.locator("[role=menu] [role=menuitem]");
    await rows.first().waitFor();
    const atRest = await rows.count();
    assert.ok(atRest <= MENU_ROWS, `${atRest} rows: ${(await rows.allTextContents()).join(" | ")}`);
    await rows.filter({ hasText: /^More…$/ }).click();
    await settle(300);
    assert.ok(await rows.count() > MENU_ROWS, "More… shows the rest in place");
    assert.ok(await page.evaluate(() => !!document.activeElement?.closest("[role=menu]")), "the keyboard stays in the menu");
    await away();
  });

  await check("a tab closes from its row with its preview card open, and the Undo stands whole above a request that waits in front", async () => {
    await away();
    const { token } = await api("POST", "apps/dev.mini.agent/token", { instance: "live" });
    const asked = await api("POST", "cap/actions.invoke/invoke", { action: "browser.navigate.v1", input: { url: "https://example.com/?live=1" }, task: "run_live" }, token);
    assert.equal(asked.status, "pending");
    const ask = page.locator(".mini-toast.needs"), undo = page.locator(".mini-toast.above").getByRole("button", { name: "Undo" });
    await ask.waitFor();
    await settle(1200); // the click guard on its yes is over
    const before = await ask.boundingBox();
    // With its preview card open, a row's own buttons can still be pressed: the card stands past them.
    await tabRow(1).hover();
    await page.locator(".mini-hovercard", { hasText: "look=1" }).waitFor();
    await page.getByRole("button", { name: /^Close .*look=1$/ }).first().click();
    await undo.waitFor();
    await settle(500);
    assert.deepEqual(await ask.boundingBox(), before, "the request has not moved");
    await snap(page, "labs-core-look-undo-above");
    await undo.click();
    await tabRow(1).waitFor();
    assert.equal(await ask.count(), 1, "the request still waits");
  });
} finally {
  await browser?.close();
  await host.close();
}
done(errors);
