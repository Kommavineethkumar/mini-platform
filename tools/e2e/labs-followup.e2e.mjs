// "A follow-up from meeting notes" (labs, Notes `labsFollowUp`) against the real built package and host: the way in from More,
// the message and its lines, both formats, the person's own words kept, a real copy, and Save as a note.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.notes", on = { labsFollowUp: true };
const t = await setup();
const act = async (action, input) => {
  const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) });
  const body = await r.json();
  assert.equal(body.status, "ok", JSON.stringify(body));
  return body.output;
};
const all = async () => (await act("notes.list.v1", {})).notes;
const NOTE = `# Spring open studio

Date: 22 December 2026
Attendees: Maya, Theo, Ines

## Agenda
- Dates and rooms
- Food

## Decisions
- Open on **Saturday 6 March**, 10 to 4
- Bread and coffee from the bakery, up to 400
- Follow the [street plan](https://example.org/plan)

## Notes
The library lends chairs, but only on weekdays. Agreed: no loud music after 3.
Agreed to print the map in black only

- [ ] Maya: send the guest list by 12 January
- [ ] Maya: ask the neighbours about parking
- [ ] Book the photographer @theo by 15 January
- [ ] Borrow twelve chairs from the library (Ines)
- [ ] Label the shelves
- [x] Theo: measure the front room

## Open questions
- Who opens up on Sunday?
- A sign at the corner, or two?
`;
const more = async (frame) => { await frame.locator('.editor .bar [aria-label="More"]').click(); await frame.waitForSelector('[role=menu][aria-label="More"]'); };
const openSheet = async (frame) => { await more(frame); await frame.getByRole("menuitem", { name: "Write a follow-up" }).click(); await frame.waitForSelector(".mini-sheet"); await frame.page().waitForTimeout(350); };
const message = (frame) => frame.locator(".mini-sheet textarea").inputValue();

try {
  await t.host.install?.(APP);
  for (const text of ["# Studio budget\n\nWhat the new studio costs, month by month.", "# Supplier contacts\n\nPrinting, framing and delivery."]) await act("notes.create.v1", { text });
  const { id } = await act("notes.create.v1", { text: NOTE });

  await check("off: More has nothing new", async () => {
    const { page, frame } = await t.open(APP, { params: { noteId: id } });
    await more(frame);
    assert.equal(await frame.getByRole("menuitem", { name: "Write a follow-up" }).count(), 0);
    await page.close();
  });

  const { page, frame } = await t.open(APP, { params: { noteId: id }, settings: on, w: 1100, h: 700 });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => undefined);
  await check("with the keyboard: More, the row, and the sheet holds the message", async () => {
    await frame.locator('.editor .bar [aria-label="More"]').focus();
    await page.keyboard.press("Enter");
    await frame.waitForSelector('[role=menu][aria-label="More"]');
    await snap(page, "wide-light-menu");
    await page.keyboard.press("Escape");
    await openSheet(frame);
    const text = await message(frame);
    assert.ok(text.startsWith("Follow-up from Spring open studio, 22 December 2026\n\nWhat we decided\n- Open on Saturday 6 March, 10 to 4\n"), text);
    assert.ok(text.includes("- Follow the street plan (https://example.org/plan)\n"));
    assert.ok(text.includes("Maya:\n- Send the guest list by 12 January\n- Ask the neighbours about parking\n\nTheo:\n- Book the photographer by 15 January\n"), text);
    await snap(page, "wide-light");
  });
  await check("a line left out with Space, my own words kept, then Markdown", async () => {
    const row = frame.locator(".mini-sheet label", { hasText: "Label the shelves" }).locator("input");
    await row.focus(); await page.keyboard.press("Space");
    assert.equal((await message(frame)).includes("Label the shelves"), false);
    await frame.locator(".mini-sheet textarea").evaluate((ta) => { ta.focus(); ta.setSelectionRange(0, 0); });
    await page.keyboard.type("Thanks for coming today. ");
    await frame.getByRole("radio", { name: "Markdown" }).click();
    const text = await message(frame);
    assert.ok(text.startsWith("Thanks for coming today. Follow-up from Spring open studio"), text);
    assert.ok(text.includes("## What we decided\n\n- Open on **Saturday 6 March**, 10 to 4"));
    await snap(page, "wide-light-markdown");
    await frame.getByRole("radio", { name: "Plain text" }).click();
  });
  await check("Copy says so, and the clipboard has the message", async () => {
    await frame.getByRole("button", { name: "Copy", exact: true }).click();
    await frame.waitForSelector(".follow-said:has-text('Copied')");
    await snap(page, "wide-light-copied");
    const clip = await page.evaluate(() => navigator.clipboard.readText()).catch(() => null);
    if (clip !== null) assert.equal(clip, await message(frame));
  });
  await check("Escape closes it and gives the keyboard back to More; the words are there on opening again", async () => {
    await page.keyboard.press("Escape");
    await frame.waitForSelector(".mini-sheet", { state: "detached" });
    await frame.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "More");
    await openSheet(frame);
    assert.ok((await message(frame)).startsWith("Thanks for coming today."));
  });
  await check("Save as a note: a new saved note opens, the meeting note is as it was", async () => {
    const text = await message(frame);
    await frame.getByRole("button", { name: "Save as a note" }).click();
    await frame.waitForSelector(".mini-sheet", { state: "detached" });
    await frame.waitForSelector(".foot:has-text('Saved')");
    const notes = await all();
    assert.equal(notes.length, 4);
    assert.ok(notes.some((n) => n.text === text), "the new note holds the message");
    assert.equal(notes.find((n) => n.id === id)?.text, NOTE);
    assert.equal(await frame.evaluate(() => document.activeElement?.className), "body");
    await snap(page, "wide-light-saved");
  });
  await page.close();

  await check("dark and narrow", async () => {
    const wide = await t.open(APP, { params: { noteId: id }, settings: on, theme: "dark", w: 1100, h: 700 });
    await openSheet(wide.frame); await snap(wide.page, "wide-dark"); await wide.page.close();
    for (const theme of ["light", "dark"]) {
      const n = await t.open(APP, { params: { noteId: id }, settings: on, theme, w: 420, h: 700 });
      await openSheet(n.frame); await snap(n.page, `narrow-${theme}`);
      await n.frame.locator(".mini-sheet .db").evaluate((el) => { el.scrollTop = el.scrollHeight; });
      await n.page.waitForTimeout(150); await snap(n.page, `narrow-${theme}-lines`);
      assert.equal(await n.frame.locator(".mini-sheet").evaluate((el) => el.scrollWidth > el.clientWidth), false);
      await n.page.close();
    }
  });
  await check("a note with nothing to gather says how to mark lines", async () => {
    const plain = (await all()).find((n) => n.title === "Studio budget");
    const e = await t.open(APP, { params: { noteId: plain.id }, settings: on, w: 900, h: 560 });
    await openSheet(e.frame);
    assert.ok((await e.frame.locator(".mini-sheet").textContent()).includes("no decisions, open to-dos or questions yet"));
    await snap(e.page, "empty-light");
    await e.page.close();
  });
} finally { await t.close(); }
// The borrowed shell page does not lend its frame the clipboard, so there Copy goes the older way and Chrome says why.
done(t.errors.filter((e) => !e.includes("Clipboard API has been blocked")));
