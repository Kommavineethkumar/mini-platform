// "Plan today" (Labs, Board setting `labsPlanToday`) against the real built packages and host: Board, Schedule and Focus together.
// Off shows nothing; on, a person empties Slipped, picks today's tasks, sees whether they fit, and does it all by keyboard.
//   node tools/e2e/labs-plantoday.e2e.mjs --binary target/debug/mini
// Without --binary (the dev host, which cannot run Schedule) the answers of Schedule and Focus are stood in for.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.teamboard", SCHEDULE = "dev.mini.schedule", FOCUS = "dev.mini.focus", on = { labsPlanToday: true };
const t = await setup();
const real = !!t.host.install, weekend = [0, 6].includes(new Date().getDay()); // Schedule's working days are Monday to Friday
const api = async (method, path, body) => (await fetch(`${t.host.url}/api/v1/${path}`, { method, headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined })).json();
const act = async (action, input = {}) => { const r = await api("POST", "actions/invoke", { action, input }); assert.equal(r.status, "ok", JSON.stringify(r)); return r.output; };
const pad = (n) => String(n).padStart(2, "0");
const iso = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const due = async (title) => (await act("teamboard.tasks.list.v1")).tasks.find((x) => x.title === title)?.due;
const LONG = "Order new badges for the front desk and the two meeting rooms upstairs, with the updated logo and the shorter names people asked for";
const seed = [["Send the Q3 numbers to Priya", "To do", -3], ["Fix the sign-up form", "Doing", -1], [LONG, "To do", -12], ["Return the projector", "To do", -5], ["Write the launch announcement", "To do", 0], ["Review Theo's budget draft", "To do", 0],
  ["Prepare slides for Monday", "Doing", 2], ["Book the venue for the offsite", "To do", 4], ["Update the hiring page", "To do", 30], ["Clean up the shared drive", "To do", null], ["Renew the domain", "Done", -2]];
/** The dev host has no guarded read, no list of actions and no Schedule: what the view asks for is answered here. */
let held = [];
const standIn = async (page) => {
  await page.route("**/cap/storage.kv/getGuarded", (r) => r.continue({ url: r.request().url().replace("getGuarded", "get") }));
  await page.route("**/cap/actions.invoke/list", (r) => r.fulfill({ json: { actions: ["schedule.events.list.v1", "schedule.time.open.v1", "schedule.event.create.v1", "schedule.event.undo.v1", "schedule.about.list.v1", "focus.session.start.v1"].map((id) => ({ id })) } }));
  await page.route("**/actions/invoke", (r) => {
    const { action, input } = r.request().postDataJSON(), answer = (output) => r.fulfill({ json: { status: "ok", output } });
    if (action === "schedule.events.list.v1") return answer({ events: [{ title: "Private lunch", start: `${iso(0)}T13:00`, end: `${iso(0)}T14:00` }], now: "", truncated: false });
    if (action === "schedule.about.list.v1") return answer({ events: held.map(({ version, ...e }) => e) });
    if (action === "schedule.time.open.v1") { const h = 8 + held.length * 2; return answer({ times: [{ start: `${iso(1)}T${pad(h)}:00`, end: `${iso(1)}T${pad(h + Math.floor(input.minutes / 60))}:${pad(input.minutes % 60)}` }], now: "" }); }
    if (action === "schedule.event.create.v1") { const at = Number(input.time.slice(0, 2)) * 60 + input.minutes; held.push({ task: input.about.task, eventId: `e${held.length}`, start: `${input.date}T${input.time}`, end: `${input.date}T${pad(Math.floor(at / 60))}:${pad(at % 60)}` }); return answer({ created: true, id: held.at(-1).eventId, version: 1 }); }
    if (action === "schedule.event.undo.v1") { held = held.filter((e) => e.eventId !== input.id); return answer({ removed: true }); }
    return r.continue();
  });
};
/** Opens the board with the keyboard in it, then Plan today with its key. */
const board = async (o = {}) => { const v = await t.open(APP, { w: 1180, h: 760, settings: on, ...(real ? {} : { onPage: standIn }), ...o }); await v.frame.locator("[data-task]").first().waitFor(); await v.frame.locator(".tb-personal").first().click(); return v; };
const plan = async (v) => { await v.page.keyboard.press("t"); await v.frame.locator(".pt-choose h3").first().waitFor(); };
const heads = (f) => f.locator(".pt-choose h3").allTextContents();
const picks = (f) => f.locator(".pt-pick .pt-t").allTextContents();
const focused = (f) => f.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent ?? "");
/** The menu is open and has the keyboard. */
const inMenu = (f) => f.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem");
/** Nothing sticks out sideways. */
const fits = (f) => f.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

try {
  if (real) for (const a of [APP, SCHEDULE, FOCUS]) await t.host.install(a);
  else { const v = await t.open(APP, { onPage: standIn }); await v.frame.locator("[data-task]").first().waitFor(); await v.page.close(); } // the dev host installs an app by opening it
  await act("teamboard.task.create.v1", { title: "First" });
  for (const x of (await act("teamboard.tasks.list.v1")).tasks) await act("teamboard.task.delete.v1", { id: x.id });
  for (const [title, column, d] of seed) await act("teamboard.task.create.v1", { title, column, ...(d === null ? {} : { due: iso(d) }) });

  await check("switch off: T does nothing, More does not name it, and other apps read an empty list", async () => {
    const { page, frame } = await board({ settings: {} });
    await page.keyboard.press("t"); await page.waitForTimeout(400);
    assert.equal(await frame.locator(".pt").count(), 0);
    await frame.getByRole("button", { name: "More", exact: true }).click();
    await frame.locator('[role="menu"]').waitFor();
    assert.equal(await frame.getByRole("menuitem", { name: /Plan today/ }).count(), 0);
    assert.deepEqual((await act("teamboard.today.list.v1")).tasks, []);
    await page.close();
  });
  if (real) {
    await api("PUT", `apps/${APP}/settings`, on);
    // an event today, wherever the clock stands
    const cal = await t.open(SCHEDULE, { w: 1000, h: 700 });
    await cal.frame.locator(".day-head").first().waitFor();
    const at = `${pad(Math.min(22, Math.max(9, new Date().getHours() + 1)))}:00`;
    await cal.page.evaluate((a) => window.__shell.send({ type: "command", name: "schedule.event.create.v1", id: "e1", args: a }), { title: "Private lunch", date: iso(0), time: at, minutes: 45 });
    await cal.page.waitForFunction(() => window.__shell.messages.some((m) => m.type === "commandResult" && m.re === "e1"));
    // it stays open: Schedule adds and takes back events in its own page, which Mini's window opens by itself and this one does not
  }

  const { page, frame } = await board();
  await check("on: T opens it, slipped tasks first and the longest first", async () => {
    await plan({ page, frame });
    assert.deepEqual((await heads(frame)).map((x) => x.trim()), ["Slipped 4", "Due today 2", "Under way 1", "Due in the next 7 days 1"]);
    assert.equal(await frame.locator(".pt-row .pt-t").first().textContent(), LONG);
    assert.equal(await frame.getByText("Clean up the shared drive").count(), await frame.locator(".tb-view").getByText("Clean up the shared drive").count()); // Everything else is closed
    // Outside the working day there is no free time to speak of until something is picked.
    await frame.locator(".pt-fit").filter({ hasText: weekend || new Date().getHours() >= 18 ? /^$/ : /free|working time/ }).waitFor({ state: "attached" });
    assert.equal(await frame.getByText("Private lunch").count(), 0);
    await snap(page, "plan-empty-light");
  });
  await check("by keyboard: add two, date one, and move the rest at once", async () => {
    assert.match(await focused(frame), /^Add Order new badges/);
    await page.keyboard.press("Enter");
    await frame.waitForFunction(() => /^Add Return the projector/.test(document.activeElement?.getAttribute("aria-label") ?? ""));
    await page.keyboard.press("Shift+Tab");
    assert.equal(await focused(frame), "Move the date of Return the projector");
    await page.keyboard.press("Enter");
    await inMenu(frame);
    await page.keyboard.press("Enter"); // Tomorrow
    await frame.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Undo the new date of Return the projector");
    assert.equal(await due("Return the projector"), iso(1));
    await page.keyboard.press("z");
    await frame.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Add Return the projector to Today");
    assert.equal(await due("Return the projector"), iso(-5));
    await frame.getByRole("button", { name: "Move all 3" }).focus();
    await page.keyboard.press("Enter");
    await inMenu(frame);
    await page.keyboard.press("End"); await page.keyboard.press("Enter"); // No date
    await frame.getByText("3 tasks have no date now.").first().waitFor();
    assert.equal(await due("Fix the sign-up form"), null);
    await snap(page, "slipped-emptied");
    await frame.waitForFunction(() => document.activeElement?.textContent === "Undo");
    await page.keyboard.press("Enter");
    await frame.getByRole("button", { name: "Move all 3" }).waitFor();
    assert.deepEqual([await due("Fix the sign-up form"), await due("Send the Q3 numbers to Priya")], [iso(-1), iso(-3)]);
  });
  await check("today: more tasks, a length, an order, and a sentence that adds up", async () => {
    for (const x of ["Write the launch announcement", "Review Theo's budget draft", "Prepare slides for Monday"]) await frame.getByRole("button", { name: `Add ${x} to Today` }).click();
    await frame.getByRole("combobox", { name: "Time for Write the launch announcement" }).selectOption({ label: "1 hr 30 min" });
    await frame.locator(".pt-fit").filter({ hasText: /^4 tasks, 3 hr\./ }).waitFor();
    await frame.getByRole("combobox", { name: "Time for Write the launch announcement" }).focus();
    await page.keyboard.press("Alt+ArrowUp");
    await frame.waitForFunction(() => document.querySelector(".pt-pick .pt-t")?.textContent === "Write the launch announcement");
    assert.equal(await focused(frame), "Time for Write the launch announcement");
    await page.waitForTimeout(400);
    await frame.locator(".pt-pick .pt-title").first().click({ trial: true }); // the tick's reach stays its own
    // and by drag: the last one to the top
    const from = await frame.locator(".pt-pick").last().boundingBox(), to = await frame.locator(".pt-pick").first().boundingBox();
    await page.mouse.move(from.x + 200, from.y + 8); await page.mouse.down(); await page.mouse.move(from.x + 200, from.y - 30, { steps: 4 }); await page.mouse.move(to.x + 200, to.y + 4, { steps: 8 }); await page.mouse.up();
    await frame.waitForFunction(() => document.querySelector(".pt-pick .pt-t")?.textContent === "Prepare slides for Monday");
    await frame.getByRole("button", { name: "More for Prepare slides for Monday" }).click();
    await frame.getByRole("menuitem", { name: /^Move down/ }).click();
    await frame.waitForFunction(() => document.querySelector(".pt-pick .pt-t")?.textContent === "Write the launch announcement");
    await snap(page, "plan-full-light");
    if (real) assert.deepEqual((await act("teamboard.today.list.v1")).tasks.map((x) => [x.title, x.minutes, x.done]), [["Write the launch announcement", 90, false], ["Prepare slides for Monday", 30, false], [LONG, 30, false], ["Review Theo's budget draft", 30, false]]);
  });
  await check("done, and the line above the board opens it again", async () => {
    await frame.getByRole("checkbox", { name: "Prepare slides for Monday, done" }).focus();
    await page.keyboard.press("Space");
    await frame.locator(".pt-fit").filter({ hasText: /^3 tasks left, 2 hr 30 min\./ }).waitFor();
    await page.keyboard.press("Escape");
    await frame.locator(".pt").waitFor({ state: "detached" });
    assert.match(await frame.locator(".pt-line").textContent(), /^Today: 1 of 4 done·Next: Write the launch announcement$/);
    await page.waitForTimeout(8200); // the board's undo bar has gone
    await snap(page, "board-line-light");
    await frame.locator(".pt-line").click();
    await frame.locator(".pt-pick").first().waitFor();
  });
  await check("every task left gets an open time, the rows say when, and one Undo takes them all back", async () => {
    const mine = async () => (await act("schedule.events.list.v1", { from: iso(0), to: iso(5), limit: 100 })).events.map((e) => e.title);
    const put = frame.getByRole("button", { name: "Put it in my schedule" }), said = frame.locator(".pt-foot .pt-said");
    await put.focus(); await page.keyboard.press("Enter");
    await said.filter({ hasText: /^3 tasks are in your schedule now\./ }).waitFor({ timeout: 20_000 });
    assert.equal(await focused(frame), "Open my schedule");
    assert.equal(await frame.locator(".pt-pick:not([data-done]) .pt-m").filter({ hasText: /Planned .*\d+:\d\d/ }).count(), 3);
    if (real) assert.equal((await mine()).filter((x) => x === "Write the launch announcement").length, 1);
    await snap(page, "plan-placed-light");
    await said.getByRole("button", { name: "Undo" }).click();
    await said.filter({ hasText: "3 tasks taken off your schedule." }).waitFor({ timeout: 20_000 });
    await put.waitFor();
    if (real) assert.equal((await mine()).includes("Write the launch announcement"), false);
    await put.click();
    await said.filter({ hasText: /^3 tasks are in your schedule now\./ }).waitFor({ timeout: 20_000 });
    await frame.getByRole("button", { name: "Open my schedule" }).click();
    await page.waitForFunction(() => window.__shell.messages.some((m) => m.type === "openView" && m.app === "dev.mini.schedule" && m.params?.day));
  });
  await check("Focus starts for the next task", async () => {
    await frame.getByRole("button", { name: "Start focus" }).click();
    await page.waitForFunction(() => window.__shell.messages.some((m) => m.type === "intent.send" && m.intent === "focus.start" && m.data.linkedTaskId && m.data.minutes === 90));
  });
  await page.close();

  await check("dark, and narrow with one side at a time", async () => {
    const d = await board({ theme: "dark" });
    await plan(d); await d.page.waitForTimeout(500); await snap(d.page, "plan-full-dark"); await d.page.close();
    const n = await board({ w: 420 });
    await plan(n);
    assert.equal(await fits(n.frame), true);
    assert.equal(await n.frame.locator(".pt-today").isVisible(), false);
    await snap(n.page, "plan-narrow-choose");
    await n.frame.getByRole("tab", { name: /^Today/ }).click();
    assert.deepEqual((await picks(n.frame)).length, 4);
    assert.equal(await fits(n.frame), true);
    await snap(n.page, "plan-narrow-today");
    await n.page.close();
  });
} finally { await t.close(); }
done(t.errors.filter((e) => real || !e.includes("LOCAL_NETWORK_ACCESS")));
