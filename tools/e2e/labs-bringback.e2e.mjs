// End-to-end check of Notes' lab "Bring a note back later" (`labsBringBack`) against the real host: real worker, real storage.
// `--binary <mini>` or MINI_E2E_BINARY; pictures go to MINI_SHOTS. Days pass by moving the page's clock, never by waiting.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.notes", on = { labsBringBack: true };
const t = await setup();
const api = async (path, body) => (await fetch(`${t.host.url}/api/v1/${path}`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify(body) })).json();
const act = async (action, input) => { const r = await api("actions/invoke", { action, input }); assert.equal(r.status, "ok", JSON.stringify(r)); return r.output; };
const LIBRARY = [
  "# Studio rent and keys\n\nPaid on the 1st. Maya has the spare key. The agreement runs to the end of March.\n\n## What we pay now\n\n1,150 a month, heating included. #studio",
  "# Insurance renewal\n\nPolicy ends in January. Two quotes in the blue folder.\n\n- [ ] Ask about the bicycles #home",
  "# Lisbon in spring\n\nFly on a Tuesday. The flat by the river has a kitchen.\n\n- [ ] Trains to Sintra\n- [ ] Rain jackets #trip",
  "# An evening of short films\n\nTen people, one projector, soup. Ask the cafe downstairs about chairs.",
  "# Oak shelves\n\n- [ ] Measure the alcove\n\nTwo boards of 180 cm. #home",
  "# Letter to the neighbours\n\nWe drill on Tuesday and Wednesday, from nine to four.",
  "# مكالمة مع نور\n\nعن موعد التسليم.",
  "# A very long title about everything we said we would do before the summer opening\n\nAnd then some.",
  "# Books to lend\n\nThe one about gardens, the one about bridges.",
];
const DAY = 86_400_000;
const pad = (n) => String(n).padStart(2, "0"), iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const row = (f, title) => f.locator(".list li", { has: f.locator(".title", { hasText: title }) }).first();
const group = (f) => f.locator(".back-today"), strip = (f) => f.locator(".back-strip");
const names = (f, within) => f.locator(`${within} .item:not([data-exit]) .title`).allTextContents();
const focused = (f) => f.evaluate(() => document.activeElement?.dataset.row ?? document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent ?? "");
const until = (f, words) => f.waitForFunction((w) => (document.activeElement?.dataset.row ?? document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent ?? "").startsWith(w), words);
const bringBack = async (f) => {
  await f.locator('.editor .bar [aria-label="More"]').click();
  await f.getByRole("menuitem", { name: "Bring back…" }).click();
  const d = f.getByRole("dialog"); await d.waitFor(); return d;
};
/** Bring the open library's note back in `words`, for `why`. */
const set = async (f, title, words, why) => {
  await row(f, title).locator(".item").click(); await f.waitForSelector("textarea.body");
  const d = await bringBack(f);
  await d.getByLabel("Or another day").fill(words);
  if (why) await d.getByLabel("Why, if you like").fill(why);
  await d.getByRole("button", { name: /^Bring back/ }).click(); await d.waitFor({ state: "detached" });
};

try {
  await t.host.install?.(APP);
  const ids = {}, made = {};
  for (const text of [...LIBRARY].reverse()) { const { id, note } = await act("notes.create.v1", { text }); ids[note.title] = id; made[id] = note; }
  const open = async ({ days = 0, ...opts } = {}) => {
    const v = await t.open(APP, { w: 1100, h: 720, settings: on, onPage: days ? (p) => p.clock.install({ time: Date.now() + days * DAY }) : undefined, ...opts });
    await v.frame.waitForSelector(".list .item", { timeout: 20000 });
    return v;
  };

  await check("switch off: nothing in More, nothing over the list", async () => {
    const { page, frame } = await open({ settings: {} });
    await row(frame, "Oak shelves").locator(".item").click(); await frame.waitForSelector("textarea.body");
    await frame.locator('.editor .bar [aria-label="More"]').click();
    assert.equal(await frame.getByRole("menuitem", { name: "Bring back…" }).count(), 0);
    assert.equal(await frame.locator("[class^=back-]").count(), 0);
    await page.close();
  });

  const { page, frame } = await open();
  await check("the sheet: a near day by keyboard, a reason, and the line over the note", async () => {
    await row(frame, "Studio rent and keys").locator(".item").click(); await frame.waitForSelector("textarea.body");
    await frame.locator('.editor .bar [aria-label="More"]').click();
    await frame.getByRole("menuitem", { name: "Bring back…" }).waitFor();
    await snap(page, "menu-light-wide");
    await frame.getByRole("menuitem", { name: "Bring back…" }).click();
    const d = frame.getByRole("dialog"); await d.waitFor();
    await frame.waitForFunction(() => document.activeElement?.getAttribute("role") === "radio");
    await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowDown");
    assert.equal(await d.locator('[role=radio][aria-checked=true] .back-name').textContent(), "In a week");
    await d.getByLabel("Why, if you like").fill("Ask about the price before we sign again");
    await snap(page, "sheet-light-wide");
    await page.keyboard.press("Enter");
    await d.waitFor({ state: "detached" });
    await strip(frame).getByText(/^Back on .*: Ask about the price before we sign again$/).waitFor();
    assert.equal(await focused(frame), "More");
    const now = (await act("notes.get.v1", { id: ids["Studio rent and keys"] })).note;
    assert.equal(now.updatedAt, made[now.id].updatedAt); assert.equal(now.text, made[now.id].text);
    await snap(page, "waiting-light-wide");
  });

  await check("a day in plain words, and words that are not one", async () => {
    await row(frame, "Insurance renewal").locator(".item").click();
    const d = await bringBack(frame), go = d.getByRole("button", { name: /^Bring back/ });
    await d.getByLabel("Or another day").fill("sometime");
    await d.getByText("Try “Friday”").waitFor(); assert.equal(await go.isDisabled(), true);
    await snap(page, "sheet-notaday-light-wide");
    await d.getByRole("button", { name: "Choose from a calendar" }).click();
    await d.locator('input[type="date"]').fill(iso(new Date(Date.now() + 40 * DAY)));
    await d.getByText(/in 6 weeks$/).waitFor();
    await d.getByLabel("Or another day").fill("in 2 weeks");
    await d.getByText(/in 2 weeks$/).waitFor();
    await d.getByLabel("Why, if you like").fill("Choose between the two quotes");
    await snap(page, "sheet-typed-light-wide");
    await go.click(); await d.waitFor({ state: "detached" });
    await set(frame, "Lisbon in spring", "12 march");
    await set(frame, "Oak shelves", "tomorrow");
    await set(frame, "An evening of short films", "in 2 weeks", "Try it with Theo");
    await set(frame, "A very long title", "in 5 days");
    await set(frame, "مكالمة مع نور", "in 6 days", "اسأل عن السعر");
  });

  await check("Coming back lists what waits by day, opens a note and marks its row", async () => {
    await frame.getByRole("button", { name: /^Coming back/ }).click();
    assert.deepEqual((await names(frame, ".back-waiting")).slice(0, 4), ["Oak shelves", "A very long title about everything we said we would do before the summer opening", "مكالمة مع نور", "Studio rent and keys"]);
    await row(frame, "Insurance renewal").locator(".item").click();
    await strip(frame).getByText(/Choose between the two quotes/).waitFor();
    await snap(page, "coming-light-wide");
    await strip(frame).getByRole("button", { name: "Change" }).click();
    const d = frame.getByRole("dialog"); await d.waitFor();
    await snap(page, "change-light-wide");
    await page.keyboard.press("Escape"); await d.waitFor({ state: "detached" });
    await until(frame, "Change");
    await frame.getByRole("button", { name: /^Coming back/ }).click();
    assert.equal((await names(frame, ".list")).length, 9);
    await snap(page, "marks-light-wide");
  });

  await check("two windows stay in step", async () => {
    const b = await open();
    await row(b.frame, "Oak shelves").locator(".item").click();
    await strip(b.frame).getByRole("button", { name: "Done" }).click();
    await strip(b.frame).getByText("This note will not come back.").waitFor();
    await frame.waitForFunction(() => document.querySelectorAll(".list .back-mark").length === 6);
    await strip(b.frame).getByRole("button", { name: "Undo" }).click();
    await frame.waitForFunction(() => document.querySelectorAll(".list .back-mark").length === 7);
    await b.page.close();
  });
  await page.close();

  await check("midnight passes while Notes is open: the note of that day comes to the top by itself", async () => {
    const late = new Date(); late.setHours(23, 58, 30, 0);
    const v = await t.open(APP, { w: 1100, h: 720, settings: on, onPage: (p) => p.clock.install({ time: late }) });
    await v.frame.waitForSelector(".list .item");
    assert.equal(await group(v.frame).count(), 0);
    await v.page.clock.runFor(95_000);
    await group(v.frame).waitFor();
    assert.deepEqual(await names(v.frame, ".back-today"), ["Oak shelves"]);
    await v.page.close();
  });

  await check("a week later: the group, Done and Later by keyboard, each with Undo", async () => {
    const { page: p, frame: f } = await open({ days: 7 });
    await group(f).waitFor();
    assert.deepEqual(await names(f, ".back-today"), ["Studio rent and keys", "مكالمة مع نور", "A very long title about everything we said we would do before the summer opening", "Oak shelves"]);
    await snap(p, "back-light-wide");
    await group(f).locator(".item").first().focus();
    await p.keyboard.press("Tab"); assert.equal(await focused(f), "Done: Studio rent and keys");
    await p.keyboard.press("Enter");
    await until(f, "Undo");
    await snap(p, "done-light-wide");
    await p.keyboard.press("Enter");
    await until(f, ids["Studio rent and keys"]);
    await p.keyboard.press("Tab"); await p.keyboard.press("Tab"); await p.keyboard.press("Enter");
    await f.getByRole("menu").waitFor();
    await snap(p, "later-light-wide");
    await p.keyboard.press("ArrowDown"); await p.keyboard.press("Enter");
    await until(f, "Undo");
    await snap(p, "latered-light-wide");
    await p.keyboard.press("Enter"); await until(f, ids["Studio rent and keys"]);
    await group(f).locator(".item").first().click();
    await strip(f).getByText(/^Back today: Ask about the price/).waitFor();
    await snap(p, "due-open-light-wide");
    await p.close();
  });

  await check("Trash keeps the day, a restore brings it back, and deleting for good takes it away", async () => {
    const id = ids["Oak shelves"];
    await act("notes.delete.v1", { id });
    const { page: p, frame: f } = await open({ days: 7 });
    await group(f).waitFor();
    assert.ok(!(await names(f, ".list")).includes("Oak shelves"));
    await act("notes.restore.v1", { id });
    await f.waitForFunction(() => [...document.querySelectorAll(".back-today .title")].some((x) => x.textContent === "Oak shelves"));
    await act("notes.delete.v1", { id, permanent: true });
    await f.waitForFunction(() => ![...document.querySelectorAll(".list .title")].some((x) => x.textContent === "Oak shelves"));
    await p.close();
  });

  await check("beside Pick several notes: a note that is back is picked like any other", async () => {
    const { page: p, frame: f } = await open({ days: 7, settings: { ...on, labsPickNotes: true } });
    await group(f).waitFor();
    await group(f).locator(".item").first().click({ modifiers: ["Control"] });
    await row(f, "Books to lend").locator(".item").click({ modifiers: ["Control"] });
    await f.getByRole("group", { name: "Picked notes" }).getByText("2 picked", { exact: true }).waitFor();
    await snap(p, "picked-light-wide");
    await p.keyboard.press("Escape");
    await f.getByRole("button", { name: "Done: Studio rent and keys" }).click();
    await group(f).locator(".back-undo").click();
    await group(f).locator(".item", { hasText: "Studio rent" }).waitFor();
    await p.close();
  });

  for (const [theme, w] of [["dark", 1100], ["light", 380], ["dark", 380]]) await check(`looks right: ${theme}, ${w} px`, async () => {
    const v = await open({ theme, w, h: 720, days: 7 }), name = `${theme}-${w > 600 ? "wide" : "narrow"}`;
    await group(v.frame).waitFor();
    await snap(v.page, `back-${name}`);
    await v.frame.getByRole("button", { name: "Later: Studio rent and keys" }).click();
    await v.frame.getByRole("menuitem", { name: "Pick a day…" }).click();
    await v.frame.getByRole("dialog").waitFor();
    await snap(v.page, `sheet-${name}`);
    await v.page.keyboard.press("Escape"); await v.frame.getByRole("dialog").waitFor({ state: "detached" });
    await until(v.frame, "Later");
    await group(v.frame).locator(".item").first().click(); await strip(v.frame).waitFor();
    await snap(v.page, `open-${name}`);
    assert.ok(await v.frame.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    if (w < 600) { await v.frame.getByRole("button", { name: "Back to notes" }).click(); await until(v.frame, ids["Studio rent and keys"]); }
    await v.frame.getByRole("button", { name: /^Coming back/ }).click();
    await v.frame.locator(".back-waiting").waitFor();
    await snap(v.page, `coming-${name}`);
    await v.page.close();
  });

  await check("a library past the newest 200: an old note comes back all the same", async () => {
    for (let i = 0; i < 210; i += 10) await Promise.all(Array.from({ length: 10 }, (_, j) => act("notes.create.v1", { text: `# Page ${i + j}\n\nFrom this year.` })));
    const { page: p, frame: f } = await open({ days: 7 });
    await group(f).waitFor();
    assert.ok((await names(f, ".back-today")).includes("Studio rent and keys"));
    await group(f).locator(".item", { hasText: "Studio rent" }).click();
    await strip(f).getByRole("button", { name: "Done" }).click();
    await strip(f).getByText("This note will not come back.").waitFor();
    assert.ok(!(await names(f, ".back-today")).includes("Studio rent and keys"));
    await p.close();
  });
} finally { await t.close(); }
done(t.errors);
