// "Fit my tasks" (Labs, Schedule setting `labsFitTasks`) against the real built packages and host: the Board and Schedule together.
// A person finds time for a week of tasks, moves one by keyboard, adds them, sees one slip, and Focus and the Board read the blocks.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.schedule", BOARD = "dev.mini.teamboard", FOCUS = "dev.mini.focus", on = { labsFitTasks: true };
const t = await setup();
const api = async (action, input) => (await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) })).json();
const act = async (action, input) => { const r = await api(action, input); assert.equal(r.status, "ok", JSON.stringify(r)); return r.output; };
const pad = (n) => String(n).padStart(2, "0");
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
// The page's clock stands at five past nine on the Wednesday after next, so the week is the same whenever this runs.
const wed = new Date(); wed.setHours(9, 5, 0, 0); wed.setDate(wed.getDate() + ((3 - wed.getDay() + 7) % 7) + 7);
const day = (n) => { const d = new Date(wed); d.setDate(d.getDate() + n); return d; };
const open = (o = {}) => t.open(APP, { w: 1180, h: 760, settings: on, onPage: (p) => p.clock.setFixedTime(wed), ...o });
const event = async (page, frame, id, title, n, time, minutes) => {
  await page.evaluate(([i, a]) => window.__shell.send({ type: "command", name: "schedule.event.create.v1", id: i, args: a }), [id, { title, date: iso(day(n)), time, minutes }]);
  const reply = await (await page.waitForFunction((i) => window.__shell.messages.find((m) => m.type === "commandResult" && m.re === i), id)).jsonValue();
  assert.equal(reply.output?.created, true, JSON.stringify(reply));
  await frame.locator(`.ev-body[aria-label^="${title}"]`).first().waitFor();
};
const times = (frame) => frame.locator(".fit-when").allTextContents();
const more = async (frame) => { await frame.getByRole("button", { name: /^More/ }).first().click(); await frame.locator('[role="menu"]').waitFor(); };
/** Asks again until it is so: with the page's clock standing still, waiting inside the page would too. */
const until = async (what, ask, ms = 8000) => { const by = Date.now() + ms; while (!(await ask())) { if (Date.now() > by) throw new Error(`waited in vain for: ${what}`); await new Promise((r) => setTimeout(r, 50)); } };
/** What the shell was last asked to say (its own message, with its button), and a press on that button. */
const said = (page) => page.evaluate(() => window.__shell.messages.filter((m) => m.type === "toast").at(-1) ?? {});
const saying = (page, words) => until(`the message ${words}`, async () => words.test((await said(page)).text ?? ""));
const undo = async (page) => { assert.equal((await said(page)).action, "Undo"); await page.evaluate(() => window.__shell.send({ type: "command", name: "toast.action", id: crypto.randomUUID(), args: { action: "Undo" } })); };
const active = (frame) => frame.evaluate(() => document.activeElement?.getAttribute("aria-label") || document.activeElement?.textContent || "");

try {
  for (const app of [BOARD, FOCUS]) await t.host.install(app);
  const ids = {};
  for (const [k, title, n] of [["launch", "Write the launch announcement", 1], ["budget", "Review Theo's budget draft and send back the questions that finance raised last Friday afternoon", 2], ["slides", "Prepare slides for Monday", 2], ["late", "Send the third quarter numbers to Priya", -5], ["venue", "Book the venue for the spring offsite"], ["photos", "Choose photos for the front page", 12]]) {
    const made = await act("teamboard.task.create.v1", { title, column: "To do", ...(n === undefined ? {} : { due: iso(day(n)) }) });
    ids[k] = made.id ?? made.task.id;
  }

  await check("switch off: no line, and nothing in More", async () => {
    const { page, frame } = await open({ settings: {} });
    await frame.waitForSelector(".day-head");
    await page.waitForTimeout(500);
    assert.equal(await frame.locator(".fit-line").count(), 0);
    await page.close();
  });

  const { page, frame } = await open();
  await frame.locator(".day-head").first().waitFor();
  for (const [i, e] of [["Weekly planning", 0, "10:00", 60], ["Design review", 0, "13:00", 90], ["Coffee with Asha", 1, "11:00", 60], ["Workshop", 1, "13:00", 240], ["Budget check", 2, "09:30", 60]].entries()) await event(page, frame, `e${i}`, ...e);
  const fit = frame.locator(".fit-panel");

  await check("one line says what has no time, and opens the panel", async () => {
    await frame.getByText("4 Board tasks due this week or earlier have no time set aside.").waitFor();
    await snap(page, "line-light");
    await frame.locator(".fit-line button").click();
    await fit.waitFor();
    assert.equal(await fit.locator(".fit-list").first().locator("li").count(), 4);
    await snap(page, "panel-light");
  });
  await check("times are found around the events, and shown dashed", async () => {
    await fit.getByLabel("Length of Prepare slides for Monday").selectOption("120");
    await fit.getByRole("button", { name: "Find times" }).click();
    await snap(page, "found-light");
    assert.deepEqual(await times(frame), ["Wed 11 AM – 12 PM", "Wed 2:30 – 3:30 PM", "Wed 3:45 – 4:45 PM", "Thu 8 – 10 AM"]);
    assert.equal(await frame.locator(".ev.proposed").count(), 4);
  });
  await check("a dashed block moves by keyboard and by drag, and another time can be picked", async () => {
    const first = () => frame.locator('.ev.proposed .ev-body[aria-label*="launch announcement"]');
    await first().focus();
    await page.keyboard.press("Alt+ArrowRight");
    await first().and(frame.locator('[aria-label*="Thursday"]')).waitFor();
    assert.match(await active(frame), /launch announcement, Thursday/);
    await page.waitForTimeout(500); // it travels to its new day
    const box = await first().boundingBox();
    await page.mouse.move(box.x + 20, box.y + 10); await page.mouse.down(); await page.mouse.move(box.x + 20, box.y + 10 - 112, { steps: 6 }); await page.mouse.up();
    await until("the dragged time", async () => (await times(frame)).includes("Thu 12:30 – 1:30 PM"));
    await fit.locator(`[data-task="${ids.launch}"]`).getByRole("button", { name: /^Other times/ }).click();
    await frame.locator('[role="menuitem"]').first().waitFor();
    await snap(page, "other-times-light");
    await frame.locator('[role="menuitem"]').first().click();
  });
  await check("Add writes them all, and one Undo takes them back", async () => {
    await fit.getByRole("button", { name: "Add 4 blocks" }).click();
    await saying(page, /^Added 4 blocks, only on this device$/);
    await until("no dashed blocks", async () => (await frame.locator(".ev.proposed").count()) === 0);
    await snap(page, "added-light");
    await undo(page);
    await saying(page, /^Undone for 4 blocks$/);
    await until("the blocks gone", async () => (await frame.locator('.ev-body[aria-label^="Write the launch"]').count()) === 0);
  });
  await check("the whole job by keyboard alone", async () => {
    await fit.getByRole("button", { name: "Close" }).focus();
    await page.keyboard.press("Escape");
    await until("focus on the line's button", async () => (await active(frame)) === "Fit my tasks");
    await page.keyboard.press("Enter");
    await fit.waitFor();
    for (let i = 0; i < 40 && (await active(frame)) !== "Find times"; i++) await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await until("focus on Add", async () => /^Add \d/.test(await active(frame)));
    await page.keyboard.press("Enter");
    await saying(page, /^Added 4 blocks/);
    // The keys take it back too, and it is added again.
    await until("the dashed blocks gone", async () => (await frame.locator(".ev.proposed").count()) === 0);
    await page.keyboard.press("ControlOrMeta+z");
    await saying(page, /^Undone for 4 blocks$/);
    await fit.getByRole("button", { name: "Find times" }).click();
    await fit.getByRole("button", { name: "Add 4 blocks" }).click();
    await saying(page, /^Added 4 blocks/);
  });
  await check("a block opens to its task and to Focus", async () => {
    await frame.locator('.ev-body[aria-label^="Write the launch"]').first().click();
    await frame.locator(".task-row").waitFor();
    await frame.getByRole("button", { name: "Start focus" }).waitFor();
    await snap(page, "block-light");
    await frame.locator(".about-line button").click();
    const asked = await (await page.waitForFunction(() => window.__shell.messages.find((m) => m.type === "openView" || m.type === "ui.openView"))).jsonValue();
    assert.match(JSON.stringify(asked), new RegExp(ids.launch));
    await frame.getByRole("button", { name: "Cancel" }).click();
  });
  await check("a block that passed with its task open comes up, and a finished task's time can be freed", async () => {
    const block = () => frame.locator('.ev-body[aria-label^="Write the launch"]').first();
    await block().focus();
    for (let i = 0; i < 4 && !/Tuesday/.test(await block().getAttribute("aria-label")); i++) { await page.keyboard.press("Alt+ArrowLeft"); await page.waitForTimeout(250); }
    await frame.getByText("Did not happen").waitFor();
    assert.match(await block().getAttribute("aria-label"), /task not done/);
    await act("teamboard.task.update.v1", { id: ids.slides, column: "Done" });
    await page.evaluate(() => { window.__shell.send({ type: "visibility", visible: false }); window.__shell.send({ type: "visibility", visible: true }); });
    await fit.getByText(/^Done already/).waitFor();
    await snap(page, "slipped-light");
    await fit.getByRole("button", { name: "Move Write the launch announcement to the next open time" }).click();
    await saying(page, /^Moved “Write the launch announcement” to/);
    await fit.getByRole("button", { name: /^Free up/ }).click();
    await saying(page, /^Freed up/);
  });
  await check("the person can read the blocks from outside, and no other event is among them", async () => {
    const { blocks } = await act("schedule.blocks.list.v1", { from: iso(day(-2)), to: iso(day(5)) });
    assert.equal(blocks.length, 3, JSON.stringify(blocks));
    assert.ok(blocks.every((b) => Object.values(ids).includes(b.taskId)));
    assert.doesNotMatch(JSON.stringify(blocks), /planning|Coffee|Workshop/);
  });
  await page.close();

  await check("another app asks for one day: just those tasks, with times found; dark", async () => {
    const p = await open({ theme: "dark", params: { fit: JSON.stringify({ day: iso(day(2)), tasks: [{ id: ids.venue, title: "Book the venue", minutes: 45 }, { id: ids.photos, title: "Choose photos", minutes: 30 }] }) } });
    await p.frame.locator(".ev.proposed").nth(1).waitFor();
    assert.equal(await p.frame.locator("[data-task]").count(), 2);
    assert.ok((await times(p.frame)).every((x) => x.startsWith("Fri")));
    await snap(p.page, "asked-dark");
    await p.page.close();
    const w = await open({ theme: "dark" });
    await more(w.frame);
    await w.frame.locator('[role="menuitem"]', { hasText: "Fit my tasks" }).click();
    await w.frame.locator(".fit-panel").waitFor();
    await snap(w.page, "panel-dark");
    await w.page.close();
  });
  await check("a sheet in a narrow pane, with nothing wider than it", async () => {
    const n = await open({ w: 420, h: 760 });
    await more(n.frame);
    await n.frame.locator('[role="menuitem"]', { hasText: "Fit my tasks" }).click();
    const sheet = n.frame.locator('.mini-sheet[role="dialog"]');
    await sheet.waitFor();
    await sheet.getByRole("button", { name: /^Other open tasks/ }).click();
    await sheet.getByRole("checkbox", { name: /Book the venue/ }).focus();
    await n.page.keyboard.press("Space");
    await sheet.getByRole("button", { name: "Find times" }).click();
    await sheet.locator(".fit-when").first().waitFor();
    await sheet.locator(".fit-when").first().scrollIntoViewIfNeeded();
    assert.equal(await n.frame.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    await snap(n.page, "sheet-narrow");
    await n.page.close();
  });
} finally { await t.close(); }
done(t.errors);
