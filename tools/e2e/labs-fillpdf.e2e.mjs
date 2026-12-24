// "Fill in a PDF" (labs, Reader `labsFillPdf`) against the real built package and host: a school's form is filled in on its pages
// with the keyboard and the mouse, comes back after the PDF was closed, and is saved as a copy that is opened again, by pdf-lib and by
// the Reader itself, with every answer where the screen showed it. Then a letter with no boxes: words, a tick and the date put on it.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { formPdf, plainPdf } from "../../apps/reader/test/fixtures/form-pdf.mjs";
import { check, done, setup, snap } from "./lib.mjs";

const { PDFDocument } = createRequire(new URL("../../apps/reader/package.json", import.meta.url))("pdf-lib");
const APP = "dev.mini.reader", settings = { labsFillPdf: true };
const t = await setup();
const FORM = "school/River trip form.pdf", LETTER = "home/Letter from the landlord.pdf";
const open = async (path, o = {}) => {
  const v = await t.open(APP, { slot: "full-page", w: 1100, h: 780, settings, params: { path }, ...o });
  // A narrow pane opens in the reading view.
  await v.frame.waitForSelector(o.w < 500 ? ".reflow" : ".page.drawn", { timeout: 30000 });
  return v;
};
const more = async (f, row) => { await f.getByRole("button", { name: "More", exact: true }).click(); await f.getByRole("menuitem", { name: row }).click(); };
const start = async (f, row = "Fill in…") => { await more(f, row); await f.locator(".fill-panel .fill-top").waitFor({ timeout: 30000 }); await f.waitForSelector(".fill-page"); await f.waitForTimeout(600); /* the pages are laid out again beside the panel */ };
const panel = (f) => f.getByRole("complementary", { name: "Fill in this PDF" });
const save = async (v, choose) => {
  await panel(v.frame).getByRole("button", { name: "Save a filled copy" }).click();
  const ask = v.frame.getByRole("dialog", { name: "Save a filled copy" });
  await ask.waitFor(); await v.page.waitForTimeout(500);
  if (choose) await choose(ask);
  const [file] = await Promise.all([v.page.waitForEvent("download"), ask.getByRole("button", { name: "Save a filled copy" }).click()]);
  await v.frame.getByRole("dialog", { name: "Your filled copy is ready" }).waitFor();
  return { name: file.suggestedFilename(), bytes: readFileSync(await file.path()) };
};
/** Where a line of words is drawn on the page as the Reader shows it, from its text layer. */
const lineOn = (f, text) => f.evaluate((want) => {
  const s = [...document.querySelectorAll(".textLayer span")].find((e) => e.textContent.includes(want));
  const p = s?.closest(".page")?.getBoundingClientRect(), r = s?.getBoundingClientRect();
  return p && r ? { x: r.left - p.left, y: (r.top + r.bottom) / 2 - p.top, w: p.width } : null;
}, text);
const boxAt = (f, sel) => f.evaluate((q) => {
  const e = document.querySelector(q), page = e.closest(".fill-page").getBoundingClientRect(), r = e.getBoundingClientRect();
  return { x: r.left - page.left, y: (r.top + r.bottom) / 2 - page.top, w: page.width };
}, sel);

try {
  const ws = t.host.workspace;
  mkdirSync(join(ws, "school"), { recursive: true });
  mkdirSync(join(ws, "home"), { recursive: true });
  writeFileSync(join(ws, FORM), await formPdf());
  writeFileSync(join(ws, LETTER), await plainPdf());

  await check("switch off: nothing in More, nothing on the page", async () => {
    const v = await open(FORM, { settings: {} });
    await v.frame.getByRole("button", { name: "More", exact: true }).click();
    assert.equal(await v.frame.getByRole("menuitem", { name: /Fill in/ }).count(), 0);
    assert.equal(await v.frame.locator(".fill-page").count(), 0);
    await v.page.close();
  });

  await check("a form is filled in on its page: Tab in the file's order, hints, a limit, a choice, and what is left", async () => {
    const v = await open(FORM), f = v.frame;
    await start(f);
    await panel(f).getByText("0 of 8 filled").waitFor();
    await snap(v.page, "fill-start");
    await panel(f).getByRole("button", { name: "Next empty" }).click();
    await f.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Date of birth");
    await panel(f).getByText("Date as dd/mm/yyyy").waitFor();
    await v.page.keyboard.type("14/05/2017");
    await v.page.keyboard.press("Tab");
    await v.page.keyboard.type("Zoë O’Brien");
    await v.page.keyboard.press("Tab");
    await v.page.keyboard.type("SW1A 1AA99");
    assert.equal(await f.getByLabel("Postcode").inputValue(), "SW1A 1AA");
    await snap(v.page, "fill-typing");
    await v.page.keyboard.press("Tab");
    await f.getByLabel("Lunch").selectOption("veg");
    await v.page.keyboard.press("Tab");
    await v.page.keyboard.press("Space");
    await v.page.keyboard.press("ArrowRight");
    assert.equal(await f.getByRole("radio", { name: "Can swim 50 m: No" }).isChecked(), true);
    await v.page.keyboard.press("Tab");
    await v.page.keyboard.type("Hay fever. She has her inhaler with her and knows when to use it. Please remind her to put sun cream on before the boats.");
    await v.page.keyboard.press("Tab");
    await v.page.keyboard.press("Space");
    await panel(f).getByText("6 of 8 filled · 1 box ticked").waitFor();
    await f.getByLabel("After-school clubs").selectOption(["Chess", "Robots"]);
    await snap(v.page, "fill-most");
    await panel(f).getByRole("button", { name: "Next empty" }).click();
    await f.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Phone");
    await v.page.keyboard.type("020 7946 0000");
    await panel(f).getByText("8 of 8 filled").waitFor();
    await snap(v.page, "fill-turned-page");
    await v.page.close();
  });

  await check("it comes back when the PDF is opened again, and the copy holds it as boxes that can still be changed", async () => {
    const v = await open(FORM), f = v.frame;
    await f.getByText("You started filling this in.").waitFor();
    await snap(v.page, "fill-offer");
    await f.getByRole("button", { name: "Go on", exact: true }).click();
    await panel(f).getByText("8 of 8 filled").waitFor({ timeout: 30000 });
    assert.equal(await f.getByLabel("Child's name").inputValue(), "Zoë O’Brien");
    const { name, bytes } = await save(v, async (ask) => { await ask.getByText("The place to sign is left empty for you.").waitFor(); await snap(v.page, "fill-save"); });
    assert.equal(name, "River trip form filled in.pdf");
    const doc = await PDFDocument.load(bytes), form = doc.getForm();
    assert.equal(form.getTextField("trip.f1_01").getText(), "Zoë O’Brien");
    assert.deepEqual(form.getOptionList("trip.clubs").getSelected(), ["Chess", "Robots"]);
    assert.equal(form.getCheckBox("trip.photos").isChecked(), true);
    await snap(v.page, "fill-saved");
    await f.getByRole("button", { name: "Open the copy" }).click();
    await f.waitForFunction(() => document.querySelector("h1")?.textContent && document.querySelector(".page.drawn") && !document.querySelector(".fill-panel"));
    await v.page.waitForTimeout(800);
    await snap(v.page, "fill-copy-in-reader");
    await v.page.close();
  });

  await check("so nobody changes it: the answers are drawn into the page where the screen had them", async () => {
    const v = await open(FORM), f = v.frame;
    await start(f, "Go on filling in…");
    const name = await f.evaluate(() => { const i = document.querySelector('[aria-label="Child\'s name"]'), p = i.closest(".fill-page").getBoundingClientRect(), r = i.getBoundingClientRect(); return { x: r.left - p.left + parseFloat(getComputedStyle(i).paddingLeft), y: (r.top + r.bottom) / 2 - p.top }; });
    const { bytes } = await save(v, (ask) => ask.locator(".mini-radio", { hasText: "So nobody changes it" }).click());
    assert.deepEqual((await PDFDocument.load(bytes)).getForm().getFields().map((x) => x.getName()), ["trip.sign"]);
    writeFileSync(join(ws, "school/flat.pdf"), bytes);
    await v.page.close();
    const w = await open("school/flat.pdf");
    await more(w.frame, "Fill in…"); // the panel takes the same room, so both pages are drawn at one size
    await w.frame.locator(".fill-panel .fill-top").waitFor();
    await w.page.waitForTimeout(900);
    const at = await lineOn(w.frame, "Zoë");
    assert.ok(at && Math.abs(at.x - name.x) < 1.5 && Math.abs(at.y - name.y) < 2.5, `on screen ${JSON.stringify(name)}, in the copy ${JSON.stringify(at)}`);
    await snap(w.page, "fill-flat");
    await w.page.close();
  });

  await check("a letter with no boxes: words, a tick and the date by mouse and by keyboard, moved, sized, removed and undone", async () => {
    const v = await open(LETTER), f = v.frame;
    await start(f);
    await panel(f).getByText("This PDF has no boxes to type in.").waitFor();
    const page1 = f.locator('.fill-page[data-fill-page="1"]'), box = await page1.boundingBox(), stage = await f.locator(".stage").boundingBox();
    const press = (x, y) => v.page.mouse.click(box.x + x, box.y + y);
    const low = Math.min(560, stage.y + stage.height - box.y - 60);
    await panel(f).getByRole("button", { name: "Words" }).click();
    await press(120, low);
    await v.page.keyboard.type("Anna Berg");
    await v.page.keyboard.press("Escape");
    await snap(v.page, "fill-words");
    // The keyboard moves it by a point, or ten with Shift, and makes it larger.
    const was = await boxAt(f, ".fill-words");
    for (let i = 0; i < 3; i++) await v.page.keyboard.press("Shift+ArrowRight");
    await v.page.keyboard.press("+");
    const now = await boxAt(f, ".fill-words");
    assert.ok(now.x - was.x > 25, `moved ${now.x - was.x}`);
    // Dragged by the mouse.
    const words = await f.locator(".fill-put").first().boundingBox();
    await v.page.mouse.move(words.x + 10, words.y + 8); await v.page.mouse.down(); await v.page.mouse.move(words.x + 40, words.y - 30, { steps: 5 }); await v.page.mouse.up();
    const dragged = await f.locator(".fill-put").first().boundingBox();
    assert.ok(Math.abs(dragged.x - words.x - 30) < 2 && Math.abs(dragged.y - words.y + 38) < 2, JSON.stringify([words, dragged]));
    await panel(f).getByRole("button", { name: "Tick" }).click();
    await press(90, 150);
    await press(90, 185);
    await v.page.keyboard.press("Escape");
    await v.page.keyboard.press("Delete");
    await panel(f).getByText("Tick removed").waitFor();
    await panel(f).getByRole("button", { name: "Undo" }).click();
    assert.equal(await f.locator('.fill-put[data-kind="tick"]').count(), 2);
    // By the keyboard alone the date lands in the middle of what is on screen.
    await panel(f).getByRole("button", { name: "Today's date" }).focus();
    await v.page.keyboard.press("Enter");
    assert.equal(await f.locator(".fill-put").count(), 4);
    await snap(v.page, "fill-letter");
    const shown = await f.evaluate(() => { const e = [...document.querySelectorAll(".fill-words")].find((x) => x.textContent === "Anna Berg"), p = e.closest(".fill-page").getBoundingClientRect(), r = e.getBoundingClientRect(); return { x: r.left - p.left, y: (r.top + r.bottom) / 2 - p.top }; });
    const { bytes } = await save(v);
    writeFileSync(join(ws, "home/copy.pdf"), bytes);
    await v.page.close();
    const w = await open("home/copy.pdf");
    await more(w.frame, "Fill in…");
    await w.frame.locator(".fill-panel .fill-top").waitFor();
    await w.page.waitForTimeout(900);
    const at = await lineOn(w.frame, "Anna Berg");
    assert.ok(at && Math.abs(at.x - shown.x) < 1.5 && Math.abs(at.y - shown.y) < 2.5, `on screen ${JSON.stringify(shown)}, in the copy ${JSON.stringify(at)}`);
    await w.page.close();
  });

  await check("words of another writing are drawn as seen and stay text in a box", async () => {
    const v = await open(FORM), f = v.frame;
    await start(f, "Go on filling in…");
    await f.getByLabel("Child's name").fill("東京 花子");
    const { bytes } = await save(v, async (ask) => { await ask.getByText("Letters the PDF has no font for are drawn just as you see them.").waitFor(); });
    assert.equal((await PDFDocument.load(bytes)).getForm().getTextField("trip.f1_01").getText(), "東京 花子");
    writeFileSync(join(ws, "school/other.pdf"), bytes);
    await v.page.close();
    const w = await open("school/other.pdf");
    await w.page.waitForTimeout(600);
    await snap(w.page, "fill-other-writing");
    await w.page.close();
  });

  await check("dark and narrow: the panel folds to a bar, the list opens over the page", async () => {
    const v = await open(FORM, { w: 380, h: 720, theme: "dark" }), f = v.frame;
    await f.getByRole("button", { name: "Go on", exact: true }).click();
    await f.locator(".fill-panel .fill-top").waitFor({ timeout: 30000 });
    await f.waitForSelector(".fill-page");
    await snap(v.page, "fill-narrow-dark");
    await panel(f).getByRole("button", { name: "List" }).click();
    await snap(v.page, "fill-narrow-list");
    await panel(f).getByRole("button", { name: /Postcode/ }).click();
    await f.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Postcode");
    await snap(v.page, "fill-narrow-box");
    await v.page.close();
    const d = await open(FORM, { theme: "dark" });
    await start(d.frame, "Go on filling in…");
    await snap(d.page, "fill-dark");
    await d.page.close();
  });

  await check("search marks, a turned page, zoom and the hand tool leave the boxes where they belong and open for typing", async () => {
    const v = await open(FORM, { settings: { labsFillPdf: true, labsStudy: true } }), f = v.frame;
    await start(f, "Go on filling in…");
    await f.locator(".stage").focus();
    await v.page.keyboard.press("/");
    await f.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Find in PDF");
    await v.page.keyboard.type("child");
    await f.locator(".mark").first().waitFor();
    await snap(v.page, "fill-with-find");
    await v.page.keyboard.press("Escape");
    await f.locator(".stage").focus();
    await v.page.keyboard.press("Shift+H");
    await v.page.keyboard.press("Shift+R");
    await f.waitForTimeout(700);
    const at = await f.evaluate(() => { const r = document.querySelector('[aria-label="Date of birth"]').getBoundingClientRect(); return { w: r.width, h: r.height }; });
    assert.ok(at.h > at.w * 3, `the box is turned with its page: ${JSON.stringify(at)}`);
    await f.getByLabel("Date of birth").click();
    await v.page.keyboard.press("End");
    await v.page.keyboard.type("!");
    assert.equal(await f.getByLabel("Date of birth").inputValue(), "14/05/2017!");
    await snap(v.page, "fill-turned-by-hand");
    await v.page.keyboard.press("Backspace");
    await v.page.close();
  });

  await check("clearing forgets it all, with an Undo; stopping gives the page back", async () => {
    const v = await open(FORM), f = v.frame;
    await start(f, "Go on filling in…");
    await panel(f).getByRole("button", { name: "Clear it" }).click();
    await panel(f).getByText("0 of 8 filled").waitFor();
    await panel(f).getByRole("button", { name: "Undo" }).click();
    await panel(f).getByText("8 of 8 filled").waitFor();
    await panel(f).getByRole("button", { name: "Clear it" }).click();
    await panel(f).getByText("0 of 8 filled").waitFor();
    await panel(f).getByRole("button", { name: "Stop filling in" }).click();
    assert.equal(await f.locator(".fill-page").count(), 0);
    await v.page.close();
    const w = await open(FORM);
    await w.page.waitForTimeout(500);
    assert.equal(await w.frame.getByText("You started filling this in.").count(), 0);
    await w.page.close();
  });
} finally { await t.close(); }
done(t.errors);
