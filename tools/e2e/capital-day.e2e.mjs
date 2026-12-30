// A day in Capital as a person would do it, against the built packages: the form that starts at the next free hour, the
// timeline and its free time, editing and removing with Undo, hours left open, and "Plan the day in one go" (Labs,
// `labsPlanDayHours`), then the main steps again from the keyboard alone. The page's clock stands at 10:13 AM.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.capital", BOARD = "dev.mini.teamboard";
const t = await setup();
const pad = (n) => String(n).padStart(2, "0");
const iso = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const now = new Date(); now.setHours(10, 13, 0, 0);
const act = async (action, input) => {
  const r = await (await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) })).json();
  assert.equal(r.status, "ok", JSON.stringify(r));
  return r.output;
};
const plan = (day, startTime, intention, category = "Learning") => act("capital.hour.plan.v1", { intention, category, workMode: "human", date: iso(day), startTime });
const today = async () => (await act("capital.hour.list.v1", { date: iso(0) })).hours.map((h) => `${h.startTime} ${h.intention}`).sort();
const open = (o = {}) => t.open(APP, { w: 1180, h: 860, onPage: (p) => { void p.clock.setFixedTime(now); }, ...o });
const names = (frame) => frame.locator("article, .free-gap, .now-line").evaluateAll((els) => els.map((e) => (e.matches("article") ? e.querySelector("strong") : e.firstElementChild)?.textContent.replace(/\u00a0/g, " ")));
const focused = (frame) => frame.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.id ?? "");
const until = async (what, read, want) => { let got; for (let i = 0; i < 40; i++) { got = await read(); if (JSON.stringify(got) === JSON.stringify(want)) return; await new Promise((r) => setTimeout(r, 100)); } assert.deepEqual(got, want, what); };

try {
  // The dev host answers for one app at a time; the real one has the Board too.
  const board = !!t.host.install;
  if (board) for (const a of [APP, BOARD]) await t.host.install(a);
  const a = await open();
  await check("the form starts at the next free hour and moves on", async () => {
    const f = a.frame;
    assert.equal(await f.getByLabel("Start time").inputValue(), "11:00");
    await f.locator("#intention").fill("Draft the announcement");
    await f.locator("#intention").press("Enter");
    await until("moved on", () => f.getByLabel("Start time").inputValue(), "12:00");
    assert.equal(await f.locator("#intention").inputValue(), "");
    assert.equal(await focused(f), "intention");
    await f.getByLabel("Start time").fill("11:30");
    await f.getByText("“Draft the announcement” is already at 11:00 AM.").waitFor();
  });
  await check("a press on free time plans there", async () => {
    const f = a.frame;
    await f.getByRole("button", { name: /^12:00.PM – 6:00.PM/ }).click();
    assert.equal(await f.getByLabel("Start time").inputValue(), "12:00");
    await f.getByLabel("Start time").fill("14:00");
    await f.locator("#intention").fill("Call the bank");
    await f.getByRole("button", { name: "Plan hour" }).click();
    await until("the day", () => names(f), ["11:00 AM · Draft the announcement", "12:00 PM – 2:00 PM · 2 free hours", "2:00 PM · Call the bank", "3:00 PM – 6:00 PM · 3 free hours"]);
  });
  await check("nothing scrolls sideways, however narrow the pane", async () => {
    for (const w of [1180, 700, 420, 320]) {
      await a.page.evaluate((x) => { document.querySelector("#frame").style.width = `${x}px`; }, w);
      await a.page.waitForTimeout(150);
      assert.ok(await a.frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${w}`);
    }
    await a.page.evaluate(() => { document.querySelector("#frame").style.width = "1180px"; });
  });
  await check("the week's head keeps its buttons apart, however narrow the pane", async () => {
    await a.frame.getByRole("radio", { name: "Week" }).click();
    await a.frame.locator(".week-nav").waitFor();
    const over = [];
    for (const w of [1180, 420, 320]) {
      await a.page.evaluate((x) => { document.querySelector("#frame").style.width = `${x}px`; }, w);
      await a.page.waitForTimeout(150);
      over.push(...await a.frame.locator(".card-head", { has: a.frame.locator(".week-nav") }).evaluate((head) => {
        const box = [...head.querySelectorAll("button, h2")].map((e) => ({ what: e.getAttribute("aria-label") ?? e.textContent, r: e.getBoundingClientRect() }));
        return box.flatMap((x, i) => box.slice(i + 1).filter((y) => x.r.left < y.r.right - 1 && y.r.left < x.r.right - 1 && x.r.top < y.r.bottom - 1 && y.r.top < x.r.bottom - 1).map((y) => `${innerWidth}: ${x.what} over ${y.what}`));
      }));
    }
    await a.frame.getByRole("radio", { name: "Day" }).click();
    await a.page.evaluate(() => { document.querySelector("#frame").style.width = "1180px"; });
    assert.deepEqual(over, []);
  });
  await check("edits, undoes and removes an hour from the keyboard", async () => {
    const f = a.frame, key = (k) => a.page.keyboard.press(k);
    const menu = async (name, item) => {
      await f.getByRole("button", { name: `More for ${name}` }).focus();
      await key("Enter");
      await f.getByRole("menuitem", { name: item }).waitFor();
      for (let i = 0; i < 8 && await f.evaluate(() => document.activeElement?.textContent) !== item; i++) await key("ArrowDown");
      await until(`${item} has focus`, () => f.evaluate(() => document.activeElement?.textContent), item);
      await key("Enter");
    };
    await menu("Draft the announcement", "Edit");
    await until("the intention has focus", () => f.evaluate(() => document.activeElement?.matches("article form input")), true);
    const time = f.locator("article form input[type=time]");
    for (let i = 0; i < 8 && !await time.evaluate((e) => e === document.activeElement); i++) await key("Tab");
    await a.page.keyboard.type("0400PM"); await key("Enter");
    await until("moved", today, ["14:00 Call the bank", "16:00 Draft the announcement"]);
    await until("focus on its menu", () => focused(f), "More for Draft the announcement");
    await key("Control+z");
    await until("undone", today, ["11:00 Draft the announcement", "14:00 Call the bank"]);
    await menu("Call the bank", "Remove from plan");
    await until("removed", today, ["11:00 Draft the announcement"]);
    await f.getByText("Removed “Call the bank”").first().waitFor();
    await until("focus stays in the timeline", () => f.evaluate(() => !!document.activeElement?.closest("article, .free-gap")), true);
    await f.getByRole("button", { name: "Undo", exact: true }).click();
    await until("back", today, ["11:00 Draft the announcement", "14:00 Call the bank"]);
  });
  await a.page.close();

  for (const [d, time, what, category] of [[-1, "09:00", "Answer the mail", "Work & Domain Depth"], [-1, "13:00", "Read the contract"], [-3, "15:00", "Sort the photos"]]) await plan(d, time, what, category);
  await act("capital.backlog.add.v1", { title: "Learn one shortcut", minutes: 15, category: "Learning", energy: "Low" });
  if (board) await act("teamboard.task.create.v1", { title: "Send the Q3 numbers", due: iso(0) });
  const b = await open({ settings: { labsPlanDayHours: true } });
  await check("hours left open are answered in one press, all of them with one Undo", async () => {
    const f = b.frame;
    await f.getByRole("heading", { name: /^Still open from earlier days/ }).waitFor();
    await f.getByRole("radio", { name: "4" }).click();
    await f.getByRole("button", { name: "Happened, all 3 of them" }).click();
    await f.getByRole("heading", { name: /^Still open from earlier days/ }).waitFor({ state: "detached" });
    await f.getByRole("button", { name: "Undo", exact: true }).click();
    await f.getByRole("button", { name: "Did not happen: Sort the photos" }).click();
    await f.getByRole("button", { name: "Happened, all 2 of them" }).waitFor();
    await snap(b.page, "capital-left-open");
  });
  await check("the day is planned in one go, and one Undo takes it back", async () => {
    const f = b.frame;
    await f.getByRole("button", { name: "Plan the day" }).click();
    await f.getByRole("button", { name: "Same as yesterday, 2 hours" }).click();
    await f.getByRole("checkbox", { name: /Learn one shortcut/ }).focus(); await b.page.keyboard.press("Space");
    if (board) { await f.getByText("On the Board, due this week").or(f.getByText("On the Board for today")).waitFor(); await f.getByRole("checkbox", { name: /Send the Q3 numbers/ }).focus(); await b.page.keyboard.press("Space"); }
    const laid = () => f.locator(".pd-day li").evaluateAll((els) => els.map((e) => `${e.querySelector("select").selectedOptions[0].textContent.replace(/\u00a0/g, " ")} ${e.querySelector("strong").textContent}`));
    // Yesterday's hours at their own time where it is free; 9 AM has gone by.
    await until("laid out", laid, ["12:00 PM Answer the mail", "1:00 PM Read the contract", "3:00 PM Learn one shortcut", ...(board ? ["4:00 PM Send the Q3 numbers"] : [])]);
    await f.getByLabel("Start time of Learn one shortcut").selectOption("720");
    await until("changed places", laid, ["12:00 PM Learn one shortcut", "1:00 PM Read the contract", "3:00 PM Answer the mail", ...(board ? ["4:00 PM Send the Q3 numbers"] : [])]);
    await snap(b.page, "capital-plan-the-day");
    await f.getByRole("button", { name: board ? "Plan 4 hours" : "Plan 3 hours" }).click();
    await until("planned", today, ["11:00 Draft the announcement", "12:00 Learn one shortcut", "13:00 Read the contract", "14:00 Call the bank", "15:00 Answer the mail", ...(board ? ["16:00 Send the Q3 numbers"] : [])]);
    await snap(b.page, "capital-day-planned");
    await f.getByRole("button", { name: "Undo", exact: true }).click();
    await until("taken back", today, ["11:00 Draft the announcement", "14:00 Call the bank"]);
  });
  await b.page.close();
} finally { await t.close(); }
// The dev host has no `actions.invoke`, so asking it which apps are there is a 404 (the panel then goes without the Board), and
// headless Chrome may refuse its event socket. On the real host every problem counts.
done(t.errors.filter((e) => t.host.install || !/LOCAL_NETWORK_ACCESS|status of 404/.test(e)));
