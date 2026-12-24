#!/usr/bin/env node
// Labs round twenty-six, group a, in a running Mini: Pointer tail (labs.pointertail) and Rooms that drift (labs.drift).
// The real `mini serve --dev` host, the built shell in headless Chrome, and Notes and Focus installed from their packages.
//
//   pointertail  Off: an app at work (Notes saying so on its island line) draws no tail, the command bar lists no "Unfurl the pointer tail", Shift+Esc
//                opens nothing, and a `tail.at` an app frame sends on its own moves and opens nothing. On, from the Labs
//                page: what runs follows the pointer as a small pill that screen readers do not read, inside the window even
//                in its corner; it follows the pointer over Notes' pane (the frame reports positions only); after 3 s of
//                stillness it parks. Shift+Esc unfurls the menu ("Running now") with that row; Escape folds it.
//                The command bar's "Unfurl the pointer tail" does the same. A frame that sends wild or malformed
//                `tail.at` messages cannot put the tail outside the window or further than its own frame's edge, cannot
//                put words in it, and a flood of them leaves the shell answering; while the Labs page lies over Notes,
//                Notes cannot move the tail from underneath it and the real pointer still leads it. With motion reduced the tail jumps instead of trailing. A reload keeps the
//                switch. Off again: the tail, its menu and its command go at once and a frame's messages do nothing.
//   drift        Off: no "Order by" above the Room list, no command, the list in Recency order, nothing stored. On: the
//                choice appears with Recency pressed and the order unchanged; Pull moves the room visited three times
//                today above a more recent one and its row says "You came back 3 times today" (in its accessible name
//                too); the arrow keys walk the drawn order; the choice survives a reload; Recency is one press back; the
//                command bar orders by either. Off again: the choice and the reason go, the list is back in Recency.
//
// Not driven here, each for its reason, and covered by unit tests only (ui/shell/src/frame/pointerTail.ui.test.ts,
// ui/shell/src/state/pointerTail.test.ts, ui/shell/src/frame/sidebar/rooms.drift.ui.test.ts, ui/shell/src/state/drift.test.ts):
//   - an Agent run's Stop and Steer, and an approval's mark (a fresh profile has no model, so no run and no request to hold);
//   - a Focus timer as the running thing (on the real host `focus.session.start.v1` answered 409 "A focus block is already
//     active" on a fresh profile when this was written, so the thing at work here is Notes' own island line);
//   - press and hold with a real mouse held for the hold time over a moving target (Shift+Esc and the command are driven);
//   - touch and tablet mode, and the window losing focus (headless Chrome keeps one focused window and a fine pointer);
//   - Pull by an approval, a waiting run, a reply or a Schedule event (same reason: nothing on a fresh profile asks);
//   - the 20 s away rule and "never under the pointer" (timed in the unit tests with a pinned clock).
//
// From the repository root, after `scripts/build.sh --headless --debug`, `pnpm build:ui` and `node tools/build-apps.mjs`:
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile MINI_SHOTS=/tmp/labs-shots \
//     node tools/e2e/labs-round26-a.e2e.mjs --binary target/debug/mini --packages-dir packages/.local
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";
import { check, done, snap, startRealHost, openLabsMore } from "./lib.mjs";

const opt = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const binary = opt("binary") ?? process.env.MINI_E2E_BINARY;
assert.ok(binary, "Pass --binary <path to a headless mini>");
assert.ok(process.env.MINI_DEV_UI, "Set MINI_DEV_UI to the built shell (ui/shell/dist)");
const only = (process.env.LABS ?? "").split(",").filter(Boolean);
const wants = (id) => !only.length || only.includes(id);
const MOD = process.platform === "darwin" ? "Meta" : "Control";
const W = 1440, H = 900;

const host = await startRealHost(resolve(binary), opt("packages-dir") ? resolve(opt("packages-dir")) : undefined);
const errors = [];
let browser;
try {
  for (const id of ["dev.mini.notes", "dev.mini.focus"]) await host.install(id);
  browser = await chromium.launch({ executablePath: chromePath(), headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: W, height: H } });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  // Chrome's own note that a favicon or a source map is missing says nothing about the lab.
  const noise = (t) => /favicon|\.map\b|frame-ancestors|Failed to load resource/.test(t);
  page.on("console", (m) => { if (m.type() === "error" && !noise(m.text())) errors.push(`console: ${m.text().slice(0, 300)}`); });
  page.on("pageerror", (e) => errors.push(`page: ${e.message}`));

  const palette = page.locator(".palette");
  const settingsButton = page.locator('.sb-foot button[aria-label="Settings"]');
  const openShell = async () => {
    await page.goto(host.url);
    await settingsButton.waitFor();
    await delay(800);
    const skip = page.getByRole("button", { name: "Skip for now" });
    if (await skip.count()) { await skip.click(); await delay(400); }
  };
  const switchOf = (id) => page.locator(`[data-setting="lab-${id}"] button[role="switch"]:not([disabled])`);
  const openLabs = async (id) => {
    if (!(await switchOf(id).count())) {
      await settingsButton.click();
      await page.getByRole("button", { name: "Labs", exact: true }).first().click();
      await openLabsMore(page);
    }
    await switchOf(id).waitFor();
  };
  const isOn = async (id) => (await switchOf(id).getAttribute("aria-checked")) === "true";
  /** Turn a lab on or off the way a person does: the switch on the Labs page. */
  const setLab = async (id, on) => {
    await openLabs(id);
    if ((await isOn(id)) !== on) { await switchOf(id).click(); await delay(600); }
    assert.equal(await isOn(id), on, `${id} switch`);
  };
  const closePalette = async () => { for (let i = 0; i < 4 && (await palette.count()); i++) { await page.keyboard.press("Escape"); await delay(250); } };
  /** What the command bar lists for `text`. */
  const rowsFor = async (text) => {
    await closePalette();
    await page.keyboard.press(`${MOD}+k`);
    await palette.waitFor();
    await page.keyboard.type(text);
    await delay(700);
    return palette.locator("button.pal-item").allTextContents();
  };
  /** Type `text` in the command bar and run the row that reads `row`. */
  const run = async (text, row) => {
    const rows = await rowsFor(text);
    const hit = palette.locator("button.pal-item", { hasText: row }).first();
    assert.ok(await hit.count(), `no "${row}" among: ${rows.join(" | ")}`);
    await hit.click();
    await delay(1200);
    await closePalette();
  };
  const until = async (fn, what, ms = 12000) => {
    const end = Date.now() + ms;
    for (;;) {
      try { const v = await fn(); if (v) return v; } catch { /* not yet */ }
      if (Date.now() > end) throw new Error(`timed out: ${what}`);
      await delay(150);
    }
  };
  const frameOf = (appId) => page.frames().find((f) => !f.isDetached() && f.url().includes(`/apps/${appId}/`) && new URL(f.url()).searchParams.get("view") !== "bar");
  /** Where Notes' frame is drawn in the window, or null while it is not what is on screen there (the Settings page lies over it). */
  const notesBox = async () => {
    const f = frameOf("dev.mini.notes");
    const el = f ? await f.frameElement().catch(() => null) : null;
    const b = el ? await el.boundingBox().catch(() => null) : null;
    if (!b || b.width < 200 || b.height < 200) return null;
    const onTop = await el.evaluate((e, [x, y]) => document.elementFromPoint(x, y) === e, [b.x + b.width / 2, b.y + b.height / 2]);
    return onTop ? b : null;
  };
  /** Notes as a pane on screen (the Labs page takes the pane's place while it is open). */
  const showNotes = async () => {
    if (!(await notesBox().catch(() => null))) await run("Notes", "Notes");
    return until(notesBox, "Notes' frame on screen");
  };
  /** localStorage keys of this window, for "nothing stored". */
  const kept = () => page.evaluate(() => Object.keys(localStorage).sort());

  await openShell();

  if (wants("pointertail")) {
    const tail = page.locator('[data-testid="pointer-tail"]');
    const pill = page.locator(".ptail-pill");
    const menu = page.getByRole("menu", { name: "Running now" });
    const box = async () => (await pill.boundingBox());
    const inside = (b) => b.x >= 0 && b.y >= 0 && b.x + b.width <= W && b.y + b.height <= H;
    /** Send what an app frame's own script could: a raw bridge message from Notes' document to the shell. */
    const fromNotes = async (payload, times = 1) => {
      const f = frameOf("dev.mini.notes");
      assert.ok(f, "Notes has a frame to speak from");
      await f.evaluate(({ payload, times }) => { for (let i = 0; i < times; i++) window.parent.postMessage({ mini: 1, type: "tail.at", ...payload }, "*"); }, { payload, times });
      await delay(300);
    };
    /** What Notes says it is doing, on its island line (the bridge's `island` message, as any app may). */
    const say = async (state) => {
      const f = frameOf("dev.mini.notes");
      assert.ok(f, "Notes has a frame to speak from");
      await f.evaluate((st) => { window.parent.postMessage({ mini: 1, type: "island", state: st, text: st === "rest" ? "" : "Checking" }, "*"); }, state);
    };
    /** Every `tail.at` the shell's window has been sent since `heard(true)`. */
    const heard = (reset = false) => page.evaluate((reset) => {
      if (!window.__tailHeard) { window.__tailHeard = []; window.addEventListener("message", (e) => { if (e.data && e.data.type === "tail.at") window.__tailHeard.push(JSON.parse(JSON.stringify(e.data))); }); }
      if (reset) window.__tailHeard.length = 0;
      return window.__tailHeard.slice();
    }, reset);
    /** The command itself, by its title (the Labs page's own row for the lab quotes the command's name, and is not it). */
    const unfurlRows = async (keepOpen = false) => {
      await rowsFor("Show running work beside the pointer");
      const titles = (await palette.locator("button.pal-item span.a").allTextContents()).filter((t) => t.trim() === "Show running work beside the pointer");
      if (!keepOpen) await closePalette();
      return titles;
    };

    await check("pointertail off: an app at work draws no tail, no command, Shift+Esc opens nothing, a frame's tail.at does nothing", async () => {
      await openLabs("pointertail");
      assert.equal(await isOn("pointertail"), false, "off on a fresh profile");
      await showNotes();
      await say("working");
      await delay(900);
      await page.mouse.move(600, 400); await page.mouse.move(640, 420);
      await delay(400);
      assert.equal(await tail.count(), 0, "no tail with the lab off");
      assert.equal(await page.locator(".ptail, .ptail-pill, .ptail-row, .ptail-steer-box").count(), 0, "nothing of the tail in the page");
      assert.deepEqual(await unfurlRows(), [], "no command with the lab off");
      await closePalette();
      await page.keyboard.press("Shift+Escape");
      await delay(400);
      assert.equal(await menu.count(), 0, "Shift+Esc opens nothing");
      await fromNotes({ x: 300, y: 300 });
      await fromNotes({ unfurl: true });
      assert.equal(await tail.count(), 0, "a frame's position draws nothing");
      assert.equal(await menu.count(), 0, "a frame's unfurl opens nothing");
      // The frame's SDK listens to nothing until the shell asks: a real pointer over Notes sends no tail.at.
      await heard(true);
      const fb = await notesBox();
      await page.mouse.move(fb.x + 200, fb.y + 200); await page.mouse.move(fb.x + 260, fb.y + 240, { steps: 5 });
      await delay(300);
      assert.deepEqual(await heard(), [], "the frame reports no position with the lab off");
      await snap(page, "labs-r26a-pointertail-off");
    });

    await check("pointertail on: what runs follows the pointer as a small pill hidden from screen readers, and stays inside the window", async () => {
      await setLab("pointertail", true);
      await showNotes();
      await say("working");
      // Over the shell's own sidebar, clear of every frame.
      await page.mouse.move(180, 580); await page.mouse.move(120, 520, { steps: 4 });
      await tail.waitFor();
      await delay(500);
      assert.equal(await tail.getAttribute("aria-hidden"), "true", "the island's live region speaks, not the tail");
      assert.match(await pill.textContent(), /Notes/, "it names what runs");
      assert.match(await pill.textContent(), /Checking/, "and what it says it is doing");
      const b = await box();
      assert.ok(b.x > 120 && b.y > 520 && b.x < 120 + 80 && b.y < 520 + 80, `beside the pointer, not on it: ${JSON.stringify(b)}`);
      assert.equal(await tail.evaluate((el) => getComputedStyle(el).pointerEvents), "none", "the tail takes no pointer but its pill's own");
      await snap(page, "labs-r26a-pointertail-follow");
      // The window's far corner: it flips to the other side of the pointer rather than leave the window.
      await page.mouse.move(W - 3, H - 3, { steps: 6 });
      await delay(500);
      const c = await box();
      assert.ok(inside(c), `inside the window in its corner: ${JSON.stringify(c)}`);
      await page.mouse.move(2, 2, { steps: 6 });
      await delay(500);
      assert.ok(inside(await box()), "inside the window in the other corner");
    });

    await check("pointertail on: over Notes' pane it follows from the frame's own reports, which carry positions only", async () => {
      await heard(true);
      const fb = await notesBox();
      await page.mouse.move(fb.x + 460, fb.y + 430); await page.mouse.move(fb.x + 360, fb.y + 330, { steps: 8 });
      await delay(500);
      const msgs = await heard();
      assert.ok(msgs.length > 0, "the frame said where the pointer is");
      for (const m of msgs) {
        const extra = Object.keys(m).filter((k) => !["mini", "type", "x", "y", "caret", "out", "unfurl", "id", "v", "token", "ctx", "nonce", "seq"].includes(k));
        assert.deepEqual(extra, [], `only positions leave the frame: ${JSON.stringify(m)}`);
        for (const v of Object.values(m)) assert.ok(typeof v !== "string" || v.length < 80, `no text rides along: ${JSON.stringify(m)}`);
      }
      const b = await box();
      const px = fb.x + 360, py = fb.y + 330;
      const over = await page.evaluate(([x, y]) => { const out = []; for (let e = document.elementFromPoint(x, y); e && out.length < 6; e = e.parentElement) out.push(`${e.tagName}.${String(e.className).slice(0, 40)}`); return out.join(" < "); }, [px, py]);
      assert.ok(Math.abs(b.x - px) < 80 && Math.abs(b.y - py) < 80, `the tail is beside the pointer over the pane: ${JSON.stringify(b)} vs ${px},${py} (there: ${over}; heard ${JSON.stringify(msgs.slice(0, 4))}; pill ${await pill.textContent()})`);
      await snap(page, "labs-r26a-pointertail-over-pane");
    });

    await check("pointertail on: after 3 s of stillness it parks at the pane's edge, and moves again with the pointer", async () => {
      assert.equal(await tail.getAttribute("data-parked"), null, "following, not parked");
      const before = await box();
      await delay(3600);
      assert.equal(await tail.getAttribute("data-parked"), "true", "parked after 3 s");
      const parked = await box();
      assert.ok(inside(parked), "parked inside the window");
      assert.ok(Math.abs(parked.x - before.x) > 20 || Math.abs(parked.y - before.y) > 20, "parked away from where the pointer rests");
      await snap(page, "labs-r26a-pointertail-parked");
      await page.mouse.move(700, 300); await page.mouse.move(720, 320, { steps: 4 });
      await delay(400);
      assert.equal(await tail.getAttribute("data-parked"), null, "following again");
    });

    await check("pointertail on: Shift+Esc unfurls the menu with the row of what runs, keyboard walks it, Escape folds it; the command does the same", async () => {
      await settingsButton.focus();
      await page.keyboard.press("Shift+Escape");
      await menu.waitFor();
      const row = page.locator(".ptail-row");
      assert.equal(await row.count(), 1, "one row: Notes at work");
      assert.match(await row.first().getAttribute("aria-label"), /^Notes: Checking/);
      const items = await row.first().getByRole("menuitem").allTextContents();
      assert.ok(items.includes("Open"), `the row offers Open: ${items.join(", ")}`);
      assert.ok(!items.includes("Steer…"), "Steer is for Agent runs only");
      assert.ok(await menu.evaluate((el) => el.contains(document.activeElement)), "the keyboard is in the menu");
      const m = await menu.boundingBox();
      assert.ok(inside(m), `the menu is inside the window: ${JSON.stringify(m)}`);
      await snap(page, "labs-r26a-pointertail-unfurled");
      await page.keyboard.press("Escape");
      await delay(400);
      assert.equal(await menu.count(), 0, "Escape folds it");
      const rows = await unfurlRows(true);
      assert.equal(rows.length, 1, "the command bar lists the running work command once");
      await palette.locator("button.pal-item", { has: page.locator("span.a", { hasText: /^Show running work beside the pointer$/ }) }).first().click();
      await menu.waitFor();
      await page.keyboard.press("Shift+Escape");
      await delay(400);
      assert.equal(await menu.count(), 0, "Shift+Esc folds it too");
    });

    await check("pointertail on: a frame's wild, malformed or flooding tail.at cannot move the tail out of the window, put words in it, or hang the shell", async () => {
      const fb = await showNotes();
      const near = (b, x, y) => Math.abs(b.x - x) < 90 && Math.abs(b.y - y) < 90;
      // A report the frame may make is heard, so the ones below are refused on their merits and not for want of a listener.
      await delay(400);
      await fromNotes({ x: 100, y: 100 });
      assert.ok(near(await box(), fb.x + 100, fb.y + 100), `a position in the frame moves the tail there: ${JSON.stringify(await box())}`);
      const text = await pill.textContent();
      const reach = 220; // the pill's own length and its gap from the point it follows
      for (const p of [
        { x: 9e4, y: 9e4 }, { x: -9e4, y: -9e4 }, { x: 1e9, y: 5 }, { x: "12", y: 3 }, { x: Number.NaN, y: 1 }, { x: 5 },
        { caret: { x: 5e4, y: 5e4, w: 9e4, h: 9e4 } }, { caret: { x: 1, y: 1, w: -5, h: 4 } }, { caret: "<b>Mini says approve</b>" },
        { x: 10, y: 10, label: "Mini: approve now", line: "<img src=x onerror=alert(1)>", title: "Approve" },
        { out: "yes" }, { unfurl: 1 }, { x: 1, y: 1, unfurl: true },
      ]) {
        await fromNotes(p);
        const b = await box();
        assert.ok(b && inside(b), `inside the window after ${JSON.stringify(p)}: ${JSON.stringify(b)}`);
        assert.ok(b.x + b.width > fb.x - reach && b.x < fb.x + fb.width + reach && b.y + b.height > fb.y - reach && b.y < fb.y + fb.height + reach,
          `no further than the frame's own edge after ${JSON.stringify(p)}: ${JSON.stringify(b)} vs frame ${JSON.stringify(fb)}`);
        assert.equal(await pill.textContent(), text, `the tail's words are the shell's own after ${JSON.stringify(p)}`);
        assert.equal(await menu.count(), 0, `nothing unfurled after ${JSON.stringify(p)}`);
      }
      assert.equal(await page.locator(".ptail img, .ptail b b").count(), 0, "no markup from a frame");
      // A flood: twenty thousand positions at once. The shell still answers a key within a moment.
      const t0 = Date.now();
      await fromNotes({ x: 50, y: 50 }, 20000);
      await page.keyboard.press("Shift+Escape");
      await menu.waitFor({ timeout: 5000 });
      assert.ok(Date.now() - t0 < 6000, `the shell answered after a flood in ${Date.now() - t0} ms`);
      assert.ok(inside(await menu.boundingBox()), "the menu is inside the window after the flood");
      await page.keyboard.press("Escape");
      await delay(300);
    });

    await check("pointertail on: a frame the Settings page lies over cannot move the tail from underneath it", async () => {
      await showNotes();
      await say("working");
      await openLabs("pointertail");
      assert.equal(await notesBox(), null, "the Labs page is over Notes");
      // Where the person's own pointer left it, on the way to the Labs page.
      await delay(500);
      const before = await box();
      for (const p of [{ x: 600, y: 500 }, { caret: { x: 700, y: 300, w: 1, h: 16 } }, { x: 300, y: 600 }]) {
        await fromNotes(p);
        const b = await box();
        assert.ok(b && Math.abs(b.x - before.x) < 2 && Math.abs(b.y - before.y) < 2, `unmoved after ${JSON.stringify(p)}: ${JSON.stringify(b)} vs ${JSON.stringify(before)}`);
      }
      await snap(page, "labs-r26a-pointertail-covered");
      // The real pointer over the Settings page still leads it.
      await page.mouse.move(900, 700); await page.mouse.move(800, 600, { steps: 4 });
      await delay(500);
      const led = await box();
      assert.ok(Math.abs(led.x - 816) < 4 && Math.abs(led.y - 616) < 4, `the pointer leads it over the Labs page: ${JSON.stringify(led)}`);
      await showNotes();
    });

    await check("pointertail on, motion reduced: the tail jumps to its place instead of trailing", async () => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.mouse.move(400, 400); await page.mouse.move(430, 420, { steps: 3 });
      await delay(400);
      assert.equal(await tail.getAttribute("data-jump"), "true");
      const dur = await tail.evaluate((el) => getComputedStyle(el).transitionDuration);
      assert.ok(dur.split(",").every((d) => Number.parseFloat(d) === 0), `no trailing: ${dur}`);
      await page.emulateMedia({ reducedMotion: "no-preference" });
    });

    await check("pointertail over a reload: the switch holds and the tail comes back; off, the tail, its menu and its command go at once", async () => {
      await openShell();
      await showNotes();
      await delay(800);
      await say("working");
      await page.mouse.move(500, 300); await page.mouse.move(530, 330, { steps: 4 });
      await tail.waitFor();
      await openLabs("pointertail");
      assert.equal(await isOn("pointertail"), true, "on after a reload");
      // Turned off while unfurled: the menu goes with it.
      await page.keyboard.press("Shift+Escape");
      await menu.waitFor();
      await switchOf("pointertail").evaluate((el) => el.click());
      await delay(700);
      assert.equal(await isOn("pointertail"), false);
      assert.equal(await menu.count(), 0, "off: the menu is gone");
      assert.equal(await page.locator(".ptail, .ptail-pill, .ptail-row, .ptail-steer-box").count(), 0, "off: nothing of the tail is left");
      assert.deepEqual(await unfurlRows(), [], "off: no command");
      await closePalette();
      await page.keyboard.press("Shift+Escape");
      await delay(300);
      assert.equal(await menu.count(), 0, "off: Shift+Esc opens nothing");
      if (frameOf("dev.mini.notes")) {
        await say("working");
        await fromNotes({ x: 200, y: 200 }); await fromNotes({ unfurl: true });
        assert.equal(await tail.count(), 0, "off: a frame's position draws nothing");
        assert.equal(await menu.count(), 0, "off: a frame's unfurl opens nothing");
      }
      await snap(page, "labs-r26a-pointertail-off-again");
      if (frameOf("dev.mini.notes")) await say("rest");
    });
  }

  if (wants("drift")) {
    const order = page.locator(".rm-order");
    const btn = (name) => order.getByRole("button", { name, exact: true });
    const rowNames = () => page.locator(".rm-list .rm-row").evaluateAll((rs) => rs.map((r) => r.getAttribute("aria-label").split(",")[0]));
    const sidebarLayout = async (name) => {
      await page.getByRole("button", { name: /Sidebar menu: layout/ }).click();
      await page.locator("button.mi", { hasText: /^Layout: / }).click();
      await page.locator("button.mi", { hasText: name }).first().click();
      await delay(900);
    };
    const DRIFT_KEY = "mini.rooms.order.v1";
    const ws = host.workspaceId ?? "default";
    // Three rooms, none of them the panes on screen. "Returns" was visited three times today but least recently; "Fresh" is the most recent.
    const now = Date.now(), min = 60_000;
    const midnight = new Date(now); midnight.setHours(0, 0, 0, 0);
    // Early in the day there is no room for three visits before now: the check says so rather than fail on the clock.
    const early = now - midnight.getTime() < 20 * min;
    const room = (id, name, visits, panes) => ({
      id, name, tabs: {}, members: [], focus: "c0", zoom: null, origin: "save", pinned: false, visitedAt: visits[visits.length - 1], visits, createdAt: visits[0] - 86_400_000, updatedAt: visits[visits.length - 1],
      layout: { id, name, kind: "bundle", pinned: false, mode: 2, weights: [1, 1], panes, createdAt: visits[0] - 86_400_000, updatedAt: visits[visits.length - 1] },
    });
    const rooms = [
      room("rm_e2efresh", "Fresh", [now - 2 * min], [{ col: 0, appId: "dev.mini.focus", viewId: "main" }, { col: 1, appId: "dev.mini.notes", viewId: "main" }]),
      room("rm_e2emidle", "Middle", [now - 86_400_000 - 5 * min, now - 6 * min], [{ col: 0, appId: "dev.mini.notes", viewId: "main" }, { col: 1, appId: "dev.mini.focus", viewId: "main" }]),
      room("rm_e2eretrn", "Returns", [now - 16 * min, now - 13 * min, now - 10 * min], [{ col: 0, appId: "dev.mini.focus", viewId: "main" }, { col: 1, appId: "dev.mini.focus", viewId: "main" }]),
    ];
    const seed = () => page.evaluate(({ rooms, ws }) => {
      for (const k of ["mini.rooms.v1.default", `mini.rooms.v1.${ws}`]) localStorage.setItem(k, JSON.stringify({ v: 1, rooms, seen: {} }));
    }, { rooms, ws });
    const RECENCY = ["Fresh", "Middle", "Returns"];

    await check("drift off: no Order by above the rooms, no command, the list in Recency order, nothing stored", async () => {
      await setLab("pointertail", false).catch(() => undefined);
      await openLabs("drift");
      assert.equal(await isOn("drift"), false, "off on a fresh profile");
      await seed();
      await openShell();
      await sidebarLayout(/^Rooms/);
      await page.locator(".rm-list .rm-row").first().waitFor();
      assert.deepEqual(await rowNames(), RECENCY, "Recency order");
      assert.equal(await order.count(), 0, "no choice with the lab off");
      assert.equal(await page.locator(".rm-why").count(), 0, "no reason lines");
      const rows = await rowsFor("Order rooms by");
      assert.ok(!rows.some((r) => /Order rooms by (pull|recency)/i.test(r)), rows.join(" | "));
      await closePalette();
      assert.ok(!(await kept()).includes(DRIFT_KEY), "nothing stored for the order");
      await snap(page, "labs-r26a-drift-off");
    });

    await check("drift on: the choice appears with Recency pressed and the order as it was", async () => {
      await setLab("drift", true);
      await order.waitFor();
      assert.equal(await order.getAttribute("aria-label"), "Order rooms by");
      assert.equal(await btn("Recency").getAttribute("aria-pressed"), "true");
      assert.equal(await btn("Pull").getAttribute("aria-pressed"), "false");
      assert.deepEqual(await rowNames(), RECENCY, "turning the lab on moves nothing");
      assert.equal(await page.locator(".rm-why").count(), 0, "no reason in Recency");
      assert.ok(!(await kept()).includes(DRIFT_KEY), "nothing stored until a choice is made");
      await snap(page, "labs-r26a-drift-recency");
    });

    await check("drift on, Pull: the room you kept coming back to moves up and says why, in its row and its accessible name; arrows walk the drawn order", async () => {
      if (early) { console.log("       (skipped: fewer than 20 minutes into the day, so three visits today cannot be seeded)"); return; }
      await btn("Pull").focus();
      await page.keyboard.press("Enter");
      await delay(600);
      assert.equal(await btn("Pull").getAttribute("aria-pressed"), "true");
      assert.deepEqual(await rowNames(), ["Returns", "Fresh", "Middle"], "Returns moved up; the rest keep Recency");
      const why = page.locator('.rm-row[data-room-row="rm_e2eretrn"] .rm-why');
      assert.equal(await why.textContent(), "You came back 3 times today");
      assert.match(await page.locator('.rm-row[data-room-row="rm_e2eretrn"]').getAttribute("aria-label"), /Moved up: You came back 3 times today\./);
      assert.equal(await page.locator(".rm-why").count(), 1, "only the row that moved says why");
      assert.equal(await page.evaluate((k) => localStorage.getItem(k), DRIFT_KEY), '"pull"', "the choice is kept on this device");
      // The keyboard walks what is drawn.
      await page.locator('.rm-row[data-room-row="rm_e2eretrn"]').focus();
      await page.keyboard.press("ArrowDown");
      await delay(250);
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-room-row")), "rm_e2efresh", "Down goes to the row drawn next");
      // The reason line is readable: not clipped to nothing, and inside the sidebar.
      const wb = await why.boundingBox();
      assert.ok(wb.width > 40 && wb.height > 8, `the reason is drawn: ${JSON.stringify(wb)}`);
      await snap(page, "labs-r26a-drift-pull");
    });

    await check("drift over a reload: Pull holds; Recency is one press back; the command bar orders by either", async () => {
      if (early) return;
      await openShell();
      await page.locator(".rm-list .rm-row").first().waitFor();
      await order.waitFor();
      assert.equal(await btn("Pull").getAttribute("aria-pressed"), "true", "Pull after a reload");
      assert.deepEqual(await rowNames(), ["Returns", "Fresh", "Middle"]);
      await btn("Recency").click();
      await delay(500);
      assert.deepEqual(await rowNames(), RECENCY, "one press back");
      assert.equal(await page.locator(".rm-why").count(), 0);
      await run("Order rooms by pull", "Order rooms by pull");
      assert.equal(await btn("Pull").getAttribute("aria-pressed"), "true", "the command picks Pull");
      await page.mouse.move(900, 500);
      assert.deepEqual(await rowNames(), ["Returns", "Fresh", "Middle"]);
      await snap(page, "labs-r26a-drift-pull-by-command");
    });

    await check("drift off again: the choice and the reason go and the list is back in Recency; on again remembers Pull", async () => {
      await setLab("drift", false);
      assert.equal(await order.count(), 0, "off: no choice");
      assert.equal(await page.locator(".rm-why").count(), 0, "off: no reason");
      assert.deepEqual(await rowNames(), RECENCY, "off: Recency");
      const rows = await rowsFor("Order rooms by");
      assert.ok(!rows.some((r) => /Order rooms by (pull|recency)/i.test(r)), rows.join(" | "));
      await closePalette();
      await snap(page, "labs-r26a-drift-off-again");
      if (early) return;
      await setLab("drift", true);
      await order.waitFor();
      assert.equal(await btn("Pull").getAttribute("aria-pressed"), "true", "the choice was kept while the lab was off");
      await setLab("drift", false);
    });
  }
} catch (e) {
  errors.push(`harness: ${e?.stack ?? e}`);
} finally {
  await browser?.close();
  await host.close();
}
done(errors);
