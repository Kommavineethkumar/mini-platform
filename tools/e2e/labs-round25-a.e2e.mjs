// Labs live walk for three steps of round twenty-five, against the real host and the built shell and apps:
//   Kin (labs.kin): a page saved to Notes cites its tab, so the tab's mark reads "Cited in …" and its thread shows the note.
//   Gravity (labs.gravity): unpinning or "Pin this page instead" keeps the place a minute, and a toast offers Undo.
//   Stain (Agent setting labsStain): money amounts from pages are stained values, matched by number and currency.
// Kin and Gravity are walked here: switched from Settings > Labs as a person would, seen working, seen over a reload,
// switched off and seen gone. Stain's amounts need the Agent with a scripted model, which labs-app-agent.e2e.mjs
// already sets up; this script runs its `stainamount` part (tools/e2e/labs-app-agent/stainamount.mjs) at the end.
// What is not a person's press here: the saved note is pinned through the Notes action (the Notes editor is not driven).
// Not in gate-list.txt. Needs the built shell, the packed apps and a Chromium for the engine:
//   pnpm build:ui && pnpm build:apps
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile MINI_SHOTS=$PWD/.labs-live/shots \
//     node tools/e2e/labs-round25-a.e2e.mjs --binary target/debug/mini
// LABS=kin,gravity,stain runs only those.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";

process.env.MINI_ENGINE_LOCAL_DEV_MINI_ENGINE_CHROMIUM ??= process.env.CHROME || chromePath();
const { check: plainCheck, done, snap, startRealHost, openLabsMore } = await import("./lib.mjs");

const arg = (flag, fallback) => { const i = process.argv.indexOf(flag); return i > 0 ? process.argv[i + 1] : fallback; };
const only = (process.env.LABS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const wants = (id) => !only.length || only.includes(id);
const NOTES = "dev.mini.notes";
const BROWSER = "dev.mini.browser";
const here = dirname(fileURLToPath(import.meta.url));

// A small site: a timetable page with a link (same tab) to a second page.
const shell = (title, body) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body style="margin:0;font:16px system-ui">${body}</body></html>`;
const site = createServer((req, res) => {
  const path = new URL(req.url, "http://x").pathname;
  const html = path === "/quay" ? shell("Quay timetable", '<a href="/fares" style="position:fixed;inset:0;display:block;padding:40px">Quay timetable: the first ferry leaves at seven. See the fares.</a>')
    : path === "/fares" ? shell("Ferry fares", "<h1>Ferry fares</h1><p>A day return is cheaper before nine.</p>")
    : null;
  res.writeHead(html ? 200 : 404, { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" });
  res.end(html ?? "not found");
});
await new Promise((ok) => site.listen(0, "127.0.0.1", ok));
const SITE = `http://127.0.0.1:${site.address().port}`;

const packages = resolve(arg("--packages-dir", "packages/.local"));
const binary = resolve(arg("--binary", "target/debug/mini"));
const errors = [];
let browser;
let host;

if (wants("kin") || wants("gravity")) {
  host = await startRealHost(binary, packages);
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
  try {
    for (const id of [NOTES, "dev.mini.engine.chromium", BROWSER]) await install(id);
    await api("PUT", "/api/v1/settings", { "browser.engine": "dev.mini.engine.chromium" });

    browser = await chromium.launch({ executablePath: process.env.CHROME || chromePath(), args: ["--no-sandbox"] });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    /** Console and page errors since the last `watch()`; `quiet` fails a lab that logged any while it was on. */
    let seen = [];
    const watch = () => { seen = []; };
    const quiet = (what) => assert.deepEqual(seen, [], `${what}: errors in the page while the lab was on`);
    const note = (m) => { errors.push(m); seen.push(m); };
    page.on("pageerror", (e) => note(`pageerror: ${e.message.slice(0, 200)}`));
    // Allowed: an app with no settings to read (404 on the Labs page), and a pane refusing an app's own focus before a press.
    page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|focus-without-user-activation/.test(m.text())) note(m.text().slice(0, 200)); });
    page.on("response", (r) => { if (r.status() >= 500) note(`HTTP ${r.status()} ${r.url().replace(host.url, "")}`); });

    const settle = (ms = 500) => page.waitForTimeout(ms);
    const until = async (label, fn, ms = 15000) => {
      const end = Date.now() + ms;
      for (;;) { const v = await fn(); if (v) return v; assert.ok(Date.now() < end, `timed out: ${label}`); await settle(150); }
    };
    const boot = async () => {
      await page.waitForSelector("aside.sidebar");
      await settle(800);
      const skip = page.getByRole("button", { name: "Skip for now" });
      if (await skip.count()) { await skip.click(); await settle(); }
    };
    const openApp = async (name) => { await page.locator(`button.app-btn[aria-label="${name}"]:visible`).first().click(); await settle(1500); };
    const openLabs = async () => {
      await page.getByRole("button", { name: "Settings", exact: true }).first().click();
      await page.getByText("Labs", { exact: true }).first().click();
      await openLabsMore(page);
      await page.waitForSelector('[data-setting="lab-kin"] [role=switch]:not([disabled])');
    };
    const labSwitch = (id) => page.locator(`[data-setting="lab-${id}"] [role=switch]`);
    const setLab = async (id, on) => {
      await openLabs();
      await labSwitch(id).scrollIntoViewIfNeeded();
      if ((await labSwitch(id).getAttribute("aria-checked")) !== String(on)) await labSwitch(id).click();
      await page.waitForSelector(`[data-setting="lab-${id}"] [role=switch][aria-checked="${on}"]:not([disabled])`);
      await settle(400);
    };
    const reloaded = async (id) => {
      await page.reload(); await boot(); await openLabs();
      return (await labSwitch(id).getAttribute("aria-checked")) === "true";
    };
    const browserFrame = async () => {
      for (const f of page.frames()) if (f !== page.mainFrame() && await f.title().catch(() => "") === "Browser") return f;
      for (const f of page.frames()) if (await f.locator("form.start-search").count().catch(() => 0)) return f;
      throw new Error("no Browser frame");
    };
    const sidebarLayout = async (name) => {
      await page.getByRole("button", { name: /Sidebar menu: layout/ }).click();
      await page.locator("button.mi", { hasText: /^Layout: / }).click();
      await page.locator("button.mi", { hasText: name }).first().click();
      await settle(900);
    };
    const toasts = page.locator(".toasts");
    const toastText = async () => (await toasts.allTextContents()).join(" | ");
    /** The row of the Browser tab titled `title` in the To do layout (once Tab Zero), the one that lists pinned tabs as rows with a menu. */
    const row = (title) => page.locator(`aside.sidebar button.sb-inbox-open[aria-label^="${title}"]`).first();
    const menuItems = page.locator("button.mi");
    /** Open the row's menu and return its item labels. */
    const openMenu = async (title) => {
      await page.keyboard.press("Escape");
      await row(title).click({ button: "right" });
      await menuItems.first().waitFor();
      return (await menuItems.allTextContents()).map((s) => s.trim());
    };
    const closeMenu = async () => { await page.keyboard.press("Escape"); await settle(200); };
    const menuOf = async (title) => { const items = await openMenu(title); await closeMenu(); return items; };
    const press = async (title, label) => { await openMenu(title); await menuItems.filter({ hasText: label }).first().click(); await settle(700); };

    /** `check`, with a picture of the page when it fails. */
    const check = (name, fn) => plainCheck(name, async () => {
      try { await fn(); } catch (e) {
        await snap(page, `labs-round25-a-failed-${name.split(":")[0].replace(/\W+/g, "-")}`).catch(() => undefined);
        throw e;
      }
    });

    await page.goto(host.url);
    await boot();

    await check("a Browser tab on the timetable page", async () => {
      await openApp("Browser");
      const bf = await browserFrame();
      const start = bf.locator("form.start-search input").first();
      await start.click(); await start.fill(`${SITE}/quay`); await start.press("Enter");
      await until("the tab to take the page's title", async () => (await page.locator("aside.sidebar").textContent())?.includes("Quay timetable"), 20000);
      await settle(1500);
    });

    // ---------------------------------------------------------------- kin: a page saved to Notes cites its tab
    if (wants("kin")) {
      const mark = page.locator("aside.sidebar .rm-kin-mark");
      const thread = page.locator("section.rm-kin");
      const tabRow = page.locator("nav.sb-scroll button.sb-r", { hasText: "Quay timetable" }).first();
      const showThread = async () => { await tabRow.focus(); await page.keyboard.press("k"); await settle(700); };
      let noteId = "";

      await check("kin: Save Page to Notes makes a note that names the tab it came from, by ids only", async () => {
        // The Browser's own More menu, in the bar the shell draws for it.
        await page.getByRole("button", { name: "More", exact: true }).first().click();
        await menuItems.filter({ hasText: "Save Page to Notes" }).first().click();
        // The shell asks which app takes the new note; the person sends it to Notes.
        await page.getByRole("button", { name: "Send", exact: true }).click();
        const saved = await until("the saved note", async () => (await invoke("notes.list.v1", {})).output.notes.find((n) => /Quay timetable/.test(n.text)), 20000);
        noteId = saved.id;
        assert.equal(saved.source?.appId, BROWSER, `the note keeps the sending app: ${JSON.stringify(saved.source)}`);
        assert.equal(typeof saved.source?.id, "string", "and the tab's id");
        assert.deepEqual(Object.keys(saved.source).sort(), ["appId", "id"], "ids only: no address and no title");
        // The person pins the note in Notes; only a pinned note is a sidebar row that can cite anything.
        await invoke("notes.update.v1", { id: noteId, pinned: true });
        await settle(1200);
      });

      await check("kin off: the tab has no mark and K shows no thread", async () => {
        await setLab("kin", false);
        await openApp("Browser");
        await sidebarLayout(/^Rooms/);
        assert.equal(await mark.count(), 0, "no kin mark anywhere");
        await showThread();
        assert.equal(await thread.count(), 0, "no thread");
        await snap(page, "labs-round25-a-kin-off");
      });

      await check("kin on: the tab's mark reads \"Cited in\" the note, and pulling its thread shows the note", async () => {
        watch();
        await setLab("kin", true);
        await openApp("Browser");
        const m = page.locator("nav.sb-scroll .sb-item", { hasText: "Quay timetable" }).locator(".rm-kin-mark").first();
        await m.waitFor();
        const words = `${await m.getAttribute("title")} ${await m.getAttribute("aria-label")}`;
        assert.match(words, /Cited in Quay timetable/, `the mark's words: ${words}`);
        await showThread();
        await thread.waitFor();
        const said = (await thread.textContent()).replace(/\s+/g, " ");
        assert.match(said, /Quay timetable/, `the thread names the note: ${said}`);
        assert.match(said, /cite/i, `and says how it is related: ${said}`);
        await snap(page, "labs-round25-a-kin-on");
        await page.keyboard.press("Escape");
        quiet("kin");
      });

      await check("kin: the mark is still there after a reload, and gone once the note is unpinned", async () => {
        assert.equal(await reloaded("kin"), true, "switch on after reload");
        await openApp("Browser");
        await page.locator("nav.sb-scroll .sb-item", { hasText: "Quay timetable" }).locator(".rm-kin-mark").first().waitFor();
        await invoke("notes.update.v1", { id: noteId, pinned: false });
        await until("the mark to go with the note's row", async () => (await mark.count()) === 0);
      });
    }

    // ---------------------------------------------------------------- gravity: a place given up, with Undo
    if (wants("gravity")) {
      const T = "Quay timetable";
      const undo = toasts.getByRole("button", { name: /Undo/ });
      await sidebarLayout(/^To do/);
      const pinned = async (title) => (await menuOf(title)).includes("Unpin tab");

      await check("gravity off: unpinning a pinned tab says nothing and offers no Undo", async () => {
        await setLab("gravity", false);
        await openApp("Browser");
        await press(T, "Pin tab");
        assert.equal(await pinned(T), true, "the tab is pinned");
        await press(T, "Unpin tab");
        await settle(800);
        assert.doesNotMatch(await toastText(), /no longer a place/, "no toast about the place");
        assert.equal(await undo.count(), 0, "no Undo");
        assert.equal(await pinned(T), false, "the tab is unpinned");
        await snap(page, "labs-round25-a-gravity-off");
      });

      await check("gravity on: unpinning says the place ended and Undo pins it back", async () => {
        watch();
        await setLab("gravity", true);
        await openApp("Browser");
        await press(T, "Pin tab");
        await press(T, "Unpin tab");
        await until("the toast", async () => /“Quay timetable” is no longer a place\. The tab stays open\./.test(await toastText()));
        await undo.first().waitFor();
        await snap(page, "labs-round25-a-gravity-undo");
        // By keyboard: the toast's Undo is a button that takes focus and Enter.
        await undo.first().focus();
        await page.keyboard.press("Enter");
        await until("the tab to be pinned again", () => pinned(T));
        quiet("gravity, unpin and Undo");
      });

      await check("gravity on: the place Undo brought back is still there after a reload", async () => {
        assert.equal(await reloaded("gravity"), true, "switch on after reload");
        await openApp("Browser");
        assert.equal(await pinned(T), true, "still pinned");
      });

      await check("gravity on: \"Pin this page instead\" names the place it gave up, and Undo brings that place back", async () => {
        watch();
        const bf = await browserFrame();
        const box = await (await bf.frameElement()).boundingBox();
        assert.ok(box, "the Browser's pane is on screen");
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2 + 60);
        await until("the tab to follow the link", async () => (await page.locator("aside.sidebar").textContent())?.includes("Ferry fares"), 20000);
        await settle(1200);
        const F = "Ferry fares";
        const away = await menuOf(F);
        assert.ok(away.includes("Back to Quay timetable") && away.includes("Pin this page instead"), `away from its place: ${away.join(", ")}`);
        await press(F, "Pin this page instead");
        await until("the toast", async () => /This page is the place now, not “Quay timetable”\./.test(await toastText()));
        assert.equal((await menuOf(F)).includes("Pin this page instead"), false, "this page is the place now");
        await snap(page, "labs-round25-a-gravity-rehome");
        await undo.first().click();
        await until("the old place to be back", async () => (await menuOf(F)).includes("Back to Quay timetable"));
        quiet("gravity, Pin this page instead and Undo");
      });

      await check("gravity switched off while the toast is up: Undo sends nothing, and the place stays given up", async () => {
        const F = "Ferry fares";
        await press(F, "Unpin tab");
        await undo.first().waitFor();
        await setLab("gravity", false);
        if (await undo.count()) { await undo.first().click(); await settle(1200); }
        await openApp("Browser");
        assert.equal(await pinned(F), false, "still unpinned");
        await press(F, "Pin tab");
        await press(F, "Unpin tab");
        await settle(800);
        assert.equal(await undo.count(), 0, "off: no Undo for the next unpin");
      });
    }
  } finally {
    await browser?.close();
    await host.close();
  }
}
site.close();

// ---------------------------------------------------------------- stain: money amounts (the Agent, a scripted model)
if (wants("stain")) {
  await plainCheck("stain: the Agent's `stainamount` walk (labs-app-agent.e2e.mjs --only stainamount)", async () => {
    const r = spawnSync(process.execPath, [join(here, "labs-app-agent.e2e.mjs"), "--binary", binary, "--packages-dir", packages, "--only", "stainamount"], { encoding: "utf8", env: process.env, timeout: 600_000 });
    const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
    console.log(out.split("\n").filter((l) => /^\s+(ok|FAIL)\b/.test(l)).map((l) => `    ${l.trim()}`).join("\n"));
    assert.equal(r.status, 0, `the Agent walk failed:\n${out.slice(-1500)}`);
    assert.match(out, /ok\s+stainamount:/, "the stainamount check ran");
  });
}
done(errors);
