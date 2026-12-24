// "Outline of a long note" (labs, Notes `labsOutline`) against the real built package and host: the column and the button, the
// heading you are under as you scroll and write, going to one in Write, Split and Preview, and the keyboard.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.notes", on = { labsOutline: true };
const t = await setup();
const act = async (action, input) => {
  const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) });
  const body = await r.json();
  assert.equal(body.status, "ok", JSON.stringify(body));
  return body.output;
};
const titles = (frame) => frame.locator(".note-outline .outline-title").allTextContents();
const here = (frame) => frame.locator(".note-outline [aria-current=location] .outline-title").textContent();
const isHere = (frame, title) => frame.waitForFunction((t) => document.querySelector(".note-outline [aria-current=location] .outline-title")?.textContent === t, title);
/** Where the heading is in the box, by the box's own caret: how far its line is from the top of what shows. */
const caretLine = (frame) => frame.locator("textarea.body").evaluate((ta) => ta.value.slice(0, ta.selectionStart).split("\n").pop());

const para = "The rooms open one after another so nobody has to queue on the stairs, and each room has one person who knows the work and can answer questions about it. ";
const long = `# Spring open studio

We open the studio to neighbours on the first weekend of March. Maya looks after the guest list, Theo the lights.

## Before the weekend

${para.repeat(3)}

- [x] Print the map of the rooms
- [x] Ask the bakery about bread and coffee
- [ ] Borrow twelve chairs from the library

### Letters to neighbours

${para.repeat(2)}

- [x] Write the letter
- [ ] Deliver it to the two streets behind the studio

### Rooms and light

${para.repeat(3)}

\`\`\`
# the dimmer's own settings, not a heading
level = 40
\`\`\`

## On the day

${para.repeat(4)}

### Welcome table

${para.repeat(2)}

- [ ] Name badges
- [ ] Guest book

### Music in the courtyard

${para.repeat(3)}

## Afterwards

${para.repeat(2)}

- [ ] Return the chairs
- [ ] Thank everyone who helped

## Costs

Bread and coffee 140, printed maps 60.
`;

try {
  await t.host.install?.(APP);
  for (const text of ["# Studio budget\n\nWhat the new studio costs, month by month.", "# Launch checklist\n\n- [ ] Book the photographer\n- [x] Draft the invitation", "# Supplier contacts\n\nPrinting, framing and delivery."]) await act("notes.create.v1", { text });
  const { id } = await act("notes.create.v1", { text: long });

  await check("off: no column and no button", async () => {
    const { page, frame } = await t.open(APP, { params: { noteId: id }, w: 1100, h: 680 });
    await frame.waitForSelector("textarea.body");
    assert.equal(await frame.locator(".note-outline, button[aria-label=Outline]").count(), 0);
    await page.close();
  });

  const { page, frame } = await t.open(APP, { params: { noteId: id }, settings: on, w: 1100, h: 680 });
  await frame.waitForSelector(".note-outline");
  await check("lists the headings, not the line in the code block, with the to-dos done under each", async () => {
    assert.deepEqual(await titles(frame), ["Spring open studio", "Before the weekend", "Letters to neighbours", "Rooms and light", "On the day", "Welcome table", "Music in the courtyard", "Afterwards", "Costs"]);
    assert.deepEqual(await frame.locator(".note-outline .outline-count > [aria-hidden]").allTextContents(), ["3/9", "3/5", "1/2", "0/2", "0/2", "0/2"]);
    await snap(page, "wide-light-top");
  });
  await check("the mark follows the scroll", async () => {
    await frame.locator("textarea.body").evaluate((ta) => { ta.scrollTop = ta.scrollHeight / 2; });
    await frame.waitForFunction(() => { const t = document.querySelector(".note-outline [aria-current=location] .outline-title")?.textContent; return t && t !== "Spring open studio"; });
    const mid = await here(frame);
    assert.ok(["Rooms and light", "On the day", "Welcome table"].includes(mid), mid);
    await frame.locator("textarea.body").evaluate((ta) => { ta.scrollTop = 0; });
    await isHere(frame, "Spring open studio");
  });
  await check("Write: a press goes there, the caret waits on the heading's line, and the last short section stays marked", async () => {
    await frame.click('.outline-row:has-text("On the day")');
    assert.equal(await caretLine(frame), "## On the day");
    await isHere(frame, "On the day");
    await page.waitForTimeout(400);
    assert.equal(await here(frame), "On the day");
    await snap(page, "wide-light-write");
    await frame.click('.outline-row:has-text("Costs")');
    await page.waitForTimeout(400);
    assert.equal(await here(frame), "Costs");
    assert.equal(await caretLine(frame), "## Costs");
  });
  await check("keyboard: Tab reaches the marked row, the arrows walk, Enter goes", async () => {
    await frame.focus('.outline-row[tabindex="0"]');
    await page.keyboard.press("Home"); await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowDown");
    assert.equal(await frame.evaluate(() => document.activeElement?.querySelector(".outline-title")?.textContent), "Letters to neighbours");
    await page.keyboard.press("Enter");
    assert.equal(await caretLine(frame), "### Letters to neighbours");
    await isHere(frame, "Letters to neighbours");
  });
  await check("typing a heading and ticking a to-do show in the outline, and the mark follows the caret", async () => {
    await page.keyboard.press("ControlOrMeta+End");
    await isHere(frame, "Costs");
    await page.keyboard.type("\n## Next year\n- [x] Pick the date");
    await isHere(frame, "Next year");
    assert.equal((await titles(frame)).at(-1), "Next year");
    assert.equal(await frame.locator(".outline-count > [aria-hidden]").last().textContent(), "1/1");
    await frame.waitForSelector("text=Saved");
  });
  await check("a long note is typed in without waiting for the outline", async () => {
    const ms = await frame.locator("textarea.body").evaluate(async () => {
      let worst = 0;
      for (let i = 0; i < 40; i++) { const t0 = performance.now(); document.execCommand("insertText", false, "a"); worst = Math.max(worst, performance.now() - t0); await new Promise((r) => setTimeout(r, 8)); }
      return worst;
    });
    assert.ok(ms < 50, `worst key ${ms.toFixed(1)} ms`);
    for (let i = 0; i < 40; i++) await page.keyboard.press("Backspace");
  });
  await check("Preview and Split go to it too", async () => {
    await frame.click('[aria-label="Editor mode"] >> text=Preview');
    await frame.waitForSelector(".preview.solo");
    await frame.click('.outline-row:has-text("Welcome table")');
    await isHere(frame, "Welcome table");
    const gap = await frame.evaluate(() => { const p = document.querySelector(".preview"), h = [...p.querySelectorAll("h3")].find((x) => x.textContent === "Welcome table"); return h.getBoundingClientRect().top - p.getBoundingClientRect().top; });
    assert.ok(gap >= -2 && gap < 40, `gap ${gap}`);
    await snap(page, "wide-light-preview");
    await frame.locator(".preview").evaluate((p) => { p.scrollTop = 0; });
    await isHere(frame, "Spring open studio");
    await frame.click('[aria-label="Editor mode"] >> text=Split');
    await frame.waitForSelector(".panes.mode-split");
    // Two texts leave no room for a column in this pane: the button opens the same list.
    await frame.click("button[aria-label=Outline]");
    await frame.click('[role=menuitem]:has-text("Afterwards")');
    await frame.waitForFunction(() => document.activeElement?.classList.contains("body"));
    assert.equal(await caretLine(frame), "## Afterwards");
    const top = await frame.evaluate(() => { const p = document.querySelector(".preview"), h = [...p.querySelectorAll("h2")].find((x) => x.textContent === "Afterwards"); return [h.getBoundingClientRect().top - p.getBoundingClientRect().top, p.clientHeight]; });
    assert.ok(top[0] < top[1], "the preview shows it");
  });
  await page.close();

  await check("dark, very wide in Split, and narrow with the button", async () => {
    const dark = await t.open(APP, { params: { noteId: id }, settings: on, theme: "dark", w: 1100, h: 680 });
    await dark.frame.waitForSelector(".note-outline");
    await dark.frame.click('.outline-row:has-text("Welcome table")');
    await snap(dark.page, "wide-dark-write");
    await dark.page.close();
    const split = await t.open(APP, { params: { noteId: id, mode: "split" }, settings: on, w: 1500, h: 720 });
    await split.frame.waitForSelector(".note-outline");
    await split.frame.click('.outline-row:has-text("On the day")');
    await snap(split.page, "widest-light-split");
    await split.page.close();
    for (const theme of ["light", "dark"]) {
      const slim = await t.open(APP, { params: { noteId: id }, settings: on, theme, w: 420, h: 680 });
      await slim.frame.waitForSelector("button[aria-label=Outline]");
      assert.equal(await slim.frame.locator(".note-outline").count(), 0);
      await slim.frame.locator("textarea.body").evaluate((ta) => { ta.scrollTop = 700; });
      await slim.page.waitForTimeout(200);
      await slim.frame.click("button[aria-label=Outline]");
      await slim.frame.waitForSelector("[role=menu] [aria-current=true]");
      await snap(slim.page, `narrow-${theme}`);
      await slim.page.keyboard.press("ArrowDown"); await slim.page.keyboard.press("Enter");
      await slim.frame.waitForFunction(() => document.activeElement?.classList.contains("body"));
      assert.match(await caretLine(slim.frame), /^#{1,3} /);
      await slim.page.close();
    }
  });
} finally {
  await t.close();
}
done(t.errors);
