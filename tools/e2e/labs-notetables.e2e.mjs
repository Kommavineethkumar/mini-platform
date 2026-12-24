// "Tables that are easy to fill in" (labs, Notes `labsNoteTables`) against the real built package and host: the bar by the
// table, Tab between cells, rows and columns, lining up as drawn, the browser's own Undo for each step, and the saved text.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.notes", on = { labsNoteTables: true };
const t = await setup();
const act = async (action, input) => {
  const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) });
  const body = await r.json();
  assert.equal(body.status, "ok", JSON.stringify(body));
  return body.output;
};
const value = (frame) => frame.locator("textarea.body").inputValue();
const chosen = (frame) => frame.locator("textarea.body").evaluate((ta) => ta.value.slice(ta.selectionStart, ta.selectionEnd));
const caret = (frame, words) => frame.locator("textarea.body").evaluate((ta, w) => { const i = ta.value.indexOf(w); ta.focus(); ta.setSelectionRange(i, i); }, words);
const bar = (frame) => frame.locator(".table-bar");
const press = (frame, name) => bar(frame).getByRole("button", { name }).click();
const undo = (page) => page.keyboard.press("ControlOrMeta+z");
const NOTE = `# Spring open studio

We open the studio to neighbours on the first weekend of March. Maya looks after the guest list, Theo the lights.

## What it costs

| Item | Who | Cost |
| --- | --- | ---: |
| Bread and coffee | Theo | 140 |
| Printed maps | Maya | 60 |
| Will fill in | Ines | 5 |

Paid from the studio account, receipts to Ines.
`;

try {
  await t.host.install?.(APP);
  await act("notes.create.v1", { text: "# Supplier contacts\n\nPrinting, framing and delivery." });
  const { id } = await act("notes.create.v1", { text: NOTE });
  const saved = async () => (await act("notes.list.v1", {})).notes.find((n) => n.id === id)?.text;

  await check("off: no bar, and Tab leaves the text", async () => {
    const { page, frame } = await t.open(APP, { params: { noteId: id } });
    await frame.waitForSelector("textarea.body");
    await caret(frame, "Theo | 140");
    await page.waitForTimeout(150);
    assert.equal(await bar(frame).count(), 0);
    await page.keyboard.press("Tab");
    assert.notEqual(await frame.evaluate(() => document.activeElement?.className), "body");
    await page.close();
  });

  const { page, frame } = await t.open(APP, { params: { noteId: id }, settings: on, w: 1100, h: 660 });
  await frame.waitForSelector("textarea.body");
  await check("the bar is by the table and nowhere else, over no row of it", async () => {
    await caret(frame, "Paid from");
    await page.waitForTimeout(100);
    assert.equal(await bar(frame).count(), 0);
    await frame.locator("textarea.body").evaluate((ta) => { const i = ta.value.indexOf("Theo | 140"); ta.setSelectionRange(i, i); });
    await bar(frame).waitFor();
    await page.waitForTimeout(150);
    assert.ok((await bar(frame).boundingBox()).height <= 29, "the bar fits in the empty line over the table");
    await snap(page, "wide-light");
  });
  await check("Line up columns puts the lines under each other as drawn; one Undo takes it back", async () => {
    await press(frame, "Line up columns");
    const text = await value(frame);
    assert.notEqual(text, NOTE);
    const ends = await frame.evaluate((rows) => {
      const cs = getComputedStyle(document.querySelector("textarea.body")), el = document.createElement("span");
      Object.assign(el.style, { position: "absolute", whiteSpace: "pre", font: cs.font, letterSpacing: cs.letterSpacing });
      document.body.append(el);
      const w = rows.map((r) => { el.textContent = r; return el.getBoundingClientRect().width; });
      el.remove();
      return w;
    }, text.split("\n").filter((l) => l.startsWith("|")));
    assert.ok(Math.max(...ends) - Math.min(...ends) <= 5, `row ends ${ends.join(", ")}`);
    await snap(page, "wide-light-lined-up");
    await undo(page);
    assert.equal(await value(frame), NOTE);
    await page.keyboard.press("ControlOrMeta+Shift+z");
    assert.equal(await value(frame), text);
    await undo(page);
  });
  await check("Tab goes through the cells; past the last it adds a row to fill in, which is one Undo", async () => {
    await caret(frame, "Ines | 5");
    await page.keyboard.press("Tab");
    assert.equal(await chosen(frame), "5");
    await page.keyboard.type("25");
    const full = await value(frame);
    await page.keyboard.press("Tab");
    assert.ok((await value(frame)).includes("| 25 |\n|  |  |  |\n"));
    await undo(page);
    assert.equal(await value(frame), full);
    await caret(frame, "25 |");
    await page.keyboard.press("Tab");
    await page.keyboard.type("Tape and labels"); await page.keyboard.press("Tab");
    await page.keyboard.type("Maya"); await page.keyboard.press("Tab");
    await page.keyboard.type("12");
    const row = "| Will fill in | Ines | 25 |\n| Tape and labels | Maya | 12 |\n\nPaid";
    assert.ok((await value(frame)).includes(row), await value(frame));
    await page.keyboard.press("Shift+Tab");
    assert.equal(await chosen(frame), "Maya");
    await snap(page, "wide-light-tab");
  });
  await check("a column is added with its name ready to type; deleting it and a row, and Undo for each", async () => {
    const before = await value(frame);
    await press(frame, "Add column");
    assert.equal(await chosen(frame), "Column 4");
    await page.keyboard.type("Paid");
    const four = await value(frame);
    assert.ok(four.includes("| Item | Who | Paid | Cost |\n| --- | --- | --- | ---: |"));
    await press(frame, "More for this table");
    await frame.waitForSelector("[role=menu]");
    await snap(page, "wide-light-menu");
    await frame.getByRole("menuitem", { name: "Delete column" }).click();
    assert.equal(await value(frame), before);
    await undo(page);
    assert.equal(await value(frame), four);
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await caret(frame, "Tape and");
    await press(frame, "More for this table");
    await frame.getByRole("menuitem", { name: "Delete row" }).click();
    assert.equal((await value(frame)).includes("Tape"), false);
    assert.equal(await frame.evaluate(() => document.activeElement?.className), "body");
    await undo(page);
    assert.equal(await value(frame), before);
  });
  await check("the keyboard reaches the buttons; Escape puts them away and Tab leaves the text", async () => {
    await caret(frame, "Printed maps");
    await page.keyboard.press("Alt+F10");
    await page.keyboard.press("Enter");
    assert.ok((await value(frame)).includes("| Printed maps | Maya | 60 |\n|  |  |  |\n"));
    await undo(page);
    await page.keyboard.press("Escape");
    assert.equal(await bar(frame).count(), 0);
    await page.keyboard.press("Tab");
    assert.notEqual(await frame.evaluate(() => document.activeElement?.className), "body");
  });
  await check("what was typed is what is saved", async () => {
    const text = await value(frame);
    await frame.waitForSelector(".foot:has-text('Saved')");
    assert.equal(await saved(), text);
  });
  await page.close();

  await check("dark, narrow, and a table longer than the box", async () => {
    const dark = await t.open(APP, { params: { noteId: id }, settings: on, theme: "dark", w: 1100, h: 660 });
    await dark.frame.waitForSelector("textarea.body");
    await caret(dark.frame, "Printed maps"); await bar(dark.frame).waitFor(); await press(dark.frame, "Line up columns");
    await dark.page.waitForTimeout(150); await snap(dark.page, "wide-dark"); await undo(dark.page); await dark.page.close();
    for (const theme of ["light", "dark"]) {
      const n = await t.open(APP, { params: { noteId: id }, settings: on, theme, w: 420, h: 640 });
      await n.frame.waitForSelector("textarea.body");
      await caret(n.frame, "Printed maps"); await bar(n.frame).waitFor(); await n.page.waitForTimeout(150);
      const b = await bar(n.frame).boundingBox(), f = await n.page.locator("#frame").boundingBox();
      assert.ok(b.x >= f.x && b.x + b.width <= f.x + f.width, "the bar is inside a narrow pane");
      await snap(n.page, `narrow-${theme}`); await n.page.close();
    }
    const long = await act("notes.create.v1", { text: `# Stock\n\n| Shelf | What |\n| --- | --- |\n${Array.from({ length: 60 }, (_x, i) => `| ${i + 1} | Paper, size ${i % 5} |`).join("\n")}\n` });
    const l = await t.open(APP, { params: { noteId: long.id }, settings: on, w: 900, h: 560 });
    await l.frame.waitForSelector("textarea.body");
    await caret(l.frame, "| 30 |"); await l.page.keyboard.press("ArrowRight"); await l.page.waitForTimeout(200);
    const b = await bar(l.frame).boundingBox(), a = await l.frame.locator("textarea.body").boundingBox();
    assert.ok(b.y >= a.y && b.y + b.height <= a.y + a.height, "the bar stays in sight");
    await snap(l.page, "long-table"); await l.page.close();
  });
} finally { await t.close(); }
done(t.errors);
