// "Your own templates" (labs, Notes `labsTemplates`) against the real built package and host: a template made out of a weekly
// review compared with the ones before it, a note started from it and filled in with Tab, the offer, and looking after them.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.notes", on = { labsTemplates: true };
const t = await setup();
const act = async (action, input) => {
  const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) });
  const body = await r.json();
  assert.equal(body.status, "ok", JSON.stringify(body));
  return body.output;
};
const saved = async (id) => (await act("notes.get.v1", { id })).note.text;
const value = (frame) => frame.locator("textarea.body").inputValue();
const chosen = (frame) => frame.locator("textarea.body").evaluate((ta) => ta.value.slice(ta.selectionStart, ta.selectionEnd));
const parts = (frame) => frame.locator(".tpl-paper .tpl-part.on").allTextContents();
const now = new Date(), months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const short = `${now.getDate()} ${months[now.getMonth()]}`;

const review = (day, mood, wins, next, calls) => `# Weekly review ${day}

Mood: ${mood}
Room: Blue room, second floor

## Wins

${wins.map((w) => `- ${w}`).join("\n")}

## Next week

${next.map((w) => `- [x] ${w}`).join("\n")}
- [ ] Empty the inbox

## Numbers

| What | Count |
| --- | --- |
| Calls | ${calls} |
| Visits | ${calls * 2} |
`;
const KICKOFF = `# Kickoff with Northwind, ${short}

Client: Northwind
Date: ${short}, 14:30
Budget: €12,000

- [x] Send the plan
- [ ] Agree the first milestone by 3 March
`;

try {
  await t.host.install?.(APP);
  for (const [d, m, w, n, c] of [["5 Dec", "Tired", ["Finished the floor plan", "Paid the deposit"], ["Call the bank"], 12], ["12 Dec", "Good", ["Theo is back"], ["Paint the hall", "Order the lamps"], 9]]) await act("notes.create.v1", { text: review(d, m, w, n, c) });
  const { id } = await act("notes.create.v1", { text: review(short, "Hopeful", ["Signed the lease", "Found a carpenter", "Two new clients"], ["Book the van", "Pick the tiles"], 21) });
  await act("notes.create.v1", { text: KICKOFF });

  await check("off: nothing is there", async () => {
    const { page, frame } = await t.open(APP, { params: { noteId: id }, w: 1100, h: 760 });
    await frame.waitForSelector("textarea.body");
    await page.waitForTimeout(1300);
    assert.equal(await frame.locator(".tpl-offer, .tpl-line, .fill-strip").count(), 0);
    await frame.click('.editor-actions [aria-label="More"]');
    assert.equal(await frame.locator('[role="menuitem"]:has-text("Make a template")').count(), 0);
    await page.close();
  });

  const { page, frame } = await t.open(APP, { params: { noteId: id }, settings: on, w: 1100, h: 760 });
  await check("a series of three is offered once, quietly", async () => {
    await frame.waitForSelector(".tpl-offer");
    assert.match(await frame.locator(".tpl-offer").textContent(), /You have 3 notes laid out like this one\./);
    await snap(page, "offer-wide-light");
  });
  await check("the note as the next one will start: what is shared stays, what differs is marked", async () => {
    await frame.click('.tpl-offer button:has-text("Make a template")');
    await frame.waitForSelector(".tpl-paper");
    console.log("   ", await parts(frame));
    assert.deepEqual(await parts(frame), [short, "Mood", "Wins", "Empty to-do", "Calls", "Visits"]);
    assert.match(await frame.locator(".tpl-say").textContent(), /Compared with 2 notes like this one/);
    assert.equal(await frame.locator('.mini-sheet input').inputValue(), "Weekly review");
    await page.waitForTimeout(400);
    await snap(page, "make-wide-light");
  });
  await check("keyboard: arrows move between the parts, Enter keeps one as it is and takes that back", async () => {
    await frame.locator('.tpl-paper [tabindex="0"]').focus();
    for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowDown");
    const label = () => frame.evaluate(() => document.activeElement?.getAttribute("aria-label"));
    const seen = await label();
    console.log("   ", seen);
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowRight");
    assert.match(await label(), /^Mood, changes each time/);
    await page.keyboard.press("Enter");
    assert.equal(await label(), "Hopeful");
    await page.keyboard.press("Enter");
    assert.match(await label(), /^Mood, changes each time/);
  });
  await check("a press on other words blanks them; choosing some with the pointer blanks just those", async () => {
    await frame.click('.tpl-part:has-text("Room: Blue room, second floor")');
    assert.ok((await parts(frame)).length === 7);
    await frame.locator(".tpl-paper .tpl-part.on").nth(2).click();
    assert.ok((await parts(frame)).length === 6);
    const at = await frame.locator('.tpl-part:has-text("Room: Blue room, second floor")').evaluate((el) => { const r = document.createRange(), n = el.firstChild; r.setStart(n, 6); r.setEnd(n, 15); const b = r.getBoundingClientRect(), f = window.frameElement?.getBoundingClientRect(); return { x: b.left, y: b.top + b.height / 2, w: b.width, f }; });
    const outer = await page.locator("iframe").first().boundingBox();
    await page.mouse.move(outer.x + at.x + 1, outer.y + at.y); await page.mouse.down(); await page.mouse.move(outer.x + at.x + at.w - 1, outer.y + at.y, { steps: 6 }); await page.mouse.up();
    assert.deepEqual(await parts(frame), [short, "Mood", "Room", "Wins", "Empty to-do", "Calls", "Visits"]);
    assert.ok((await frame.locator(".tpl-row").allTextContents()).includes("Room: Room, second floor"));
    await frame.locator(".tpl-paper .tpl-part.on").nth(2).click();
  });
  await check("saved, and the note is as it was", async () => {
    const before = await saved(id);
    await frame.click('button:has-text("Save template")');
    await frame.waitForSelector(".tpl-paper", { state: "detached" });
    assert.equal(await saved(id), before);
    await page.waitForTimeout(1300);
    assert.equal(await frame.locator(".tpl-offer").count(), 0);
  });
  await check("a new note offers it in one line, which goes as the first letter is typed", async () => {
    await page.keyboard.press("Control+n");
    await frame.waitForSelector(".tpl-line");
    await page.waitForTimeout(300);
    await snap(page, "line-wide-light");
    await page.keyboard.type("a");
    assert.equal(await frame.locator(".tpl-line").count(), 0);
    await page.keyboard.press("Backspace");
    await frame.waitForSelector(".tpl-line");
    await frame.click('.tpl-line button:has-text("More…")');
    await page.waitForTimeout(300);
    await snap(page, "menu-wide-light");
    console.log("   ", await frame.locator('[role="menu"] [role="menuitem"]').allTextContents());
    await page.keyboard.press("Escape");
  });
  await check("started from it: today's date is in, the first blank is chosen, Tab goes on, and it is saved", async () => {
    await frame.click('.tpl-start:has-text("Weekly review")');
    await frame.waitForFunction(() => { const ta = document.querySelector("textarea.body"); return ta?.value.slice(ta.selectionStart, ta.selectionEnd) === "{Mood}"; });
    assert.match(await value(frame), new RegExp(`^# Weekly review ${short}\n`));
    assert.doesNotMatch(await value(frame), /\[x\]/);
    await frame.waitForSelector(".fill-strip");
    await page.waitForTimeout(300);
    await snap(page, "fill-wide-light");
    await page.keyboard.type("Rested");
    await page.keyboard.press("Tab");
    assert.equal(await chosen(frame), "{Wins}");
    await page.keyboard.press("Shift+Tab");
    assert.equal(await chosen(frame), "{Visits}");
    await page.keyboard.press("Tab");
    assert.equal(await chosen(frame), "{Wins}");
    await page.keyboard.type("Moved in");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Slept well");
    assert.match(await value(frame), /- Moved in\n- Slept well\n/);
    // In a list Tab is the list's again, away from a blank.
    await page.keyboard.press("Tab");
    assert.match(await value(frame), /- Moved in\n {2}- Slept well\n/);
  });
  await check("the text box's own Undo takes back each step; with no blank left Tab is itself again", async () => {
    await page.keyboard.press("Control+z");
    assert.match(await value(frame), /- Moved in\n- Slept well\n/);
    await frame.click('.fill-strip button:has-text("Next")');
    assert.equal(await chosen(frame), "{Calls}");
    await page.keyboard.type("7"); await page.keyboard.press("Tab");
    assert.equal(await chosen(frame), "{Visits}");
    await page.keyboard.type("3");
    await frame.waitForSelector(".fill-strip", { state: "detached" });
    await frame.waitForSelector("text=Saved");
    await page.keyboard.press("Tab");
    assert.notEqual(await frame.evaluate(() => document.activeElement?.className), "body");
  });
  await check("one note on its own: labels keep, the client is one blank in two places", async () => {
    await frame.locator('.list .item:has-text("Kickoff with Northwind")').first().click();
    await frame.waitForFunction(() => document.querySelector("textarea.body")?.value.startsWith("# Kickoff"));
    await frame.click('.editor-actions [aria-label="More"]');
    await page.waitForTimeout(250);
    await snap(page, "more-menu");
    await frame.click('[role="menuitem"]:has-text("Make a template")');
    await frame.waitForSelector(".tpl-paper");
    console.log("   ", await parts(frame), await frame.locator(".mini-sheet input").inputValue());
    assert.deepEqual(await parts(frame), ["Client", short, "Client", short, "Time", "Budget", "Date"]);
    await page.waitForTimeout(300);
    await snap(page, "make-alone-light");
    await frame.click('button:has-text("Save template")');
    await frame.waitForSelector(".tpl-paper", { state: "detached" });
    await page.keyboard.press("Control+n");
    await frame.click('.tpl-start:has-text("Kickoff")');
    await frame.waitForFunction(() => { const ta = document.querySelector("textarea.body"); return ta?.value.slice(ta.selectionStart, ta.selectionEnd) === "{Client}"; });
    await page.keyboard.type("Fabrikam");
    await frame.waitForFunction(() => document.querySelector("textarea.body")?.value.includes("Client: Fabrikam"));
    await page.keyboard.type(" Ltd"); await page.keyboard.press("Tab");
    assert.match(await value(frame), /# Kickoff with Fabrikam Ltd, .*\n\nClient: Fabrikam Ltd\n/);
    assert.equal(await chosen(frame), "{Time}");
    await page.keyboard.press("Escape");
    await frame.waitForSelector(".fill-strip", { state: "detached" });
  });
  await check("looking after them: edit the text, rename, delete with Undo", async () => {
    await page.keyboard.press("Control+n");
    await frame.click('.tpl-line button:has-text("More…")');
    await frame.click('[role="menuitem"]:has-text("Manage your templates")');
    await frame.waitForSelector(".tpl-list");
    await page.waitForTimeout(300);
    await snap(page, "manage-light");
    await frame.click('[aria-label="Edit Weekly review"]');
    await frame.waitForSelector("#tpl-text");
    await page.waitForTimeout(300);
    await snap(page, "edit-light");
    await frame.locator(".mini-sheet input").fill("Friday review");
    await frame.click('button:has-text("Save changes")');
    await frame.waitForSelector('.tpl-list b:text-is("Friday review")');
    await frame.click('[aria-label="Delete Friday review"]');
    await frame.waitForSelector(".tpl-gone");
    assert.equal(await frame.evaluate(() => document.activeElement?.textContent), "Undo");
    await snap(page, "deleted-light");
    await page.keyboard.press("Enter");
    await frame.waitForSelector('.tpl-list b:text-is("Friday review")');
    await page.keyboard.press("Escape");
  });
  await check("templates are in no list, search, to-do or widget", async () => {
    const all = JSON.stringify([await act("notes.list.v1", {}), await act("notes.search.v1", { query: "Friday review" }), await act("notes.todos.open.v1", {})]);
    assert.doesNotMatch(all, /Friday review|\{Mood\}|\{Wins\}/);
    await page.close();
  });
  await check("dark, and narrow in both", async () => {
    for (const [theme, w] of [["dark", 1100], ["light", 380], ["dark", 380]]) {
      const v = await t.open(APP, { params: { noteId: id }, settings: on, theme, w, h: 760 });
      const name = (s) => `${s}-${w === 380 ? "narrow" : "wide"}-${theme}`;
      await v.frame.waitForSelector("textarea.body");
      await v.page.waitForTimeout(400);
      await v.frame.click('.editor-actions [aria-label="More"]');
      await v.frame.click('[role="menuitem"]:has-text("Make a template")');
      await v.frame.waitForSelector(".tpl-paper"); await v.page.waitForTimeout(400);
      await snap(v.page, name("make"));
      assert.ok(await v.frame.evaluate(() => { const b = document.querySelector(".mini-sheet .db"); return b.scrollWidth <= b.clientWidth; }));
      await v.page.keyboard.press("Escape");
      await v.page.keyboard.press("Control+n");
      await v.frame.waitForSelector(".tpl-line"); await v.page.waitForTimeout(400);
      await snap(v.page, name("line"));
      await v.frame.click('.tpl-start:has-text("Friday review")');
      await v.frame.waitForSelector(".fill-strip"); await v.page.waitForTimeout(400);
      await snap(v.page, name("fill"));
      await v.page.keyboard.press("Control+n");
      await v.frame.click('.tpl-line button:has-text("More…")');
      await v.frame.click('[role="menuitem"]:has-text("Manage your templates")');
      await v.frame.click('[aria-label="Edit Friday review"]'); await v.page.waitForTimeout(400);
      await snap(v.page, name("edit"));
      await v.page.close();
    }
  });
} finally {
  await t.close();
}
done(t.errors);
