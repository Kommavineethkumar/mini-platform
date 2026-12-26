// "Notes that belong together" (labs, Notes `labsRelated`) against the real built package and host: which notes are suggested
// and why, opening one, linking one with Undo (its own and the text box's), Preview, and a large library.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.notes", on = { labsRelated: true };
const t = await setup();
const act = async (action, input) => {
  const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) });
  const body = await r.json();
  assert.equal(body.status, "ok", JSON.stringify(body));
  return body.output;
};
const saved = async (id) => (await act("notes.get.v1", { id })).note.text;
const value = (frame) => frame.locator("textarea.body").inputValue();
const names = (frame) => frame.locator(".related-open").allTextContents();

const TILES = `# Tile supplier

The supplier we met in Lisbon can send forty square metres of the blue tiles by ship. The first crate arrives in March.

- [ ] Ask for two samples of the blue glaze
- [ ] Agree who pays for the crate

Prices hold until the end of the quarter. #kitchen
`;
const LIBRARY = [
  "# Lisbon trip\n\nTwo days in Lisbon. See the supplier on Tuesday morning, then the tile museum. Theo books the train.",
  "# Kitchen plan\n\nOak shelves, one long table, and the blue tiles behind the sink. Maya draws it. #kitchen",
  "# Customs and shipping\n\nA crate from Lisbon needs an invoice from the supplier and a phone number for the driver.",
  "# Studio budget\n\nRent, power and paint, month by month. Maya keeps the sheet.",
  "# Launch checklist\n\n- [ ] Book the photographer\n- [ ] Draft the invitation\n\nMaya and Theo decide.",
  "# Letter to neighbours\n\nTheo writes it, Maya reads it before it goes out.",
  "# Books to read\n\nThe one about gardens, and the one about bridges.",
  "# Supper menu\n\nSoup, bread, plums. Theo cooks.",
  "# Weekly meeting\n\nWhat we did, what is next, and who does it.",
];

try {
  await t.host.install?.(APP);
  const ids = [];
  for (const text of LIBRARY) ids.push((await act("notes.create.v1", { text })).id);
  const { id } = await act("notes.create.v1", { text: TILES });

  await check("off: nothing is there", async () => {
    const { page, frame } = await t.open(APP, { params: { noteId: id }, w: 1100, h: 680 });
    await frame.waitForSelector("textarea.body");
    await page.waitForTimeout(1500);
    assert.equal(await frame.locator(".related").count(), 0);
    await page.close();
  });

  const { page, frame } = await t.open(APP, { params: { noteId: id }, settings: on, w: 1100, h: 680 });
  await check("suggests the notes that share what this one is about, each with why", async () => {
    await frame.waitForSelector(".related");
    assert.deepEqual((await names(frame)).sort(), ["Customs and shipping", "Kitchen plan", "Lisbon trip"]);
    console.log("   ", await frame.locator(".related li").allTextContents());
    assert.match(await frame.locator('.related li:has-text("Kitchen plan") .related-why').textContent(), /^Both tagged #kitchen and mention: /);
    await snap(page, "wide-light");
  });
  await check("keyboard: Link writes the link at the end and it is saved; Undo beside it takes it back", async () => {
    await frame.locator('.related li:has-text("Lisbon trip") button:has-text("Link")').focus();
    await page.keyboard.press("Enter");
    const made = `${TILES}\n[[Lisbon trip]]`;
    assert.equal(await value(frame), made);
    await frame.waitForSelector("text=Linked to Lisbon trip");
    await snap(page, "wide-light-linked");
    await frame.waitForSelector("text=Saved");
    assert.equal(await saved(id), made);
    assert.equal(await frame.evaluate(() => document.activeElement?.textContent), "Undo");
    await page.keyboard.press("Enter");
    assert.equal(await value(frame), TILES);
    await frame.waitForSelector('.related li:has-text("Lisbon trip") button:has-text("Link")');
  });
  await check("the text box's own Undo takes a link back too; two links share a line, and a linked note is not suggested", async () => {
    await frame.click('.related li:has-text("Lisbon trip") button:has-text("Link")');
    await frame.click("textarea.body");
    await page.keyboard.press("Control+z");
    assert.equal(await value(frame), TILES);
    await frame.click('.related li:has-text("Lisbon trip") button:has-text("Link")');
    await frame.click('.related li:has-text("Kitchen plan") button:has-text("Link")');
    assert.equal(await value(frame), `${TILES}\n[[Lisbon trip]] [[Kitchen plan]]`);
    await frame.waitForFunction(() => document.querySelectorAll(".related-open").length === 1);
    assert.deepEqual(await names(frame), ["Customs and shipping"]);
  });
  await check("a press opens it, and the open note is linked from there", async () => {
    await frame.click('.related-open:has-text("Customs and shipping")');
    await frame.waitForFunction(() => document.querySelector("textarea.body")?.value.startsWith("# Customs"));
    await frame.waitForSelector(".related");
    assert.ok((await names(frame)).includes("Tile supplier"));
    await frame.click('[aria-label="Editor mode"] >> text=Preview');
    await frame.click('.related li:has-text("Tile supplier") button:has-text("Link")');
    await frame.waitForSelector('.preview :text("Tile supplier")');
    await snap(page, "wide-light-preview");
    await frame.click('.related button:has-text("Undo")');
    await frame.waitForFunction(() => !document.querySelector(".preview").textContent.includes("Tile supplier"));
    await page.close();
  });
  await check("nothing for a note with nothing clearly related", async () => {
    for (const other of [ids[3], ids[4], ids[5], ids[6], ids[7], ids[8]]) {
      const v = await t.open(APP, { params: { noteId: other }, settings: on, w: 900, h: 600 });
      await v.frame.waitForSelector("textarea.body");
      await v.page.waitForTimeout(1300);
      assert.deepEqual(await names(v.frame), []);
      await v.page.close();
    }
  });
  await check("dark, and narrow in both", async () => {
    await act("notes.update.v1", { id, text: TILES });
    for (const [theme, w] of [["dark", 1100], ["light", 420], ["dark", 420]]) {
      const v = await t.open(APP, { params: { noteId: id }, settings: on, theme, w, h: 680 });
      await v.frame.waitForSelector(".related");
      assert.ok(await v.frame.evaluate(() => document.querySelector(".related").scrollWidth <= document.querySelector(".related").clientWidth));
      await snap(v.page, `${w === 420 ? "narrow" : "wide"}-${theme}`);
      await v.page.close();
    }
  });
  await check("typing never waits for it in a library of 160 notes", async () => {
    const words = "amber basil cedar delta ember fable grove hazel inlet joust karma lemon maple nectar onyx pearl quartz raven sable thyme umber velvet willow yarrow zephyr".split(" ");
    for (let i = 0; i < 150; i += 10) await Promise.all(Array.from({ length: 10 }, (_, j) => act("notes.create.v1", { text: `# Page ${i + j}\n\n${Array.from({ length: 200 }, (_, k) => words[(i * 7 + j * 3 + k * (1 + (j % 5))) % 25]).join(" ")}` })));
    const v = await t.open(APP, { params: { noteId: id }, settings: on, w: 1100, h: 680 });
    await v.frame.waitForSelector("textarea.body");
    const worst = await v.frame.locator("textarea.body").evaluate(async (ta) => {
      ta.focus(); ta.setSelectionRange(20, 20);
      let longest = 0, last = performance.now();
      const end = last + 3000;
      while (performance.now() < end) { await new Promise((r) => setTimeout(r, 0)); const now = performance.now(); longest = Math.max(longest, now - last); last = now; }
      return longest;
    });
    console.log(`    longest pause ${worst.toFixed(0)} ms`);
    assert.ok(worst < 120, `${worst}`);
    await v.frame.waitForSelector(".related");
    await v.page.close();
  });
} finally {
  await t.close();
}
done(t.errors);
