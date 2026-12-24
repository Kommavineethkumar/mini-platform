// "Move words to another note" (Labs, Notes setting `labsMovePart`) against the built package and host: off shows nothing; on, the button by
// a selection made with the mouse, a section to a new note, to-dos under a heading of another note, words inside a sentence, one
// Undo for both notes, the text box's own Undo and Redo, a note changed meanwhile, a look at a link, and one bar
// with the format buttons and the table's on too; narrow, wide and dark.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.notes", on = { labsMovePart: true };
const t = await setup();
const act = async (action, input = {}) => {
  const r = await (await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) })).json();
  assert.equal(r.status, "ok", JSON.stringify(r));
  return r.output;
};
const DAY = `# Tuesday, 9 December

Coffee with Ana at the harbour. The tile supplier we met in Lisbon can send forty square metres by ship. We leave at nine on Friday.

## Kitchen plan
Oak shelves and one long table. The first order goes out in March.

- [x] Measure the long wall
- [ ] Order the blue tiles
  - ask for two spare boxes
- [ ] Ring the carpenter

| Item | Price |
| --- | ---: |
| Tiles | 1,240 |
| Shelves | 380 |

## Weekly call
We agreed the dates of the [[Team offsite]] and who drives.

- Coach or train
  - the 8:40 gets there first
  - [ ] book twelve seats
- Rooms are two to a room

## Later
1. Post the letter
2. Return the drill
3. Call the bank`;
const OTHERS = [
  "# House\n\nEverything about the move, in one place.\n\n## Rooms\n\n- [ ] Air the attic\n- [x] Paint the hall\n\n## Money\n\nPaid until May.\n\n## People\n\nAna has the spare key.",
  "# Team offsite\n\nTwo days by the lake, twelve people. The food comes from the caterer, who needs numbers a week ahead.\n\n- [ ] Book the coach\n- [ ] Send the head count\n- [x] Choose the dates",
  "# Reading list for the long winter evenings, and everything Theo said about bridges last spring\n\nBridges.",
  "# Shopping\n\nMilk, bread.", "# Garden\n\nPlant the bulbs.", "# Packing list\n\n- Rain jackets", "# Letter to neighbours\n\nTell them about the noise.",
];
const ids = {};
const until = async (what, ok) => { for (let i = 0; i < 60; i++) { if (await ok()) return; await new Promise((r) => setTimeout(r, 100)); } assert.fail(what); };
const textOf = async (id) => (await act("notes.get.v1", { id })).note.text;
const titles = async () => (await act("notes.list.v1")).notes.map((n) => n.title);
const box = (frame) => frame.locator("textarea.body");
/** Select `words` in the text box as a drag of the mouse does. */
const drag = async (page, frame, words, bar = ".format-bar") => {
  await box(frame).evaluate((ta, w) => {
    const at = ta.value.indexOf(w);
    if (at < 0) throw new Error(`not there: ${w}`);
    ta.focus(); ta.setSelectionRange(at, at); ta.blur(); ta.focus(); ta.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); ta.setSelectionRange(at, at + w.length); window.dispatchEvent(new PointerEvent("pointerup"));
  }, words);
  await frame.waitForSelector(bar);
  await page.waitForTimeout(150);
};
const caret = (frame, words) => box(frame).evaluate((ta, w) => { const at = ta.value.indexOf(w); ta.focus(); ta.setSelectionRange(at + 2, at + 2); }, words);
const KEY = "Control+Shift+J";
const picked = async (frame) => (await frame.locator('.move-notes [aria-selected="true"] .move-title').allTextContents()).join();
const said = (frame) => frame.locator(".move-line p").textContent();

try {
  await t.host.install?.(APP);
  for (const text of OTHERS) ids[text.split("\n")[0].slice(2)] = (await act("notes.create.v1", { text })).id;
  const day = (await act("notes.create.v1", { text: DAY })).id;

  await check("off: a selection shows nothing, and the key does nothing", async () => {
    const { page, frame } = await t.open(APP, { params: { noteId: day }, w: 1100, h: 760 });
    await box(frame).waitFor();
    await caret(frame, "Oak shelves"); await page.keyboard.press("Shift+End"); await page.waitForTimeout(500);
    await page.keyboard.press(KEY); await page.waitForTimeout(200);
    assert.equal(await frame.locator(".format-bar, .move-panel, .move-line").count(), 0);
    assert.equal(await textOf(day), DAY);
    await page.close();
  });

  const { page, frame } = await t.open(APP, { settings: on, params: { noteId: day }, w: 1160, h: 800 });
  await box(frame).waitFor();
  await check("the button stands by the selection, inside the text and clear of it", async () => {
    await drag(page, frame, "The tile supplier we met in Lisbon");
    await snap(page, "bar-wide-light");
    const gap = await frame.evaluate(() => { const b = document.querySelector(".format-bar").getBoundingClientRect(), ta = document.querySelector("textarea.body").getBoundingClientRect(); return { top: b.top - ta.top, right: ta.right - b.right, h: b.height }; });
    assert.ok(gap.top >= 0 && gap.right >= 0, JSON.stringify(gap));
  });

  await check("words inside a sentence: they go, and stay as the link's own words", async () => {
    await frame.click(".format-bar button");
    await frame.waitForSelector(".move-panel");
    assert.equal(await frame.textContent(".move-new .move-title"), "New note “The tile supplier we met in Lisbon”");
    assert.equal(await picked(frame), "");
    await page.waitForTimeout(250);
    await snap(page, "panel-open-light");
    await frame.fill(".move-find input", "Tile supplier");
    assert.equal(await picked(frame), "New note “Tile supplier”");
    await page.waitForTimeout(100);
    await snap(page, "panel-words-light");
    await page.keyboard.press("Enter");
    await frame.waitForSelector(".move-line");
    assert.equal(await said(frame), "Moved to “Tile supplier”.");
    await until("not saved", async () => (await textOf(day)).includes("harbour. [[Tile supplier|The tile supplier we met in Lisbon]] can send"));
    await snap(page, "moved-wide-light");
    assert.equal(await frame.evaluate(() => document.activeElement?.tagName), "TEXTAREA");
    await page.keyboard.press("Control+z");
    await until("the text did not come back", async () => await textOf(day) === DAY);
    await until("the note made for it stayed", async () => !(await titles()).includes("Tile supplier"));
    assert.equal(await said(frame), "Undone. Both notes are as they were.");
    await page.keyboard.press("Control+Shift+z");
    await until("not moved again", async () => (await titles()).includes("Tile supplier") && (await textOf(day)).includes("[[Tile supplier|"));
    await frame.click('.move-line button:has-text("Undo")');
    await until("not undone", async () => await textOf(day) === DAY && !(await titles()).includes("Tile supplier"));
  });

  await check("a section, with the caret in it, to a new note; Undo in the line", async () => {
    await caret(frame, "Oak shelves");
    await page.keyboard.press(KEY);
    await frame.waitForSelector(".move-panel");
    await frame.click(".move-new");
    assert.equal(await picked(frame), "New note “Kitchen plan”");
    await page.waitForTimeout(250);
    await snap(page, "panel-section-light");
    assert.ok(await frame.evaluate(() => { const b = document.querySelector(".move-panel .db"); return b.scrollHeight <= b.clientHeight + 1; }), "the panel scrolls with 800 px of height");
    await frame.click('.move-panel button:text-is("Move")');
    await until("not left", async () => (await textOf(day)).includes("on Friday.\n\n## [[Kitchen plan]]\n\n## Weekly call"));
    await frame.click('.move-line button:has-text("Open")');
    await until("not opened", async () => (await box(frame).inputValue()).startsWith("# Kitchen plan\n\nOak shelves"));
    await frame.click('[role="tab"]:has-text("Preview")');
    await page.waitForTimeout(300);
    await snap(page, "arrived-own-light");
    await frame.click('.move-line button:has-text("Undo")');
    await until("not undone", async () => await textOf(day) === DAY && !(await titles()).includes("Kitchen plan"));
    await until("not back in the note", async () => (await frame.locator(".preview").textContent()).includes("Coffee with Ana"));
    await frame.click('[role="tab"]:has-text("Write")');
  });

  await check("a nested item, into another note under a heading, all by keys", async () => {
    await caret(frame, "Coach or train");
    await page.keyboard.press(KEY);
    await frame.waitForSelector(".move-panel");
    await frame.waitForFunction(() => document.activeElement?.matches(".move-find input"));
    await page.waitForTimeout(250);
    await page.keyboard.type("hou");
    await page.waitForTimeout(200);
    await frame.selectOption(".move-panel select", { index: 1 });
    await snap(page, "panel-other-picked-light");
    await frame.focus(".move-find input");
    await page.keyboard.press("Enter");
    await until("not there", async () => (await textOf(ids.House)).includes("- [x] Paint the hall\n\n- Coach or train\n  - the 8:40 gets there first\n  - [ ] book twelve seats\n\n## Money"));
    await until("not left", async () => (await textOf(day)).includes("- [[House]]\n- Rooms are two to a room"));
    await frame.click('.move-line button:has-text("Open")');
    await page.waitForTimeout(400);
    assert.match(await box(frame).evaluate((ta) => ta.value.slice(ta.selectionStart)), /^- Coach or train/);
    await page.close();
  });

  await check("written meanwhile: Undo refuses, and nothing is lost", async () => {
    const v = await t.open(APP, { settings: on, params: { noteId: day }, w: 1000, h: 760 });
    await box(v.frame).waitFor();
    await caret(v.frame, "Return the drill"); await v.page.keyboard.press(KEY); await v.frame.waitForSelector(".move-panel");
    await v.frame.fill(".move-find input", "gard"); await v.page.keyboard.press("Enter");
    await until("not there", async () => (await textOf(ids.Garden)).endsWith("1. Return the drill"));
    await act("notes.update.v1", { id: ids.Garden, text: `${await textOf(ids.Garden)}\n\nWater it.` });
    await v.frame.click('.move-line button:has-text("Undo")');
    await until("not said", async () => (await said(v.frame)).startsWith("Nothing was undone. “Garden” changed since"));
    await snap(v.page, "refused-light");
    assert.match(await textOf(ids.Garden), /1\. Return the drill\n\nWater it\.$/);
    assert.match(await textOf(day), /1\. Post the letter\n2\. \[\[Garden\]\]\n3\. Call the bank$/);
    await v.page.close();
  });

  await check("a look at a linked note: by pointer and by keys, with Open", async () => {
    for (const [theme, w, mode] of [["light", 1160, "split"], ["dark", 1160, "preview"], ["dark", 380, "preview"]]) {
      const v = await t.open(APP, { settings: on, theme, params: { noteId: day, mode }, w, h: 760 });
      const link = v.frame.locator('.md-wiki:has-text("Team offsite")');
      await link.waitFor();
      if (theme === "light") await link.hover(); else { await link.focus(); await v.page.keyboard.press("Tab"); await v.page.keyboard.press("Shift+Tab"); }
      await v.frame.waitForSelector('.mini-hovercard[data-ready="1"] .move-peek');
      assert.match(await v.frame.locator(".move-peek").textContent(), /Two days by the lake.*2 to do/);
      await v.page.waitForTimeout(200);
      await snap(v.page, `peek-${theme}-${w}`);
      if (theme === "light") {
        await v.frame.hover(".move-peek button"); await v.page.waitForTimeout(400);
        await v.frame.click(".move-peek button");
        await until("not opened", async () => (await box(v.frame).inputValue()).startsWith("# Team offsite"));
      }
      await v.page.close();
    }
  });

  await check("in Mini's own window: beside its card for selected text, and one Escape puts both away", async () => {
    if (!t.host.install) { console.log("    skipped: needs --binary"); return; }
    await fetch(`${t.host.url}/api/v1/apps/${APP}/settings`, { method: "PUT", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify(on) });
    const v = await t.open(APP, { w: 1300, h: 800, shell: "Notes" });
    await v.frame.locator('.item:has-text("Garden")').click();
    await box(v.frame).waitFor();
    const b = await box(v.frame).boundingBox();
    await v.page.mouse.move(b.x + 60, b.y + 92); await v.page.mouse.down(); await v.page.mouse.move(b.x + 140, b.y + 92, { steps: 5 }); await v.page.mouse.up();
    await v.frame.waitForSelector(".format-bar"); await v.page.waitForSelector(".ls[data-ready='1']");
    await v.page.waitForTimeout(300);
    await snap(v.page, "bar-in-mini");
    const at = await v.page.locator(".ls").boundingBox(), bar = await v.frame.locator(".format-bar").boundingBox();
    assert.ok(at.x + at.width <= bar.x || bar.x + bar.width <= at.x || at.y + at.height <= bar.y || bar.y + bar.height <= at.y, "the two lie over each other");
    await v.page.keyboard.press("Escape");
    await until("still there", async () => await v.frame.locator(".format-bar").count() === 0 && await v.page.locator(".ls").count() === 0);
    await v.page.close();
  });

  const both = { ...on, labsFormat: true, labsNoteTables: true };
  /** The rows of the open menu whose words don't fit. */
  const cutOff = (frame) => frame.locator('[role="menu"]').evaluate((m) => [...m.querySelectorAll("*")].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).textOverflow === "ellipsis").map((e) => e.textContent));
  /** Every bar by the words, and whether each is clear of the others, of the words and of the edges. */
  const bars = (frame) => frame.evaluate(() => {
    const box = document.querySelector("textarea.body").getBoundingClientRect();
    const at = [...document.querySelectorAll(".format-bar, .table-bar, .source-bar")].map((b) => ({ name: b.className.split(" ")[0], r: b.getBoundingClientRect() }));
    const wrong = [];
    at.forEach((a, i) => {
      if (a.r.left < box.left || a.r.right > box.right + 1 || a.r.top < box.top || a.r.bottom > box.bottom) wrong.push(`${a.name} leaves the text`);
      for (const b of at.slice(i + 1)) if (a.r.left < b.r.right && a.r.right > b.r.left && a.r.top < b.r.bottom && a.r.bottom > b.r.top) wrong.push(`${a.name} is on ${b.name}`);
    });
    return { names: at.map((a) => a.name).sort(), wrong };
  });
  await check("with the format bar on: one bar, and Move to… in it, or behind its More with what is used least where there is no room", async () => {
    await act("notes.update.v1", { id: day, text: DAY });
    for (const [theme, w] of [["light", 1160], ["dark", 1160], ["light", 560], ["dark", 380], ["light", 320], ["dark", 300]]) {
      const v = await t.open(APP, { settings: both, theme, params: { noteId: day }, w, h: 700 });
      await box(v.frame).waitFor();
      await drag(v.page, v.frame, "Order the blue tiles", ".format-bar");
      assert.deepEqual(await bars(v.frame), { names: ["format-bar"], wrong: [] }, `${theme} ${w}`);
      await snap(v.page, `both-${theme}-${w}`);
      const more = v.frame.locator('.format-bar [aria-label="More"]');
      const room = await v.frame.locator('.format-bar button:has-text("Move to…")').count() === 1;
      assert.equal(room, w > 300, `Move to… at ${w}`);
      if (!room) {
        await more.click(); await v.page.waitForTimeout(150); await snap(v.page, `both-more-${theme}-${w}`);
        assert.ok(await v.frame.evaluate(() => { const m = document.querySelector('[role="menu"]').getBoundingClientRect(); return m.left >= 0 && m.right <= innerWidth && m.bottom <= innerHeight; }), "the menu leaves the window");
        assert.deepEqual(await cutOff(v.frame), []);
        await v.frame.locator('[role^="menuitem"]:has-text("Move to…")').click();
      } else await v.frame.click('.format-bar button:has-text("Move to…")');
      await v.frame.waitForSelector(".move-panel");
      await v.page.waitForTimeout(250);
      assert.deepEqual((await bars(v.frame)).names, []);
      await v.frame.fill(".move-find input", "shop"); await v.page.keyboard.press("Enter");
      await v.frame.waitForSelector(".move-line");
      await until("not there", async () => (await textOf(ids.Shopping)).endsWith("- [ ] Order the blue tiles\n  - ask for two spare boxes"));
      assert.deepEqual((await bars(v.frame)).names, []);
      await v.page.keyboard.press("Control+z");
      await until("not undone", async () => await textOf(day) === DAY && await textOf(ids.Shopping) === "# Shopping\n\nMilk, bread.");
      await v.page.close();
    }
  });

  await check("one bar in every combination of the three switches: inside the text, clear of it, six controls at most", async () => {
    const [F, R, M] = ["labsFormat", "labsReword", "labsMovePart"];
    for (const combo of [[R], [M], [R, M], [F], [F, R], [F, M], [F, R, M]]) for (const [theme, w] of [["light", 1160], ["dark", 1160], ["light", 560], ["dark", 560], ["light", 380], ["dark", 380], ["light", 320], ["dark", 320]]) {
      const v = await t.open(APP, { settings: Object.fromEntries(combo.map((k) => [k, true])), theme, params: { noteId: day }, w, h: 420 }), name = `${combo.map((k) => k.slice(4).toLowerCase()).join("-")}-${theme}-${w}`;
      await box(v.frame).waitFor();
      await drag(v.page, v.frame, "can send forty square metres", ".format-bar");
      assert.deepEqual(await bars(v.frame), { names: ["format-bar"], wrong: [] }, name);
      const has = await v.frame.locator(".format-bar button").evaluateAll((all) => all.map((b) => b.getAttribute("aria-label") ?? b.textContent));
      assert.ok(has.length <= 6, `${name}: ${has.join()}`);
      if (!combo.includes(F)) assert.deepEqual(has, [combo.includes(R) && "Reword", combo.includes(M) && "Move to…"].filter(Boolean), name);
      await snap(v.page, `bar-of-${name}`);
      const more = v.frame.locator('.format-bar [aria-label="More"]');
      if (await more.count()) {
        await more.click(); await v.page.waitForTimeout(150); await snap(v.page, `bar-of-${name}-more`);
        assert.deepEqual(await cutOff(v.frame), []);
        const rows = await v.frame.locator('[role="menu"] [role^="menuitem"]').allTextContents();
        // Nothing is lost: each is in the bar or behind More.
        for (const [k, label] of [[R, "Reword"], [M, "Move to…"]]) assert.equal([...has, ...rows].filter((x) => x.startsWith(label)).length, combo.includes(k) ? 1 : 0, `${name}: ${label}`);
      }
      await v.page.close();
    }
  });

  await check("in a table: its buttons and the format bar stand apart; without the format bar Move to… leaves it to the table's", async () => {
    for (const [name, settings, theme, w, want] of [["both", both, "light", 1160, ["format-bar", "table-bar"]], ["both", both, "dark", 320, ["format-bar", "table-bar"]], ["move", { ...on, labsNoteTables: true }, "light", 1160, ["table-bar"]], ["reword", { ...on, labsReword: true, labsNoteTables: true }, "light", 1160, ["format-bar", "table-bar"]], ["reword", { ...on, labsReword: true, labsNoteTables: true }, "dark", 380, ["format-bar", "table-bar"]]]) {
      const v = await t.open(APP, { settings, theme, params: { noteId: day }, w, h: 700 });
      await box(v.frame).waitFor();
      await drag(v.page, v.frame, "Shelves", ".table-bar"); await v.page.waitForTimeout(350);
      await snap(v.page, `table-${name}-${theme}-${w}`);
      const { names, wrong } = await bars(v.frame);
      // At 320 the table's own bar is wider than the text, with or without the others.
      assert.deepEqual({ names, wrong: wrong.filter((x) => x !== "table-bar leaves the text") }, { names: want, wrong: [] }, `${name} ${w}`);
      await v.page.keyboard.press(KEY); await v.frame.waitForSelector(".move-panel");
      assert.match(await v.frame.textContent(".move-text"), /Shelves/);
      await v.page.close();
    }
  });

  await check("while several notes are picked: their buttons and the bar in the text stand apart, and the move's line below both", async () => {
    const v = await t.open(APP, { settings: { ...both, labsPickNotes: true }, params: { noteId: day }, w: 1160, h: 760 });
    await box(v.frame).waitFor();
    const row = v.frame.locator('li.pickable:has-text("Garden")'); await row.hover(); await row.locator(".pick-box").click();
    await v.frame.waitForSelector(".pick-bar");
    if (await box(v.frame).count()) {
      await drag(v.page, v.frame, "Return the drill", ".format-bar");
      await snap(v.page, "picked-light");
      await v.page.keyboard.press(KEY); await v.frame.waitForSelector(".move-panel"); await v.frame.fill(".move-find input", "shop"); await v.page.keyboard.press("Enter");
      await v.frame.waitForSelector(".move-line"); await v.page.waitForTimeout(250);
      await snap(v.page, "picked-moved-light");
      const [a, b] = [await v.frame.locator(".pick-bar").boundingBox(), await v.frame.locator(".move-line").boundingBox()];
      assert.ok(a.y + a.height <= b.y + 1, JSON.stringify({ a, b }));
      await v.frame.click('.move-line button:has-text("Undo")');
      await until("not undone", async () => await textOf(day) === DAY);
    } else console.log("    the note is closed while notes are picked");
    await v.page.close();
  });

  await check("More holds one row for it, beside Arrange the parts…", async () => {
    const v = await t.open(APP, { settings: { ...both, labsNoteParts: true }, params: { noteId: day }, w: 1160, h: 800 });
    await box(v.frame).waitFor(); await caret(v.frame, "Oak shelves");
    await v.frame.click('.editor .bar [aria-label="More"]'); await v.frame.waitForSelector('[role="menu"]'); await v.page.waitForTimeout(150);
    await snap(v.page, "more-menu-light");
    assert.deepEqual(await cutOff(v.frame), []);
    assert.equal(await v.frame.locator('[role="menuitem"]:has-text("Move")').count(), 1);
    await v.frame.click('[role="menuitem"]:has-text("Move words to a note…")');
    await v.frame.waitForSelector(".move-panel");
    assert.match(await v.frame.textContent(".move-text"), /Kitchen plan/);
    await v.page.close();
  });

  await check("a long note: 3,000 lines go and come back", async () => {
    const long = `# Log\n\n${Array.from({ length: 3000 }, (_, i) => `Line ${i} of the log.`).join("\n")}\n\nThe end.`, { id } = (await act("notes.create.v1", { text: long }));
    const v = await t.open(APP, { settings: both, params: { noteId: id }, w: 1000, h: 700 });
    await box(v.frame).waitFor();
    await drag(v.page, v.frame, long.slice(7, long.indexOf("\n\nThe end.")), ".format-bar");
    await snap(v.page, "long-light");
    const at = Date.now();
    await v.frame.click('.format-bar button:has-text("Move to…")'); await v.frame.waitForSelector(".move-panel"); await v.frame.fill(".move-find input", "pack"); await v.page.keyboard.press("Enter");
    await until("not left", async () => (await textOf(id)) === "# Log\n\n[[Packing list]]\n\nThe end.");
    const there = Date.now() - at;
    await v.frame.click('.move-line button:has-text("Undo")');
    await until("not undone", async () => (await textOf(id)) === long);
    // Too long to format at once: the line that says so and the buttons fit in the narrowest pane.
    const n = await t.open(APP, { settings: { ...both, labsReword: true }, theme: "dark", params: { noteId: id }, w: 320, h: 600 });
    await box(n.frame).waitFor(); await drag(n.page, n.frame, long.slice(7, long.indexOf("\n\nThe end.")), ".format-bar");
    assert.deepEqual((await bars(n.frame)).wrong, []);
    await snap(n.page, "long-dark-320"); await n.page.close();
    console.log(`    there in ${there} ms, back in ${Date.now() - at - there} ms`);
    await v.page.close();
  });

  await check("dark, narrow, and in between", async () => {
    await act("notes.update.v1", { id: day, text: DAY });
    for (const [theme, w] of [["dark", 1160], ["light", 320], ["dark", 380], ["light", 560]]) {
      const v = await t.open(APP, { settings: on, theme, params: { noteId: day }, w, h: 700 });
      await box(v.frame).waitFor();
      await drag(v.page, v.frame, "Order the blue tiles");
      await snap(v.page, `bar-${theme}-${w}`);
      const was = await box(v.frame).evaluate((ta) => ta.scrollTop);
      await v.frame.click(".format-bar button"); await v.frame.waitForSelector(".move-panel");
      await v.page.waitForTimeout(250);
      await v.frame.fill(".move-find input", "e"); await v.page.waitForTimeout(150);
      await snap(v.page, `panel-other-${theme}-${w}`);
      const over = await v.frame.evaluate(() => { const p = document.querySelector(".move-panel"), b = p.querySelector(".db"); return Math.max(b.scrollWidth - b.clientWidth, p.getBoundingClientRect().right - innerWidth, p.querySelector(".df").getBoundingClientRect().bottom - innerHeight); });
      assert.ok(over <= 0, `${theme} ${w}: ${over} px over`);
      await v.frame.fill(".move-find input", "reading"); await v.page.keyboard.press("Enter");
      await v.frame.waitForSelector(".move-line"); await v.page.waitForTimeout(250);
      await snap(v.page, `moved-${theme}-${w}`);
      assert.ok(Math.abs(await box(v.frame).evaluate((ta) => ta.scrollTop) - was) < 4, `the text moved from ${was} to ${await box(v.frame).evaluate((ta) => ta.scrollTop)}`);
      await v.frame.click('.move-line button:has-text("Undo")');
      await until("not undone", async () => await textOf(day) === DAY);
      await v.page.close();
    }
  });
} finally { await t.close(); }
// The shell's own page loads its style sheet a moment before it uses it, which Chrome remarks on; that is not about Notes.
done(t.errors.filter((e) => !e.includes("A preload for")));
