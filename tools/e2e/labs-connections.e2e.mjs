// "How your notes connect" (Labs, Notes setting `labsConnections`) against the built package and host: off shows nothing and a new
// title leaves links behind; on, one note in the middle with its neighbours and why, walking by mouse and keys, every fix in
// To tidy with Undo, the line after a title changed, many neighbours, 500 notes, narrow and dark.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.notes", on = { labsConnections: true };
const t = await setup();
const act = async (action, input = {}) => {
  const r = await (await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) })).json();
  assert.equal(r.status, "ok", JSON.stringify(r));
  return r.output;
};
const ids = {};
const make = async (text) => { const { id } = await act("notes.create.v1", { text }); ids[text.split("\n")[0].replace(/^# /, "")] ??= id; return id; };
const textOf = async (name) => (await act("notes.get.v1", { id: ids[name] })).note.text;
const until = async (what, ok) => { for (let i = 0; i < 60; i++) { if (await ok()) return; await new Promise((r) => setTimeout(r, 100)); } assert.fail(what); };
const titles = (frame, side) => frame.locator(`.links-side.${side} .links-title`).allTextContents();
const inMiddle = (frame, title) => frame.waitForFunction((x) => document.querySelector(".links-middle h3")?.textContent === x, title);

const NOTES = [
  "# Studio budget\n\nRent, power and paint, month by month. The autumn quarter closed under plan.",
  "# Packing list\n\n- [ ] Rain jackets\n- [ ] Two extension leads\n- [ ] The good coffee\n\nFor the [[Team offsite]].",
  "# Lakeside caterer\n\nThey can cook for twelve, and asked for a head count by the first of the month. Prices are per person, with one vegetarian choice. Booked for the [[Team offsite|two days by the lake]].",
  "# People and allergies\n\nRavi: nuts. Ana: none. Theo: shellfish.\n\nSend this to the [[Lakeside caterer]] before they plan the menu.",
  "# Weekly meeting, 3 December\n\nWe agreed the dates of the [[Team offsite]] and who is driving. Theo will ask about the coach.\n\n- [ ] Book the coach",
  "# Coach and trains\n\nThe 8:40 gets there first. If it rains we take the coach from the north gate instead.",
  "# Team offsite\n\nTwo days by the lake, twelve people. The food comes from the [[Lakeside caterer]], who need numbers a week ahead. Rooms are in [[Lake house booking]], two to a room.\n\nWe leave at nine; see [[Coach and trains]] for the way there. What to bring is in the [[Paking list]].",
  "# Lake house booking\n\nSix rooms, paid to the end of the month. The keys are with the neighbour.",
  "# Tile supplier\n\nThe supplier we met in Lisbon can send forty square metres of the blue tiles by ship. The first crate arrives in March.",
  "# Lisbon trip\n\nTwo days in Lisbon. See the supplier on Tuesday morning, then the tile museum. Theo books the train.",
  "# Kitchen plan\n\nOak shelves and one long table. The colours follow the [[Paint chart]], and the first order goes out in March.",
  "# Reading group\n\nNext we read the one about bridges.",
  "# Reading group\n\nThe list from last spring, with who has which copy.",
  "# Letter to neighbours\n\nTell them about the noise in March, and thank them for the keys. Ask [[Maya]] to read it first.",
];

try {
  await t.host.install?.(APP);
  for (const text of NOTES) await make(text);

  await check("off: nothing is there, and a new title leaves the links to it behind", async () => {
    const { page, frame } = await t.open(APP, { params: { noteId: ids["Coach and trains"] }, w: 1100, h: 700 });
    const ta = frame.locator("textarea.body");
    await ta.waitFor();
    const was = await ta.inputValue();
    await ta.fill(was.replace("# Coach and trains", "# Getting there"));
    await frame.locator('.item:has-text("Kitchen plan")').click();
    await page.waitForTimeout(1200);
    assert.equal(await frame.locator(".links-way, .links-page, .links-notice").count(), 0);
    assert.match(await textOf("Coach and trains"), /^# Getting there/);
    assert.match(await textOf("Team offsite"), /\[\[Coach and trains\]\]/);
    await act("notes.update.v1", { id: ids["Coach and trains"], text: was });
    await page.close();
  });

  const { page, frame } = await t.open(APP, { settings: on, w: 1160, h: 760 });
  await check("the way in says how much there is to tidy, and opens the most linked note", async () => {
    await frame.waitForSelector(".links-way .rail-count");
    assert.match(await frame.locator(".links-way button").textContent(), /Connections, to tidy: 4$/);
    await frame.click(".links-way button");
    await inMiddle(frame, "Team offsite");
    assert.deepEqual((await titles(frame, "into")).sort(), ["Lakeside caterer", "Packing list", "Weekly meeting, 3 December"]);
    assert.deepEqual((await titles(frame, "out")).sort(), ["Coach and trains", "Lake house booking", "Lakeside caterer"]);
    assert.match(await frame.locator(`[data-card="into:${ids["Weekly meeting, 3 December"]}"] .links-said`).textContent(), /^We agreed the dates of the Team offsite and who is driving\.$/);
    await snap(page, "around-wide-light");
  });

  await check("a press puts a neighbour in the middle, the lines stay joined, Back returns", async () => {
    await frame.locator('.links-side.into .links-go:has-text("Lakeside caterer")').click();
    await inMiddle(frame, "Lakeside caterer");
    await page.waitForTimeout(600);
    const apart = await frame.evaluate(() => {
      const box = document.querySelector(".links-around").getBoundingClientRect(), m = document.querySelector(".links-middle").getBoundingClientRect();
      return Math.max(...[...document.querySelectorAll(".links-lines path")].map((p) => {
        const tie = p.dataset.tie, c = document.querySelector(`[data-card="${tie}"]`).getBoundingClientRect(), at = p.getPointAtLength(0);
        const from = tie.startsWith("into:") ? c : m;
        return Math.abs(at.y + box.top - (from.top + from.height / 2)) + Math.abs(at.x + box.left - from.right);
      }));
    });
    assert.ok(apart < 3, `a line stands ${apart} px off its card`);
    await snap(page, "around-moved-light");
    await frame.click('.links-trail button:has-text("Back")');
    await inMiddle(frame, "Team offsite");
  });

  await check("keyboard: arrows cross the columns, Enter puts it in the middle, Enter again opens it at the link", async () => {
    await frame.locator('.links-middle [data-land]').focus();
    await page.keyboard.press("ArrowLeft");
    assert.match(await frame.evaluate(() => document.activeElement.dataset.land), /^into:/);
    await frame.locator(".links-side.into .links-go").first().focus();
    const land = await frame.evaluate(() => document.activeElement.dataset.land);
    await page.keyboard.press("ArrowDown");
    assert.notEqual(await frame.evaluate(() => document.activeElement.dataset.land), land);
    await page.keyboard.press("ArrowRight");
    assert.equal(await frame.evaluate(() => document.activeElement.dataset.land), "middle");
    await frame.locator(`[data-land="into:${ids["Packing list"]}"]`).focus();
    await snap(page, "around-focus-light");
    await page.keyboard.press("Enter");
    await inMiddle(frame, "Packing list");
    assert.equal(await frame.evaluate(() => document.activeElement.dataset.land), "middle");
    await page.keyboard.press("Enter");
    await frame.waitForSelector("textarea.body");
    await until("the link is not selected", () => frame.locator("textarea.body").evaluate((ta) => ta.value.slice(ta.selectionStart, ta.selectionEnd) === "[[Team offsite]]"));
  });

  await check("from an open note: More, Show connections; Escape goes back to the note", async () => {
    await frame.click('.editor-actions button[aria-label="More"]');
    await snap(page, "more-menu-light");
    await frame.click('[role="menuitem"]:has-text("Show connections")');
    await inMiddle(frame, "Packing list");
    await page.keyboard.press("Escape");
    await frame.waitForSelector("textarea.body");
    assert.match(await frame.locator("textarea.body").inputValue(), /^# Packing list/);
  });

  await check("search goes to any note, by keys", async () => {
    await frame.click(".links-way button");
    await inMiddle(frame, "Packing list");
    await frame.fill('input[aria-label="Go to a note"]', "tile");
    await frame.waitForSelector('.links-found [role="option"]');
    await snap(page, "around-search-light");
    await page.keyboard.press("Enter");
    await inMiddle(frame, "Tile supplier");
    assert.equal(await frame.evaluate(() => document.activeElement.dataset.land), "middle");
    await frame.waitForSelector(".links-belong li");
    assert.match(await frame.locator('.links-belong li:has-text("Lisbon trip")').textContent(), /Both mention: /);
    await snap(page, "around-alone-light");
  });

  await check("Link ties a note that belongs, with Undo", async () => {
    const was = await textOf("Tile supplier");
    await frame.click('.links-belong li:has-text("Lisbon trip") .btn');
    await frame.waitForSelector('.links-side.out .links-title:has-text("Lisbon trip")');
    assert.equal(await textOf("Tile supplier"), `${was}\n\n[[Lisbon trip]]`);
    await snap(page, "around-linked-light");
    await frame.click('.links-notice button:has-text("Undo")');
    await until("not undone", async () => await textOf("Tile supplier") === was);
  });

  await check("To tidy: what leads nowhere with the title meant, one title twice, notes on their own", async () => {
    await frame.click('[role="tab"]:has-text("To tidy")');
    await frame.waitForSelector("#links-lone");
    assert.deepEqual((await frame.locator('.links-group:has(#links-gone) h4').allTextContents()).sort(), ["Maya", "Paint chart", "Paking list"]);
    assert.match(await frame.locator('.links-item:has(h4:text-is("Paking list"))').textContent(), /Perhaps “Packing list” is meant\. One letter differs\..*Change to “Packing list”/);
    assert.deepEqual(await frame.locator('.links-group:has(#links-twins) h4').allTextContents(), ["Reading group"]);
    await snap(page, "tidy-wide-light");
  });

  await check("each fix is one press, and Undo puts the note back as it was", async () => {
    const was = await textOf("Team offsite");
    await frame.click('.links-item:has(h4:text-is("Paking list")) button:has-text("Change to")');
    await until("not changed", async () => (await textOf("Team offsite")).includes("in the [[Packing list]]."));
    await frame.waitForFunction(() => ![...document.querySelectorAll(".links-item h4")].some((h) => h.textContent === "Paking list"));
    await snap(page, "tidy-fixed-light");
    await frame.click('.links-notice button:has-text("Undo")');
    await until("not undone", async () => await textOf("Team offsite") === was);
    await frame.click('.links-item:has(h4:text-is("Maya")) button:has-text("Keep the words")');
    await until("not dropped", async () => (await textOf("Letter to neighbours")).includes("Ask Maya to"));
    await frame.click('.links-item:has(h4:text-is("Paint chart")) button:has-text("Make the note")');
    await until("not made", async () => (await act("notes.list.v1")).notes.some((n) => n.title === "Paint chart"));
    await frame.click('.links-notice button:has-text("Undo")');
    await until("still there", async () => !(await act("notes.list.v1")).notes.some((n) => n.title === "Paint chart"));
    await frame.click('.links-notice button:has-text("Undo")');
    await until("not undone", async () => (await textOf("Letter to neighbours")).includes("[[Maya]]"));
  });

  await check("Leave as it is is remembered, and can be shown again", async () => {
    await frame.click('.links-item:has(h4:text-is("Maya")) button:has-text("Leave as it is")');
    await frame.waitForFunction(() => ![...document.querySelectorAll(".links-item h4")].some((h) => h.textContent === "Maya"));
    const again = await t.open(APP, { settings: on, w: 1160, h: 760 });
    await again.frame.waitForSelector(".links-way .rail-count");
    await again.frame.waitForFunction(() => /to tidy: 3$/.test(document.querySelector(".links-way button").textContent));
    await again.page.close();
    await frame.click('button:has-text("Show what was left as it is")');
    await frame.waitForSelector('.links-item h4:text-is("Maya")');
  });

  await check("after a title changes and the note is left, one line offers to update the links, with Undo", async () => {
    await frame.locator('.item:has(.title:text-is("Lakeside caterer"))').click();
    const ta = frame.locator("textarea.body");
    await ta.waitFor();
    await ta.fill((await ta.inputValue()).replace("# Lakeside caterer", "# Caterer for the lake"));
    await page.waitForTimeout(1000);
    assert.equal(await frame.locator('.links-notice:has-text("is now")').count(), 0);
    await frame.locator('.item:has(.title:text-is("Team offsite"))').click();
    await frame.waitForSelector('.links-notice:has-text("is now")');
    assert.match(await frame.locator(".links-notice p").textContent(), /^“Lakeside caterer” is now “Caterer for the lake”\. 2 notes link to the old title\.$/);
    await snap(page, "renamed-offer-light");
    await frame.click('.links-notice button:has-text("Update them")');
    await until("not updated", async () => (await textOf("People and allergies")).includes("[[Caterer for the lake]]") && (await textOf("Team offsite")).includes("[[Caterer for the lake]], who"));
    assert.match(await ta.inputValue(), /\[\[Caterer for the lake\]\], who/);
    await frame.click('.links-notice button:has-text("Undo")');
    await until("not undone", async () => (await textOf("People and allergies")).includes("[[Lakeside caterer]]") && (await textOf("Team offsite")).includes("[[Lakeside caterer]]"));
    // Left on the old title, the links are in To tidy with the new one as the fix.
    await frame.click(".links-way button");
    await frame.click('[role="tab"]:has-text("To tidy")');
    await frame.waitForSelector('.links-item:has(h4:text-is("Lakeside caterer"))  .links-why:text-is("That note is called “Caterer for the lake” now.")');
    await snap(page, "tidy-renamed-light");
    await frame.click('.links-item:has(h4:text-is("Lakeside caterer")) button:has-text("Change to")');
    await until("not updated", async () => (await textOf("People and allergies")).includes("[[Caterer for the lake]]"));
    await page.close();
  });

  await check("dark, narrow, and in between", async () => {
    for (const [theme, w] of [["dark", 1160], ["light", 380], ["dark", 380], ["light", 820], ["light", 1500]]) {
      const v = await t.open(APP, { settings: on, theme, w, h: 760 });
      await v.frame.waitForSelector(".links-way .rail-count");
      await v.frame.click(".links-way button");
      await v.frame.waitForSelector(".links-middle");
      await v.page.waitForTimeout(400);
      for (const name of ["around", "tidy"]) {
        if (name === "tidy") { await v.frame.click('[role="tab"]:has-text("To tidy")'); await v.page.waitForTimeout(500); }
        assert.ok(await v.frame.evaluate(() => { const s = document.querySelector(".links-scroll"); return s.scrollWidth <= s.clientWidth && document.querySelector(".links-page .bar").scrollWidth <= document.querySelector(".links-page").clientWidth; }), `${name} overflows at ${w}`);
        await snap(v.page, `${name}-${w}-${theme}`);
      }
      await v.page.close();
    }
  });

  await check("beside To-dos and Today the ways in are one short list, and only one page is open", async () => {
    const v = await t.open(APP, { settings: { ...on, labsTodos: true, labsToday: true, labsRelated: true }, w: 1160, h: 760 });
    await v.frame.waitForSelector(".links-way .rail-count");
    await v.frame.click(".todo-way button");
    await v.frame.waitForSelector(".todo-page");
    await v.frame.click(".links-way button");
    await v.frame.waitForSelector(".links-middle");
    assert.equal(await v.frame.locator(".todo-page").count(), 0);
    await snap(v.page, "beside-todos-light");
    await v.frame.click(".todo-way button");
    await v.frame.waitForSelector(".todo-page");
    assert.equal(await v.frame.locator(".links-page").count(), 0);
    await v.page.close();
  });

  await check("reduced motion: the cards and the lines are in place at once", async () => {
    const v = await t.open(APP, { settings: on, w: 1160, h: 760, onPage: (p) => p.emulateMedia({ reducedMotion: "reduce" }) });
    await v.frame.waitForSelector(".links-way .rail-count");
    await v.frame.click(".links-way button");
    await inMiddle(v.frame, "Team offsite");
    const moving = await v.frame.evaluate(async () => {
      document.querySelector(".links-side.into .links-go").click();
      for (let i = 0; i < 20 && document.querySelector(".links-middle h3").textContent === "Team offsite"; i++) await new Promise((r) => requestAnimationFrame(r));
      return [...document.querySelectorAll("[data-flip-key]")].some((e) => e.style.transform) || [...document.querySelectorAll(".links-lines path")].some((p) => !p.getAttribute("d"));
    });
    assert.equal(moving, false);
    await v.page.close();
  });

  await check("many neighbours: the first few, then the rest, and long titles stay inside", async () => {
    for (let i = 0; i < 45; i++) await make(`# ${i === 44 ? "Averyveryverylongtitlewithoutanyspacesatallthatgoesonandonandon" : `Site visit ${i + 1}`}\n\nWe stood by the [[Lake house booking]] and counted the windows on side ${i + 1}.`);
    const v = await t.open(APP, { settings: on, w: 1160, h: 760 });
    await v.frame.waitForSelector(".links-way .rail-count");
    await v.frame.click(".links-way button");
    await inMiddle(v.frame, "Lake house booking");
    assert.equal(await v.frame.locator(".links-side.into .links-card").count(), 5);
    await snap(v.page, "many-few-light");
    await v.frame.click('button:has-text("Show 40 more")');
    assert.equal(await v.frame.locator(".links-side.into .links-card").count(), 45);
    await v.page.waitForTimeout(400);
    await snap(v.page, "many-all-light");
    await v.page.close();
  });

  await check("500 notes: typing and opening never wait for it", async () => {
    const words = "amber basil cedar delta ember fable grove hazel inlet joust karma lemon maple nectar onyx pearl quartz raven sable thyme umber velvet willow yarrow zephyr supplier kitchen harbour ticket museum garden bridge letter window".split(" ");
    const w = (n) => words[Math.abs(n) % words.length];
    for (let i = 0; i < 440; i += 4) await Promise.all(Array.from({ length: 4 }, (_, j) => { const k = i + j; return act("notes.create.v1", { text: `# ${w(k)} ${w(k * 7)} page ${k}\n\n${Array.from({ length: 12 }, (_, p) => `${Array.from({ length: 16 }, (_, q) => w(k * 3 + p * 5 + q * (1 + (k % 5)))).join(" ")}.`).join("\n\n")}${k % 3 ? `\n\nIt goes with [[${w(k - 1)} ${w((k - 1) * 7)} page ${k - 1}]].` : ""}` }); }));
    const v = await t.open(APP, { settings: on, params: { noteId: ids["Kitchen plan"] }, w: 1160, h: 760 });
    await v.frame.waitForSelector("textarea.body");
    const pause = (ms) => v.frame.evaluate(async (len) => { let longest = 0, last = performance.now(); const end = last + len; while (performance.now() < end) { await new Promise((r) => setTimeout(r, 0)); const now = performance.now(); longest = Math.max(longest, now - last); last = now; } return longest; }, ms);
    console.log(`    longest pause while it reads the library: ${(await pause(4000)).toFixed(0)} ms`);
    await v.frame.click(".links-way button");
    await inMiddle(v.frame, "Kitchen plan");
    console.log(`    longest pause around a note: ${(await pause(2000)).toFixed(0)} ms`);
    const start = Date.now();
    await v.frame.click('[role="tab"]:has-text("To tidy")');
    await v.frame.waitForSelector("#links-gone");
    console.log(`    To tidy drawn after ${Date.now() - start} ms; longest pause after it: ${(await pause(3000)).toFixed(0)} ms`);
    assert.equal(await v.frame.locator('.links-item h4:has-text("page")').count(), await v.frame.locator('.links-group:has(#links-lone) h4:has-text("page")').count());
    await v.page.close();
  });
} finally { await t.close(); }
done(t.errors);
