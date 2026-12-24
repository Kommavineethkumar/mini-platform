// End-to-end check of Notes' lab "Go through a checklist" (`labsGoThrough`) against the real host: real worker, real storage.
// `--binary <mini>` or MINI_E2E_BINARY; pictures go to MINI_SHOTS. Days pass by moving the page's clock, never by waiting.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.notes", on = { labsGoThrough: true }, DAY = 86_400_000;
const t = await setup();
const api = async (path, body) => (await fetch(`${t.host.url}/api/v1/${path}`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify(body) })).json();
const act = async (action, input) => { const r = await api("actions/invoke", { action, input }); assert.equal(r.status, "ok", JSON.stringify(r)); return r.output; };
const CLOSING = "# Closing up\n\nWhoever leaves last goes through this.\n\n## Kitchen\n\n- [ ] Turn off the oven and both hobs\n  - [ ] The left dial sticks, push it in first\n  - [ ] Check the light is out\n- [ ] Put the day's food in the cold room\n- [ ] Empty the bins\n\n## Front\n\n- [ ] Clean the coffee machine, as in [the guide](https://example.com/guide)\n- [ ] Switch off the lamp in the window\n- [ ] Count the till and write it down in [[Till book]]\n\n## Doors\n\n- [ ] Close the back door\n- [ ] Set the alarm\n- [ ] Lock the front door\n";
const LONG = `# Release 7 checks\n\n${Array.from({ length: 12 }, (_, s) => `## Area ${s + 1}\n\n${Array.from({ length: 25 }, (_, i) => `- [ ] Check ${s * 25 + i + 1}: the page opens and shows what was saved`).join("\n")}`).join("\n\n")}\n`;
const WORDY = "# Machine start-up\n\n- [ ] Before the main switch is turned, walk once around the machine and look that nobody is inside the guard rail, that the two red covers on the left side are closed and locked, that the emergency stop is pulled out, and that the floor in front of the operator's place is dry and clear of tools\n\n      pump --prime 30\n\n- [ ] Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbeamtengesellschaft prüfen\n- [ ] Pressure at 6 bar\n";
const RTL = "# قائمة الإغلاق\n\n## المطبخ\n\n- [ ] أطفئ الفرن والموقدين\n- [ ] ضع الطعام في الثلاجة\n- [ ] أغلق الباب الخلفي\n";
const row = (f, title) => f.locator(".list li", { has: f.locator(".title", { hasText: new RegExp(`^${title}$`) }) }).first();
const step = (f) => f.locator(".go-words"), at = (f) => f.locator(".go-count .num").textContent();
const focused = (f) => f.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent ?? "");
const until = (f, n) => f.waitForFunction((w) => document.querySelector(".go-count .num")?.textContent.startsWith(w), `Step ${n} of`);
const calm = async (page) => { await page.waitForTimeout(350); };
const more = async (f, name) => { await f.locator('.editor .bar [aria-label="More"]').click(); await f.getByRole("menuitem", { name }).click(); };
const text = async (id) => (await act("notes.get.v1", { id })).note.text;

try {
  await t.host.install?.(APP);
  const ids = {};
  for (const body of [RTL, WORDY, WORDY.replace("Machine start-up", "Pump start-up"), LONG, "# Two things\n\n- [ ] One\n- [ ] Two", CLOSING]) { const { id, note } = await act("notes.create.v1", { text: body }); ids[note.title] = id; }
  const open = async ({ days = 0, ...opts } = {}) => {
    const v = await t.open(APP, { w: 1100, h: 720, settings: on, onPage: days ? (p) => p.clock.install({ time: Date.now() + days * DAY }) : undefined, ...opts });
    await v.frame.waitForSelector(".list .item", { timeout: 20000 });
    return v;
  };
  const begin = async (f, title) => { await row(f, title).locator(".item").click(); await f.waitForSelector("textarea.body"); await more(f, "Go through this list…"); await step(f).waitFor(); };

  await check("switch off: nothing in More", async () => {
    const { page, frame } = await open({ settings: {} });
    await row(frame, "Closing up").locator(".item").click(); await frame.waitForSelector("textarea.body");
    await frame.locator('.editor .bar [aria-label="More"]').click();
    assert.equal(await frame.getByRole("menuitem", { name: "Go through" }).count(), 0);
    await page.close();
  });

  const { page, frame } = await open();
  await check("two to-dos are no list", async () => {
    await row(frame, "Two things").locator(".item").click(); await frame.waitForSelector("textarea.body");
    await frame.locator('.editor .bar [aria-label="More"]').click();
    await frame.getByRole("menuitem", { name: "Copy as Markdown" }).waitFor();
    assert.equal(await frame.getByRole("menuitem", { name: "Go through" }).count(), 0);
    await page.keyboard.press("Escape");
  });

  await check("one step at a time, by keyboard", async () => {
    await row(frame, "Closing up").locator(".item").click(); await frame.waitForSelector("textarea.body");
    await frame.locator('.editor .bar [aria-label="More"]').click();
    await frame.getByRole("menuitem", { name: "Go through this list…" }).waitFor();
    await snap(page, "menu-light-wide");
    await frame.getByRole("menuitem", { name: "Go through this list…" }).click();
    await step(frame).waitFor();
    assert.equal(await step(frame).textContent(), "Turn off the oven and both hobs"); assert.equal(await at(frame), "Step 1 of 9");
    await frame.waitForFunction(() => document.activeElement?.classList.contains("go-main"));
    await calm(page); await snap(page, "step-light-wide");
    await page.keyboard.press("Enter"); await until(frame, 2);
    await page.keyboard.press("d"); await until(frame, 3);
    await page.keyboard.press("s");
    await frame.waitForFunction(() => document.activeElement?.tagName === "INPUT");
    await page.keyboard.type("Collected tomorrow");
    await calm(page); await snap(page, "skip-light-wide");
    await page.keyboard.press("Enter"); await until(frame, 4);
    await calm(page); await snap(page, "link-light-wide");
    await page.keyboard.press("ArrowLeft"); await until(frame, 3);
    await frame.getByText("Skipped: Collected tomorrow").waitFor();
    await calm(page); await snap(page, "answered-light-wide");
    await page.keyboard.press("ArrowRight"); await until(frame, 4);
    await page.keyboard.press("Enter"); await until(frame, 5);
    await page.keyboard.press("w");
    await frame.waitForFunction(() => document.activeElement?.tagName === "INPUT");
    await page.keyboard.press("Escape");
    await frame.waitForFunction(() => document.activeElement?.classList.contains("go-main"));
    assert.equal(await at(frame), "Step 5 of 9");
    await page.keyboard.press("w");
    await frame.waitForFunction(() => document.activeElement?.tagName === "INPUT");
    await page.keyboard.type("The lamp did not light");
    await page.keyboard.press("Enter"); await until(frame, 6);
  });

  await check("Escape leaves at the step, and closing Notes keeps the place", async () => {
    await page.keyboard.press("Escape");
    await frame.waitForSelector("textarea.body");
    await frame.waitForFunction(() => { const a = document.activeElement; return a?.tagName === "TEXTAREA" && a.value.slice(0, a.selectionStart).endsWith("write it down in [[Till book]]"); });
    await frame.getByRole("button", { name: "Go on with step 6" }).waitFor();
    await snap(page, "goon-light-wide");
    assert.equal(await text(ids["Closing up"]), CLOSING);
    const b = await open();
    await row(b.frame, "Closing up").locator(".item").click();
    await b.frame.getByRole("button", { name: "Go on with step 6" }).click();
    await until(b.frame, 6);
    await b.frame.getByRole("button", { name: /^Section: Front/ }).click();
    await b.frame.getByRole("menuitem", { name: /^Doors/ }).waitFor();
    await calm(b.page); await snap(b.page, "sections-light-wide");
    await b.frame.getByRole("menuitem", { name: /^Doors/ }).click(); await until(b.frame, 7);
    for (const n of [8, 9, 6]) { await b.frame.getByRole("button", { name: "Done", exact: false }).first().click(); await until(b.frame, n); }
    await b.page.close();
  });

  await check("the result: written into a note of its own, with Undo, and the list as it was", async () => {
    await frame.getByRole("button", { name: "Go on with step 6" }).click(); await until(frame, 6);
    await page.keyboard.press("Enter");
    await frame.getByText("7 of 9 steps done").waitFor();
    await calm(page); await snap(page, "result-light-wide");
    await frame.waitForFunction(() => document.activeElement?.textContent.startsWith("Write the result"));
    await page.keyboard.press("Enter");
    await frame.getByRole("heading", { name: "The result is written" }).waitFor();
    await calm(page); await snap(page, "written-light-wide");
    assert.equal(await text(ids["Closing up"]), CLOSING);
    await frame.getByRole("button", { name: "Undo" }).click();
    await frame.getByText("7 of 9 steps done").waitFor();
    assert.equal((await act("notes.list.v1", {})).notes.length, 6);
    await frame.getByRole("button", { name: "Write the result" }).click();
    await frame.getByRole("button", { name: "Open the result" }).click();
    await frame.waitForFunction(() => document.querySelector("textarea.body")?.value.startsWith("# Closing up, "));
    const body = await frame.locator("textarea.body").inputValue();
    assert.match(body, /From \[\[Closing up\]\]\. 7 done, 1 skipped, 1 with something wrong/); assert.match(body, /- \[ \] Fix: Switch off the lamp in the window: The lamp did not light/); assert.match(body, /- Empty the bins: Collected tomorrow/);
    await frame.getByRole("tab", { name: "Preview" }).click();
    await calm(page); await snap(page, "resultnote-light-wide");
    await frame.locator(".preview .md-wiki", { hasText: "Closing up" }).click();
    await frame.locator(".preview", { hasText: "Whoever leaves last" }).waitFor();
    await frame.getByRole("tab", { name: "Write" }).click();
    await page.close();
  });

  await check("three weeks later the step that went wrong says so; the result goes under the list, and one Undo takes it out", async () => {
    const v = await open({ days: 21 }), f = v.frame;
    await begin(f, "Closing up");
    for (let n = 2; n <= 5; n++) { await v.page.keyboard.press("d"); await until(f, n); }
    await f.locator(".go-before", { hasText: /^Last time, \d+ \w+: The lamp did not light$/ }).waitFor();
    await v.page.clock.runFor(400); await snap(v.page, "lasttime-light-wide");
    await v.page.keyboard.press("w"); await f.waitForFunction(() => document.activeElement?.tagName === "INPUT"); await v.page.keyboard.press("Enter"); await until(f, 6);
    await f.locator('.go .bar [aria-label="More"]').click();
    await f.getByRole("menuitem", { name: "Stop here and see the result" }).click();
    await f.getByText("4 of 9 steps done").waitFor();
    await f.getByRole("radio", { name: /^Under the list/ }).click();
    await v.page.clock.runFor(400); await snap(v.page, "early-light-wide");
    await f.getByRole("button", { name: "Write the result" }).click();
    await f.getByText("Under the list in this note.").waitFor();
    assert.match(await text(ids["Closing up"]), /Went through, [\s\S]*\*\*Something was wrong\*\*/);
    await f.getByRole("button", { name: "Undo" }).click();
    await f.getByText("4 of 9 steps done").waitFor();
    assert.equal(await text(ids["Closing up"]), CLOSING);
    await f.getByRole("radio", { name: /^Tick them/ }).click();
    await f.getByRole("button", { name: "Tick 4 steps" }).click();
    await f.getByRole("heading", { name: "The steps are ticked" }).waitFor();
    assert.equal((await text(ids["Closing up"])).match(/\[x\]/g).length, 6);
    await f.getByRole("button", { name: "Undo" }).click(); await f.getByText("4 of 9 steps done").waitFor();
    await f.getByRole("button", { name: "Finish without writing" }).click(); await f.waitForSelector("textarea.body");
    assert.equal(await text(ids["Closing up"]), CLOSING);
    await v.page.close();
  });

  await check("a list changed midway keeps what still reads the same", async () => {
    const v = await open({ w: 1100 }), f = v.frame;
    await begin(f, "Machine start-up");
    await calm(v.page); await snap(v.page, "wordy-light-wide");
    await v.page.keyboard.press("d"); await until(f, 2);
    await calm(v.page); await snap(v.page, "longword-light-wide");
    await act("notes.update.v1", { id: ids["Machine start-up"], text: WORDY.replace("- [ ] Pressure", "- [ ] Oil level\n- [ ] Pressure").replace("Before the main", "Before you turn the main") });
    await f.waitForFunction(() => document.querySelector(".go-count .num")?.textContent === "Step 2 of 4");
    await v.page.keyboard.press("d"); await v.page.keyboard.press("d"); await v.page.keyboard.press("d");
    await until(f, 1); await f.getByText("The list changed since you began.", { exact: false }).waitFor();
    await v.page.close();
  });

  for (const [theme, w] of [["dark", 1100], ["light", 380], ["dark", 380]]) await check(`looks right: ${theme}, ${w} px`, async () => {
    const v = await open({ theme, w, days: 21 }), f = v.frame, name = `${theme}-${w > 600 ? "wide" : "narrow"}`, shot = async (s) => { await v.page.clock.runFor(400); await snap(v.page, `${s}-${name}`); };
    await begin(f, "Closing up"); await shot("step");
    assert.ok(await f.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await v.page.keyboard.press("w"); await f.waitForFunction(() => document.activeElement?.tagName === "INPUT"); await v.page.keyboard.type("The dial came off"); await shot("wrong"); await v.page.keyboard.press("Enter"); await until(f, 2);
    for (let n = 3; n <= 9; n++) { await v.page.keyboard.press("d"); await until(f, n); if (n === 5) await shot("lasttime"); }
    await v.page.keyboard.press("d"); await f.getByText("8 of 9 steps done").waitFor(); await shot("result");
    await f.getByRole("button", { name: "Finish without writing" }).click(); await f.waitForSelector("textarea.body");
    if (w < 600) await f.getByRole("button", { name: "Back to notes" }).click();
    await begin(f, "قائمة الإغلاق"); await shot("rtl"); await v.page.keyboard.press("Escape"); await f.waitForSelector("textarea.body");
    if (w < 600) await f.getByRole("button", { name: "Back to notes" }).click();
    await begin(f, "Pump start-up"); await shot("wordy");
    await v.page.close();
  });

  await check("300 steps: quick, and sections to jump to", async () => {
    const v = await open(), f = v.frame;
    await begin(f, "Release 7 checks");
    const from = Date.now();
    for (let n = 2; n <= 41; n++) { await v.page.keyboard.press("Enter"); await until(f, n); }
    const ms = (Date.now() - from) / 40;
    console.log(`  ${ms.toFixed(0)} ms a step`); assert.ok(ms < 250);
    await f.getByRole("button", { name: /^Section: Area 2/ }).click(); await f.getByRole("menuitem", { name: "More…" }).click();
    await calm(v.page); await snap(v.page, "manysections-light-wide");
    await f.getByRole("menuitem", { name: /^Area 12/ }).click(); await until(f, 276);
    await v.page.close();
  });

  await check("beside the other switches of Notes: Escape comes back to the note, not to the cards behind it", async () => {
    const all = Object.fromEntries(["labsGoThrough", "labsCards", "labsTodos", "labsOutline", "labsFindInNote", "labsFormat", "labsReword", "labsNoteParts", "labsMoveWords", "labsBringBack", "labsLiveMarks", "labsRelated", "labsConnections", "labsPickNotes", "labsAsk", "labsPrint"].map((k) => [k, true]));
    const v = await open({ settings: all, h: 420 }), f = v.frame;
    await f.getByRole("button", { name: "Show as cards" }).click();
    await f.locator(".card-cell", { has: f.locator(".title", { hasText: /^Closing up$/ }) }).locator(".note-card").click(); await f.waitForSelector("textarea.body");
    await f.locator('.editor .bar [aria-label="More"]').click(); await f.getByRole("menuitem", { name: "Go through this list…" }).click(); await step(f).waitFor();
    await v.page.keyboard.press("d"); await until(f, 2); await calm(v.page); await snap(v.page, "together-light-short");
    assert.ok(await f.evaluate(() => document.querySelector(".go-next").getBoundingClientRect().bottom <= window.innerHeight));
    await v.page.keyboard.press("Escape"); await f.waitForSelector("textarea.body");
    await f.getByRole("button", { name: "Go on with step 2" }).waitFor();
    await v.page.close();
  });
} finally { await t.close(); }
done(t.errors);
