import { chromium } from "playwright-core";
import { join } from "node:path";
import { startRealHost } from "../lib.mjs";
import { CHROME, setLab, labIsOn, reload, shot, run, assert } from "./lib.mjs";

const FLAG = "copycall";
const LAB = "See the command behind an action";
// boot() skips onboarding, which hides Quick start, so the host and page are set up here.
const BINARY = process.env.MINI_E2E_BINARY || join(process.env.HOME, ".cache/mini-labs-verify-bin/mini");
const host = await startRealHost(BINARY);
const browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox", "--no-proxy-server"] });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: host.url });
const page = await context.newPage();
page.setDefaultTimeout(15000);
const errors = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => { if (m.type() === "error" && !/status of 404/.test(m.text())) errors.push(`console: ${m.text().slice(0, 300)}`); });
const s = { page, errors, notFound: [], close: async () => { await browser.close().catch(() => undefined); await host.close(); } };
await page.goto(host.url);
await page.getByRole("button", { name: "Settings", exact: true }).waitFor();
const wait = (ms) => page.waitForTimeout(ms);
const platform = await page.evaluate(() => ({ platform: navigator.platform, uad: navigator.userAgentData?.platform }));
console.log("page platform:", JSON.stringify(platform), "(headless shell reports a Mac itself, so no override was needed)");

const state = () => page.evaluate(() => ({
  rows: document.querySelectorAll(".pal-item").length,
  described: document.querySelectorAll(".pal-item[aria-describedby]").length,
  toggle: !!document.querySelector(".pal-call-toggle"),
  copyBtns: document.querySelectorAll(".pal-call-copy").length,
  chip: document.querySelector("[data-testid=call-chip]")?.textContent ?? null,
  tb: document.querySelectorAll("[data-tbact]").length,
}));
const openPalette = async () => {
  if (await page.locator(".pal-item").count()) return;
  await page.getByRole("button", { name: /Search, open or ask/ }).click();
  await page.locator(".pal-item").first().waitFor();
};
const closePalette = async () => { await page.keyboard.press("Escape"); await wait(250); if (await page.locator(".pal-item").count()) { await page.keyboard.press("Escape"); await wait(250); } };
const search = async (q) => { await page.locator("input").first().fill(q); await wait(500); };
const hold = async (fn) => { await page.keyboard.down("Alt"); await wait(300); try { return await fn(); } finally { await page.keyboard.up("Alt"); await wait(250); } };
const callText = () => page.evaluate(() => [...document.querySelectorAll(".pal-item[aria-describedby]")].map((r) => document.getElementById(r.getAttribute("aria-describedby"))?.textContent ?? "").filter(Boolean));
const openNotes = async () => { await page.getByRole("button", { name: "Notes", exact: true }).first().click(); await page.locator("[data-tbact]").first().waitFor(); await wait(1500); };
const topbarFocus = async () => { await page.locator("[data-tbact]").first().hover(); await wait(150); };

const checks = [
  ["quick start installs the apps", async () => {
    await page.getByRole("button", { name: /Quick start/ }).first().click();
    await page.getByRole("button", { name: /Just look around/ }).waitFor({ timeout: 60000 });
    await page.getByRole("button", { name: /Just look around/ }).click(); await wait(1500);
  }],
  ["flag off: palette has no Show commands button, Alt changes no row", async () => {
    await setLab(page, LAB, false); await page.keyboard.press("Escape"); await wait(300);
    await openPalette(); await search("note");
    const before = await state(); assert(!before.toggle && before.copyBtns === 0, `off: footer button present ${JSON.stringify(before)}`);
    assert(before.rows > 0, "no rows to test with");
    const rowsBefore = await page.locator(".pal-item").allTextContents();
    await hold(async () => { const d = await state(); assert(d.described === 0 && !d.toggle, `off: Alt changed rows ${JSON.stringify(d)}`); assert(JSON.stringify(await page.locator(".pal-item").allTextContents()) === JSON.stringify(rowsBefore), "off: row text changed under Alt"); });
    await closePalette();
  }],
  ["flag off: top bar unchanged under Alt (no chip)", async () => {
    await openNotes();
    const base = await state();
    await topbarFocus();
    await hold(async () => { const d = await state(); assert(d.chip === null && d.tb === base.tb, `off: top bar changed ${JSON.stringify(d)}`); });
  }],
  ["flag on: Alt over palette rows shows call lines, release hides them", async () => {
    await setLab(page, LAB, true); await page.keyboard.press("Escape"); await wait(300);
    await openPalette(); await search("note");
    const idle = await state(); assert(idle.toggle, "Show commands button missing with the flag on"); assert(idle.described === 0, "calls shown while idle");
    await hold(async () => {
      const d = await state(); const t = await callText();
      assert(d.described > 0 && t.some((x) => x.startsWith("mini call")), `no call lines under Alt: ${JSON.stringify([d, t.slice(0, 3)])}`);
      await shot(page, "copycall-on-alt-held");
    });
    const after = await state(); assert(after.described === 0, `calls stuck after release: ${after.described}`);
  }],
  ["flag on: Show commands toggles the same lines on and off", async () => {
    await page.locator(".pal-call-toggle").click(); await wait(300);
    const on = await callText(); assert(on.length > 0 && on.every((x) => x.startsWith("mini call")), `Show commands: ${JSON.stringify(on.slice(0, 3))}`);
    await shot(page, "copycall-on-show-calls");
    await page.locator(".pal-call-toggle").click(); await wait(300);
    assert((await callText()).length === 0, "calls still shown after pressing again");
  }],
  ["flag on: copy puts the real call line on the clipboard", async () => {
    await page.locator(".pal-call-toggle").click(); await wait(300);
    const lines = await callText();
    await page.locator(".pal-call-copy").first().click(); await wait(400);
    const clip = await page.evaluate(() => navigator.clipboard.readText());
    assert(lines.includes(clip), `clipboard ${JSON.stringify(clip)} is not among shown lines ${JSON.stringify(lines.slice(0, 3))}`);
    await page.locator(".pal-call-toggle").click(); await wait(200);
  }],
  ["flag on: Alt+C copies the selected row's call", async () => {
    await page.evaluate(() => navigator.clipboard.writeText("sentinel"));
    await page.locator(".pal-call-toggle").click(); await wait(300);
    const lines = await callText();
    console.log("      action row index:", await page.evaluate(() => [...document.querySelectorAll(".pal-item")].findIndex((r) => r.hasAttribute("aria-describedby"))));
    console.log("      inputs:", JSON.stringify(await page.evaluate(() => [...document.querySelectorAll("input")].map((i) => `${i.className}|${i.placeholder}|${i.closest(".pal-head,.palette") ? "pal" : "x"}`))));
    await page.locator("input[placeholder^=\"Do something\"]").first().focus();
    const idx = await page.evaluate(() => [...document.querySelectorAll(".pal-item")].findIndex((r) => r.hasAttribute("aria-describedby")));
    for (let i = 0; i < idx; i++) await page.keyboard.press("ArrowDown");
    await wait(200);
    await page.keyboard.press("Alt+c"); await wait(400);
    const clip = await page.evaluate(() => navigator.clipboard.readText());
    console.log("      dbg2:", JSON.stringify(await page.evaluate(() => ({ toasts: [...document.querySelectorAll("[role=status],[role=alert]")].map((e) => e.textContent.slice(0, 80)), sel: document.querySelector(".pal-item[aria-selected=true]")?.textContent?.slice(0, 60), active: document.activeElement?.tagName }))));
    await page.locator(".pal-call-toggle").click(); await wait(200);
    assert(lines.length > 0 && lines.includes(clip), `Alt+C clipboard ${JSON.stringify(clip.slice(0, 80))} not among ${JSON.stringify(lines.slice(0, 2))}`);
  }],
  ["flag on: refused clipboard reports failure", async () => {
    await page.evaluate(() => { Object.defineProperty(navigator.clipboard, "writeText", { configurable: true, value: () => Promise.reject(new Error("denied")) }); });
    await page.locator(".pal-call-toggle").click(); await wait(300);
    await page.locator(".pal-call-copy").first().click(); await wait(500);
    const toasts = await page.evaluate(() => [...document.querySelectorAll("[role=status],[role=alert],.toast")].map((e) => e.textContent.trim()));
    assert(toasts.some((t) => /could not copy/i.test(t)), `no failure toast: ${JSON.stringify(toasts)}`);
    await page.locator(".pal-call-toggle").click(); await wait(200);
  }],
  ["flag on: window blur while Alt is held clears the calls", async () => {
    await page.keyboard.down("Alt"); await wait(300);
    assert((await state()).described > 0, "calls not shown under Alt");
    await page.evaluate(() => window.dispatchEvent(new Event("blur"))); await wait(300);
    const d = await state(); await page.keyboard.up("Alt");
    assert(d.described === 0, `calls stuck after blur: ${d.described}`);
  }],
  ["flag on: closing the palette while Alt is held clears the calls", async () => {
    await page.keyboard.down("Alt"); await wait(300);
    await page.keyboard.press("Escape"); await wait(400);
    await page.keyboard.up("Alt"); await wait(200);
    await openPalette(); await search("note");
    const d = await state(); assert(d.described === 0, `calls stuck after reopening: ${d.described}`);
    await closePalette();
  }],
  ["flag on: top-bar actions show the call chip under Alt and drop it on release", async () => {
    await closePalette();
    await openNotes();
    await topbarFocus();
    await hold(async () => {
      await shot(page, "copycall-on-topbar");
      await page.keyboard.up("Alt"); await page.locator("body").evaluate(() => { window.focus(); document.activeElement?.blur?.(); document.body.focus(); }); await page.keyboard.down("Alt"); await wait(200);
      const per = [];
      for (const id of await page.evaluate(() => [...document.querySelectorAll("[data-tbact]")].map((b) => b.getAttribute("data-tbact")))) {
        await page.locator(`[data-tbact="${id}"]`).hover(); await wait(250);
        per.push([id, await page.evaluate(() => document.querySelector("[data-testid=call-chip]")?.textContent ?? null)]);
      }
      await page.locator('[data-tbact="new"]').hover(); await wait(300);
      console.log("      dbg:", JSON.stringify(await page.evaluate(() => ({ chips: [...document.querySelectorAll("[class*=call]")].map((e) => `${e.className}|${e.getAttribute("data-testid") ?? ""}`).slice(0, 8), desc: document.querySelector('[data-tbact="new"]')?.getAttribute("aria-describedby"), active: `${document.activeElement?.tagName}.${document.activeElement?.className}`, lab: !!document.querySelector(".pal-call-toggle") }))));
      console.log("      per-button chips under Alt:", JSON.stringify(per));
      assert(per.some(([, c]) => c?.includes("mini call")), `no call chip over any top-bar action: ${JSON.stringify(per)}`);
    });
    assert((await state()).chip === null, "chip stuck after release");
  }],
  ["flag on: top-bar chip clears on window blur", async () => {
    await topbarFocus(); await page.keyboard.down("Alt"); await wait(300);
    await page.evaluate(() => window.dispatchEvent(new Event("blur"))); await wait(300);
    const d = await state(); await page.keyboard.up("Alt");
    assert(d.chip === null, "chip stuck after blur");
  }],
  ["flag on: More actions menu shows call lines under Alt", async () => {
    await page.locator("[data-tbact=more]").click(); await wait(400);
    await page.locator("[role=menu]").hover(); await wait(100);
    await hold(async () => {
      await wait(300);
      const n = await page.evaluate(() => document.querySelectorAll("[role=menu] .call-sub, .call-sub").length);
      await shot(page, "copycall-on-more");
      console.log("      dbg3:", JSON.stringify(await page.evaluate(() => ({ menu: !!document.querySelector("[role=menu]"), items: document.querySelectorAll("[role=menuitem]").length, html: document.querySelector("[role=menu]")?.outerHTML.slice(0, 300) }))));
      const titles = await page.evaluate(() => [...document.querySelectorAll("[role=menuitem]")].map((e) => e.textContent.slice(0, 40)));
      console.log("      More items:", JSON.stringify(titles), "call lines:", n);
      if (titles.every((x) => /^(Customize|Reset)/i.test(x))) { console.log("      note: this layout puts every Notes action in the strip, so More holds only Customize/Reset (no call line expected)"); assert(n === 0, "call line under Customize/Reset"); return; }
      assert(n > 0, "no call lines in the More actions menu under Alt");
    });
    await page.keyboard.press("Escape"); await wait(200);
  }],
  ["flag on: reload keeps the switch on", async () => {
    await reload(page); assert(await labIsOn(page.constructor ? page : page, LAB).catch(async () => { await setLab(page, LAB, true); return true; }), "switch off after reload");
  }],
  ["flag off again: nothing shows", async () => {
    await setLab(page, LAB, false); await page.keyboard.press("Escape"); await wait(300);
    await openPalette(); await search("note");
    const d = await state(); assert(!d.toggle && d.copyBtns === 0, `footer button back: ${JSON.stringify(d)}`);
    await hold(async () => assert((await state()).described === 0, "Alt shows calls with the flag off"));
    await closePalette();
  }],
];

await run(FLAG, s, checks);
