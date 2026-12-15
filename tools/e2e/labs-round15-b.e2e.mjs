#!/usr/bin/env node
// Labs round fifteen, group b, in a running Mini: Tab for the desk (labs.desktab) and Standing in the Commons (labs.commons).
// The real `mini serve --dev` host, the built shell in headless Chrome, and Notes and the Browser installed from their packages.
//
//   desktab   Off: two notes saved one after the other raise no ghost and the command bar lists no "repeated move". On, from the
//             Labs page: after "Row 9" and "Row 10" a faint ghost offers "Row 11" in Notes' pane. While an app frame has the
//             keyboard Tab is the app's and nothing runs. With the keyboard on the shell one Tab saves exactly one note, says
//             Done, and a Tab still held runs nothing and does not walk the focus. Esc ignores the next one for good and Tab
//             moves the focus again. On the ghost's own buttons Tab moves between them. A reload forgets the session's log;
//             the switch holds. Off: the ghost and its rows go at once.
//   commons   Off: no command. On: "Stand in the Commons" brings the view up with the keyboard on the card you face; Right
//             turns to the next card, which becomes the focused pane and the live one in front; a Ring puts a card behind you;
//             Escape goes back, from the Turn slider too, with every pane where it was. A reload comes back to the panes, not
//             the view. With motion reduced the cards do not swing. Turning the lab off from the Labs page, which is itself the
//             pane in front while you stand there, takes the view down.
//
// Not driven here, each for its reason, and covered by unit tests only (ui/shell/src/frame/deskTab.ui.test.ts,
// ui/shell/src/state/deskTab.test.ts, ui/shell/src/frame/commons.ui.test.ts):
//   - a move that sends or deletes being refused (the harness has no two-in-a-row destructive run that is safe to make);
//   - an approval stopping a move, and the lab going off while a step runs (needs an action held open mid-run);
//   - a next page in the same Browser pane (headless Chrome has no native page view for the Browser);
//   - who else is here (needs a second window in the same Room with Passing paper on, or a paired phone).
//
// From the repository root, after `scripts/build.sh --headless --debug`, `pnpm build:ui` and `node tools/build-apps.mjs`:
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile MINI_SHOTS=/tmp/labs-shots \
//     node tools/e2e/labs-round15-b.e2e.mjs --binary target/debug/mini --packages-dir packages/.local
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

const host = await startRealHost(resolve(binary), opt("packages-dir") ? resolve(opt("packages-dir")) : undefined);
const errors = [];
let browser;
try {
  for (const id of ["dev.mini.notes", "dev.mini.browser"]) await host.install(id);
  browser = await chromium.launch({ executablePath: chromePath(), headless: true, args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(15000);
  // Chrome's own note that a favicon or a source map is missing says nothing about the lab, and neither does a site that will not be framed.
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
  const paneIds = () => page.locator(".panes > .pane").evaluateAll((ps) => ps.map((p) => p.dataset.pane));
  const active = () => page.evaluate(() => { const a = document.activeElement; return a ? `${a.tagName}|${a.getAttribute("aria-label") ?? a.textContent?.trim().slice(0, 40) ?? ""}` : ""; });
  /** Whether any app frame shows `text` (Notes' own list). */
  const inFramesNow = async (text) => {
    for (const f of page.frames()) {
      if (f === page.mainFrame()) continue;
      if (await f.getByText(text, { exact: true }).count().catch(() => 0)) return true;
    }
    return false;
  };
  /** The same, giving the app a few seconds to show it when it is expected. */
  const inFrames = async (text, expected = false) => {
    for (let i = 0; i < (expected ? 16 : 1); i++) {
      if (await inFramesNow(text)) return true;
      if (expected) await delay(500);
    }
    return false;
  };
  /** What Notes holds, asked of the host itself (the shell's own token): the truth the pane is a picture of. */
  const notesHeld = async () => {
    const res = await fetch(`${host.url}/api/v1/actions/invoke`, {
      method: "POST",
      headers: { authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" },
      body: JSON.stringify({ action: "notes.list.v1", input: {} }),
    });
    const text = await res.text();
    assert.ok(res.status >= 200 && res.status < 300, `notes.list.v1 -> ${res.status}: ${text.slice(0, 200)}`);
    return text;
  };
  const ghost = page.locator(".desktab");
  const ghostLines = () => page.locator(".desktab-ghost").allTextContents();
  const saveNote = (text) => run(text, "Save as a note");
  /** Put the keyboard on the shell itself: a sidebar button, not an app frame and not a field. */
  const keyboardOnShell = async () => { await settingsButton.focus(); await delay(300); };

  await openShell();

  if (wants("desktab")) {
    await check("desktab off: the same save twice raises no ghost, the command bar lists nothing, and Tab moves the focus", async () => {
      await openLabs("desktab");
      assert.equal(await isOn("desktab"), false, "off on a fresh profile");
      await run("Notes", "Notes");
      await saveNote("Line 1");
      await saveNote("Line 2");
      await delay(600);
      assert.equal(await ghost.count(), 0, "no ghost with the lab off");
      const rows = await rowsFor("repeated move");
      assert.ok(!rows.some((r) => r.includes("Finish the repeated move")), rows.join(" | "));
      await closePalette();
      await keyboardOnShell();
      const before = await active();
      await page.keyboard.press("Tab");
      await delay(300);
      assert.notEqual(await active(), before, "Tab moved the focus");
      assert.equal(await inFrames("Line 3"), false, "nothing was run");
      await snap(page, "labs-r15b-desktab-off");
    });

    await check("desktab on: after the same save with the next row twice, the third stands as a ghost in Notes' pane", async () => {
      await setLab("desktab", true);
      await run("Notes", "Notes");
      await saveNote("Row 9");
      assert.equal(await ghost.count(), 0, "once is not a move");
      await saveNote("Row 10");
      await ghost.waitFor();
      assert.deepEqual(await ghostLines(), ["Create a note with “Row 11”"]);
      assert.match(await ghost.textContent(), /never sends, deletes, posts or approves/);
      const rows = await rowsFor("repeated move");
      assert.ok(rows.some((r) => r.includes("Finish the repeated move") && r.includes("Row 11")), rows.join(" | "));
      assert.ok(rows.some((r) => r.includes("Ignore the repeated move")), rows.join(" | "));
      await closePalette();
      await snap(page, "labs-r15b-desktab-ghost");
    });

    await check("desktab on: while Notes' own frame has the keyboard, Tab stays with the app and nothing runs", async () => {
      await page.locator(".fl-host iframe").first().click({ position: { x: 400, y: 400 } });
      await delay(400);
      assert.match(await active(), /^IFRAME/, "the app frame has the keyboard");
      assert.match(await ghost.textContent(), /the pane has the keyboard, so Tab and Esc stay with it/);
      await page.keyboard.press("Tab");
      await delay(800);
      assert.equal(await inFrames("Row 11"), false, "nothing ran");
      assert.deepEqual(await ghostLines(), ["Create a note with “Row 11”"], "the ghost still stands");
      await snap(page, "labs-r15b-desktab-in-pane");
    });

    await check("desktab on: on the ghost's own buttons Tab moves between them as between any two buttons", async () => {
      await ghost.getByRole("button", { name: "Finish" }).focus();
      await page.keyboard.press("Tab");
      await delay(300);
      assert.match(await active(), /^BUTTON\|Ignore/, await active());
      assert.equal(await inFrames("Row 11"), false, "nothing ran");
    });

    await check("desktab on: with the keyboard on the shell one Tab does exactly one move and stops; the held Tab does no more", async () => {
      await keyboardOnShell();
      assert.match(await ghost.textContent(), /Tab to finish, Esc to ignore/);
      const before = await active();
      await page.keyboard.down("Tab");
      await page.keyboard.down("Tab"); // the key held: a repeat
      await page.keyboard.down("Tab");
      await delay(900);
      assert.match(await ghost.textContent(), /Done: Create a note with “Row 11”/);
      await snap(page, "labs-r15b-desktab-done");
      // A new note's undo moves it to Trash, a step Tab never runs: this Done line offers no Undo, and ⌘Z does nothing.
      assert.equal(await ghost.getByRole("button", { name: "Undo", exact: true }).count(), 0, "no Undo button on the Done line");
      await page.keyboard.up("Tab");
      assert.equal(await active(), before, "the press that finished did not also move the focus");
      await page.keyboard.press(`${MOD}+z`);
      await delay(300);
      assert.doesNotMatch((await ghost.textContent()) ?? "", /Undone/, "⌘Z undid nothing");
      const held = await notesHeld();
      assert.ok(held.includes("Row 11"), `Row 11 is in Notes: ${held.slice(0, 300)}`);
      assert.ok(!held.includes("Row 12"), "one move, not two");
      const undoRows = await rowsFor("repeated move");
      assert.ok(!undoRows.some((r) => r.includes("Undo the repeated move")), `no Undo in the command bar: ${undoRows.join(" | ")}`);
      await closePalette();
      console.log(`       Notes' open pane ${await inFrames("Row 11", true) ? "shows" : "does not show"} the new note without being asked`);
    });

    await check("desktab on: Esc ignores the next one for good, and Tab then moves the focus as usual", async () => {
      await page.waitForFunction(() => document.querySelector(".desktab-ghost")?.textContent?.includes("Row 12"), null, { timeout: 8000 });
      await keyboardOnShell();
      await page.keyboard.press("Escape");
      await delay(500);
      assert.equal(await ghost.count(), 0, "ignored");
      const before = await active();
      await page.keyboard.press("Tab");
      await delay(400);
      assert.notEqual(await active(), before, "Tab is Tab again");
      assert.equal(await inFrames("Row 12"), false, "nothing ran");
      const rows = await rowsFor("repeated move");
      assert.ok(!rows.some((r) => r.includes("Finish the repeated move")), rows.join(" | "));
      await closePalette();
      await snap(page, "labs-r15b-desktab-ignored");
    });

    await check("desktab over a reload: the switch holds and the session's log is forgotten; then off takes a standing ghost away", async () => {
      assert.equal(await page.evaluate(() => Object.keys(localStorage).filter((k) => /desk-?tab/i.test(k)).length), 0, "nothing in storage");
      await saveNote("Item 1");
      await openShell();
      assert.equal(await ghost.count(), 0, "no ghost after a reload");
      await openLabs("desktab");
      assert.equal(await isOn("desktab"), true, "on after a reload");
      await run("Notes", "Notes");
      await saveNote("Item 2"); // with Item 1 from before the reload this would be a move, had the log been kept
      await delay(600);
      assert.equal(await ghost.count(), 0, "what was done before the reload is not remembered");
      await saveNote("Item 3");
      await ghost.waitFor();
      assert.deepEqual(await ghostLines(), ["Create a note with “Item 4”"]);
      await setLab("desktab", false);
      await delay(400);
      assert.equal(await ghost.count(), 0, "off: the ghost is gone");
      const rows = await rowsFor("repeated move");
      assert.ok(!rows.some((r) => r.includes("Finish the repeated move")), rows.join(" | "));
      await closePalette();
      await keyboardOnShell();
      await page.keyboard.press("Tab");
      await delay(500);
      assert.equal(await inFrames("Item 4"), false, "off: Tab runs nothing");
      await snap(page, "labs-r15b-desktab-off-again");
    });
  }

  if (wants("commons")) {
    const cm = page.locator(".cm");
    const cards = page.locator(".cm-card");
    const facing = () => page.locator('.cm-card[aria-pressed="true"]').getAttribute("aria-label");
    const frontPane = () => page.locator(".cm-stage .pane").getAttribute("data-pane");
    const say = () => page.locator(".cm-say").textContent();

    await check("commons off: the command bar has no way in", async () => {
      await openShell();
      await openLabs("commons");
      assert.equal(await isOn("commons"), false, "off on a fresh profile");
      const rows = await rowsFor("Stand in the Commons");
      assert.ok(!rows.some((r) => r.startsWith("Stand in the Commons")), rows.join(" | "));
      await closePalette();
      assert.equal(await cm.count(), 0);
    });

    let before = [];
    await check("commons on: the panes stand as cards, the focused one in front and live, with the keyboard on its card", async () => {
      await setLab("commons", true);
      await page.getByRole("button", { name: "2 panes", exact: true }).click();
      await delay(400);
      await run("Notes", "Notes");
      await run("Browser", /^Browser/);
      before = await paneIds();
      console.log(`       ${before.length} panes on screen before standing`);
      await run("Stand in the Commons", "Stand in the Commons");
      await cm.waitFor();
      assert.equal(await cards.count(), before.length, "one card for each pane on screen");
      assert.match(await say(), /^Facing .*It is the focused pane/);
      assert.match(await active(), /^BUTTON\|.*in front of you/, await active());
      assert.ok(before.includes(await frontPane()), "the pane in front is one of the panes");
      assert.equal(await page.locator(".cm-stage .pane iframe, .cm-stage .pane [data-frame-slot]").count() > 0, true, "it is the live pane, not a picture");
      assert.match(await page.locator(".cm-legend").textContent(), /named cards, not pictures/);
      await snap(page, "labs-r15b-commons-arc");
    });

    await check("commons on: Right turns to the next card, which becomes the focused pane in front; a Ring puts a card behind you", async () => {
      const n = await cards.count();
      assert.ok(n >= 2, `needs two panes on screen, has ${n}`);
      const first = await frontPane();
      const firstFacing = await facing();
      await page.keyboard.press("ArrowRight");
      await delay(500);
      // An Arc has two ends: from the last card Right has nowhere to go, and Left is the turn.
      if (await facing() === firstFacing) { await page.keyboard.press("ArrowLeft"); await delay(500); }
      assert.notEqual(await facing(), firstFacing, "facing another card");
      assert.notEqual(await frontPane(), first, "another pane is in front");
      assert.match(await active(), /^BUTTON\|.*in front of you/, "the keyboard went with the turn");
      await snap(page, "labs-r15b-commons-turned");
      await page.getByRole("button", { name: "Ring", exact: true }).click();
      await delay(500);
      assert.ok(await page.locator(".cm-card[data-behind]").count() >= 1, "a card stands behind you on a Ring");
      assert.match(await page.locator(".cm-card[data-behind]").first().getAttribute("aria-label"), /behind you/);
      await snap(page, "labs-r15b-commons-ring");
      await page.getByRole("button", { name: "Arc", exact: true }).click();
    });

    await check("commons on: with motion reduced the cards do not swing", async () => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      // Turn once each way so the view is drawn again under the new preference, whichever card was faced.
      await cards.last().click();
      await delay(300);
      await cards.first().click();
      await delay(400);
      assert.equal(await cm.getAttribute("data-still"), "", "the view is still");
      const moving = await cards.first().evaluate((e) => getComputedStyle(e).transitionDuration);
      assert.match(moving, /^0s(, 0s)*$/, `transition ${moving}`);
      await page.emulateMedia({ reducedMotion: "no-preference" });
    });

    await check("commons on: Escape goes back, from the Turn slider too, and every pane is where it was", async () => {
      const faced = await frontPane();
      const slider = page.locator(".cm-turn input");
      await slider.focus();
      await page.keyboard.press("Escape");
      await delay(500);
      assert.equal(await cm.count(), 0, "back to the panes");
      assert.deepEqual(await paneIds(), before, "the same panes in the same places");
      assert.equal(await page.locator(`.panes > .pane[data-pane="${faced}"]`).count(), 1);
      await snap(page, "labs-r15b-commons-back");
    });

    await check("commons over a reload: back in the panes, the switch still on; off from the Labs page takes the view down", async () => {
      await run("Stand in the Commons", "Stand in the Commons");
      await cm.waitFor();
      await openShell();
      assert.equal(await cm.count(), 0, "a reload comes back to the panes");
      await openLabs("commons");
      assert.equal(await isOn("commons"), true, "on after a reload");
      await run("Stand in the Commons", "Stand in the Commons");
      await cm.waitFor();
      // The Labs page is the focused pane, so it is the live one in front: its switch works from inside the view.
      assert.equal(await page.locator(".cm-stage").locator(switchOf("commons")).count(), 1, "the Labs page is live in front");
      await snap(page, "labs-r15b-commons-labs-in-front");
      await switchOf("commons").click();
      await delay(600);
      assert.equal(await cm.count(), 0, "off: the view is down");
      assert.equal(await isOn("commons"), false);
      const rows = await rowsFor("Stand in the Commons");
      assert.ok(!rows.some((r) => r.startsWith("Stand in the Commons")), rows.join(" | "));
      await closePalette();
      await snap(page, "labs-r15b-commons-off-again");
    });
  }
} catch (e) {
  errors.push(`harness: ${e?.stack ?? e}`);
} finally {
  await browser?.close();
  await host.close();
}
done(errors);
