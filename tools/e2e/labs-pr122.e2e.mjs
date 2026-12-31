// Labs round twenty-one (PR #122), against the real host and the built shell: Recent answers in the bar (the new
// switch `baranswers`), Half-remembered's sketch (`recall`), Living seams' living source and Take the change (`seams`),
// and What it can touch's map of every app in Privacy and security (`touch`). Each is switched from Settings > Labs as a
// person would, shown doing what its sentence says, reloaded, and shown gone when it is off.
// Not here: Replay's "Take back this step" and Customs' walled messages need an Agent run, so a model engine with a key.
// Build the shell and the apps first, then:
// MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile CHROME=/path/to/chrome \
// node tools/e2e/labs-pr122.e2e.mjs --binary target/debug/mini --packages-dir packages/.local
// LABS=seams,touch runs only those.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";
import { check, done, snap, startRealHost, openLabsTab, openSettingsTab, pressApp, setPanes } from "./lib.mjs";

const arg = (key, fallback) => { const i = process.argv.indexOf(key); return i < 0 ? fallback : process.argv[i + 1]; };
const packages = resolve(arg("--packages-dir", "packages/.local"));
const only = (process.env.LABS ?? "").split(",").filter(Boolean);
const wants = (id) => !only.length || only.includes(id);
const MOD = process.platform === "darwin" ? "Meta" : "Control";

const host = await startRealHost(resolve(arg("--binary", "target/debug/mini")), packages);
const api = async (method, path, body) => {
  const r = await fetch(host.url + path, { method, headers: { authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  assert(r.ok, `${method} ${path}: ${r.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
};
const invoke = (action, input) => api("POST", "/api/v1/actions/invoke", { action, input, waitMs: 20000 });
const install = async (id) => {
  const r = await api("POST", "/api/v1/apps/install", { source: { kind: "file", path: resolve(packages, `${id}.minipkg`) } });
  if (r.status === "review") await api("POST", "/api/v1/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.filter((c) => !c.autoGranted).map((c) => c.id) });
};

const errors = [];
let browser;
try {
  for (const id of ["dev.mini.notes", "dev.mini.editor", "dev.mini.voice"]) await install(id);
  await invoke("notes.create.v1", { text: "Alpha plan\nthe first note carries the cargo words", pinned: true });
  await invoke("notes.create.v1", { text: "Beta follow up\nsee the start", pinned: true });

  browser = await chromium.launch({ executablePath: process.env.CHROME || chromePath(), args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message.slice(0, 200)}`));
  page.on("response", (r) => { if (r.status() >= 500) errors.push(`HTTP ${r.status()} ${r.url().replace(host.url, "")}`); });

  const flat = (s) => (s ?? "").replace(/\s+/g, " ").trim();
  const settle = (ms = 500) => page.waitForTimeout(ms);
  const boot = async (p = page) => {
    await p.waitForSelector("aside.sidebar");
    await p.waitForTimeout(800);
    const skip = p.getByRole("button", { name: "Skip for now" });
    if (await skip.count()) { await skip.click(); await p.waitForTimeout(500); }
  };
  const openApp = async (name, p = page) => { await pressApp(p, name); await p.waitForTimeout(1500); };
  const openSettings = async (section) => {
    await openSettingsTab(page, section, "Privacy and data");
    // The map waits behind its own line; open it as a person would. (With the switch off there is none to wait for.)
    await page.locator('[data-testid="touch-across-summary"]').waitFor({ state: "attached", timeout: 2500 }).catch(() => undefined);
    const closed = page.locator('details:not([open]):has([data-testid="touch-across-summary"]) > summary');
    for (let n = await closed.count(); n > 0; n--) await closed.first().click();
    await settle(600);
  };
  const openLabs = async () => {
    await openLabsTab(page);
    await page.waitForSelector('[data-setting="lab-kin"] [role=switch]:not([disabled])');
  };
  const labSwitch = (id) => page.locator(`[data-setting="lab-${id}"] [role=switch]`);
  const setLab = async (id, on) => {
    await openLabs();
    if ((await labSwitch(id).getAttribute("aria-checked")) !== String(on)) await labSwitch(id).click();
    await page.waitForSelector(`[data-setting="lab-${id}"] [role=switch][aria-checked="${on}"]:not([disabled])`);
    await settle(300);
  };
  const reloaded = async (id) => {
    await page.reload(); await boot(); await openLabs();
    return (await labSwitch(id).getAttribute("aria-checked")) === "true";
  };
  const paletteOf = (p) => p.locator(".palette");
  const palette = paletteOf(page);
  const openPalette = async (query, p = page) => {
    await p.keyboard.press(`${MOD}+k`);
    await paletteOf(p).waitFor();
    if (query) { await p.keyboard.type(query); await p.waitForTimeout(600); }
  };
  const closePalette = async (p = page) => { for (let i = 0; i < 3 && await paletteOf(p).count(); i++) { await p.keyboard.press("Escape"); await p.waitForTimeout(250); } };
  const paletteTitles = () => palette.locator("button.pal-item span.a").allTextContents();
  const offered = async (query) => { await openPalette(query); const t = await paletteTitles(); await closePalette(); return t; };
  const notesFrames = async () => {
    const out = [];
    for (const f of page.frames()) {
      if (f === page.mainFrame() || f.isDetached() || await f.title().catch(() => "") !== "Notes") continue;
      // A pane left behind by an earlier layout keeps its frame; only the ones on screen count.
      const el = await f.frameElement().catch(() => null);
      if (el && await el.isVisible()) out.push(f);
    }
    return out;
  };
  const panes = async (n) => { await setPanes(page, n); await settle(900); };
  const storedKeys = (re) => page.evaluate((src) => Object.keys(localStorage).filter((k) => new RegExp(src, "i").test(k)), re.source);

  await page.goto(host.url);
  await boot();

  // ---------------------------------------------------------------- baranswers
  if (wants("baranswers")) {
    const HEAD = "Recent answers in Notes";
    /** Run Notes' read-only "List notes" from the window's bar, the way a person does. */
    const askFromBar = async () => {
      await openApp("Notes");
      await openPalette("List notes");
      await palette.locator("button.pal-item", { hasText: "List notes" }).first().click();
      for (let i = 0; i < 3 && await palette.count(); i++) {
        const run = palette.getByRole("button", { name: /^Run/ }).first();
        if (await run.count()) await run.click(); else await page.keyboard.press("Enter");
        await settle(900);
      }
      await settle(1200);
    };
    const barText = async (p = page) => { await openPalette("", p); const t = flat(await paletteOf(p).textContent()); return t; };

    await check("baranswers: off as shipped, and its row says it needs The bar knows the pane", async () => {
      await openLabs();
      assert.equal(await labSwitch("baranswers").getAttribute("aria-checked"), "false", "off by default");
      await snap(page, "labs-pr122-baranswers-row");
    });
    await check("baranswers off: an answer from the bar is not kept or listed", async () => {
      await askFromBar();
      assert.ok(!(await barText()).includes(HEAD), "no Recent answers group");
      await snap(page, "labs-pr122-baranswers-off");
      await closePalette();
    });
    await check("baranswers on: the answer is listed under the app, with its detail, Ask again and Forget", async () => {
      await setLab("baranswers", true);
      await openApp("Notes");
      assert.ok(!(await barText()).includes(HEAD), "nothing listed before anything was asked");
      await closePalette();
      await askFromBar();
      const text = await barText();
      assert.ok(text.includes(HEAD), `the group is listed: ${text.slice(0, 300)}`);
      for (let i = 0; i < 20 && !(await palette.locator(".pal-answer").count()); i++) { await page.keyboard.press("ArrowDown"); await settle(120); }
      assert.equal(await palette.locator(".pal-answer").count(), 1, "the answer's detail shows on its row");
      assert.match(flat(await palette.locator(".pal-answer").textContent()), /Alpha plan|Beta follow up|2 notes/, "the detail holds what the action answered");
      assert.equal(await palette.getByRole("button", { name: "Ask again" }).count(), 1, "Ask again is offered for a read-only action");
      await snap(page, "labs-pr122-baranswers-on");
      assert.deepEqual(await storedKeys(/answer/), [], "nothing written to this device's storage");
      await closePalette();
    });
    await check("baranswers: a second window does not see this window's answers", async () => {
      const other = await context.newPage();
      await other.goto(host.url); await boot(other);
      await openApp("Notes", other);
      assert.ok(!(await barText(other)).includes(HEAD), "not listed in the other window");
      await other.close();
      await page.bringToFront();
    });
    await check("baranswers: Forget drops the answer", async () => {
      await openApp("Notes");
      await openPalette("");
      for (let i = 0; i < 20 && !(await palette.locator(".pal-answer").count()); i++) { await page.keyboard.press("ArrowDown"); await settle(120); }
      await palette.getByRole("button", { name: /^Forget the answer/ }).click();
      await settle(400);
      assert.ok(!flat(await palette.textContent()).includes(HEAD), "the group is gone");
      await closePalette();
    });
    await check("baranswers: answers are gone after a reload; off, nothing is kept or shown", async () => {
      await askFromBar();
      assert.ok((await barText()).includes(HEAD), "listed again after asking again");
      await closePalette();
      assert.equal(await reloaded("baranswers"), true, "switch on after reload");
      await openApp("Notes");
      assert.ok(!(await barText()).includes(HEAD), "memory only: not listed after a reload");
      await closePalette();
      await askFromBar();
      await setLab("baranswers", false);
      await openApp("Notes");
      assert.ok(!(await barText()).includes(HEAD), "not listed with the switch off");
      await closePalette();
      await setLab("baranswers", true);
      await openApp("Notes");
      assert.ok(!(await barText()).includes(HEAD), "turning it on again starts empty");
      await closePalette();
      await setLab("baranswers", false);
    });
  }

  // ---------------------------------------------------------------- seams
  if (wants("seams")) {
    /** Two Notes panes: one pinned note on the left, the other on the right. */
    const twoNotes = async () => {
      await panes(1);
      await openApp("Notes");
      await panes(2);
      // From the empty pane's own tiles: the sidebar's button goes to the Notes that is open already.
      await page.locator(".slot-empty").getByRole("button", { name: "Notes", exact: true }).first().click();
      await settle(2500);
      const fs = await notesFrames();
      assert.equal(fs.length, 2, "Notes is open in both panes");
      const [left, right] = fs;
      await left.locator("button.item", { hasText: /^Alpha/ }).first().click();
      await left.waitForFunction(() => /cargo words/.test(document.querySelector("textarea.body")?.value ?? ""));
      await right.locator("button.item", { hasText: /^Beta follow up/ }).first().click();
      await right.waitForFunction(() => /see the start/.test(document.querySelector("textarea.body")?.value ?? ""));
      return { left, right };
    };
    const carry = async ({ left, right }) => {
      await left.locator("textarea.body").click();
      await page.keyboard.press(`${MOD}+a`);
      await page.keyboard.press(`${MOD}+c`);
      await settle(400);
      await right.locator("textarea.body").click();
      await page.keyboard.press(`${MOD}+ArrowDown`);
      await page.keyboard.press(`${MOD}+v`);
      await settle(1500);
      assert.match(await right.locator("textarea.body").inputValue(), /cargo words/, "the paste landed");
    };
    /** Change the copied passage where it came from: three characters in, type a word. */
    const editSource = async ({ left }, word) => {
      await left.locator("textarea.body").click();
      await page.keyboard.press(`${MOD}+a`);
      await page.keyboard.press("ArrowLeft");
      for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowRight");
      await page.keyboard.type(`${word} `);
      await settle(1500);
    };
    const badge = page.locator("button.seam-badge");
    const openLedger = async () => { if (!await page.locator(".seam-ledger:not([hidden])").count()) await badge.first().click(); await settle(400); };

    await check("seams off (as shipped): a changed source leaves no mark and offers nothing", async () => {
      const two = await twoNotes();
      await carry(two);
      await editSource(two, "FIRST");
      assert.equal(await page.locator(".seam-mark").count(), 0, "no seam drawn");
      assert.equal(await page.locator(".lg-take").count(), 0, "no Take the change");
      await snap(page, "labs-pr122-seams-off");
      await panes(1);
    });
    await check("seams on: the row says the passage changed where it came from and offers Take the change", async () => {
      await setLab("seams", true);
      await page.reload(); await boot();
      const two = await twoNotes();
      await carry(two);
      await badge.first().waitFor();
      await openLedger();
      assert.equal(await page.locator(".lg-take").count(), 0, "nothing to take before the source changes");
      await snap(page, "labs-pr122-seams-crossed");
      await editSource(two, "NEWER");
      await openLedger();
      await page.locator(".lg-take").first().waitFor();
      assert.match(await badge.first().getAttribute("aria-label") ?? "", /changed where/, "the badge says so");
      assert.doesNotMatch(await two.right.locator("textarea.body").inputValue(), /NEWER/, "nothing is swapped until the press");
      await snap(page, "labs-pr122-seams-changed");
      await page.locator(".lg-take").first().click();
      await two.right.waitForFunction(() => /NEWER/.test(document.querySelector("textarea.body")?.value ?? ""));
      await settle(600);
      await snap(page, "labs-pr122-seams-taken");
    });
    await check("seams: the session's marks do not outlive a reload; off draws nothing", async () => {
      assert.equal(await reloaded("seams"), true, "switch on after reload");
      assert.equal(await page.locator(".lg-take").count(), 0, "no Take the change after a reload");
      await setLab("seams", false);
      const two = await twoNotes();
      await carry(two);
      await editSource(two, "THIRD");
      assert.equal(await page.locator(".seam-mark").count(), 0, "no seam drawn");
      await panes(1);
    });
  }

  // ---------------------------------------------------------------- recall
  if (wants("recall")) {
    const TITLE = "Layouts I had…";
    const row = palette.locator("button.pal-item", { hasText: TITLE });
    const sketch = page.locator(".rsk-screen");
    const stand = async () => {
      await panes(1);
      await openApp("Notes");
      await panes(2);
      await openApp("Editor");
      await settle(11_000);
      await panes(1);
      await settle(600);
    };
    await check("recall off (as shipped): the search and its sketch are not offered", async () => {
      assert.ok(!(await offered("Layouts I had")).includes(TITLE), "search not offered");
      assert.equal(await sketch.count(), 0);
    });
    await check("recall on: Sketch where it was finds the layout that stood, and says what it matched", async () => {
      await setLab("recall", true);
      await stand();
      await openApp("Voice"); // a thing already on screen is only focused, so stand somewhere else
      await openPalette("Layouts I had");
      await row.waitFor();
      await row.click();
      await page.getByRole("button", { name: "Sketch where it was" }).click();
      await sketch.waitFor();
      await snap(page, "labs-pr122-recall-sketch-empty");
      await sketch.locator(".rsk-cell").first().click();
      await page.locator(".rcl-clues").getByRole("button", { name: "Editor", exact: true }).first().click();
      await sketch.locator(".rsk-cell").nth(1).click();
      await settle(500);
      const hits = page.locator('[aria-label="Things that fit the sketch"] [role=option]');
      assert.ok(await hits.count() >= 1, `something fits: ${flat(await page.locator(".rcl-count").textContent())}`);
      await snap(page, "labs-pr122-recall-sketch-hits");
    });
    await check("recall: only a press opens the thing, beside the focused pane, with Undo", async () => {
      const hits = page.locator('[aria-label="Things that fit the sketch"] [role=option]');
      await hits.first().click();
      await settle(400);
      if (await sketch.count()) { await page.keyboard.press("Enter"); }
      await settle(2000);
      assert.equal(await sketch.count(), 0, "the sketch closed on the press");
      await snap(page, "labs-pr122-recall-sketch-opened");
      assert.equal((await notesFrames()).length, 1, "the thing opened");
      const undo = page.getByRole("button", { name: /^Undo/ });
      assert.ok(await undo.count() >= 1, "Undo is offered");
      await undo.first().click();
      await settle(900);
      assert.equal((await notesFrames()).length, 0, "Undo puts the panes back");
    });
    await check("recall: the sketch is there after a reload; off, it is gone", async () => {
      assert.equal(await reloaded("recall"), true, "switch on after reload");
      await openApp("Notes");
      await openPalette("Layouts I had");
      await row.waitFor();
      await row.click();
      assert.equal(await page.getByRole("button", { name: "Sketch where it was" }).count(), 1);
      await closePalette();
      await setLab("recall", false);
      assert.ok(!(await offered("Layouts I had")).includes(TITLE), "search not offered");
      assert.equal(await sketch.count(), 0);
      await panes(1);
    });
  }

  // ---------------------------------------------------------------- touch
  if (wants("touch")) {
    const across = page.locator('[data-setting="touch-across"], #touch-across, [data-testid="touch-across-summary"]');
    await check("touch on (as shipped): Privacy and security shows every installed app on one map", async () => {
      await openLabs();
      assert.equal(await labSwitch("touch").getAttribute("aria-checked"), "true", "on by default");
      await openSettings("Privacy and security");
      await page.locator('[data-testid="touch-across-summary"]').waitFor();
      await page.locator('[data-testid="touch-across-summary"]').scrollIntoViewIfNeeded();
      await snap(page, "labs-pr122-touch-map");
      const lit = page.locator(".cmap-tile[data-cap]:not([disabled])");
      assert.ok(await lit.count() >= 1, "at least one area is lit");
    });
    await check("touch: a lit tile names the apps that reach it; an install grant has Open, not Revoke", async () => {
      const grants = await api("GET", "/api/v1/grants");
      const g = grants.find((x) => x.grantedBy === "install") ?? grants[0];
      assert.ok(g, "the profile has a grant to look at");
      const tile = page.locator(`.cmap-tile[data-cap="${g.capability}"]`).first();
      if (await tile.count()) await tile.click(); else await page.locator(".cmap-tile[aria-pressed], .cmap-tile[data-lit], .cmap-tile").first().click();
      const picked = page.locator('[data-testid="touch-picked"]');
      await picked.waitFor();
      await picked.scrollIntoViewIfNeeded();
      const holders = picked.locator('[data-testid="touch-holder"]');
      assert.ok(await holders.count() >= 1, "the apps that reach it are named");
      await snap(page, "labs-pr122-touch-picked");
      const requested = new Set(grants.filter((x) => x.grantedBy === "request").map((x) => x.appId));
      for (let i = 0; i < await holders.count(); i++) {
        const h = holders.nth(i);
        const app = await h.getAttribute("data-app");
        const revoke = await h.getByRole("button", { name: /^Revoke/ }).count();
        if (!requested.has(app)) assert.equal(revoke, 0, `${app} holds no always-allow grant, so no Revoke`);
        assert.equal(await h.getByRole("button", { name: /^Open/ }).count(), 1, `${app} has Open`);
      }
      const after = await api("GET", "/api/v1/grants");
      assert.equal(after.length, grants.length, "looking grants and revokes nothing");
    });
    await check("touch off: the map is gone from Privacy and security, over a reload too", async () => {
      await setLab("touch", false);
      await openSettings("Privacy and security");
      assert.equal(await page.locator('[data-testid="touch-across-summary"]').count(), 0, "no map");
      assert.equal(await across.count(), 0, "no section");
      await snap(page, "labs-pr122-touch-off");
      assert.equal(await reloaded("touch"), false, "switch off after reload");
      await openSettings("Privacy and security");
      assert.equal(await page.locator('[data-testid="touch-across-summary"]').count(), 0, "no map after reload");
      await setLab("touch", true);
    });
  }
} finally {
  await browser?.close().catch(() => undefined);
  await host.close();
}
await done(errors);
