// "Move and split parts of a note" (labs, Notes `labsNoteParts`) against the real built package and host: arranging with the
// keys, the buttons and by dragging, one Undo in the text box, a part and every part as notes of their own, a newer version
// saved meanwhile, and folding in Preview.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.notes", on = { labsNoteParts: true, labsOutline: false, labsFindInNote: true };
const t = await setup();
const act = async (action, input) => {
  const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) });
  const body = await r.json();
  assert.equal(body.status, "ok", JSON.stringify(body));
  return body.output;
};
const NOTE = `# Spring open studio

We open the studio to neighbours on the first weekend of March. Maya looks after the guest list, Theo the lights.

## Before the weekend

Everything that has to be ready by Friday evening, with one person for each.

### Letters to neighbours

A short letter to the two streets behind the studio, with the map on the back.

- [x] Write the letter
- [ ] Print sixty copies
- [ ] Deliver them on Tuesday

### Rooms and light

The front room stays bright and the workshop dim, so the projector can be seen.

\`\`\`
# the dimmer's own settings, not a heading
level = 40
\`\`\`

- [ ] Borrow twelve chairs from the library

## Costs

| Item | Who | Cost |
| --- | --- | ---: |
| Bread and coffee | Theo | 140 |
| Printed maps | Maya | 60 |

Paid from the studio account, receipts to Ines.

## On the day

Doors open at ten. Two people stand at the welcome table and one walks the rooms.

### Welcome table

Name badges, the guest book and a bowl for questions.

### Music in the courtyard

Quiet until noon. If it rains we move under the arch.

## Thank-you notes

- [ ] Write to everyone who helped
- [ ] Return the chairs
`;
const value = (f) => f.locator("textarea.body").inputValue();
const rows = (f) => f.locator(".arr-row:not([data-exit]) .arr-title").allTextContents();
const picked = (f) => f.locator('.arr-row[aria-selected="true"] .arr-title').textContent();
const said = (f) => f.locator(".arr-say [role=status]").textContent();
const btn = (f, name, exact = true) => f.getByRole("button", { name, exact });
const arrange = async (f) => {
  await btn(f, "More").click();
  const all = f.getByRole("menuitem", { name: "Arrange the parts…" }), rest = f.getByRole("menuitem", { name: "More…", exact: true });
  // With words chosen the menu has a row for them, and this one may stand behind its fold.
  await all.or(rest).first().waitFor();
  if (!(await all.count())) await rest.click();
  await all.click();
  await f.locator(".arr-tree").waitFor();
  await f.waitForTimeout(350);
};
const modeTo = (f, name) => f.click(`[aria-label="Editor mode"] >> text=${name}`);
const make = async (text = NOTE) => (await act("notes.create.v1", { text })).id;
const stored = async (id) => (await act("notes.get.v1", { id })).note.text;
const open = async (id, more = {}) => { const o = await t.open(APP, { settings: on, w: 1100, h: 760, ...more, params: { noteId: id, ...more.params } }); await o.frame.waitForSelector(more.params?.mode === "preview" ? ".preview" : "textarea.body"); await o.page.waitForTimeout(200); return o; };
const titles = async () => (await act("notes.list.v1", {})).notes.map((n) => n.title);

try {
  await t.host.install?.(APP);
  for (const text of ["# Studio budget\n\nWhat the new studio costs, month by month.", "# Launch checklist\n\n- [ ] Book the photographer\n- [x] Draft the invitation", "# Supplier contacts\n\nPrinting, framing and delivery."]) await act("notes.create.v1", { text });
  const id = await make();

  await check("off: no row in More, and no fold marks in Preview", async () => {
    const { page, frame } = await t.open(APP, { params: { noteId: id, mode: "preview" } });
    await frame.waitForSelector(".preview h2");
    assert.equal(await frame.locator(".fold-mark").count(), 0);
    await btn(frame, "More").click();
    assert.equal(await frame.getByRole("menuitem", { name: "Arrange the parts…" }).count(), 0);
    await page.close();
  });

  const { page, frame } = await open(id);
  await check("More opens the note as its headings, the keyboard in the list", async () => {
    await arrange(frame);
    assert.deepEqual(await rows(frame), ["Before the weekend", "Letters to neighbours", "Rooms and light", "Costs", "On the day", "Welcome table", "Music in the courtyard", "Thank-you notes"]);
    assert.equal(await frame.evaluate(() => document.activeElement?.className), "arr-tree");
    await snap(page, "wide-light");
  });
  await check("the keys move a part with everything under it, up then down is no change", async () => {
    await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowDown");
    assert.equal(await picked(frame), "Costs");
    await page.keyboard.press("Alt+ArrowUp");
    assert.deepEqual((await rows(frame)).slice(0, 2), ["Costs", "Before the weekend"]);
    assert.equal(await said(frame), "“Costs” is now first.");
    await page.keyboard.press("Alt+ArrowDown");
    await page.waitForTimeout(250);
    assert.equal(await btn(frame, "Update note").isDisabled(), true, "the text is as it was");
    await page.keyboard.press("End"); await page.keyboard.press("Alt+ArrowUp"); await page.waitForTimeout(300);
    await page.keyboard.press("Home"); await page.keyboard.press("ArrowDown"); await page.keyboard.press("Alt+ArrowLeft"); await page.waitForTimeout(300);
    assert.equal(await said(frame), "“Letters to neighbours” is a level out, after “Before the weekend”.");
    await snap(page, "wide-light-moved");
  });
  await check("Update note is one change in the text box: one Undo there takes all of it back", async () => {
    await btn(frame, "Update note").click();
    await frame.locator(".parts-done").waitFor();
    const text = await value(frame);
    assert.ok(text.includes("\n## Letters to neighbours\n") && text.indexOf("## Thank-you notes") < text.indexOf("## On the day"), text);
    await page.waitForTimeout(300);
    await snap(page, "wide-light-done");
    assert.equal(await frame.evaluate(() => document.activeElement?.tagName), "TEXTAREA");
    await page.keyboard.press("ControlOrMeta+z");
    assert.equal(await value(frame), NOTE);
    await page.keyboard.press("ControlOrMeta+Shift+z");
    assert.equal(await value(frame), text);
    await frame.waitForSelector(".foot:has-text('Saved')");
    assert.equal(await stored(id), text);
    await frame.locator(".parts-done").getByRole("button", { name: "Undo" }).click();
    await page.waitForTimeout(400);
    assert.equal(await value(frame), NOTE);
    assert.equal(await stored(id), NOTE);
  });
  await check("dragging a part puts it where the line shows; Escape lets go of it", async () => {
    await arrange(frame);
    const box = async (name) => frame.locator(".arr-row", { has: frame.locator(".arr-title", { hasText: name }) }).boundingBox();
    const costs = await box("Costs"), first = await box("Before the weekend");
    await page.mouse.move(costs.x + 60, costs.y + 20); await page.mouse.down(); await page.mouse.move(costs.x + 60, costs.y - 40, { steps: 4 }); await page.mouse.move(first.x + 60, first.y + 4, { steps: 6 });
    await page.waitForTimeout(100);
    await snap(page, "wide-light-drag");
    await page.keyboard.press("Escape"); await page.mouse.up();
    assert.equal((await rows(frame))[0], "Before the weekend");
    assert.equal(await frame.locator(".arr-tree").count(), 1, "Escape did not close the sheet");
    await page.mouse.move(costs.x + 60, costs.y + 20); await page.mouse.down(); await page.mouse.move(first.x + 60, first.y + 4, { steps: 8 }); await page.waitForTimeout(80); await page.mouse.up();
    assert.equal((await rows(frame))[0], "Costs");
  });
  await check("a part as its own note, one deleted; closing keeps the arrangement", async () => {
    await page.waitForTimeout(300);
    await btn(frame, "Make its own note").click();
    await frame.locator(".arr-row", { hasText: "Rooms and light" }).click();
    await btn(frame, "Make its own note").click();
    await frame.locator(".arr-row", { hasText: "Music in" }).click();
    await btn(frame, "More for this part").click();
    await page.waitForTimeout(150); await snap(page, "wide-light-more");
    await frame.getByRole("menuitem", { name: "Delete this part" }).click();
    await page.waitForTimeout(350);
    await snap(page, "wide-light-own");
    await btn(frame, "Cancel").click();
    await page.waitForTimeout(300);
    assert.equal(await frame.evaluate(() => document.activeElement?.getAttribute("aria-label")), "More");
    await arrange(frame);
    assert.equal((await rows(frame)).length, 7);
    await btn(frame, "Update note").click();
    await frame.locator(".parts-done", { hasText: "Made “Costs” and “Rooms and light” their own notes" }).waitFor();
    const text = await value(frame);
    assert.ok(text.includes("Theo the lights.\n\n[[Costs]]\n\n## Before the weekend") && text.includes("[[Rooms and light]]") && !text.includes("Music in"), text);
    await page.waitForTimeout(500);
    const all = (await act("notes.list.v1", {})).notes;
    assert.ok(all.find((n) => n.title === "Costs")?.text.startsWith("# Costs\n\n| Item"));
    await modeTo(frame, "Preview");
    await frame.locator(".md-wiki").first().waitFor();
    assert.equal(await frame.locator(".md-wiki.missing").count(), 0, "the links find the new notes");
    await snap(page, "wide-light-links");
    await page.keyboard.press("ControlOrMeta+z");
    await frame.locator(".parts-done", { hasText: "The 2 new notes are in Trash" }).waitFor();
    assert.equal(await stored(id), NOTE);
    assert.equal((await titles()).includes("Costs"), false);
    await modeTo(frame, "Write");
  });
  await check("a newer version saved somewhere else is not written over", async () => {
    await arrange(frame);
    await page.keyboard.press("Alt+ArrowDown");
    await act("notes.update.v1", { id, text: `${NOTE}\nTheo added this line.\n` });
    // The open note follows what was saved elsewhere, so the arrangement is of a text that is no more.
    await frame.getByText("This note changed while you were arranging it").waitFor();
    assert.ok(await btn(frame, "Update note").isDisabled());
    await snap(page, "wide-light-newer");
    assert.ok((await stored(id)).includes("Theo added this line."));
    await btn(frame, "Start again").click();
    await page.waitForTimeout(300);
    await page.keyboard.press("Alt+ArrowDown"); await btn(frame, "Update note").click();
    await frame.locator(".parts-done", { hasText: "Arranged" }).waitFor();
    assert.ok((await value(frame)).endsWith("Theo added this line.\n"));
  });
  await page.close();

  await check("Split into notes: a look first, then a note for each part and a list of links here; Undo puts it back", async () => {
    const log = await make();
    const s = await open(log);
    await arrange(s.frame);
    await btn(s.frame, "Split into notes…").click();
    await s.page.waitForTimeout(300);
    await snap(s.page, "wide-light-split");
    await btn(s.frame, "Make 4 notes").click();
    await s.frame.locator(".parts-done").waitFor();
    assert.ok((await value(s.frame)).endsWith("Theo the lights.\n\n- [[Before the weekend]]\n- [[Costs]]\n- [[On the day]]\n- [[Thank-you notes]]\n"));
    await s.page.waitForTimeout(500);
    await snap(s.page, "wide-light-split-done");
    assert.ok((await titles()).includes("Thank-you notes"));
    await s.frame.locator(".parts-done").getByRole("button", { name: "Undo" }).click();
    await s.frame.locator(".parts-done", { hasText: "The 4 new notes are in Trash" }).waitFor();
    assert.equal(await stored(log), NOTE);
    assert.equal((await titles()).includes("Thank-you notes"), false);
    await s.page.close();
  });

  await check("Preview: a heading folds what is under it, kept for the note; find opens what it finds", async () => {
    const f = await make(NOTE.replace("Spring open studio", "Folding"));
    const p = await open(f, { params: { mode: "preview" } });
    const mark = (name) => p.frame.getByRole("button", { name: `What is under ${name}` });
    await snap(p.page, "preview-light");
    await mark("Costs").click();
    await mark("On the day").click();
    assert.equal(await p.frame.locator(".preview table").count(), 0);
    assert.equal(await p.frame.locator(".preview h2, .preview h3").allTextContents().then((h) => h.some((x) => x.includes("Welcome table"))), false);
    await p.page.waitForTimeout(300);
    await snap(p.page, "preview-light-folded");
    await p.page.close();
    const q = await open(f, { params: { mode: "preview" } });
    await q.frame.locator(".fold-holds").first().waitFor();
    assert.equal(await q.frame.locator(".fold-holds").count(), 2, "still folded when it is opened again");
    await q.frame.locator(".preview").focus();
    await q.page.keyboard.press("ControlOrMeta+f");
    await q.page.keyboard.type("receipts to");
    await q.page.waitForTimeout(300);
    assert.equal(await q.frame.locator(".preview table").count(), 1);
    await q.page.keyboard.press("Escape");
    await q.page.waitForTimeout(300);
    assert.equal(await q.frame.locator(".fold-holds").count(), 1, "what find found stays open, the rest folds back");
    await btn(q.frame, "1 folded part: unfold all").click();
    assert.equal(await q.frame.locator(".fold-holds").count(), 0);
    await q.page.close();
  });

  await check("dark, narrow, and a note of thousands of parts", async () => {
    const f = await make(NOTE.replace("Spring open studio", "Open studio in dark"));
    const d = await open(f, { theme: "dark" });
    await arrange(d.frame); await d.page.keyboard.press("ArrowDown"); await d.page.keyboard.press("Alt+ArrowDown"); await d.page.waitForTimeout(300);
    await snap(d.page, "wide-dark"); await d.page.close();
    for (const theme of ["light", "dark"]) {
      const n = await open(f, { theme, w: 380, h: 700 });
      await arrange(n.frame); await n.page.keyboard.press("End"); await n.page.keyboard.press("Alt+ArrowUp"); await n.page.waitForTimeout(300);
      await snap(n.page, `narrow-${theme}`);
      await btn(n.frame, "Split into notes…").click(); await n.page.waitForTimeout(300); await snap(n.page, `narrow-${theme}-split`);
      await n.page.close();
      const v = await open(f, { theme, w: 380, h: 700, params: { mode: "preview" } });
      await v.frame.getByRole("button", { name: "What is under Costs" }).click(); await v.page.waitForTimeout(200);
      await snap(v.page, `narrow-${theme}-preview`); await v.page.close();
    }
    const big = `# Log\n\n${Array.from({ length: 5000 }, (_x, i) => `## Day ${i + 1}\n\nWords for it.\n`).join("\n")}`;
    const l = await open(await make(big));
    const began = Date.now();
    await arrange(l.frame);
    await l.page.keyboard.press("End"); await l.page.keyboard.press("Alt+ArrowUp"); await l.page.waitForTimeout(100);
    assert.equal(await picked(l.frame), "Day 5000");
    assert.ok((await l.frame.locator(".arr-row").count()) < 60, "only the rows in sight are drawn");
    await snap(l.page, "long");
    await btn(l.frame, "Update note").click();
    await l.frame.locator(".parts-done").waitFor();
    console.log(`    5,000 parts: opened, moved and updated in ${Date.now() - began} ms`);
    assert.ok((await value(l.frame)).endsWith("## Day 5000\n\nWords for it.\n\n## Day 4999\n\nWords for it.\n"));
    await l.page.keyboard.press("ControlOrMeta+z");
    assert.equal(await value(l.frame), big);
    await l.page.close();
  });
} finally { await t.close(); }
done(t.errors);
