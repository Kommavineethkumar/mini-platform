// Run from the repository root: node ui/shell/src/frame/density.browser.mjs (CHROME_PATH overrides the local Chrome).
// The real kit and shell CSS in Chrome, measured: every target 24 px or more under a mouse and 40 px or more under a finger
// (html[data-pointer="coarse"], and a touch phone where the media query says so: NU4); the chrome clear of a notch and home
// indicator, the palette and a dialog above an on-screen keyboard (NU5); and at 130 % text no control clipped, every one as
// tall as its text needs (NU8). A synthetic page with the shell's own class names, like sidebar-geometry.browser.mjs.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";

const files = ["ui/kit/src/tokens.css", "ui/kit/src/tactile.css", "ui/shell/src/styles.css", "ui/shell/src/sidebar.css", "ui/shell/src/frame/native.css",
  "ui/shell/src/frame/intents.css", "ui/shell/src/frame/launcher.css", "ui/shell/src/frame/topbarActions.css", "ui/shell/src/frame/sidebar/inbox-sites.css"];
const css = (await Promise.all(files.map((f) => readFile(f, "utf8")))).join("\n");

// The shell's own viewport meta (ui/shell/index.html): without it a phone lays the page out 980 px wide.
const page = `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><style>${css}</style>
<div class="shell" style="--sbw: 252px">
  <aside class="sidebar" id="sidebar">
    <div class="drag"><button class="ctx-btn" data-t><span class="t">Workspace</span></button><span class="grow"></span><button class="sb-ib" data-t aria-label="Menu">≡</button></div>
    <div class="sb-top"><button class="search-pill" data-t><span class="t">Search, open or ask</span><span class="kbd">⌘K</span></button></div>
    <div class="sb-apps"><button class="app-btn" data-t aria-label="Notes">N</button><button class="app-btn" data-t aria-label="Files">F</button></div>
    <div class="sb-scroll">
      <div class="sb-secrow"><button class="sb-sechead" data-t>Today</button></div>
      <div class="sb-item" id="row"><button class="sb-r" data-t data-text><span class="t">Planning notes for the week</span><span class="sb-right"><span class="sb-meta">2h</span></span></button><span class="sb-hov"><button class="sb-x" aria-label="Close">×</button></span></div>
      <div class="sb-item"><button class="sb-r" data-t data-text><span class="t">Design review</span></button></div>
      <button class="sb-allapps" data-t data-text><span class="t">All apps</span><span class="n">12</span></button>
    </div>
    <div class="sb-foot"><button class="acct-btn" data-t><span class="t">Account</span></button><button class="ib" data-t aria-label="Settings">⚙</button></div>
  </aside>
  <div class="topband" id="band">
    <button class="tb-mode" data-t data-text>Workspace</button>
    <div class="tb-center"><div class="island-wrap"><button class="island" data-t data-text><span class="tx">Agent is writing a summary</span></button><button class="voice" data-t>Voice</button></div></div>
    <div class="tb-status"><button class="tb-st" data-t data-text><span class="tb-st-t">CPU 12%</span></button></div>
    <button class="ib" data-t aria-label="Palette">⌕</button>
  </div>
  <div class="main" id="main"><div class="pane" style="position:absolute;inset:0"><div class="phead" id="phead"><span class="ttl" data-text>Notes</span><span style="flex:1"></span><button class="ib" data-t aria-label="Pop out">↗</button></div></div></div>
</div>
<div class="palette" id="palette"><div class="pal-head"><input id="pal-input" placeholder="Search"></div>
  <div class="pal-body"><div class="pal-list" id="pal-list">${Array.from({ length: 14 }, (_, i) => `<button class="pal-item" data-t data-text><span class="tl"><span class="a">Result ${i + 1}</span><span class="b">dev.mini.app${i}</span></span></button>`).join("")}</div></div></div>
<div class="lc-panel" id="launcher" style="display:none"><div class="lc-body"><div class="lc-grid"><div class="lc-row"><button class="lc-open" data-t data-text><span class="lc-t"><span class="lc-n">Notes</span><span class="lc-s"><span class="d">Write things down</span></span></span></button><button class="lc-pin" data-t aria-label="Pin">★</button></div></div></div></div>
<div class="ic"><div class="ic-list"><button class="ic-row" data-t data-text><span class="ic-text"><span class="ic-title">Open in Reader</span><span class="ic-app">Reader</span></span></button></div></div>
<!-- Kept inside a 390 px phone: content wider than the screen makes a phone zoom the whole page out. -->
<div style="position:absolute;left:8px;right:8px;top:400px;display:flex;flex-wrap:wrap;gap:8px;align-items:center" id="kit">
  <button class="btn" data-t data-text>Save</button><button class="btn sm" data-t data-text>Get</button><input class="inp" data-t style="width:140px" value="Field">
  <div class="mini-seg" role="tablist"><button role="tab" aria-selected="true" data-t data-text>Small</button><button role="tab" data-t data-text>Larger</button></div>
  <span class="chip" data-text>pane</span>
</div>
<div class="mini-menu" style="left:8px;top:520px"><button class="mi" data-t data-text><span class="t">Open in new window</span></button></div>
<div class="mini-dialog" id="dialog" role="dialog"><div class="db" style="height:2000px"><input class="inp" id="dialog-field"></div><div class="df"><button class="btn primary" data-t>Done</button></div></div>`;

const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" });
const sizes = (p) => p.evaluate(() => [...document.querySelectorAll("[data-t]")].filter((e) => e.getClientRects().length).map((e) => {
  const r = e.getBoundingClientRect();
  return { what: `${e.className || e.tagName} ${e.getAttribute("aria-label") ?? e.textContent.trim().slice(0, 20)}`, w: r.width, h: r.height };
}));
const tooSmall = (list, min) => list.filter((s) => Math.round(s.w) < min || Math.round(s.h) < min).map((s) => `${s.what}: ${Math.round(s.w)}x${Math.round(s.h)}`);
const clipped = (p) => p.evaluate(() => [...document.querySelectorAll("[data-text]")].filter((e) => e.getClientRects().length).flatMap((e) => {
  // Text that overflows its control vertically is clipped (the controls hide overflow or sit in rows that do).
  const out = [];
  for (const n of [e, ...e.querySelectorAll("*")]) if (n.scrollHeight > n.clientHeight + 1 && getComputedStyle(n).overflowY !== "visible") out.push(`${n.className || n.tagName}: ${n.scrollHeight} > ${n.clientHeight}`);
  const r = e.getBoundingClientRect(), t = document.createRange(); t.selectNodeContents(e); const b = t.getBoundingClientRect();
  if (b.height > r.height + 1) out.push(`${e.className || e.tagName}: text ${Math.round(b.height)} in ${Math.round(r.height)}`);
  return out;
}));

try {
  // ---------------------------------------------------------------- a mouse, then a finger (the attribute)
  const desk = await browser.newPage({ viewport: { width: 1280, height: 860 }, reducedMotion: "reduce" });
  await desk.setContent(page);
  const fine = await sizes(desk);
  assert.deepEqual(tooSmall(fine, 24), [], "a target under 24 px under a mouse");
  const row = await desk.locator("#row").boundingBox();
  assert.equal(row.height, 32, "sidebar rows stay 32 px under a mouse");
  assert.equal((await desk.locator("#row .sb-r").boundingBox()).height, 32);
  assert.equal((await desk.locator("#phead").boundingBox()).height, 37, "pane headers stay 36 px (and their hairline) under a mouse");
  assert.equal((await desk.locator("#band .island").boundingBox()).height, 30);
  await desk.evaluate(() => document.documentElement.setAttribute("data-pointer", "coarse"));
  const coarse = await sizes(desk);
  assert.deepEqual(tooSmall(coarse, 40), [], "a target under 40 px under a finger");
  assert.equal((await desk.locator("#row").boundingBox()).height, 40);
  assert.equal((await desk.locator("#phead").boundingBox()).height, 45, "44 px (and the hairline) under a finger");
  const island = await desk.locator("#band .island").boundingBox(), bandBox = await desk.locator("#band").boundingBox();
  assert.ok(island.y >= bandBox.y && island.y + island.height <= bandBox.y + bandBox.height, "the island stays inside the 48 px band");
  assert.equal(await desk.locator("#pal-input").evaluate((e) => getComputedStyle(e).fontSize), "17px");
  assert.equal(await desk.locator("#kit .inp").evaluate((e) => getComputedStyle(e).fontSize), "16px", "fields are 16 px under a finger");

  // ---------------------------------------------------------------- 130 % text: nothing clipped, controls grew
  await desk.evaluate(() => document.documentElement.removeAttribute("data-pointer"));
  const before = Object.fromEntries((await sizes(desk)).map((s) => [s.what, s.h]));
  for (const scale of ["1.15", "1.3"]) {
    await desk.evaluate((s) => document.documentElement.style.setProperty("--text-scale", s), scale);
    assert.deepEqual(await clipped(desk), [], `text clipped at ${scale}`);
  }
  const after = await sizes(desk);
  assert.equal(await desk.locator("#row .sb-r .t").evaluate((e) => getComputedStyle(e).fontSize), "16.9px");
  assert.equal(await desk.locator("#kit .btn").first().evaluate((e) => getComputedStyle(e).fontSize), "16.9px");
  assert.ok(after.every((s) => s.h >= (before[s.what] ?? 0) - 0.5), "no control got shorter");
  await desk.evaluate(() => document.documentElement.setAttribute("data-pointer", "coarse"));
  assert.deepEqual(await clipped(desk), [], "text clipped at 130 % under a finger");
  await desk.close();

  // ---------------------------------------------------------------- a phone: the media query, a notch, the keyboard
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3, reducedMotion: "reduce" });
  await phone.setContent(page);
  assert.equal(await phone.evaluate(() => matchMedia("(pointer: coarse)").matches), true, "the phone reports a coarse pointer");
  assert.equal(await phone.evaluate(() => innerWidth), 390, "the page fits the phone (nothing wider than the screen)");
  assert.deepEqual(tooSmall(await sizes(phone), 40), [], "a target under 40 px on a phone (media query)");
  // Chrome has no notch: set the safe areas the way env() would (the kit's --safe-* tokens are all the chrome reads).
  await phone.evaluate(() => { const s = document.documentElement.style; s.setProperty("--safe-top", "47px"); s.setProperty("--safe-bottom", "34px"); s.setProperty("--safe-left", "0px"); s.setProperty("--safe-right", "0px"); });
  assert.equal(Math.round((await phone.locator("#band").boundingBox()).y), 47, "the band starts under the notch");
  const sb = await phone.locator("#sidebar").evaluate((e) => { const s = getComputedStyle(e); return [s.paddingTop, s.paddingBottom]; });
  assert.deepEqual(sb, ["47px", "34px"], "the sidebar pads itself clear of the notch and home indicator");
  const main = await phone.locator("#main").boundingBox();
  assert.ok(main.y >= 47 + 48 - 0.5 && main.y + main.height <= 844 - 34 + 0.5, `the panes sit between the band and the home indicator (${main.y}..${main.y + main.height})`);
  const pal = await phone.locator("#palette").boundingBox();
  assert.ok(pal.y >= 47 - 0.5 && pal.y + pal.height <= 844 - 34 + 0.5, `the palette clears the notch and home indicator (${pal.y}..${pal.y + pal.height})`);
  // The keyboard: the shell writes --kb from visualViewport (frame/viewport.ts); here it is set as it would be.
  await phone.evaluate(() => document.documentElement.style.setProperty("--kb", "336px"));
  const palKb = await phone.locator("#palette").boundingBox();
  assert.ok(palKb.y + palKb.height <= 844 - 336 + 0.5, `the palette ends above the keyboard (${Math.round(palKb.y + palKb.height)} > ${844 - 336})`);
  const dlg = await phone.locator("#dialog").boundingBox();
  assert.ok(dlg.y >= 47 - 0.5 && dlg.y + dlg.height <= 844 - 336 + 0.5, `the dialog ends above the keyboard (${Math.round(dlg.y + dlg.height)})`);
  assert.ok(await phone.locator("#dialog .df .btn").isVisible(), "the dialog's footer stays on screen");
  await phone.close();
  console.log("Density, safe areas, keyboard inset and text size passed (mouse, html[data-pointer], touch phone; 115 and 130 % text; real kit and shell CSS).");
} finally { await browser.close(); }
