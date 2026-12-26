// "Move words to another note" (labs, Notes `labsMoveWords`) against the real built package and host: by its key and from More,
// one place after another with Enter, a heading picked by hand, a copy, a new note, a link left behind, one Undo for both notes,
// a note that changed meanwhile, from Preview, and the looks.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.notes", on = { labsMoveWords: true };
const t = await setup();
const act = async (action, input) => {
  const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) });
  const body = await r.json();
  assert.equal(body.status, "ok", JSON.stringify(body));
  return body.output;
};
const RUNNING = `Everything, December

Call Rosa about the sink, she is free on Tuesday and Thursday.

- [ ] Sand the cupboard doors
  - [x] Buy sandpaper
  - [ ] Borrow the small sander from Theo
- [ ] Order the green paint
- [ ] Book the ferry for the 14th
- Rain coats for the children

## Ideas for the garden

A bench under the pear tree, facing the evening sun.

### Plants

- Rosemary by the door
- Two currant bushes

Ines has a spare trellis, ask her in January.
`;
const KITCHEN = `# Kitchen

New cupboards before the family comes in May. Rosa does the plumbing, we do the rest.

## Paint

Two coats of white on the walls first.

- [x] Choose the green
- [ ] Buy brushes

### Colours

Olive for the lower doors, white above.

## Plumbing

Rosa's number is on the fridge.

## Costs

| What | Cost |
| --- | ---: |
| Cupboard doors | 420 |
| Paint | 85 |
`;
const TRIP = `# Trip to the islands

Ferry on the 14th, back on the 21st.

## Pack

* Boots
* The good torch

## Places

1. The lighthouse
2. The bakery by the harbour
`;
const MORE = ["# Studio budget\n\nWhat the studio costs, month by month.", "# Garden\n\nThe pear tree needs a cut in winter.\n\n## Plants\n\n- Lavender", "# Reading list\n\n- The Summer Book", "# Birthday ideas\n\nInes: a good knife.", "# Weekly plan\n\n- [ ] Groceries on Saturday"];

const value = (f) => f.locator("textarea.body").inputValue();
const btn = (f, name, exact = true) => f.getByRole("button", { name, exact });
const strip = (f, words) => f.locator(".parts-done", { hasText: words });
const picked = (f) => f.locator('.mw-row[id][aria-selected="true"]').locator(":scope > span").allTextContents().then((all) => all.join(" | "));
const place = (f) => f.locator('.mw-place[id][aria-selected="true"]').textContent();
/** The words that stand on the mark. */
const fresh = (f) => f.locator(".mini-sheet:not([data-exit]) .mw-look").evaluate((el) => { const m = el.querySelector(".mw-mark").getBoundingClientRect(); return [...el.querySelectorAll("[data-block-line]")].filter((b) => { const r = b.getBoundingClientRect(); return r.top >= m.top - 1 && r.bottom <= m.bottom + 1; }).map((b) => b.textContent.trim().replace(/^•\s*/, "• ")); });
const caretAt = (f, words, to) => f.evaluate(([a, b]) => { const ta = document.querySelector("textarea.body"), i = ta.value.indexOf(a); if (i < 0) throw new Error(a); ta.focus(); ta.setSelectionRange(i, b ? ta.value.indexOf(b) + b.length : i); }, [words, to]);
const key = (p) => p.keyboard.press("ControlOrMeta+Shift+y");
/** The sheet is there and its field has the keyboard. */
const opened = (f) => f.waitForFunction(() => document.activeElement?.matches(".mw-field input"));
const make = async (text) => (await act("notes.create.v1", { text })).id;
const stored = async (id) => (await act("notes.get.v1", { id })).note.text;
const settled = async (id, ok) => { for (let i = 0; i < 40; i++) { const s = await stored(id); if (ok(s)) return s; await new Promise((r) => setTimeout(r, 50)); } throw new Error(await stored(id)); };
const open = async (id, more = {}) => { const o = await t.open(APP, { settings: on, w: 1100, h: 760, ...more, params: { noteId: id, ...more.params } }); await o.frame.waitForSelector(more.params?.mode === "preview" ? ".preview" : "textarea.body"); await o.page.waitForTimeout(250); return o; };

try {
  await t.host.install?.(APP);
  for (const text of MORE) await make(text);
  const trip = await make(TRIP), kitchen = await make(KITCHEN), id = await make(RUNNING);

  await check("off: no row in More, and the key does nothing", async () => {
    const { page, frame } = await t.open(APP, { params: { noteId: id } });
    await frame.waitForSelector("textarea.body");
    await caretAt(frame, "Order the");
    await key(page); await page.waitForTimeout(300);
    assert.equal(await frame.locator(".mini-sheet:not([data-exit]) .mw").count(), 0);
    await btn(frame, "More").click();
    assert.equal(await frame.getByRole("menuitem", { name: "Move to another note…" }).count(), 0);
    await page.close();
  });

  const { page, frame } = await open(id);
  await check("More: an item goes with what is under it; search finds the heading, and shows how it will read", async () => {
    await caretAt(frame, "Sand the");
    await btn(frame, "More").click();
    await snap(page, "menu-light");
    await frame.getByRole("menuitem", { name: "Move to another note…" }).click();
    await opened(frame);
    assert.match(await frame.locator(".mini-sheet:not([data-exit]) .dh .st").textContent(), /^3 to-dos: Sand the cupboard doors · Buy sandpaper/);
    await snap(page, "first-light");
    await page.keyboard.type("kitchen paint");
    await page.waitForTimeout(100);
    assert.equal(await picked(frame), "Kitchen | under “Paint”");
    assert.equal(await place(frame), "Paint");
    assert.deepEqual(await fresh(frame), ["Sand the cupboard doors", "Buy sandpaper", "Borrow the small sander from Theo"]);
    await snap(page, "wide-light");
    await page.keyboard.press("Enter");
    await strip(frame, "Moved 3 to-dos to “Kitchen”, under “Paint”.").waitFor();
    const now = await settled(kitchen, (s) => s.includes("Sand the"));
    assert.ok(now.includes("- [ ] Buy brushes\n- [ ] Sand the cupboard doors\n  - [x] Buy sandpaper\n  - [ ] Borrow the small sander from Theo\n\n### Colours"), now);
    assert.equal(await value(frame), RUNNING.replace(/- \[ \] Sand[\s\S]*Theo\n/, ""));
    await settled(id, (s) => !s.includes("Sand the"));
    await page.waitForTimeout(300);
    await snap(page, "done-light");
  });
  await check("Undo puts both notes back", async () => {
    await strip(frame, "Moved").getByRole("button", { name: "Undo" }).click();
    await strip(frame, "The words are back here. They are out of “Kitchen” again.").waitFor();
    assert.equal(await stored(kitchen), KITCHEN);
    assert.equal(await stored(id), RUNNING);
  });
  await check("the next one: the key and Enter, to the place used last; the caret waits at the words after", async () => {
    await caretAt(frame, "Sand the");
    for (const [what, left] of [["3 to-dos", "Order the green"], ["1 to-do", "Book the ferry"]]) {
      await key(page); await opened(frame);
      assert.equal(await picked(frame), "Kitchen | under “Paint”");
      await page.keyboard.press("Enter");
      await strip(frame, `Moved ${what}`).waitFor();
      assert.equal(await frame.evaluate((w) => { const ta = document.activeElement; return ta.tagName === "TEXTAREA" && ta.value.slice(ta.selectionStart).includes(w) && ta.value.slice(ta.selectionStart).indexOf(w) < 8; }, left), true, left);
    }
    await settled(kitchen, (s) => s.includes("Theo\n- [ ] Order the green paint\n\n### Colours"));
  });
  await check("the text box's own Undo brings the words back here, and the line under it says they are there too", async () => {
    await page.keyboard.press("ControlOrMeta+z");
    await strip(frame, "The words are back here, and are still in “Kitchen” too.").waitFor();
    assert.ok((await value(frame)).includes("Order the green paint"));
    await btn(frame, "Take them out there").click();
    await strip(frame, "The words are back here.").waitFor();
    assert.equal((await stored(kitchen)).includes("Order the green"), false);
  });
  await check("chosen lines to a heading picked by hand, with a link left here", async () => {
    await caretAt(frame, "Book the ferry", "Rain coats");
    await key(page); await opened(frame);
    await page.keyboard.type("islands");
    await page.waitForTimeout(100);
    await page.keyboard.press("Tab"); await page.keyboard.press("Home"); await page.keyboard.press("ArrowDown");
    assert.equal(await place(frame), "Pack");
    await frame.locator(".mini-sheet:not([data-exit]) .mw-link label").first().click();
    assert.deepEqual(await fresh(frame), ["Book the ferry for the 14th", "• Rain coats for the children"]);
    await page.waitForTimeout(200); await snap(page, "link-light");
    await btn(frame, "Move").click();
    await strip(frame, "under “Pack”").waitFor();
    assert.ok((await value(frame)).includes("- [[Trip to the islands]]\n\n## Ideas"), await value(frame));
    await settled(trip, (s) => s.includes("* The good torch\n* [ ] Book the ferry for the 14th\n* Rain coats for the children\n\n## Places"));
  });
  await check("a part becomes a new note with its heading as the title; Copy leaves the words here", async () => {
    await caretAt(frame, "Ideas for");
    await key(page); await opened(frame);
    assert.match(await frame.locator(".mini-sheet:not([data-exit]) .dh .st").textContent(), /^The part “Ideas for the garden”/);
    await page.keyboard.press("ArrowUp");
    await page.waitForTimeout(200); await snap(page, "new-light");
    await btn(frame, "Copy").click();
    await strip(frame, "Copied the part “Ideas for the garden” to a new note, “Ideas for the garden”.").waitFor();
    assert.ok((await value(frame)).includes("## Ideas for the garden"));
    const made = (await act("notes.list.v1", {})).notes.find((n) => n.title === "Ideas for the garden");
    assert.ok(made?.text.startsWith("# Ideas for the garden\n\nA bench") && made.text.includes("\n## Plants\n"), made?.text);
    await btn(frame, "Undo").click();
    await strip(frame, "The new note is in Trash.").waitFor();
    assert.equal((await act("notes.list.v1", {})).notes.some((n) => n.title === "Ideas for the garden"), false);
  });
  await check("the other note changed since: nothing is put back, and it says so", async () => {
    await caretAt(frame, "Call Rosa");
    await key(page); await opened(frame);
    await page.keyboard.type("plumbing"); await page.waitForTimeout(100);
    assert.equal(await place(frame), "Plumbing");
    await frame.locator(".mini-sheet:not([data-exit]) .mw-link label").first().click();
    await page.keyboard.press("Escape"); await page.waitForTimeout(100);
    assert.equal(await frame.locator(".mini-sheet:not([data-exit]) .mw").count(), 0, "Escape on the check box closes the sheet");
    await key(page); await opened(frame);
    await page.keyboard.type("plumbing"); await page.waitForTimeout(100);
    if (await frame.locator(".mw-link input").isChecked()) await frame.locator(".mini-sheet:not([data-exit]) .mw-link label").first().click();
    await btn(frame, "Move").click();
    await strip(frame, "Moved 1 line").waitFor();
    const there = await settled(kitchen, (s) => s.includes("Call Rosa"));
    await act("notes.update.v1", { id: kitchen, text: `${there}\nTheo wrote this.\n` });
    await btn(frame, "Undo").click();
    await strip(frame, "“Kitchen” changed since, so nothing was put back.").waitFor();
    assert.equal((await value(frame)).includes("Call Rosa"), false);
    assert.ok((await stored(kitchen)).endsWith("Theo wrote this.\n"));
  });
  await check("a newer version of this note saved somewhere else: nothing is written", async () => {
    await act("notes.update.v1", { id, text: `${await stored(id)}\nInes added this line.\n` });
    const was = await stored(kitchen);
    await caretAt(frame, "Order the"); await key(page); await opened(frame); await page.keyboard.press("Enter");
    await btn(frame, "Show the newer version").waitFor();
    await snap(page, "newer-light");
    assert.equal(await stored(kitchen), was);
    await btn(frame, "Show the newer version").click();
    await page.waitForTimeout(300);
    assert.ok((await value(frame)).includes("Ines added this line."));
    await page.keyboard.press("Escape");
  });
  await check("the title stays, and it says what to do", async () => {
    await caretAt(frame, "Everything"); await key(page); await page.waitForTimeout(300);
    assert.equal(await frame.locator(".mini-sheet:not([data-exit]) .mw").count(), 0);
  });
  await page.close();

  await check("Preview: words chosen on the page, moved, and one Undo by the keys", async () => {
    const p = await open(await make(RUNNING.replace("Everything", "From Preview")), { params: { mode: "preview" } });
    await p.frame.evaluate(() => { const li = [...document.querySelectorAll(".preview li")], s = getSelection(), find = (w) => li.find((x) => x.textContent.includes(w)); const a = document.createTreeWalker(find("Rosemary"), NodeFilter.SHOW_TEXT), b = document.createTreeWalker(find("currant"), NodeFilter.SHOW_TEXT); let x = a.nextNode(), y = b.nextNode(); while (!x.data.includes("Rose")) x = a.nextNode(); while (!y.data.includes("Two")) y = b.nextNode(); s.setBaseAndExtent(x, 2, y, 5); });
    await p.page.waitForTimeout(50);
    await btn(p.frame, "More").click();
    await p.frame.getByRole("menuitem", { name: "Move to another note…" }).click();
    await opened(p.frame);
    await p.page.keyboard.type("garden plants"); await p.page.waitForTimeout(100);
    assert.deepEqual(await fresh(p.frame), ["• Rosemary by the door", "• Two currant bushes"]);
    await p.page.keyboard.press("Enter");
    await strip(p.frame, "Moved 2 list items to “Garden”, under “Plants”.").waitFor();
    assert.equal(await p.frame.locator(".preview").getByText("Rosemary").count(), 0);
    await p.page.keyboard.press("ControlOrMeta+z");
    await strip(p.frame, "The words are back here.").waitFor();
    assert.equal(await p.frame.locator(".preview").getByText("Rosemary").count(), 1);
    await p.page.close();
  });

  await check("everything in a note, and an empty note after it", async () => {
    const all = await make("Loose words\n\nOne thing.\n\nAnother."), a = await open(all);
    await a.frame.evaluate(() => { const ta = document.querySelector("textarea.body"); ta.focus(); ta.select(); });
    await key(a.page); await opened(a.frame);
    await a.frame.getByText("Moving them leaves it empty.").waitFor();
    await a.page.keyboard.press("Enter");
    await strip(a.frame, "Moved").waitFor();
    assert.equal(await value(a.frame), "");
    await btn(a.frame, "Undo").click();
    await strip(a.frame, "back here").waitFor();
    assert.equal(await settled(all, (s) => s.includes("Loose")), "Loose words\n\nOne thing.\n\nAnother.");
    await a.page.close();
  });

  await check("dark, narrow, and a note of thousands of headings", async () => {
    const again = await make(RUNNING);
    for (const [name, o] of [["wide-dark", { theme: "dark" }], ["narrow-light", { w: 380, h: 700 }], ["narrow-dark", { theme: "dark", w: 380, h: 700 }]]) {
      const n = await open(again, o);
      await caretAt(n.frame, "Sand the"); await key(n.page); await opened(n.frame);
      if (name !== "narrow-dark") await n.page.keyboard.type("paint");
      await n.page.waitForTimeout(250); await snap(n.page, name);
      if (name === "narrow-light") { await n.frame.locator(".mini-sheet .db").evaluate((e) => { e.scrollTop = 9999; }); await snap(n.page, "narrow-light-end"); }
      if (name !== "wide-dark") { await n.page.keyboard.press("Escape"); await n.page.waitForTimeout(400); await key(n.page); await opened(n.frame); await n.page.keyboard.press("Enter"); await strip(n.frame, "Moved").waitFor(); await snap(n.page, `${name}-done`); await btn(n.frame, "Undo").click(); await strip(n.frame, "back here").waitFor(); }
      await n.page.close();
    }
    const big = await make(`# Diary\n\n${Array.from({ length: 4000 }, (_x, i) => `## Day ${i + 1}\n\nWords for it.\n`).join("\n")}`);
    const l = await open(again);
    await caretAt(l.frame, "Order the"); await key(l.page); await opened(l.frame);
    await l.page.keyboard.type("diary"); await l.page.waitForTimeout(200);
    await l.page.keyboard.press("Tab"); await l.page.keyboard.press("End"); await l.page.keyboard.press("ArrowUp"); await l.page.waitForTimeout(100);
    assert.equal(await place(l.frame), "Day 4000");
    assert.ok(await l.frame.locator(".mw-place").count() < 40, "only the places in sight are drawn");
    await snap(l.page, "long");
    const began = Date.now();
    await l.page.keyboard.press("Enter"); await strip(l.frame, "under “Day 4000”").waitFor();
    console.log(`    4,000 headings: moved in ${Date.now() - began} ms`);
    await settled(big, (s) => s.endsWith("## Day 4000\n\nWords for it.\n\n- [ ] Order the green paint\n"));
    await l.page.close();
  });
} finally { await t.close(); }
done(t.errors);
