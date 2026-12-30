// "The week on the board" (Labs, Board setting `labsWeekBoard`) against the real built packages and host, with Schedule beside
// it: off shows nothing; on, a person lays out a week by mouse, by menu and by keyboard, and spreads what slipped with one undo.
//   node tools/e2e/labs-weekboard.e2e.mjs --binary target/debug/mini
// The page's clock stands at 10:00 on a Wednesday ahead, so the week is the same whatever the day. Without --binary the dev
// host cannot run Schedule: its answers are stood in for.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.teamboard", SCHEDULE = "dev.mini.schedule", on = { labsWeekBoard: true, labsPlanToday: true };
const t = await setup(), real = !!t.host.install;
const now = new Date(); now.setDate(now.getDate() + ((3 - now.getDay() + 7) % 7 || 7)); now.setHours(10, 0, 0, 0);
const api = async (method, path, body) => (await fetch(`${t.host.url}/api/v1/${path}`, { method, headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined })).json();
const act = async (action, input = {}) => { const r = await api("POST", "actions/invoke", { action, input }); assert.equal(r.status, "ok", JSON.stringify(r)); return r.output; };
const pad = (n) => String(n).padStart(2, "0");
/** `n` days after the Wednesday the clock stands at. */
const iso = (n) => { const d = new Date(now); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const due = async (title) => (await act("teamboard.tasks.list.v1")).tasks.find((x) => x.title === title)?.due;
const until = async (what, read, want) => { let got; for (let i = 0; i < 60; i++) { got = await read(); if (JSON.stringify(got) === JSON.stringify(want)) return; await new Promise((r) => setTimeout(r, 100)); } assert.deepEqual(got, want, what); };
const LONG = "Order new badges for the front desk and the two meeting rooms upstairs, with the updated logo and the shorter names people asked for";
const seed = [["Send the Q3 numbers to Priya", "To do", -3], ["Fix the sign-up form", "Doing", -1], [LONG, "To do", -12], ["Return the projector", "To do", -5], ["Close the old accounts", "To do", -20],
  ["Renew the domain", "Done", -2], ["Write the launch announcement", "Doing", 0], ["Review Theo's budget draft", "To do", 0], ["Send the weekly note", "Done", 0], ["Prepare slides for Monday", "Doing", 1], ["Call the printers", "To do", 1],
  ["Check the invoices", "To do", 1], ["Answer the survey", "To do", 1], ["Book the venue for the offsite", "To do", 5], ["Update the hiring page", "To do", 30], ["Clean up the shared drive", "To do", null], ["Sort the photo archive", "To do", null]];
const standIn = async (page) => {
  await page.route("**/cap/storage.kv/getGuarded", (r) => r.continue({ url: r.request().url().replace("getGuarded", "get") }));
  await page.route("**/cap/actions.invoke/list", (r) => r.fulfill({ json: { actions: [{ id: "schedule.events.list.v1" }] } }));
  await page.route("**/actions/invoke", (r) => (r.request().postDataJSON().action === "schedule.events.list.v1"
    ? r.fulfill({ json: { status: "ok", output: { events: [{ title: "Private lunch", start: `${iso(1)}T12:00`, end: `${iso(1)}T15:00` }], now: "", truncated: false } } }) : r.continue()));
};
const board = async (o = {}) => {
  const v = await t.open(APP, { w: 1180, h: 760, settings: on, ...o, onPage: async (p) => { await p.clock.setFixedTime(now); if (!real) await standIn(p); } });
  await v.frame.locator("[data-task]").first().waitFor();
  return v;
};
const day = (f, n) => f.locator(`[data-day="${iso(n)}"]`);
const titles = (at) => at.locator(".t-title").allTextContents();
const card = (f, title) => f.locator("[data-task]").filter({ hasText: title });
const fits = (f) => f.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
/** Lets the page's own drag and drop run, as a hand would: down, a little, there, up. */
const dragTo = async (page, from, to) => {
  const a = await from.boundingBox(), b = await to.boundingBox();
  await page.mouse.move(a.x + 20, a.y + 12); await page.mouse.down(); await page.mouse.move(a.x + 40, a.y + 24, { steps: 4 });
  await page.mouse.move(b.x + b.width / 2, b.y + Math.min(b.height - 20, 260), { steps: 8 }); await page.mouse.up();
};

try {
  if (real) for (const a of [APP, SCHEDULE]) await t.host.install(a);
  else { const v = await t.open(APP, { onPage: standIn }); await v.frame.locator("[data-task]").first().waitFor(); await v.page.close(); }
  await act("teamboard.task.create.v1", { title: "First" });
  for (const x of (await act("teamboard.tasks.list.v1")).tasks) await act("teamboard.task.delete.v1", { id: x.id });
  for (const [title, column, d] of seed) await act("teamboard.task.create.v1", { title, column, ...(d === null ? {} : { due: iso(d) }) });

  await check("switch off: the board's own views and no Week", async () => {
    const { page, frame } = await board({ settings: {} });
    const views = (await frame.getByRole("tablist", { name: "View" }).getByRole("tab").allTextContents()).map((x) => x.trim());
    assert.deepEqual(views.slice(0, 3), ["Board", "Table", "Timeline"]);
    assert.ok(!views.includes("Week"), views.join());
    await page.close();
  });
  if (real) {
    await api("PUT", `apps/${APP}/settings`, on);
    const cal = await t.open(SCHEDULE, { w: 1000, h: 700 });
    await cal.frame.locator(".day-head").first().waitFor();
    await cal.page.evaluate((a) => window.__shell.send({ type: "command", name: "schedule.event.create.v1", id: "e1", args: a }), { title: "Private lunch", date: iso(1), time: "12:00", minutes: 180 });
    await cal.page.waitForFunction(() => window.__shell.messages.some((m) => m.type === "commandResult" && m.re === "e1"));
  }

  const { page, frame } = await board();
  await check("on: Week lays the tasks out by day, slipped first, today named", async () => {
    await frame.getByRole("tab", { name: "Week" }).click();
    await frame.locator(".wk-day").first().waitFor();
    assert.equal(await frame.locator(".wk-bar h2").textContent(), "This week");
    assert.deepEqual(await titles(frame.locator(".wk-slipped")), ["Close the old accounts", LONG, "Return the projector", "Send the Q3 numbers to Priya", "Fix the sign-up form"]);
    assert.deepEqual(await titles(day(frame, 0)), ["Review Theo's budget draft", "Write the launch announcement", "Send the weekly note"]);
    assert.equal(await frame.locator(".wk-today").count(), 1);
    assert.equal(await day(frame, 0).locator(".wk-today").textContent(), "Today");
    await day(frame, 1).getByText("Events take 3 hr").waitFor({ timeout: 15_000 });
    assert.equal(await frame.getByText("Private lunch").count(), 0);
    assert.equal(await fits(frame), true);
    await page.waitForTimeout(400); await snap(page, "week-light");
  });
  await check("drag: a card to Friday, and one with no date to today; Undo takes it back", async () => {
    await dragTo(page, card(frame, "Return the projector"), day(frame, 2));
    await until("on the board", () => due("Return the projector"), iso(2));
    assert.deepEqual(await titles(day(frame, 2)), ["Return the projector"]);
    await frame.getByRole("button", { name: /^Undo/ }).click();
    await until("back", () => due("Return the projector"), iso(-5));
    await frame.getByRole("button", { name: /^Not on these days/ }).click();
    await card(frame, "Clean up the shared drive").waitFor();
    await page.waitForTimeout(300); await snap(page, "week-drawer-light");
    await dragTo(page, card(frame, "Clean up the shared drive"), day(frame, 0));
    await until("dated", () => due("Clean up the shared drive"), iso(0));
    await frame.getByRole("button", { name: /^Fold the tasks/ }).click();
  });
  await check("keyboard: Alt with an arrow by a day, over the weekend, and the card keeps the keyboard", async () => {
    const c = "Call the printers";
    await card(frame, c).focus();
    await page.keyboard.press("Alt+ArrowRight");
    await until("Friday", () => due(c), iso(2));
    await frame.waitForFunction((x) => document.activeElement?.closest("[data-task]")?.textContent.includes(x), c);
    await page.keyboard.press("Alt+ArrowRight");
    await until("Monday", () => due(c), iso(5));
    await frame.waitForFunction((x) => document.activeElement?.closest("[data-task]")?.textContent.includes(x), c);
    assert.equal(await frame.locator(".wk-bar h2").textContent(), "Next week");
    await page.keyboard.press("z");
    await until("back in one go", () => due(c), iso(1));
    await until("the week behind it stays", () => frame.locator(".wk-bar h2").textContent(), "Next week");
    await page.keyboard.press("w");
    await frame.waitForFunction(() => document.querySelector(".wk-bar h2")?.textContent === "This week");
    await page.keyboard.press(","); await frame.waitForFunction(() => document.querySelector(".wk-bar h2")?.textContent === "Last week");
    await page.keyboard.press("."); await frame.waitForFunction(() => document.querySelector(".wk-bar h2")?.textContent === "This week");
  });
  await check("menu: the days in words", async () => {
    await frame.getByRole("button", { name: "Move Call the printers to another day" }).focus();
    await page.keyboard.press("Enter");
    await frame.locator('[role="menu"]').waitFor();
    await snap(page, "week-menu-light");
    await frame.getByRole("menuitem", { name: /^Today/ }).click();
    await until("today", () => due("Call the printers"), iso(0));
  });
  await check("an empty day takes a new task with its date", async () => {
    await frame.getByRole("button", { name: "Add a task for Friday" }).click();
    await frame.waitForFunction(() => document.activeElement?.matches(".quick input"));
    await page.keyboard.type("Thank the speakers"); await page.keyboard.press("Enter");
    await until("added", () => due("Thank the speakers"), iso(2));
    await page.keyboard.press("Escape");
    assert.ok((await titles(day(frame, 2))).includes("Thank the speakers"));
  });
  await check("spread: shown first, changed by hand, one press, one undo", async () => {
    const was = await Promise.all(seed.slice(0, 5).map(([x]) => due(x)));
    await frame.getByRole("button", { name: "Spread over this week" }).focus();
    await page.keyboard.press("Enter");
    await frame.locator(".wk-note").getByText(/^5 tasks would move:/).waitFor();
    assert.deepEqual(await Promise.all(seed.slice(0, 5).map(([x]) => due(x))), was); // nothing yet
    assert.equal(await frame.locator("[data-proposed]").count(), 5);
    await page.waitForTimeout(600); await snap(page, "week-spread-light");
    await card(frame, "Fix the sign-up form").focus(); await page.keyboard.press("Alt+ArrowLeft");
    await frame.waitForFunction(() => document.querySelectorAll("[data-proposed]").length === 5);
    assert.equal(await due("Fix the sign-up form"), iso(-1));
    await frame.getByRole("button", { name: "Move 5 tasks" }).click();
    await frame.getByText("5 tasks have a new day now.").first().waitFor({ timeout: 20_000 });
    for (const [x] of seed.slice(0, 5)) assert.ok((await due(x)) >= iso(0), x);
    assert.equal(await frame.locator(".wk-slipped").count(), 0);
    await snap(page, "week-spread-done-light");
    await frame.waitForFunction(() => document.activeElement?.textContent === "Undo");
    await page.keyboard.press("Enter");
    await frame.locator(".wk-slipped").waitFor({ timeout: 20_000 });
    await until("back", () => Promise.all(seed.slice(0, 5).map(([x]) => due(x))), was);
  });
  await page.close();

  await check("dark, and narrow with one day at a time", async () => {
    const d = await board({ theme: "dark" });
    await d.frame.locator(".wk-day").first().waitFor(); // the view is remembered
    await d.page.waitForTimeout(600); await snap(d.page, "week-dark"); await d.page.close();
    const n = await board({ w: 420 });
    await n.frame.locator(".wk-strip").waitFor();
    assert.equal(await n.frame.locator(".wk-day").count(), 1);
    assert.equal(await fits(n.frame), true);
    await n.page.waitForTimeout(400); await snap(n.page, "week-narrow");
    await n.frame.getByRole("button", { name: /^Slipped, 5 tasks/ }).click();
    await n.page.waitForTimeout(300); await snap(n.page, "week-narrow-slipped");
    await n.frame.getByRole("button", { name: "Move Return the projector to another day" }).click();
    await n.frame.getByRole("menuitem", { name: /^Tomorrow/ }).click();
    await until("moved", () => due("Return the projector"), iso(1));
    await n.frame.getByRole("button", { name: /^Slipped, 4 tasks/ }).waitFor();
    await n.frame.getByRole("button", { name: /^Thursday/ }).click();
    await card(n.frame, "Return the projector").waitFor();
    await n.page.close();
  });
} finally { await t.close(); }
done(t.errors.filter((e) => real || !e.includes("LOCAL_NETWORK_ACCESS")));
