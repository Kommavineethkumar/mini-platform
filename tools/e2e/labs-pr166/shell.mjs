// Labs round twenty-nine (PR #166), against the real host and the built shell: Kin's "N tabs from the … thread" line under
// the loose tray (`kin`, on by default) and Half-remembered's "Open here" (`recall`, off by default). Each is switched from
// Settings > Labs as a person would, shown doing what its sentence says, reloaded, and shown gone when it is off.
// Build the shell and the apps first, then:
// MINI_DEV_UI=$PWD/ui/shell/dist CHROME=/path/to/chrome MINI_SHOTS=$PWD/.labs-live/shots/shell \
// node tools/e2e/labs-pr166/shell.mjs --binary $HOME/.cache/mini-labs-verify-bin-pr166/mini --packages-dir packages/.local
// LABS=kin or LABS=recall runs only that one.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { chromePath } from "../../chrome-path.mjs";

process.env.MINI_ENGINE_LOCAL_DEV_MINI_ENGINE_CHROMIUM ??= process.env.CHROME || chromePath();
const { check, done, snap, startRealHost, openLabsTab, pressApp, setPanes } = await import("../lib.mjs");

const arg = (flag, fallback) => { const i = process.argv.indexOf(flag); return i > 0 ? process.argv[i + 1] : fallback; };
const only = (process.env.LABS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const wants = (id) => !only.length || only.includes(id);
const NOTES = "dev.mini.notes";
const BROWSER = "dev.mini.browser";

// A small site: a thread of three pages that open each other in new tabs.
const shell = (title, body) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body style="margin:0;font:16px system-ui">${body}</body></html>`;
const opens = (title, next) => shell(title, `<a href="${next}" target="_blank" style="position:fixed;inset:0;display:block;padding:40px">${title}: open the next page in a new tab</a>`);
const site = createServer((req, res) => {
  const path = new URL(req.url, "http://x").pathname;
  const html = path === "/one" ? opens("Harbour one", "/two")
    : path === "/two" ? opens("Harbour two", "/three")
    : path === "/three" ? shell("Harbour three", "<h1>Harbour three</h1><p>The end of the thread.</p>")
    : null;
  res.writeHead(html ? 200 : 404, { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" });
  res.end(html ?? "not found");
});
await new Promise((ok) => site.listen(0, "127.0.0.1", ok));
const SITE = `http://127.0.0.1:${site.address().port}`;

const packages = resolve(arg("--packages-dir", "packages/.local"));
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
  for (const id of [NOTES, "dev.mini.editor", "dev.mini.voice", "dev.mini.agent", "dev.mini.engine.chromium", BROWSER]) await install(id);
  await api("PUT", "/api/v1/settings", { "browser.engine": "dev.mini.engine.chromium" });
  await invoke("notes.create.v1", { text: "Alpha plan\nthe first note carries the cargo words", pinned: true });
  await invoke("notes.create.v1", { text: "Beta follow up\nsee [[Alpha plan]] for the start", pinned: true });

  browser = await chromium.launch({ executablePath: process.env.CHROME || chromePath(), args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message.slice(0, 200)}`));
  // Allowed: an app with no settings to read (404 on the Labs page), and a pane refusing an app's own focus before a press.
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|focus-without-user-activation/.test(m.text())) errors.push(m.text().slice(0, 200)); });
  page.on("response", (r) => { if (r.status() >= 500) errors.push(`HTTP ${r.status()} ${r.url().replace(host.url, "")}`); });

  const settle = (ms = 500) => page.waitForTimeout(ms);
  const boot = async () => {
    await page.waitForSelector("aside.sidebar");
    await settle(800);
    const skip = page.getByRole("button", { name: "Skip for now" });
    if (await skip.count()) { await skip.click(); await settle(); }
  };
  const openApp = async (name) => {
    await pressApp(page, name); await settle(1500);
    // With the Browser in front the sidebar shows the Browser's own tabs; the lists of every app are one press away.
    const everything = page.getByRole("button", { name: "Show everything", exact: true });
    if (await everything.count()) { await everything.first().click(); await settle(); }
  };
  const openLabs = async () => {
    await openLabsTab(page);
    await page.waitForSelector('[data-setting="lab-kin"] [role=switch]:not([disabled])');
  };
  const labSwitch = (id) => page.locator(`[data-setting="lab-${id}"] [role=switch]`);
  /** Flip one lab from the Labs page and wait for the switch to say so. */
  const setLab = async (id, on) => {
    await openLabs();
    await labSwitch(id).scrollIntoViewIfNeeded();
    if ((await labSwitch(id).getAttribute("aria-checked")) !== String(on)) await labSwitch(id).click();
    await page.waitForSelector(`[data-setting="lab-${id}"] [role=switch][aria-checked="${on}"]:not([disabled])`);
    await settle(400);
  };
  /** Reload, then say what the lab's switch reads. */
  const reloaded = async (id) => {
    await page.reload(); await boot(); await openLabs();
    return (await labSwitch(id).getAttribute("aria-checked")) === "true";
  };
  const palette = page.locator(".palette");
  const openPalette = async (query) => {
    // From the shell's own search button: an app that has taken the keyboard (the Agent's message box) may keep the shortcut.
    await page.getByRole("button", { name: /Search, open or ask/ }).first().click();
    await palette.waitFor();
    if (query) { await page.keyboard.type(query); await settle(600); }
  };
  const frameTitled = async (title) => {
    for (const f of page.frames()) if (f !== page.mainFrame() && await f.title().catch(() => "") === title) return f;
    throw new Error(`no app frame titled ${title}`);
  };
  const toastText = async () => (await page.locator(".toasts").allTextContents()).join(" | ");

  await page.goto(host.url);
  await boot();

  const paletteTitles = () => palette.locator("button.pal-item span.a").allTextContents();
  const flat = (s) => (s ?? "").replace(/\s+/g, " ").trim();
  const closePalette = async () => { for (let i = 0; i < 3 && await palette.count(); i++) { await page.keyboard.press("Escape"); await settle(250); } };
  const notesFrames = async () => {
    const out = [];
    for (const f of page.frames()) {
      if (f === page.mainFrame() || f.isDetached() || await f.title().catch(() => "") !== "Notes") continue;
      const el = await f.frameElement().catch(() => null);
      if (el && await el.isVisible()) out.push(f);
    }
    return out;
  };
  const panes = async (n) => { await setPanes(page, n); await settle(900); };
  const browserFrame = async () => frameTitled("Browser").catch(async () => { for (const f of page.frames()) if (await f.locator("form.start-search").count().catch(() => 0)) return f; throw new Error("no Browser frame"); });
  const tabsNow = async () => (await invoke("browser.tabs.group.v1", {})).output;
  const storedKeys = (re) => page.evaluate((src) => Object.keys(localStorage).filter((k) => new RegExp(src, "i").test(k)), re.source);

  await page.goto(host.url);
  await boot();

  await check("Labs page: kin is on and recall is off, as the registry says", async () => {
    await openLabs();
    assert.equal(await labSwitch("kin").getAttribute("aria-checked"), "true", "kin default");
    assert.equal(await labSwitch("recall").getAttribute("aria-checked"), "false", "recall default");
    await snap(page, "labs-pr166-page");
  });

  // ---------------------------------------------------------------- kin: the line under the loose tray
  if (wants("kin")) {
    const line = page.locator("ul.kin-loose li");
    await check("kin: three Browser tabs, each opened from the one before, stay loose", async () => {
      await openApp("Browser");
      const bf = await browserFrame();
      const start = bf.locator("form.start-search input").first();
      await start.click(); await start.fill(`${SITE}/one`); await start.press("Enter"); await settle(4000);
      const box = await (await bf.frameElement()).boundingBox();
      assert.ok(box, "the Browser's pane is on screen");
      for (let i = 0; i < 2; i++) { await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2 + 60); await settle(3500); }
      const out = await tabsNow();
      assert.deepEqual(out.tabs.map((t) => t.title).sort(), ["Harbour one", "Harbour three", "Harbour two"]);
      assert.equal(out.groups.length, 0, "no groups yet");
    });
    await check("kin on (default): one line \"3 tabs from the … thread\" under the loose tray, with Group them and Not now", async () => {
      await settle(1500);
      await line.first().waitFor();
      assert.equal(await line.count(), 1, "one line");
      assert.match(flat(await line.first().textContent()), /3 tabs from the .* thread/);
      assert.equal(await line.first().getByRole("button", { name: /^Group/ }).count(), 1, "Group them");
      assert.equal(await line.first().getByRole("button", { name: /Not now/ }).count(), 1, "Not now");
      await snap(page, "labs-pr166-kin-line");
    });
    await check("kin: Not now hides the line for the session; a reload brings it back (session only)", async () => {
      await line.first().getByRole("button", { name: /Not now/ }).click(); await settle(500);
      assert.equal(await line.count(), 0, "line hidden");
      assert.equal((await tabsNow()).groups.length, 0, "nothing was stacked");
      await page.reload(); await boot(); await openApp("Browser"); await settle(1500);
      assert.equal(await line.count(), 1, "back after a reload");
    });
    await check("kin: Group them groups exactly those tabs; Undo takes the stack apart and closes nothing", async () => {
      await line.first().getByRole("button", { name: /^Group/ }).click(); await settle(1800);
      let out = await tabsNow();
      assert.equal(out.groups.length, 1, "one new group");
      assert.equal(out.tabs.filter((t) => t.group).length, 3, "all three tabs are in it");
      assert.match(await toastText(), /Grouped 3 tabs/);
      assert.equal(await line.count(), 0, "the line is gone once they are stacked");
      await snap(page, "labs-pr166-kin-stacked");
      await page.locator(".toasts").getByRole("button", { name: /Undo/ }).first().click(); await settle(1800);
      out = await tabsNow();
      assert.equal(out.groups.length, 0, "the group is gone");
      assert.equal(out.tabs.length, 3, "the tabs stay open");
      assert.equal(await line.count(), 1, "the line is back");
    });
    await check("kin: Undo on the toast still works after the lab is switched off, and the line goes at once", async () => {
      await line.first().getByRole("button", { name: /^Group/ }).click(); await settle(1500);
      assert.equal((await tabsNow()).groups.length, 1, "stacked");
      await setLab("kin", false);
      const undo = page.locator(".toasts").getByRole("button", { name: /Undo/ });
      assert.ok(await undo.count() >= 1, "the toast is still up (ten seconds)");
      await undo.first().click(); await settle(1500);
      assert.equal((await tabsNow()).groups.length, 0, "Undo took the stack apart with the lab off");
    });
    await check("kin off: no line, no thread, nothing stored; Tidy stays", async () => {
      await openApp("Browser"); await settle(800);
      assert.equal(await line.count(), 0, "no line with the lab off");
      assert.equal(await page.locator("ul.kin-loose").count(), 0, "no list");
      assert.equal(await page.getByRole("button", { name: /Group them|Group \d+ tabs/ }).count(), 0, "no stack button");
      assert.equal(await page.locator("button.sb-tidy").count(), 1, "Tidy is still there");
      await snap(page, "labs-pr166-kin-off");
      assert.equal(await reloaded("kin"), false, "off after a reload");
      await openApp("Browser"); await settle(800);
      assert.equal(await line.count(), 0, "still no line after the reload");
      await setLab("kin", true);
      await openApp("Browser"); await settle(1500);
      assert.equal(await line.count(), 1, "back at once when the lab is switched on");
    });
  }

  // ---------------------------------------------------------------- recall: Open here
  if (wants("recall")) {
    const TITLE = "Layouts I had…";
    const row = palette.locator("button.pal-item", { hasText: TITLE });
    const sketch = page.locator(".rsk-screen");
    const hits = page.locator('[aria-label="Things that fit the sketch"] [role=option]');
    const stand = async () => {
      await panes(1);
      await openApp("Notes");
      await panes(2);
      await openApp("Editor");
      await settle(11_000);
      await panes(1);
      await settle(600);
    };
    const toSketch = async () => {
      await openPalette("Layouts I had");
      await row.waitFor();
      await row.click();
      await page.getByRole("button", { name: "Sketch where it was" }).click();
      await sketch.waitFor();
      await sketch.locator(".rsk-cell").first().click();
      await page.locator(".rcl-clues").getByRole("button", { name: "Editor", exact: true }).first().click();
      await sketch.locator(".rsk-cell").nth(1).click();
      await settle(500);
    };
    await check("recall off (as shipped): nothing offered, no layout history stored", async () => {
      await panes(1);
      await openPalette("Layouts I had");
      assert.ok(!(await paletteTitles()).includes(TITLE), "search not offered");
      await closePalette();
      assert.equal(await sketch.count(), 0);
      assert.deepEqual(await storedKeys(/layoutRecall/), [], "no history stored with the lab off");
    });
    await check("recall on: Open here puts the thing in the focused pane's place; Undo brings the pane back", async () => {
      await setLab("recall", true);
      await stand();
      await openApp("Voice");
      await toSketch();
      assert.ok(await hits.count() >= 1, "something fits the sketch");
      await hits.first().hover(); await settle(300);
      await snap(page, "labs-pr166-recall-sketch");
      await hits.first().getByRole("button", { name: /^Open here/ }).click(); await settle(1800);
      assert.equal(await sketch.count(), 0, "the sketch closed on the press");
      assert.equal((await notesFrames()).length, 1, "the thing opened");
      assert.match(await toastText(), /Opened .* here, in place of/);
      await snap(page, "labs-pr166-recall-here");
      await page.getByRole("button", { name: /^Undo/ }).first().click(); await settle(1200);
      assert.equal((await notesFrames()).length, 0, "Undo puts the replaced pane back");
    });
    await check("recall: the sketch's Return still opens beside, not in place", async () => {
      await panes(1);
      await openApp("Voice");
      await toSketch();
      await hits.first().hover(); await settle(300);
      await page.locator(".rcl-list").focus(); await page.keyboard.press("Enter"); await settle(1800);
      assert.equal((await notesFrames()).length, 1, "the thing opened");
      assert.doesNotMatch(await toastText(), /in place of/);
      await page.getByRole("button", { name: /^Undo/ }).first().click(); await settle(1000);
    });
    await check("recall: Shift+Return in the sketch replaces the focused pane, like Open here", async () => {
      await panes(1);
      await openApp("Voice");
      await toSketch();
      await hits.first().hover(); await settle(300);
      await page.locator(".rcl-list").focus(); await page.keyboard.press("Shift+Enter"); await settle(1800);
      assert.equal((await notesFrames()).length, 1, "the thing opened");
      assert.match(await toastText(), /in place of/);
      await page.getByRole("button", { name: /^Undo/ }).first().click(); await settle(1000);
    });
    await check("recall on over a reload, then off: Open here is gone", async () => {
      assert.equal(await reloaded("recall"), true, "switch on after reload");
      await setLab("recall", false);
      await openPalette("Layouts I had");
      assert.ok(!(await paletteTitles()).includes(TITLE), "search not offered");
      await closePalette();
      assert.equal(await sketch.count(), 0);
      assert.equal(await reloaded("recall"), false, "switch off after reload");
    });
  }

} catch (e) {
  await check("the walk ran to its end", () => { throw e; });
} finally {
  await browser?.close();
  await host.close();
  site.close();
}
done(errors);
