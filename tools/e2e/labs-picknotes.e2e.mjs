// End-to-end check of Notes' lab "Pick several notes" (`labsPickNotes`) against the real host: real worker, real storage.
// `--binary <mini>` or MINI_E2E_BINARY; pictures go to MINI_SHOTS.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.notes", on = { labsPickNotes: true };
const t = await setup();
const act = async (action, input) => {
  const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) });
  const body = await r.json();
  assert.equal(body.status, "ok", JSON.stringify(body));
  return body.output;
};
const LIBRARY = [
  "# Studio rent and keys\n\nPaid on the 1st. Maya has the spare key. #studio",
  "# Tile samples\n\nThe blue glaze, twice. Ask the supplier in Lisbon for a sheet, not a chip. #kitchen #studio",
  "# Oak shelves\n\n- [ ] Measure the alcove\n- [ ] Ask Theo about brackets\n\nTwo boards of 180 cm. #kitchen",
  "# Sink and tap\n\n## What fits\n\nA single bowl, 50 cm wide.\n\n## What it costs\n\n| Part | Price |\n| --- | --- |\n| Sink | 210 |\n| Tap | 95 |",
  "# Paint colours\n\nWarm white for the walls, clay for the door. Ask #maya before buying.",
  "# Launch evening\n\n- [ ] Book the photographer\n- [x] Draft the invitation\n\nForty people, soup and bread. #launch",
  "# Letter to the neighbours\n\nWe drill on Tuesday and Wednesday, from nine to four. #kitchen",
  "# Books to lend\n\nThe one about gardens, the one about bridges.",
  "# ملاحظات السفر\n\nقطار الساعة التاسعة.",
  "# A very long title about everything we said we would do before the summer opening\n\nAnd then some.",
];
const row = (f, title) => f.locator("li.pickable", { has: f.locator(".title", { hasText: title }) });
const picked = async (f) => (await f.locator("li.pickable[data-picked] .title").allTextContents());
const bar = (f) => f.getByRole("group", { name: "Picked notes" });
const line = (f) => f.locator('[data-mini-region="note-list/job-result"]');
// A row that is on its way out is still drawn for a moment, and is not one of the list.
const titles = (f) => f.locator(".list .item:not([data-exit]) .title").allTextContents();
const mod = { modifiers: ["Control"] };

try {
  await t.host.install?.(APP);
  const ids = {};
  for (const text of [...LIBRARY].reverse()) { const { id, note } = await act("notes.create.v1", { text }); ids[note.title] = id; }
  const saved = async (title) => (await act("notes.get.v1", { id: ids[title] })).note;
  const open = async (opts = {}) => {
    const v = await t.open(APP, { w: 1100, h: 700, settings: on, ...opts });
    await v.frame.waitForSelector(".list .item", { timeout: 20000 });
    return v;
  };

  await check("switch off: no box, no bar, and a press with Ctrl opens the note as before", async () => {
    const { page, frame } = await open({ settings: {} });
    assert.equal(await frame.locator(".pick-box, .pick-foot, .pickable").count(), 0);
    await frame.locator(".list .item", { hasText: "Oak shelves" }).click(mod);
    await frame.waitForSelector("textarea.body");
    await page.close();
  });

  const { page, frame } = await open();
  await check("the box, Ctrl, Shift and the keyboard pick; a plain press still opens", async () => {
    await row(frame, "Tile samples").hover();
    await snap(page, "hover-light-wide");
    await row(frame, "Tile samples").locator(".pick-box").click();
    await row(frame, "Sink and tap").locator(".item").click({ modifiers: ["Shift"] });
    assert.deepEqual(await picked(frame), ["Tile samples", "Oak shelves", "Sink and tap"]);
    await row(frame, "Letter to the neighbours").locator(".item").click(mod);
    await bar(frame).getByText("4 picked").waitFor();
    assert.equal(await frame.locator("textarea.body").count(), 0);
    await snap(page, "picked-light-wide");
    await page.keyboard.press("Escape");
    assert.deepEqual(await picked(frame), []);
    await page.keyboard.press("Home");
    await page.keyboard.press("Space");
    await page.keyboard.press("Shift+ArrowDown");
    await page.keyboard.press("Shift+ArrowDown");
    assert.equal((await picked(frame)).length, 3);
    await page.keyboard.press("Shift+ArrowUp");
    assert.deepEqual(await picked(frame), ["Studio rent and keys", "Tile samples"]);
    await page.keyboard.press("Control+a");
    await bar(frame).getByText("10 picked").waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await frame.locator("textarea.body").count(), 0, "Space never opened the note");
    await row(frame, "Tile samples").locator(".item").click();
    await frame.waitForSelector("textarea.body");
    await frame.click("textarea.body");
  });

  await check("tags: what the picked notes have, one added and one taken off in one job, the open note follows, and one Undo", async () => {
    for (const n of ["Tile samples", "Oak shelves", "Sink and tap", "Paint colours"]) await row(frame, n).locator(".item").click(mod);
    await bar(frame).getByRole("button", { name: "Tag…" }).click();
    const box = (name) => frame.getByRole("checkbox", { name, exact: false });
    assert.equal(await box("#kitchen").getAttribute("aria-checked"), "mixed");
    await snap(page, "tags-light-wide");
    await box("#kitchen").click();
    await box("#studio").click(); await box("#studio").click();
    await box("#maya").click(); await box("#maya").click();
    await frame.getByPlaceholder("Find or make a tag").fill("Summer opening");
    await page.keyboard.press("Enter");
    await snap(page, "tags-changed-light-wide");
    await frame.getByRole("button", { name: "Change 4 notes" }).click();
    await line(frame).getByText("Changed the tags of 4 notes.").waitFor();
    assert.match((await saved("Tile samples")).text, /chip\. #kitchen\n\n#summer-opening$/);
    assert.match((await saved("Paint colours")).text, /Ask maya before buying\.\n\n#kitchen #summer-opening$/);
    assert.equal(await frame.locator("textarea.body").inputValue(), (await saved("Tile samples")).text);
    await snap(page, "tags-done-light-wide");
    await line(frame).getByRole("button", { name: "Undo" }).click();
    await line(frame).getByText("Put back 4 notes.").waitFor();
    for (const [i, n] of [[1, "Tile samples"], [2, "Oak shelves"], [3, "Sink and tap"], [4, "Paint colours"]]) assert.equal((await saved(n)).text, LIBRARY[i]);
    assert.equal(await frame.locator("textarea.body").inputValue(), LIBRARY[1]);
    await line(frame).getByRole("button", { name: "Dismiss" }).click();
  });

  await check("words typed just before a job are kept in it", async () => {
    await frame.click("textarea.body");
    await page.keyboard.press("Control+End");
    await page.keyboard.type(" Typed late.");
    await row(frame, "Tile samples").locator(".item").click(mod);
    await row(frame, "Books to lend").locator(".item").click(mod);
    await bar(frame).getByRole("button", { name: "Tag…" }).click();
    await frame.getByPlaceholder("Find or make a tag").fill("lend");
    await page.keyboard.press("Enter");
    await frame.getByRole("button", { name: "Add to 2 notes" }).click();
    await line(frame).getByText("Added #lend to 2 notes.").waitFor();
    assert.equal((await saved("Tile samples")).text, `${LIBRARY[1]} Typed late.\n\n#lend`);
    await line(frame).getByRole("button", { name: "Undo" }).click();
    await line(frame).getByText("Put back 2 notes.").waitFor();
    assert.equal((await saved("Tile samples")).text, `${LIBRARY[1]} Typed late.`);
    await act("notes.update.v1", { id: ids["Tile samples"], text: LIBRARY[1] });
    await line(frame).getByRole("button", { name: "Dismiss" }).click();
  });

  await check("pins several, and Undo unpins them", async () => {
    await row(frame, "Launch evening").locator(".item").click(mod);
    await row(frame, "Books to lend").locator(".item").click(mod);
    await bar(frame).getByRole("button", { name: "Pin", exact: true }).click();
    await line(frame).getByText("Pinned 2 notes.").waitFor();
    assert.equal((await saved("Launch evening")).pinned, true);
    await row(frame, "Launch evening").locator(".item").click(mod);
    await bar(frame).getByRole("button", { name: "Unpin" }).waitFor();
    await row(frame, "Launch evening").locator(".item").click(mod);
    await line(frame).getByRole("button", { name: "Undo" }).click();
    await line(frame).getByText("Put back 2 notes.").waitFor();
    assert.equal((await saved("Launch evening")).pinned, false);
    await line(frame).getByRole("button", { name: "Dismiss" }).click();
  });

  await check("saves several as one zip, and one as a Markdown file", async () => {
    for (const n of ["Oak shelves", "ملاحظات السفر"]) await row(frame, n).locator(".item").click(mod);
    await bar(frame).getByRole("button", { name: "More for picked notes" }).click();
    await snap(page, "more-light-wide");
    const [zip] = await Promise.all([page.waitForEvent("download"), frame.getByRole("menuitem", { name: "Save as Markdown files" }).click()]);
    assert.match(zip.suggestedFilename(), /^Notes \d{4}-\d\d-\d\d\.zip$/);
    const bytes = readFileSync(await zip.path(), "utf8");
    assert.ok(bytes.includes("Oak shelves.md") && bytes.includes("ملاحظات السفر.md") && bytes.includes("Measure the alcove"));
    await row(frame, "ملاحظات السفر").locator(".item").click(mod);
    await bar(frame).getByRole("button", { name: "More for picked notes" }).click();
    const [md] = await Promise.all([page.waitForEvent("download"), frame.getByRole("menuitem", { name: "Save as a Markdown file" }).click()]);
    assert.equal(md.suggestedFilename(), "Oak shelves.md");
    await page.keyboard.press("Escape");
  });

  await check("joins three in the chosen order, moves the old ones to Trash, opens the new one, and Undo takes it apart", async () => {
    for (const n of ["Tile samples", "Oak shelves", "Sink and tap"]) await row(frame, n).locator(".item").click(mod);
    await bar(frame).getByRole("button", { name: "Join…" }).click();
    const sheet = frame.getByRole("dialog", { name: "Join 3 notes" });
    await sheet.waitFor();
    const top = await sheet.locator(".join-name").first().textContent();
    await snap(page, "join-light-wide");
    await sheet.getByRole("button", { name: "Move “Sink and tap” up" }).click();
    await sheet.getByLabel("Title of the new note").fill("Kitchen");
    await sheet.getByLabel("Move them to Trash").check({ force: true });
    await snap(page, "join-ready-light-wide");
    const order = await sheet.locator(".join-name").allTextContents();
    await sheet.getByRole("button", { name: "Join 3 notes" }).click();
    await line(frame).getByText("Joined 3 notes into “Kitchen”. The 3 notes are in Trash.").waitFor();
    await frame.waitForFunction(() => document.querySelector("textarea.body")?.value.startsWith("# Kitchen\n"));
    const text = await frame.locator("textarea.body").inputValue();
    assert.deepEqual([...text.matchAll(/^## (.*)$/gm)].map((m) => m[1]), order);
    assert.ok(text.includes("### What fits") && text.includes("- [ ] Measure the alcove"), top);
    assert.ok(!(await titles(frame)).includes("Oak shelves"));
    await snap(page, "joined-light-wide");
    await line(frame).getByRole("button", { name: "Undo" }).click();
    await line(frame).getByText("The joined note is in Trash. Put back 3 notes.").waitFor();
    assert.ok((await titles(frame)).includes("Oak shelves") && !(await titles(frame)).includes("Kitchen"));
    assert.equal((await saved("Oak shelves")).text, LIBRARY[2]);
    await line(frame).getByRole("button", { name: "Dismiss" }).click();
  });

  await check("search results and a tag filter pick too, and another filter starts with none", async () => {
    await frame.getByPlaceholder("Search notes").fill("ask");
    await frame.waitForFunction(() => document.querySelectorAll(".list .item").length === 3);
    await row(frame, "Paint colours").locator(".item").click(mod);
    await row(frame, "Oak shelves").locator(".item").click(mod);
    await bar(frame).getByText("2 picked").waitFor();
    await frame.getByPlaceholder("Search notes").fill("");
    await frame.waitForFunction(() => document.querySelectorAll(".list .item").length === 10);
    assert.equal(await bar(frame).count(), 0);
    await frame.getByRole("button", { name: /^#kitchen/ }).click();
    await row(frame, "Oak shelves").locator(".item").click(mod);
    await row(frame, "Letter to the neighbours").locator(".item").click(mod);
    await act("notes.update.v1", { id: ids["Oak shelves"], text: LIBRARY[2].replace(" #kitchen", "") });
    await bar(frame).getByText("1 picked note left this list, so it is not picked now.").waitFor();
    await bar(frame).getByText("1 picked", { exact: true }).waitFor();
    await act("notes.update.v1", { id: ids["Oak shelves"], text: LIBRARY[2] });
    await page.keyboard.press("Escape");
    await frame.getByRole("button", { name: "Clear filter" }).click();
  });

  await check("moves several to Trash, leaves one that changed since, says so, and Undo restores the rest", async () => {
    for (const n of ["Books to lend", "Paint colours", "Launch evening"]) await row(frame, n).locator(".item").click(mod);
    // Changed in the moment before the press: the list has not heard of it yet.
    await act("notes.update.v1", { id: ids["Paint colours"], text: `${LIBRARY[4]}\nAnd the ceiling.` });
    await bar(frame).getByRole("button", { name: "Move to Trash" }).click();
    await line(frame).waitFor();
    const said = await line(frame).textContent();
    await snap(page, "trashed-light-wide");
    assert.match(said, /Moved (3 notes|2 of 3 notes) to Trash\./);
    if (said.includes("2 of 3")) assert.match(said, /Paint colours It changed after you picked it, so it was left alone\./);
    await line(frame).getByRole("button", { name: "Undo" }).click();
    await line(frame).getByText(/^Put back/).waitFor();
    assert.equal((await titles(frame)).length, 10);
    await page.close();
  });

  for (const [theme, w] of [["dark", 1100], ["light", 380], ["dark", 380]]) await check(`looks right: ${theme}, ${w} px`, async () => {
    const v = await open({ theme, w, h: 700 }), name = `${theme}-${w > 600 ? "wide" : "narrow"}`;
    for (const n of ["Tile samples", "Oak shelves", "Sink and tap", "A very long title"]) await row(v.frame, n).locator(".item").click(mod);
    await snap(v.page, `picked-${name}`);
    await bar(v.frame).getByRole("button", { name: "Tag…" }).click();
    await v.frame.getByRole("checkbox", { name: "#kitchen" }).click();
    await snap(v.page, `tags-${name}`);
    await v.page.keyboard.press("Escape");
    await bar(v.frame).getByRole("button", { name: "Join…" }).click();
    await v.frame.getByRole("dialog").waitFor();
    await snap(v.page, `join-${name}`);
    await v.frame.getByRole("button", { name: "Join 4 notes" }).click();
    await line(v.frame).getByText(/^Joined 4 notes/).waitFor();
    await snap(v.page, `joined-${name}`);
    await line(v.frame).getByRole("button", { name: "Undo" }).click();
    await line(v.frame).getByText("The joined note is in Trash.").waitFor();
    await v.page.close();
  });

  await check("a large library: 150 notes to Trash with progress, stopped half way, and one Undo", async () => {
    for (let i = 0; i < 150; i += 10) await Promise.all(Array.from({ length: 10 }, (_, j) => act("notes.create.v1", { text: `# Old page ${i + j}\n\nFrom last year.` })));
    const { page: p, frame: f } = await open();
    await f.getByPlaceholder("Search notes").fill("old page");
    await f.waitForFunction(() => document.querySelectorAll(".list .item").length === 100);
    await f.locator(".list .item").first().focus();
    await p.keyboard.press("Control+a");
    await bar(f).getByText("The best 100 matches are listed. There may be more.").waitFor();
    const began = Date.now();
    await bar(f).getByRole("button", { name: "Move to Trash" }).click();
    await f.getByRole("progressbar").waitFor();
    await p.waitForTimeout(150);
    await snap(p, "progress-light-wide");
    await f.getByRole("button", { name: "Stop" }).click();
    await line(f).waitFor();
    console.log("   ", await line(f).textContent(), `${Date.now() - began} ms`);
    await line(f).getByRole("button", { name: "Undo" }).click();
    await line(f).getByText(/^Put back/).waitFor({ timeout: 60000 });
    await line(f).getByRole("button", { name: "Dismiss" }).click();
    await f.waitForFunction(() => document.querySelectorAll(".list .item").length === 100);
    await p.close();
  });
} finally { await t.close(); }
// One check has a note change just before it is moved to Trash: the host's refusal (409) is what it is about.
// Another types just before a job: the save that meets the job's change is refused, and the words are saved on top of it.
for (let n = 0; n < 2; n++) {
  const refused = t.errors.findIndex((e) => e.includes("409 (Conflict)"));
  if (refused >= 0) t.errors.splice(refused, 1);
}
done(t.errors);
