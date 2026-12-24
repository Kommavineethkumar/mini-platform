// "Format the words you choose" (labs, Notes `labsFormat`) against the real built package and host: the bar beside chosen words,
// its buttons and keys, the link field, "Turn into", the browser's own Undo for each step, and the saved text.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.notes", on = { labsFormat: true };
const t = await setup();
const act = async (action, input) => {
  const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) });
  const body = await r.json();
  assert.equal(body.status, "ok", JSON.stringify(body));
  return body.output;
};
const NOTE = `# Spring open studio

We open the studio to neighbours on the first weekend of March. Maya looks after the guest list, Theo the lights and the ladder.

## Before Friday

Order the printed maps
Ask Ines about parking for the van
Bring the folding chairs back from the hall

The floor plan is in the shared folder. Doors open at ten, and the last visitors leave by six.

| Item | Who | Cost |
| --- | --- | ---: |
| Bread and coffee | Theo | 140 |
| Printed maps | Maya | 60 |

مرحبا بكم في الاستوديو يوم السبت
`;
const text = (frame) => frame.locator("textarea.body");
const value = (frame) => text(frame).inputValue();
const chosen = (frame) => text(frame).evaluate((ta) => ta.value.slice(ta.selectionStart, ta.selectionEnd));
const bar = (frame) => frame.locator(".format-bar");
const press = (frame, name) => bar(frame).getByRole("button", { name, exact: true }).click();
const undo = (page) => page.keyboard.press("ControlOrMeta+z");
/** Where words are on screen, from a copy of the text set as the box sets it. */
const where = (frame, words) => text(frame).evaluate((ta, w) => {
  const i = ta.value.indexOf(w), cs = getComputedStyle(ta), m = document.createElement("div"), s = document.createElement("span");
  for (const p of ["paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "fontFamily", "fontSize", "fontWeight", "letterSpacing", "lineHeight", "fontKerning", "fontFeatureSettings"]) m.style[p] = cs[p];
  Object.assign(m.style, { position: "absolute", left: "-9999px", top: "0", whiteSpace: "pre-wrap", overflowWrap: "break-word", boxSizing: "border-box", width: `${ta.clientWidth}px` });
  s.textContent = w; m.append(ta.value.slice(0, i), s, ta.value.slice(i + w.length)); document.body.append(m);
  const o = m.getBoundingClientRect(), b = ta.getBoundingClientRect(), r = [...s.getClientRects()].map((x) => ({ left: x.left - o.left + b.left, right: x.right - o.left + b.left, top: x.top - o.top + b.top - ta.scrollTop, bottom: x.bottom - o.top + b.top - ta.scrollTop }));
  m.remove();
  return { first: r[0], last: r[r.length - 1], left: Math.min(...r.map((x) => x.left)), right: Math.max(...r.map((x) => x.right)) };
}, words);
/** Drag over `words` as a person does. `half`: called with the button still down. */
const drag = async (page, frame, words, half) => {
  const f = await page.locator("#frame").boundingBox(), w = await where(frame, words);
  await page.mouse.move(f.x + w.first.left + 1, f.y + (w.first.top + w.first.bottom) / 2);
  await page.mouse.down();
  await page.mouse.move(f.x + w.last.right - 6, f.y + (w.last.top + w.last.bottom) / 2, { steps: 6 });
  await page.mouse.move(f.x + w.last.right, f.y + (w.last.top + w.last.bottom) / 2, { steps: 3 });
  await half?.();
  await page.mouse.up();
  return w;
};
/** The bar stands clear of the words, and inside the text box. */
const clear = async (page, frame, words) => {
  await page.waitForTimeout(150);
  const f = await page.locator("#frame").boundingBox(), w = await where(frame, words), b = await bar(frame).boundingBox(), a = await text(frame).boundingBox();
  assert.ok(b.y + b.height <= f.y + w.first.top + 1 || b.y >= f.y + w.last.bottom - 1, `the bar is on the words: ${JSON.stringify({ b, w })}`);
  assert.ok(b.x >= a.x && b.x + b.width <= a.x + a.width + 1 && b.y >= a.y && b.y + b.height <= a.y + a.height, `the bar leaves the text: ${JSON.stringify({ b, a })}`);
};

try {
  await t.host.install?.(APP);
  for (const title of ["Floor plan", "Guest list", "Supplier contacts"]) await act("notes.create.v1", { text: `# ${title}\n\nNotes for the open studio.` });
  const { id } = await act("notes.create.v1", { text: NOTE });
  const saved = async () => (await act("notes.list.v1", {})).notes.find((n) => n.id === id)?.text;

  await check("off: no bar, and the keys write nothing", async () => {
    const { page, frame } = await t.open(APP, { params: { noteId: id }, w: 1100, h: 700 });
    await frame.waitForSelector("textarea.body");
    await drag(page, frame, "guest list");
    await page.keyboard.press("ControlOrMeta+b");
    await page.waitForTimeout(300);
    assert.equal(await bar(frame).count(), 0);
    assert.equal(await value(frame), NOTE);
    await page.close();
  });

  const { page, frame } = await t.open(APP, { params: { noteId: id }, settings: on, w: 1100, h: 700 });
  await frame.waitForSelector("textarea.body");
  await check("the bar comes when the drag is over, beside the words and not on them", async () => {
    await drag(page, frame, "guest list", async () => { await page.waitForTimeout(300); assert.equal(await bar(frame).count(), 0); });
    await bar(frame).waitFor();
    assert.equal(await chosen(frame), "guest list");
    await clear(page, frame, "guest list");
    await snap(page, "wide-light");
  });
  await check("bold goes on and off with the bar where it was; each is one Undo", async () => {
    const was = await bar(frame).boundingBox();
    await press(frame, "Bold");
    assert.ok((await value(frame)).includes("after the **guest list**, Theo"));
    assert.equal(await chosen(frame), "guest list");
    await page.waitForTimeout(120);
    const now = await bar(frame).boundingBox();
    assert.deepEqual([now.x, now.y], [was.x, was.y]);
    await press(frame, "Italic");
    assert.ok((await value(frame)).includes("**_guest list_**"));
    await page.mouse.move(5, 5); await page.waitForTimeout(100); await snap(page, "wide-light-on");
    await undo(page);
    assert.ok((await value(frame)).includes("after the **guest list**, Theo"));
    await undo(page);
    assert.equal(await value(frame), NOTE);
    await page.keyboard.press("ControlOrMeta+Shift+z");
    assert.ok((await value(frame)).includes("**guest list**"));
    await undo(page);
  });
  await check("the keys: a word at the caret, a pair to type in, and out of it with the same key", async () => {
    await text(frame).evaluate((ta) => { const i = ta.value.indexOf("lights") + 2; ta.focus(); ta.setSelectionRange(i, i); });
    await page.keyboard.press("ControlOrMeta+b");
    assert.ok((await value(frame)).includes("Theo the **lights** and"));
    await page.keyboard.press("ControlOrMeta+b");
    assert.equal(await value(frame), NOTE);
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("Bring ");
    await page.keyboard.press("ControlOrMeta+b"); await page.keyboard.type("warm coats"); await page.keyboard.press("ControlOrMeta+b");
    await page.keyboard.type(", it is ");
    await page.keyboard.press("ControlOrMeta+i"); await page.keyboard.type("cold"); await page.keyboard.press("ControlOrMeta+i");
    await page.keyboard.type(".");
    assert.ok((await value(frame)).endsWith("Bring **warm coats**, it is *cold*."), (await value(frame)).slice(-60));
    assert.equal(await bar(frame).count(), 0);
  });
  await check("words chosen with the keys: the bar once they rest, Escape puts it away, Alt+F10 goes into it", async () => {
    await text(frame).evaluate((ta) => { const i = ta.value.indexOf("floor plan"); ta.focus(); ta.setSelectionRange(i, i); ta.scrollTop = 0; });
    for (let i = 0; i < 10; i++) await page.keyboard.press("Shift+ArrowRight");
    await bar(frame).waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await bar(frame).count(), 0);
    assert.equal(await chosen(frame), "floor plan");
    await page.keyboard.press("Shift+ArrowLeft"); await page.keyboard.press("Shift+ArrowRight");
    await bar(frame).waitFor();
    await page.keyboard.press("Alt+F10");
    assert.equal(await frame.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Bold");
    await page.keyboard.press("ArrowRight"); await page.waitForTimeout(80); await snap(page, "wide-light-keyboard");
    await page.keyboard.press("Escape");
    assert.equal(await frame.evaluate(() => document.activeElement?.className), "body");
    assert.equal(await chosen(frame), "floor plan");
  });
  await check("a link to a note by its title, then to a page, then off", async () => {
    await page.keyboard.press("ControlOrMeta+u");
    await frame.waitForSelector(".format-link input");
    await page.keyboard.type("list");
    await page.waitForTimeout(150); await snap(page, "wide-light-link");
    await clear(page, frame, "floor plan");
    await page.keyboard.press("Enter");
    assert.ok((await value(frame)).includes("The [[Guest list|floor plan]] is in"));
    assert.equal(await chosen(frame), "floor plan");
    await page.keyboard.press("ControlOrMeta+u");
    await page.keyboard.type("example.com/plan (new)"); await page.keyboard.press("Enter");
    await frame.waitForSelector(".format-wrong"); await page.waitForTimeout(100); await snap(page, "wide-light-link-wrong");
    await page.keyboard.press("ControlOrMeta+a"); await page.keyboard.type("example.com/plan"); await page.keyboard.press("Enter");
    assert.ok((await value(frame)).includes("The [floor plan](https://example.com/plan) is in"));
    await press(frame, "Link"); await press(frame, "Remove");
    assert.ok((await value(frame)).includes("The floor plan is in"));
    assert.equal(await chosen(frame), "floor plan");
  });
  await check("three lines become to-dos from the menu, which stands clear of them", async () => {
    const words = "Order the printed maps\nAsk Ines about parking for the van\nBring the folding chairs back";
    await drag(page, frame, words); await bar(frame).waitFor(); await clear(page, frame, words);
    await press(frame, "Turn into"); await frame.waitForSelector("[role=menu]"); await page.waitForTimeout(150);
    await snap(page, "wide-light-menu");
    await frame.getByRole("menuitem", { name: "To-do list" }).click();
    assert.ok((await value(frame)).includes("\n- [ ] Order the printed maps\n- [ ] Ask Ines about parking for the van\n- [ ] Bring the folding chairs back from the hall\n"));
    await press(frame, "Bold");
    assert.ok((await value(frame)).includes("\n- [ ] **Order the printed maps**\n- [ ] **Ask Ines about parking for the van**\n- [ ] **Bring the folding chairs back** from the hall\n"));
    await page.mouse.move(5, 5); await page.waitForTimeout(120); await snap(page, "wide-light-todos");
    await undo(page);
  });
  await check("words written right to left, and in a cell of a table", async () => {
    await text(frame).evaluate((ta) => { ta.scrollTop = ta.scrollHeight; });
    await drag(page, frame, "Printed maps |"); await bar(frame).waitFor();
    await text(frame).evaluate((ta) => { const i = ta.value.indexOf("يوم السبت"); ta.focus(); ta.setSelectionRange(i, i); });
    for (let i = 0; i < 9; i++) await page.keyboard.press("Shift+ArrowLeft");
    if (await chosen(frame) !== "يوم السبت") { await text(frame).evaluate((ta) => { const i = ta.value.indexOf("يوم السبت"); ta.setSelectionRange(i, i); }); for (let i = 0; i < 9; i++) await page.keyboard.press("Shift+ArrowRight"); }
    await bar(frame).waitFor(); await page.waitForTimeout(150); await snap(page, "wide-light-rtl");
    await page.keyboard.press("ControlOrMeta+b");
    assert.ok((await value(frame)).includes("في الاستوديو **يوم السبت**"));
  });
  await check("nothing in Preview; what was typed is what is saved, and Preview shows it", async () => {
    const now = await value(frame);
    await frame.waitForSelector(".foot:has-text('Saved')");
    await page.keyboard.press("ControlOrMeta+e");
    await frame.waitForSelector(".preview.solo");
    assert.equal(await bar(frame).count(), 0);
    assert.ok((await frame.locator(".preview").textContent()).includes("warm coats"));
    assert.equal((await frame.locator(".preview").textContent()).includes("**"), false);
    assert.equal(await saved(), now);
    await snap(page, "wide-light-preview");
  });
  await page.close();

  await check("dark and narrow: the bar, the menu and the link field stay inside and off the words", async () => {
    const dark = await t.open(APP, { params: { noteId: id }, settings: on, theme: "dark", w: 1100, h: 700 });
    await dark.frame.waitForSelector("textarea.body");
    await drag(dark.page, dark.frame, "neighbours on the first weekend"); await bar(dark.frame).waitFor(); await clear(dark.page, dark.frame, "neighbours on the first weekend"); await press(dark.frame, "Bold"); await dark.page.mouse.move(5, 5); await dark.page.waitForTimeout(150); await snap(dark.page, "wide-dark");
    await dark.page.keyboard.press("ControlOrMeta+u"); await dark.page.keyboard.type("l"); await dark.page.waitForTimeout(150); await snap(dark.page, "wide-dark-link");
    await dark.page.keyboard.press("Escape"); await undo(dark.page); await dark.page.close();
    for (const theme of ["light", "dark"]) {
      const n = await t.open(APP, { params: { noteId: id }, settings: on, theme, w: 380, h: 640 });
      await n.frame.waitForSelector("textarea.body");
      const words = "Maya looks after the guest list, Theo the lights";
      await drag(n.page, n.frame, words); await bar(n.frame).waitFor(); await clear(n.page, n.frame, words); await n.page.mouse.move(5, 5); await snap(n.page, `narrow-${theme}`);
      await press(n.frame, "Turn into"); await n.frame.waitForSelector("[role=menu]"); await n.page.waitForTimeout(150); await snap(n.page, `narrow-${theme}-menu`);
      await n.page.keyboard.press("Escape");
      await press(n.frame, "Link"); await n.page.keyboard.type("plan"); await clear(n.page, n.frame, words); await snap(n.page, `narrow-${theme}-link`);
      await n.page.close();
    }
  });
  await check("beside the table's own buttons, with neither on the other, and Tab through cells brings no bar", async () => {
    const m = await t.open(APP, { params: { noteId: id }, settings: { ...on, labsNoteTables: true, labsQuickInsert: true }, w: 1100, h: 700 });
    await m.frame.waitForSelector("textarea.body");
    for (const words of ["Item", "Bread and coffee"]) {
      await drag(m.page, m.frame, words); await bar(m.frame).waitFor(); await clear(m.page, m.frame, words);
      const a = await bar(m.frame).boundingBox(), b = await m.frame.locator(".table-bar").boundingBox();
      assert.ok(a.y >= b.y + b.height || a.y + a.height <= b.y || a.x >= b.x + b.width || a.x + a.width <= b.x, `the bars meet: ${JSON.stringify({ a, b })}`);
      if (words === "Item") await snap(m.page, "wide-light-table");
    }
    await m.page.keyboard.press("Tab"); await m.page.waitForTimeout(400);
    assert.equal(await chosen(m.frame), "Theo");
    assert.equal(await bar(m.frame).count(), 0);
    await m.page.close();
  });
  await check("everything chosen in a long note: the bar stays in sight, and the note does not jump", async () => {
    const long = await act("notes.create.v1", { text: `# Stock\n\n${Array.from({ length: 600 }, (_x, i) => `Shelf ${i + 1}: paper, size ${i % 5}`).join("\n")}\n` });
    const l = await t.open(APP, { params: { noteId: long.id }, settings: on, w: 900, h: 560 });
    await l.frame.waitForSelector("textarea.body");
    await text(l.frame).click(); await l.page.keyboard.press("ControlOrMeta+a"); await bar(l.frame).waitFor(); await l.page.waitForTimeout(200);
    const b = await bar(l.frame).boundingBox(), a = await text(l.frame).boundingBox();
    assert.ok(b.y >= a.y && b.y + b.height <= a.y + a.height, "the bar stays in sight");
    const top = await text(l.frame).evaluate((ta) => ta.scrollTop), t0 = Date.now();
    await press(l.frame, "Bold");
    assert.ok((await value(l.frame)).includes("**Shelf 600: paper, size 4**"));
    assert.ok(Date.now() - t0 < 4000, `took ${Date.now() - t0} ms`);
    assert.equal(await text(l.frame).evaluate((ta) => ta.scrollTop), top);
    await l.page.waitForTimeout(150); await snap(l.page, "long-note"); await l.page.close();
    const huge = await act("notes.create.v1", { text: `# Stock\n\n${"Paper, size 4\n".repeat(5000)}` });
    const m = await t.open(APP, { params: { noteId: huge.id }, settings: on, w: 900, h: 560 });
    await m.frame.waitForSelector("textarea.body");
    await text(m.frame).click(); await m.page.keyboard.press("ControlOrMeta+a"); await bar(m.frame).waitFor();
    assert.equal(await bar(m.frame).textContent(), "Choose up to 1,000 lines to format them.");
    await m.page.close();
  });
} finally { await t.close(); }
done(t.errors);
