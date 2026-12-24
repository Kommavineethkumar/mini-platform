// "Lists you keep" (Labs, Notes setting `labsKeptLists`) against the built package and host: keeping what is showing, its count, two
// tags, a new note that belongs, update, rename and delete with Undo; together with Tidy your tags (a tag renamed, taken off and put
// back) and Pick several notes; every Notes lab on at once; narrow, dark, more than ten lists, 500 notes.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.notes", on = { labsKeptLists: true };
const both = { ...on, labsTags: true, labsPickNotes: true };
const every = Object.fromEntries(JSON.parse(readFileSync(new URL("../../apps/notes/manifest.json", import.meta.url), "utf8")).settings.filter((x) => x.title?.startsWith("Labs:") && x.type === "boolean").map((x) => [x.key, true]));
const t = await setup();
const act = async (action, input = {}) => {
  const r = await (await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) })).json();
  assert.equal(r.status, "ok", JSON.stringify(r));
  return r.output;
};
const ids = {};
const make = async (text, kind) => { const { id } = await act("notes.create.v1", { text, ...(kind ? { kind } : {}) }); ids[text.split("\n")[0].replace(/^# /, "")] ??= id; return id; };
const textOf = async (name) => (await act("notes.get.v1", { id: ids[name] })).note.text;
const until = async (what, ok) => { for (let i = 0; i < 80; i++) { if (await ok()) return; await new Promise((r) => setTimeout(r, 100)); } assert.fail(what); };
const titles = (frame) => frame.locator(".list .item .title").allTextContents();
const chip = (frame, tag) => frame.locator(".tags button.chip").filter({ hasText: new RegExp(`^#${tag}\\d*$`) });
const focus = (frame) => frame.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent ?? "");

const row = (frame, title) => frame.locator(".item", { has: frame.locator(`.title:text-is("${title}")`) });
/** One change on the Tags page, from the tag's menu up to its review. */
const review = async (frame, tag, item, to) => {
  await frame.click(`button[aria-label="More for #${tag}"]`);
  await frame.click(`[role="menuitem"]:has-text("${item}")`);
  if (to) await frame.fill(".tags-dialog input[type=text], .tags-dialog input:not([type])", to);
  await frame.waitForSelector(".tags-dialog .df .btn:last-child:not([disabled])");
};
const go = async (frame) => { await frame.click(".tags-dialog .df .btn:last-child"); await frame.waitForSelector(".tags-dialog", { state: "detached" }); };

const NOTES = [
  ["# Reading list\n\nThe one about bridges, then the one about gardens. #books"],
  ["# Letter to neighbours\n\nTell them about the noise in March. #home"],
  ["# Garden plan\n\nRoses by the wall, herbs near the door. #home/garden"],
  ["# Kitchen shelves\n\nOak, two metres. Ask #theo before ordering. #home #kitchen"],
  ["# Tiles from Lisbon\n\nBlue, hand painted, sold by the square metre. #kitchen", "clip"],
  ["# Lisbon by tram\n\nThe 28 goes past the tile museum. #travel", "clip"],
  ["# Weekly meeting, 3 December\n\nWe agreed the launch week.\n\n- [ ] Send the notes round\n\n#meetings #work"],
  ["# Weekly meeting, 10 December\n\nBudget first, then the launch.\n\n- [x] Book the room\n\n#meeting #work"],
  ["# Planning meeting\n\nWho does what until spring. #meeting #work"],
  ["# Call with the printer\n\nThey need the files by Friday. #to-do #work"],
  ["# Launch checklist\n\n- [ ] Book the photographer\n- [ ] Draft the invitation\n- [x] Choose the week\n\n#work #launch"],
  ["# Invoice for the studio\n\nSent on the first, paid within thirty days.\n\n- [ ] Ask about the deposit #todo\n\nThe code is `#work-14`, see https://studio.example.com/bills#work\n\n#work"],
];

try {
  await t.host.install?.(APP);
  for (const [text, kind] of NOTES) await make(text, kind);

  await check("off: a tag filters as it always did, and nothing else is there", async () => {
    const { page, frame } = await t.open(APP, { w: 1160, h: 760 });
    await chip(frame, "work").click();
    await frame.waitForSelector('button:has-text("Clear filter")');
    assert.equal(await frame.locator('.look-acts, .kept-head').count(), 0);
    await page.close();
  });

  const { page, frame } = await t.open(APP, { settings: on, w: 1160, h: 760 });
  await check("a tag and a quick filter, kept in one press under a name of their own", async () => {
    await chip(frame, "work").click();
    await frame.click('.quick button:has-text("With to-dos")');
    await frame.waitForSelector('.look-acts button:has-text("Keep this list")');
    await snap(page, "keep-offer-light");
    await frame.click('.look-acts button:has-text("Keep this list")');
    await frame.waitForSelector(".kept-name");
    assert.equal(await frame.inputValue(".kept-name"), "#work with to-dos");
    await snap(page, "keep-named-light");
    await page.keyboard.press("Enter");
    await frame.waitForSelector(".kept-line h2");
    assert.match(await focus(frame), /^More for the list/);
    await frame.waitForFunction(() => /3$/.test([...document.querySelectorAll(".rail-group button")].find((b) => b.textContent.includes("with to-dos"))?.textContent ?? ""));
    assert.equal((await titles(frame)).length, 3);
    await snap(page, "kept-wide-light");
  });

  await check("a search is kept with its own name, and a press goes between lists", async () => {
    await frame.click('.rail-row:has-text("All notes")');
    assert.equal(await frame.locator(".kept-head").count(), 0);
    assert.equal((await titles(frame)).length, NOTES.length);
    await frame.fill(".list-head input", "Lisbon");
    await frame.click('.shelf-rail .rail-row:has-text("Clips")');
    await frame.click('.look-acts button:has-text("Keep this list")');
    assert.equal(await frame.inputValue(".kept-name"), "“Lisbon” in clips");
    await frame.fill(".kept-name", "Lisbon clips");
    await page.keyboard.press("Enter");
    await frame.waitForFunction(() => /^Lisbon clips2$/.test([...document.querySelectorAll(".rail-group button")].find((b) => b.textContent.includes("Lisbon clips"))?.textContent ?? ""));
    await frame.click('.rail-row:has-text("#work with to-dos")');
    await frame.waitForSelector('.kept-line h2:text-is("#work with to-dos")');
    assert.equal(await frame.inputValue(".list-head input"), "");
    assert.equal((await titles(frame)).length, 3);
  });

  await check("filters changed: update it, with Undo", async () => {
    await frame.click('.quick button:has-text("With to-dos")');
    await frame.waitForSelector(".kept-changed");
    await snap(page, "changed-light");
    await frame.click('button:has-text("Update list")');
    await frame.waitForSelector('.kept-line h2:text-is("#work")');
    await frame.click('.links-notice button:has-text("Undo")');
    await frame.waitForSelector('.kept-line h2:text-is("#work with to-dos")');
    assert.equal((await titles(frame)).length, 3);
  });

  await check("a second tag narrows it to notes that have both", async () => {
    await frame.click('.rail-row:has-text("All notes")');
    await chip(frame, "work").click();
    await frame.click('button:has-text("Also tagged…")');
    await frame.waitForSelector('[role="menuitem"]:has-text("#meeting")');
    await page.waitForTimeout(200);
    await snap(page, "also-tagged-light");
    await frame.click('[role="menuitem"]:text-matches("^#meeting, 2$")');
    assert.deepEqual((await titles(frame)).sort(), ["Planning meeting", "Weekly meeting, 10 December"]);
    await frame.click('.look-acts button:has-text("Keep this list")');
    assert.equal(await frame.inputValue(".kept-name"), "#work and #meeting");
    await page.keyboard.press("Escape");
  });

  await check("New note here has the list's tags, saves nothing until something is typed, and joins the list", async () => {
    const before = (await act("notes.list.v1")).notes.length;
    await frame.click('.list-head button[aria-label="New note tagged #work #meeting"]');
    const ta = frame.locator("textarea.body");
    await ta.waitFor();
    assert.equal(await ta.inputValue(), "\n\n#work #meeting");
    await page.waitForTimeout(900);
    assert.equal((await act("notes.list.v1")).notes.length, before);
    await snap(page, "new-note-light");
    await page.keyboard.type("Meeting about spring");
    await frame.waitForSelector('.item .title:text-is("Meeting about spring")');
    await frame.waitForFunction(() => /3$/.test([...document.querySelectorAll(".rail-group button")].find((b) => b.textContent.includes("#work and #meeting"))?.textContent ?? ""));
    ids["Meeting about spring"] = (await act("notes.list.v1")).notes.find((n) => n.title === "Meeting about spring").id;
  });

  await check("delete a list, with Undo", async () => {
    await frame.click(".kept-more .ib");
    await frame.waitForSelector('[role="menuitem"]:has-text("Delete list")');
    await page.waitForTimeout(200);
    await snap(page, "list-menu-light");
    await frame.click('[role="menuitem"]:has-text("Delete list")');
    await frame.waitForSelector('.links-notice:has-text("is deleted")');
    assert.equal(await frame.locator('.rail-row:has-text("#work and #meeting")').count(), 0);
    assert.equal((await titles(frame)).length, 3);
    await snap(page, "deleted-light");
    await frame.click('.links-notice button:has-text("Undo")');
    await frame.waitForSelector('.rail-row:has-text("#work and #meeting")');
  });

  await check("a list that finds nothing says so kindly", async () => {
    await act("notes.update.v1", { id: ids["Tiles from Lisbon"], text: "# Tiles from the coast\n\nBlue. #kitchen" });
    await act("notes.update.v1", { id: ids["Lisbon by tram"], text: "# By tram\n\nThe 28 goes past the museum. #travel" });
    await frame.click('.rail-row:has-text("Lisbon clips")');
    await frame.waitForSelector('.list :text("Nothing here right now")');
    await snap(page, "nothing-light");
  });
  await page.close();

  await check("a tag renamed on the Tags page: the lists follow, and its Undo puts them back", async () => {
    const v = await t.open(APP, { settings: both, w: 1160, h: 760 });
    await v.frame.click('.rail-row:has-text("#work with to-dos")');
    await v.frame.click(".tags-way button");
    await v.frame.waitForSelector(".tag-open");
    await snap(v.page, "tags-beside-list-light");
    await review(v.frame, "work", "Rename", "job");
    await go(v.frame);
    await v.frame.waitForSelector('.tags-page :text("#work is now #job in")');
    await v.frame.waitForSelector('.kept-line h2:text-is("#job with to-dos")');
    await v.frame.waitForSelector('.rail-row:has-text("#job and #meeting")');
    assert.equal((await titles(v.frame)).length, 3);
    await v.page.waitForTimeout(400);
    await snap(v.page, "tag-renamed-light");
    await v.frame.click('.tags-page button:has-text("Undo")');
    await v.frame.waitForSelector('.kept-line h2:text-is("#work with to-dos")');
    await v.frame.waitForSelector('.rail-row:has-text("#work and #meeting")');
    assert.ok((await textOf("Launch checklist")).includes("#work #launch"));

    // Taken off everywhere: the list says why it is empty, and is right again after Undo.
    await v.frame.click('.rail-row:has-text("#work and #meeting")');
    await review(v.frame, "meeting", "Take it off all notes");
    await go(v.frame);
    await v.frame.waitForSelector('.list :text("No note has #meeting.")');
    await v.page.waitForTimeout(400);
    await snap(v.page, "tag-off-light");
    await v.frame.click('.tags-page button:has-text("Undo")');
    await v.frame.waitForFunction(() => document.querySelectorAll(".list .item .title").length === 3);

    await v.frame.click('button[aria-label="More for #kitchen"]');
    await v.frame.click('[role="menuitem"]:has-text("Show in the notes list")');
    await v.frame.waitForSelector(".tags-page", { state: "detached" });
    assert.deepEqual((await titles(v.frame)).sort(), ["Kitchen shelves", "Tiles from the coast"]);
    assert.equal(await v.frame.locator(".kept-head").count(), 0);
    await v.page.close();
  });

  await check("picking works on what a kept list shows", async () => {
    const v = await t.open(APP, { settings: both, w: 1160, h: 760 });
    await v.frame.click('.rail-row:has-text("#work and #meeting")');
    await row(v.frame, "Planning meeting").focus();
    await v.page.keyboard.press("Control+a");
    await v.frame.waitForSelector('.pick-bar:has-text("3 picked"), .pick-bar:has-text("3 notes")');
    await v.page.waitForTimeout(300);
    await snap(v.page, "pick-in-list-light");
    await v.frame.click('.pick-bar button:has-text("Pin")');
    await v.frame.waitForSelector(".pick-result");
    await v.page.waitForTimeout(400);
    await snap(v.page, "pick-done-light");
    await v.frame.click('.pick-foot button:has-text("Undo")');
    await until("not unpinned", async () => !(await act("notes.get.v1", { id: ids["Planning meeting"] })).note.pinned);
    await v.page.close();
  });

  await check("every Notes lab on at once", async () => {
    for (const [theme, w] of [["light", 1160], ["dark", 1160], ["light", 380], ["dark", 300]]) {
      const v = await t.open(APP, { settings: every, theme, w, h: 860 });
      if (w >= 760) await v.frame.click('.rail-row:has-text("#work with to-dos")');
      else { await v.frame.click(".picker-btn"); await v.frame.click('[role="menuitem"]:has-text("#work with to-dos")'); }
      await v.frame.waitForSelector(".kept-more");
      await v.page.waitForTimeout(400);
      await snap(v.page, `every-${w}-${theme}`);
      await v.frame.locator(".list .item").first().focus();
      await v.page.keyboard.press("Control+a");
      await v.frame.waitForSelector(".pick-bar");
      await v.frame.click('.quick button:has-text("With to-dos")');
      await v.frame.waitForSelector(".kept-changed");
      await v.frame.locator(".list .item").first().focus();
      await v.page.keyboard.press("Space");
      await v.page.waitForTimeout(400);
      await snap(v.page, `every-pick-${w}-${theme}`);
      if (w >= 760) {
        await v.page.keyboard.press("Escape");
        await v.frame.click('button:has-text("Clear")');
        await v.frame.click('.rail-row:has-text("#work and #meeting")');
        await v.frame.click('.list-head button[aria-label="New note tagged #work #meeting"]');
        await v.page.waitForTimeout(400);
        await snap(v.page, `every-new-${w}-${theme}`);
      }
      assert.ok(await v.frame.evaluate(() => { const l = document.querySelector(".notes .list"); return l.scrollWidth <= l.clientWidth; }), `overflows at ${w}`);
      await v.page.close();
    }
  });

  await check("dark, narrow and in between", async () => {
    for (const [theme, w] of [["dark", 1160], ["light", 380], ["dark", 380], ["light", 300], ["light", 700]]) {
      const v = await t.open(APP, { settings: on, theme, w, h: 760 });
      if (w >= 760) await v.frame.click('.rail-row:has-text("#work with to-dos")');
      else {
        await v.frame.click(".picker-btn");
        await v.frame.waitForSelector('[role="menuitem"]:has-text("#work with to-dos, 3")');
        await v.page.waitForTimeout(200);
        await snap(v.page, `picker-${w}-${theme}`);
        await v.frame.click('[role="menuitem"]:has-text("#work with to-dos")');
      }
      await v.frame.waitForSelector(".kept-more");
      await v.page.waitForTimeout(300);
      await snap(v.page, `kept-${w}-${theme}`);
      await v.frame.click('.quick button:has-text("With to-dos")');
      await v.frame.waitForSelector(".kept-changed");
      await snap(v.page, `changed-${w}-${theme}`);
      await v.page.close();
    }
  });

  await check("more than ten lists, long names, 500 notes: nothing waits for the counts", async () => {
    for (let i = 0; i < 480; i += 4) await Promise.all(Array.from({ length: 4 }, (_, j) => { const k = i + j; return act("notes.create.v1", { text: `# Page ${k}\n\n${"Some words about the harbour and the museum in the rain. ".repeat(20)}\n\n${k % 5 ? "" : "- [ ] Look again\n\n"}#area${k % 12} #work` }); }));
    const v = await t.open(APP, { settings: on, w: 1160, h: 900 });
    await v.frame.waitForSelector(".rail-group");
    for (let i = 0; i < 12; i++) {
      await v.frame.click('.rail-row:has-text("All notes")');
      await v.frame.fill(".list-head input", `museum page ${i}`);
      await v.frame.click('.look-acts button:has-text("Keep this list")');
      await v.frame.fill(".kept-name", i === 11 ? "Averyveryverylongnamewithoutanyspacesinitatallthatgoesonand" : `Museum ${i + 1}`);
      await v.page.keyboard.press("Enter");
    }
    await v.frame.waitForSelector('.rail-row:has-text("Show all 15")');
    await v.frame.click('.rail-row:has-text("All notes")');
    await v.page.waitForTimeout(1200);
    await snap(v.page, "many-lists-light");
    await v.frame.click('.rail-row:has-text("Show all 15")');
    await v.frame.waitForFunction(() => /^#work with to-dos\d+$/.test([...document.querySelectorAll(".rail-group button")].find((b) => b.textContent.includes("#work with"))?.textContent ?? ""));
    const said = await v.frame.locator('.rail-row:has-text("#work with to-dos") .rail-count').textContent();
    await v.frame.click('.rail-row:has-text("#work with to-dos")');
    await v.page.waitForTimeout(600);
    assert.equal(Number(said), (await titles(v.frame)).length);
    const pause = (ms) => v.frame.evaluate(async (len) => { let longest = 0, last = performance.now(); const end = last + len; while (performance.now() < end) { await new Promise((r) => setTimeout(r, 0)); const now = performance.now(); longest = Math.max(longest, now - last); last = now; } return longest; }, ms);
    await v.frame.click('.rail-row:has-text("Museum 3")');
    console.log(`    longest pause while it counts 15 lists over 490 notes: ${(await pause(1500)).toFixed(0)} ms`);
    await v.page.close();
  });
} finally { await t.close(); }
done(t.errors);
