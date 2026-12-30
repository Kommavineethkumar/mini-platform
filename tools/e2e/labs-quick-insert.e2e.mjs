// "Type / to add" (labs, Notes `labsQuickInsert`) against the real built package and host: the menu at the caret, note titles
// after "[[", spreadsheet cells as a table and an address over words as a link, the browser's own Undo, and the saved text.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.notes", on = { labsQuickInsert: true };
const t = await setup();
const act = async (action, input) => {
  const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) });
  const body = await r.json();
  assert.equal(body.status, "ok", JSON.stringify(body));
  return body.output;
};
const value = (frame) => frame.locator("textarea.body").inputValue();
const rows = (frame) => frame.locator(".insert-menu [role=option] .t").allTextContents();
const saved = async (id) => (await act("notes.list.v1", {})).notes.find((n) => n.id === id)?.text;
/** Paste as a person does: put it on a real clipboard-shaped event the box takes. */
const paste = (frame, text) => frame.locator("textarea.body").evaluate((ta, raw) => {
  const data = new DataTransfer(); data.setData("text/plain", raw);
  ta.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
}, text);
const select = (frame, words) => frame.locator("textarea.body").evaluate((ta, w) => { const i = ta.value.indexOf(w); ta.focus(); ta.setSelectionRange(i, i + w.length); }, words);
const end = (frame) => frame.locator("textarea.body").evaluate((ta) => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); });

try {
  // The action names whichever it opened; install first.
  await t.host.install?.(APP);
  for (const text of ["# Studio budget\n\nWhat the new studio costs, month by month.", "# Launch checklist\n\n- [ ] Book the photographer\n- [x] Draft the invitation", "# Supplier contacts\n\nPrinting, framing and delivery.", "# Packing for the fair\n\n- Tape\n- Labels"]) await act("notes.create.v1", { text });
  const start = "# Spring open studio\n\nWe open the studio to neighbours on the first weekend of March. Maya looks after the guest list, Theo the lights.\n\n## To arrange\n\n- [ ] Ask the bakery about bread and coffee\n- [ ] Borrow twelve chairs from the library\n\n";
  const { id } = await act("notes.create.v1", { text: start });

  await check("off: a slash is a slash, and cells paste as they are", async () => {
    const { page, frame } = await t.open(APP, { params: { noteId: id } });
    await frame.waitForSelector("textarea.body");
    await end(frame);
    await page.keyboard.type("/he");
    await page.waitForTimeout(150);
    assert.equal(await frame.locator(".insert-menu").count(), 0);
    assert.equal(await frame.locator("textarea.body").getAttribute("aria-controls"), null);
    for (let i = 0; i < 3; i++) await page.keyboard.press("Backspace");
    await frame.waitForSelector("text=Saved");
    await page.close();
  });

  const { page, frame } = await t.open(APP, { params: { noteId: id }, settings: on, w: 1100, h: 640 });
  await frame.waitForSelector("textarea.body");
  await check("a slash opens the menu at the caret; a word filters it; Enter adds a to-do; one Undo takes it back", async () => {
    await end(frame);
    await page.keyboard.type("/");
    await frame.waitForSelector(".insert-menu [role=option]");
    const first = await rows(frame);
    assert.ok(first.length > 5 && first.length <= 11 && first.at(-1).startsWith("More"), first.join(", ")); // ten at most, then the way to the rest
    const [m, b] = [await frame.locator(".insert-menu").boundingBox(), await frame.locator("textarea.body").boundingBox()];
    assert.ok(m.x >= b.x && m.x + m.width <= b.x + b.width && m.y > b.y, "the menu is over the text");
    await snap(page, "wide-light-menu");
    await page.keyboard.type("to");
    await frame.waitForFunction(() => document.querySelectorAll(".insert-menu [role=option]").length < 5);
    await page.keyboard.press("Enter");
    assert.equal(await value(frame), `${start}- [ ] `);
    await page.keyboard.press("ControlOrMeta+z");
    assert.equal(await value(frame), `${start}/to`);
    await page.keyboard.press("ControlOrMeta+Shift+z");
    assert.equal(await value(frame), `${start}- [ ] `);
    await page.keyboard.type("Print the map for ");
  });
  await check("[[ offers other notes and completes the link", async () => {
    await page.keyboard.type("[[");
    await frame.waitForSelector(".insert-menu [role=option]");
    assert.equal((await rows(frame)).includes("Spring open studio"), false);
    await snap(page, "wide-light-titles");
    await page.keyboard.type("supp");
    await page.keyboard.press("Tab");
    assert.ok((await value(frame)).endsWith("- [ ] Print the map for [[Supplier contacts]]"));
  });
  await check("cells become a table: one Undo gives the plain cells, the next takes the paste away", async () => {
    await page.keyboard.press("Enter");
    const before = await value(frame);
    await paste(frame, "Item\tWho\tCost\r\nBread and coffee\tTheo\t140\r\nPrinted maps\tMaya\t60\r\n");
    const table = `${before}\n\n| Item | Who | Cost |\n| --- | --- | --- |\n| Bread and coffee | Theo | 140 |\n| Printed maps | Maya | 60 |`;
    assert.equal(await value(frame), table);
    await page.keyboard.press("ControlOrMeta+z");
    assert.equal(await value(frame), `${before}Item\tWho\tCost\nBread and coffee\tTheo\t140\nPrinted maps\tMaya\t60\n`);
    await page.keyboard.press("ControlOrMeta+z");
    assert.equal(await value(frame), before);
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await page.keyboard.press("ControlOrMeta+Shift+z");
    assert.equal(await value(frame), table);
  });
  await check("an address over chosen words links them; Undo gives the plain address", async () => {
    const before = await value(frame);
    await select(frame, "guest list");
    await paste(frame, "https://example.com/guests");
    assert.ok((await value(frame)).includes("the [guest list](https://example.com/guests), Theo"));
    await page.keyboard.press("ControlOrMeta+z");
    assert.equal(await value(frame), before.replace("guest list", "https://example.com/guests"));
    await page.keyboard.press("ControlOrMeta+Shift+z");
  });
  await check("the note's saved text is the text in the box", async () => {
    await frame.waitForSelector("text=Saved");
    await page.waitForTimeout(900);
    assert.equal(await saved(id), await value(frame));
  });
  await check("nothing in an address, a path or code; Escape leaves the slash", async () => {
    await end(frame);
    await page.keyboard.type("\n\nand/or https://example.com ");
    assert.equal(await frame.locator(".insert-menu").count(), 0);
    await page.keyboard.type("/");
    await frame.waitForSelector(".insert-menu");
    await page.keyboard.press("Escape");
    await frame.waitForSelector(".insert-menu", { state: "detached" });
    assert.ok((await value(frame)).endsWith(" /"));
    await page.keyboard.type("\n```\n/");
    await page.waitForTimeout(120);
    assert.equal(await frame.locator(".insert-menu").count(), 0);
    await page.keyboard.type("\n```\n");
  });
  await check("at the bottom of the pane the menu opens above the line, inside the window", async () => {
    await page.keyboard.type("\n\n\n\n\n\n\n\n/");
    await frame.waitForSelector(".insert-menu.up");
    const m = await frame.locator(".insert-menu").boundingBox(), f = await page.locator("#frame").boundingBox();
    assert.ok(m.y >= f.y && m.y + m.height <= f.y + f.height);
    await snap(page, "wide-light-above");
    // A press on a row does the same as Enter.
    await page.keyboard.type("divid");
    await frame.click('.insert-menu [data-add="divider"]');
    assert.ok((await value(frame)).endsWith("\n---\n"));
    assert.equal(await frame.evaluate(() => document.activeElement?.classList.contains("body")), true);
  });
  await page.close();

  await check("dark, and narrow", async () => {
    const dark = await t.open(APP, { params: { noteId: id }, settings: on, theme: "dark", w: 1100, h: 640 });
    await dark.frame.waitForSelector("textarea.body");
    await select(dark.frame, "## To arrange");
    await dark.page.keyboard.press("ArrowRight");
    await dark.page.keyboard.type("\n/");
    await dark.frame.waitForSelector(".insert-menu");
    await dark.page.keyboard.press("ArrowDown"); await dark.page.keyboard.press("ArrowDown");
    await snap(dark.page, "wide-dark-menu");
    await dark.page.keyboard.press("Escape"); await dark.page.keyboard.press("Backspace"); await dark.page.keyboard.press("Backspace");
    await dark.page.close();
    for (const theme of ["light", "dark"]) {
      const slim = await t.open(APP, { params: { noteId: id }, settings: on, theme, w: 420, h: 640 });
      await slim.frame.waitForSelector("textarea.body");
      await select(slim.frame, "library");
      await slim.page.keyboard.press("ArrowRight");
      await slim.page.keyboard.type(theme === "light" ? " /" : " [[");
      await slim.frame.waitForSelector(".insert-menu");
      const m = await slim.frame.locator(".insert-menu").boundingBox(), f = await slim.page.locator("#frame").boundingBox();
      assert.ok(m.x >= f.x && m.x + m.width <= f.x + f.width);
      await snap(slim.page, `narrow-${theme}`);
      await slim.page.close();
    }
  });
} finally {
  await t.close();
}
done(t.errors);
