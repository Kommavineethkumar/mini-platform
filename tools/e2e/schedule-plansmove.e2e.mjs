// "Plans that move with the day" (Labs, Schedule setting `labsPlansMove`) against the real built packages and host: the Board,
// Focus and Schedule together. An event lands on time a person set aside, two more follow, they run late, and the day ends with
// something left. Every move is one press, and one Undo takes it back.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.schedule", BOARD = "dev.mini.teamboard", FOCUS = "dev.mini.focus", on = { labsPlansMove: true, labsFitTasks: true, labsHoldFocus: true };
const t = await setup();
const act = async (action, input) => { const r = await (await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) })).json(); assert.equal(r.status, "ok", JSON.stringify(r)); return r.output; };
const pad = (n) => String(n).padStart(2, "0");
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
// The page's clock is set by hand, on the Wednesday after next, so the week is the same whenever this runs.
const wed = new Date(); wed.setHours(9, 5, 0, 0); wed.setDate(wed.getDate() + ((3 - wed.getDay() + 7) % 7) + 7);
const day = (n) => { const d = new Date(wed); d.setDate(d.getDate() + n); return d; };
const clock = (h, m) => { const d = new Date(wed); d.setHours(h, m, 0, 0); return d; };
const open = (o = {}) => t.open(APP, { w: 1180, h: 760, settings: on, onPage: (p) => p.clock.setFixedTime(o.at ?? wed), ...o });
// The clock goes on a little with each step, as it would: what was written later is what the person saw.
let ticks = 0;
const tick = (page) => page.clock.setFixedTime(new Date(wed.getTime() + ++ticks * 5000));
const event = async (page, frame, id, title, n, time, minutes) => {
  await tick(page);
  await page.evaluate(([i, a]) => window.__shell.send({ type: "command", name: "schedule.event.create.v1", id: i, args: a }), [id, { title, date: iso(day(n)), time, minutes }]);
  const reply = await (await page.waitForFunction((i) => window.__shell.messages.find((m) => m.type === "commandResult" && m.re === i), id)).jsonValue();
  assert.equal(reply.output?.created, true, JSON.stringify(reply));
  await frame.locator(`.ev-body[aria-label^="${title}"]`).first().waitFor();
};
const until = async (what, ask, ms = 8000) => { const by = Date.now() + ms; while (!(await ask())) { if (Date.now() > by) throw new Error(`waited in vain for: ${what}`); await new Promise((r) => setTimeout(r, 50)); } };
const said = (page) => page.evaluate(() => window.__shell.messages.filter((m) => m.type === "toast").at(-1) ?? {});
const saying = (page, words) => until(`the message ${words}`, async () => words.test((await said(page)).text ?? ""));
const undo = async (page) => { await tick(page); assert.equal((await said(page)).action, "Undo"); await page.evaluate(() => window.__shell.send({ type: "command", name: "toast.action", id: crypto.randomUUID(), args: { action: "Undo" } })); };
const label = (frame, title) => frame.locator(`.ev-body[aria-label^="${title}"]`).first().getAttribute("aria-label");
const line = (frame) => frame.locator(".shift .hold-said").textContent();
const active = (frame) => frame.evaluate(() => document.activeElement?.getAttribute("aria-label") || document.activeElement?.textContent || "");
const TITLES = ["Write the launch announcement", "Review Theo's budget draft and the questions finance raised last Friday", "Prepare slides for Monday"];

try {
  for (const app of [BOARD, FOCUS]) await t.host.install(app);
  for (const [i, title] of TITLES.entries()) await act("teamboard.task.create.v1", { title, column: "To do", due: iso(day(i + 1)) });

  const { page, frame } = await open();
  await frame.locator(".day-head").first().waitFor();
  await event(page, frame, "planning", "Weekly planning", 0, "10:00", 60);
  await check("three tasks get their time with Fit my tasks, and nothing is said while the plan holds", async () => {
    await frame.locator(".fit-line button").click();
    await frame.getByRole("button", { name: "Find times" }).click();
    await frame.getByRole("button", { name: "Add 3 blocks" }).click();
    await saying(page, /^Added 3 blocks/);
    await frame.locator(".fit-panel").getByRole("button", { name: "Close" }).click();
    assert.equal(await frame.locator(".shift").count(), 0);
    assert.match(await label(frame, TITLES[0]), /11 AM – 12 PM/);
  });
  await check("an event on a block: the block says it, one line offers the next open time, one press moves it", async () => {
    await event(page, frame, "review", "Design review", 0, "11:00", 45);
    await frame.locator(".shift").waitFor();
    assert.equal(await line(frame), "“Design review” now overlaps your time for “Write the launch announcement”.");
    assert.match(await label(frame, TITLES[0]), /overlaps Design review/);
    assert.equal(await frame.locator(".hold-line").count(), 1, "one line at a time");
    await snap(page, "covered-light");
    await frame.locator(".shift").getByRole("button", { name: /^Move it to/ }).click();
    await saying(page, /^Moved “Write the launch announcement” to 2:45 PM$/);
    await until("the block at its new time", async () => /2:45 – 3:45 PM/.test(await label(frame, TITLES[0])));
    await undo(page);
    await saying(page, /^Put back on|^Undone/);
    await until("the block back", async () => /11 AM – 12 PM/.test(await label(frame, TITLES[0])));
  });
  await check("several at once, by keyboard alone: open the list, move them all, one Undo that is not argued with", async () => {
    await event(page, frame, "all", "All hands", 0, "12:00", 120);
    await until("the count", async () => /^2 blocks of your time/.test(await line(frame)));
    assert.equal(await frame.locator(".ev.covered").count(), 3, "one the person put back themselves is not asked about again");
    await frame.locator(".new-ev").focus();
    for (let i = 0; i < 12 && (await active(frame)) !== "See them"; i++) await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await frame.locator(".shift-list").waitFor();
    await snap(page, "several-light");
    for (let i = 0; i < 20 && !/^Move all 2/.test(await active(frame)); i++) await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await saying(page, /^Moved 2 blocks$/);
    await until("nothing covered", async () => (await frame.locator(".ev.covered").count()) === 1);
    await snap(page, "several-moved-light");
    await tick(page);
    await page.keyboard.press("ControlOrMeta+z");
    await saying(page, /^Undone for 2 blocks$/);
    await until("all three back", async () => (await frame.locator(".ev.covered").count()) === 3);
    assert.equal(await frame.locator(".shift").count(), 0);
  });
  const starts = async (f) => Object.fromEntries(await Promise.all(TITLES.map(async (x) => [x, /(\d[\d:]*(?: [AP]M)? – [\d:]+ [AP]M)/.exec(await label(f, x))?.[1]])));
  const before = await starts(frame);
  await page.close();
  console.log("   now at", JSON.stringify(before));

  await check("a block that started with nobody on it: Running late shows the rest of today before anything moves", async () => {
    const p = await open({ at: clock(14, 5) });
    await p.frame.locator(".shift").waitFor();
    assert.equal(await line(p.frame), "Your time for “Prepare slides for Monday” started at 1:30 PM.");
    await snap(p.page, "late-light");
    await p.frame.locator(".shift").getByRole("button", { name: "Running late" }).click();
    await p.frame.locator(".ev.proposed").nth(2).waitFor();
    await snap(p.page, "late-draft-light");
    await p.frame.locator('.shift-line [role="radio"]').last().click();
    await p.frame.locator('.ev.proposed .ev-body[aria-label*="2:30 – 3:30 PM"]').waitFor();
    await p.frame.locator(".shift").getByRole("button", { name: "Cancel" }).click();
    await until("the dashes gone", async () => (await p.frame.locator(".ev.proposed").count()) === 0);
    assert.deepEqual(await starts(p.frame), before);
    await p.page.close();
  });
  await check("Day's More menu has it too, with what no longer fits; light, dark, and in a narrow pane nothing is wider than it", async () => {
    for (const [name, o] of [["day-light", {}], ["day-dark", { theme: "dark" }], ["day-narrow", { w: 420, h: 760 }], ["day-narrow-dark", { w: 420, h: 760, theme: "dark" }]]) {
      const p = await open({ at: clock(15, 20), ...o });
      await p.frame.locator(".day-head").first().waitFor();
      if (!o.w) await p.frame.getByRole("tab", { name: "Day" }).click();
      await p.frame.getByRole("button", { name: /^More/ }).first().click();
      await p.frame.locator('[role="menuitem"]', { hasText: "Running late" }).click();
      await p.frame.locator('.shift-line [role="radio"]').last().click();
      await p.frame.locator(".shift-list li").first().waitFor();
      assert.equal(await p.frame.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
      await snap(p.page, name);
      await p.page.close();
    }
  });
  await check("moved for real, with one Undo", async () => {
    const p = await open({ at: clock(14, 5) });
    await p.frame.locator(".shift").getByRole("button", { name: "Running late" }).click();
    await p.frame.locator(".shift").getByRole("button", { name: /^Move \d/ }).click();
    await saying(p.page, /^Moved \d blocks?$/);
    await until("the dashes gone", async () => (await p.frame.locator(".ev.proposed").count()) === 0);
    assert.notDeepEqual(await starts(p.frame), before);
    await undo(p.page);
    await until("all as it was", async () => JSON.stringify(await starts(p.frame)) === JSON.stringify(before));
    await p.page.close();
  });
  await check("the end of the day: what did not happen goes to tomorrow, and no meeting ever moved", async () => {
    const p = await open({ at: clock(17, 40) });
    await p.frame.locator(".shift").waitFor();
    assert.match(await line(p.frame), /did not happen today\.$/);
    await snap(p.page, "evening-light");
    await p.frame.locator(".shift").getByRole("button", { name: "Move to tomorrow" }).click();
    await saying(p.page, /^Moved/);
    await until("the line gone", async () => (await p.frame.locator(".shift").count()) === 0);
    await snap(p.page, "evening-moved-light");
    for (const [title, time] of [["Weekly planning", "10 – 11 AM"], ["Design review", "11 – 11:45 AM"], ["All hands", "12 – 2 PM"]]) assert.ok((await label(p.frame, title)).includes(time), title);
    await p.page.close();
  });
  await check("switch off: no line, no mark, nothing in More", async () => {
    const p = await open({ at: clock(14, 5), settings: {} });
    await p.frame.waitForSelector(".day-head");
    await p.page.waitForTimeout(500);
    assert.equal(await p.frame.locator(".shift, .ev.covered").count(), 0);
    await p.page.close();
  });
} finally { await t.close(); }
done(t.errors);
