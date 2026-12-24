// "Find and replace in a note" (labs, Notes `labsFindInNote`) against the real built package and host: the marks lie exactly on
// their words, the keys, replacing with one Undo, Preview, and a 50,000 character note that is typed in as before.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.notes", on = { labsFindInNote: true };
const t = await setup();
const act = async (action, input) => {
  const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) });
  const body = await r.json();
  assert.equal(body.status, "ok", JSON.stringify(body));
  return body.output;
};
const saved = async (id) => (await act("notes.get.v1", { id })).note.text;
/** Waits for the note as saved to read `want`: "Saved" on the screen may still be the save before. */
const savedAs = async (id, want) => { for (let i = 0; i < 50 && (await saved(id)).trim() !== want.trim(); i++) await new Promise((r) => setTimeout(r, 100)); assert.equal((await saved(id)).trim(), want.trim()); };
const count = (frame, want) => frame.waitForFunction((w) => document.querySelector(".find-count")?.textContent === w, want);
const value = (frame) => frame.locator("textarea.body").inputValue();
const marks = (frame) => frame.evaluate(() => ({ all: CSS.highlights.get("note-find")?.size ?? 0, here: [...(CSS.highlights.get("note-find-here") ?? [])].map(String)[0] ?? null }));

const plan = `# Spring open studio

We open the studio to neighbours on the first weekend of March. Maya looks after the guest list, Theo looks after the lights, and the studio stays open until nine.

## Before the weekend

- [x] Print the map of the studio
- [ ] Ask the bakery next to the studio about bread and coffee
- [ ] Borrow twelve chairs from the library

## On the day

The rooms open one after another so nobody has to queue on the stairs. Each room has one person who knows the work and can answer questions about it, and the **studio** kitchen is for the team only.

## Afterwards

- [ ] Return the chairs
- [ ] Thank everyone who helped, and leave the studio as we found it
`;
const line = "The Studio plan for the week, with the names of the people who bring the chairs, the lamps and the bread, and what each of them needs. ";
const long = `# Long note\n\n${Array.from({ length: 380 }, (_, i) => `${i + 1}. ${line}`).join("\n")}\n`;

try {
  await t.host.install?.(APP);
  for (const text of ["# Studio budget\n\nWhat the new studio costs, month by month.", "# Launch checklist\n\n- [ ] Book the photographer\n- [x] Draft the invitation"]) await act("notes.create.v1", { text });
  const { id } = await act("notes.create.v1", { text: plan });
  const { id: longId } = await act("notes.create.v1", { text: long });

  await check("off: Ctrl+F does nothing here and More has no row", async () => {
    const { page, frame } = await t.open(APP, { params: { noteId: id }, w: 1100, h: 680 });
    await frame.click("textarea.body");
    await page.keyboard.press("Control+f");
    await frame.click('.editor-actions button[aria-label="More"]');
    await frame.waitForSelector('[role=menuitem]:has-text("Copy with formatting")');
    assert.equal(await frame.locator('.find-bar, .find-layer, [role=menuitem]:has-text("Find in this note")').count(), 0);
    await page.close();
  });

  const { page, frame } = await t.open(APP, { params: { noteId: id }, settings: on, w: 1100, h: 680 });
  await check("Ctrl+F marks every match, and the copy lies exactly on the box's own lines", async () => {
    await frame.click("textarea.body");
    await page.keyboard.press("Control+Home");
    await page.keyboard.press("Control+f");
    await page.keyboard.type("studio");
    await count(frame, "1 of 7");
    assert.deepEqual(await marks(frame), { all: 6, here: "studio" });
    await page.keyboard.press("Enter"); await page.keyboard.press("Enter");
    await count(frame, "3 of 7");
    const off = await frame.evaluate(() => { const ta = document.querySelector("textarea.body"), s = document.querySelector(".find-sheet"); return [s.offsetHeight - ta.scrollHeight, s.clientWidth - ta.clientWidth]; });
    assert.ok(Math.abs(off[0]) <= 26 && off[1] === 0, `copy differs by ${off}`); // a last empty line has no height in the copy
    await snap(page, "wide-light");
    await page.keyboard.press("Shift+Enter"); await count(frame, "2 of 7");
    await page.keyboard.press("Control+g"); await count(frame, "3 of 7");
    await page.keyboard.press("Control+Shift+g"); await count(frame, "2 of 7");
  });
  await check("the marks move with their words while the note is typed in", async () => {
    await frame.click("textarea.body", { position: { x: 400, y: 60 } });
    await page.keyboard.press("Control+Home");
    await page.keyboard.type("The studio: ");
    await count(frame, "3 of 8");
    assert.equal((await marks(frame)).here, "studio");
    for (let i = 0; i < 12; i++) await page.keyboard.press("Backspace");
    await count(frame, "2 of 7");
    await page.keyboard.press("Control+g"); await count(frame, "1 of 7");
    assert.equal(await frame.evaluate(() => document.activeElement.className), "body");
  });
  await check("Match case, then Replace and Replace all, each with one Undo, and it is saved", async () => {
    await page.keyboard.press("Control+f");
    await frame.click('button[aria-label="Match case"]');
    await count(frame, "1 of 7");
    await frame.click('.find-bar button:has-text("Replace")');
    await frame.fill('input[aria-label="Replace with"]', "workshop");
    await snap(page, "wide-light-replace");
    await page.keyboard.press("Enter");
    await count(frame, "1 of 6");
    assert.equal(await value(frame), plan.replace("studio", "workshop"));
    assert.equal(await frame.evaluate(() => document.activeElement.getAttribute("aria-label")), "Replace with");
    await frame.click('.find-bar button:has-text("Replace all")');
    await frame.waitForSelector("text=Replaced 6");
    const all = plan.replaceAll("studio", "workshop");
    assert.equal(await value(frame), all);
    await savedAs(id, all);
    await page.waitForTimeout(400);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+z");
    assert.equal(await value(frame), plan.replace("studio", "workshop"));
    await page.keyboard.press("Control+z");
    assert.equal(await value(frame), plan);
    await page.keyboard.press("Control+Shift+z"); await page.keyboard.press("Control+Shift+z");
    assert.equal(await value(frame), all);
    await page.keyboard.press("Control+z"); await page.keyboard.press("Control+z");
    await savedAs(id, plan);
  });
  await check("replacing with nothing takes the words out, with one Undo", async () => {
    await page.keyboard.press("Control+f");
    await frame.fill('input[aria-label="Find in this note"]', "studio ");
    await frame.fill('input[aria-label="Replace with"]', "");
    await frame.click('.find-bar button:has-text("Replace all")');
    await frame.waitForSelector(".find-count:has-text('Replaced')");
    assert.equal(await value(frame), plan.replaceAll("studio ", ""));
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+z");
    assert.equal(await value(frame), plan);
  });
  await check("Escape leaves the caret at the match", async () => {
    await page.keyboard.press("Control+f");
    await frame.fill('input[aria-label="Find in this note"]', "library");
    await count(frame, "1 of 1");
    await page.keyboard.press("Escape");
    assert.equal(await frame.locator(".find-bar, .find-layer").count(), 0);
    assert.deepEqual(await frame.locator("textarea.body").evaluate((ta) => [document.activeElement === ta, ta.value.slice(0, ta.selectionStart).endsWith("library"), ta.selectionStart === ta.selectionEnd]), [true, true, true]);
  });
  await check("Preview marks the page, bold words too, and hides Replace; Split marks the text", async () => {
    await frame.click('[aria-label="Editor mode"] >> text=Preview');
    await page.keyboard.press("Control+f");
    await frame.fill('input[aria-label="Find in this note"]', "studio");
    await count(frame, "1 of 7");
    assert.equal(await frame.locator('.find-bar button:has-text("Replace")').count(), 0);
    for (let i = 0; i < 6; i++) await page.keyboard.press("Enter");
    assert.equal((await marks(frame)).here, "studio");
    await snap(page, "wide-light-preview");
    await frame.click('[aria-label="Editor mode"] >> text=Split');
    await count(frame, "7 of 7");
    assert.deepEqual(await marks(frame), { all: 6, here: "studio" });
    await snap(page, "wide-light-split");
    await page.close();
  });

  await check("a 50,000 character note: typing with the bar open, stepping and Replace all are quick", async () => {
    const big = await t.open(APP, { params: { noteId: longId }, settings: on, w: 1100, h: 680 });
    const typing = () => big.frame.locator("textarea.body").evaluate(async (ta) => {
      ta.focus({ preventScroll: true }); ta.setSelectionRange(1200, 1200);
      const took = [];
      for (let i = 0; i < 40; i++) { const t0 = performance.now(); document.execCommand("insertText", false, "a"); document.body.offsetHeight; took.push(performance.now() - t0); await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))); }
      for (let i = 0; i < 40; i++) document.execCommand("delete");
      took.sort((a, b) => a - b);
      return { mid: took[20], worst: took[39] };
    });
    await big.frame.waitForSelector("textarea.body");
    assert.ok((await value(big.frame)).length > 50_000);
    const before = await typing();
    await big.frame.click('.editor-actions button[aria-label="More"]');
    await big.frame.click('[role=menuitem]:has-text("Find in this note")');
    await big.frame.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Find in this note");
    await big.page.keyboard.type("e");
    await big.frame.waitForFunction(() => / of [\d,]+$/.test(document.querySelector(".find-count")?.textContent ?? ""));
    const after = await typing();
    console.log(`    key: ${before.mid.toFixed(1)} ms before (worst ${before.worst.toFixed(1)}), ${after.mid.toFixed(1)} ms with the bar open (worst ${after.worst.toFixed(1)})`);
    assert.ok(after.mid < before.mid + 12, "typing is slower");
    await big.page.keyboard.press("Control+f");
    await big.page.keyboard.type("200. The Studio");
    await count(big.frame, "1 of 1");
    await big.page.waitForTimeout(200);
    const where = await big.frame.evaluate(() => { const r = [...CSS.highlights.get("note-find-here")][0].getBoundingClientRect(), b = document.querySelector("textarea.body").getBoundingClientRect(); return [r.top - b.top, b.bottom - r.bottom]; });
    assert.ok(where[0] > 0 && where[1] > 0, `not in view ${where}`);
    await snap(big.page, "long-light");
    await big.frame.fill('input[aria-label="Find in this note"]', "the");
    await big.frame.click('.find-bar button:has-text("Replace")');
    await big.frame.fill('input[aria-label="Replace with"]', "our");
    const text = await value(big.frame), n = text.match(/the/gi).length, t0 = Date.now();
    await big.frame.click('.find-bar button:has-text("Replace all")');
    await big.frame.waitForSelector(`.find-count:has-text("Replaced ${n.toLocaleString("en-US")}")`);
    console.log(`    Replace all: ${n} in ${Date.now() - t0} ms`);
    assert.equal(await value(big.frame), text.replace(/the/gi, "our"));
    await big.page.keyboard.press("Escape"); await big.page.keyboard.press("Control+z");
    assert.equal(await value(big.frame), text);
    await big.page.close();
  });

  await check("dark, and narrow in both", async () => {
    for (const [theme, w] of [["dark", 1100], ["light", 420], ["dark", 420]]) {
      const v = await t.open(APP, { params: { noteId: id }, settings: on, theme, w, h: 680 });
      await v.frame.click("textarea.body");
      await v.page.keyboard.press("Control+Home"); await v.page.keyboard.press("Control+f");
      await v.page.keyboard.type("studio");
      await v.page.keyboard.press("Enter"); await v.page.keyboard.press("Enter");
      await count(v.frame, "3 of 7");
      await v.frame.click('.find-bar button:has-text("Replace")');
      await v.frame.fill('input[aria-label="Replace with"]', "workshop");
      assert.ok(await v.frame.evaluate(() => document.querySelector(".find-bar").scrollWidth <= document.querySelector(".find-bar").clientWidth));
      await snap(v.page, `${w === 420 ? "narrow" : "wide"}-${theme}`);
      await v.page.close();
    }
  });
} finally {
  await t.close();
}
done(t.errors);
