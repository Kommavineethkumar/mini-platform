// A day in Capital as a person would do it, against the built packages: the form that starts at the next free hour, the
// timeline and its free time, moving and deleting with Undo, hours left open, and "Plan the day in one go" (Labs,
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
const names = (frame) => frame.locator(".timeline > :is(article, .tl-gap, .tl-now-line)").evaluateAll((els) => els.map((e) => (e.matches("article") ? e.querySelector("strong") : e.firstElementChild)?.textContent));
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
    await f.getByRole("button", { name: /^6 free hours, 12:00/ }).click();
    assert.equal(await f.getByLabel("Start time").inputValue(), "12:00");
    await f.getByLabel("Start time").fill("14:00");
    await f.locator("#intention").fill("Call the bank");
    await f.getByRole("button", { name: "Plan hour" }).click();
    await until("the day", () => names(f), ["Now, 10:13 AM", "Draft the announcement", "2 free hours, 12:00 – 2:00 PM", "Call the bank", "3 free hours, 3:00 – 6:00 PM"]);
  });
  await check("the start time and the button line up, and no text is cut", async () => {
    for (const w of [1180, 700, 420, 320]) {
      await a.page.evaluate((x) => { const e = document.querySelector("#frame"); e.style.width = `${x}px`; }, w);
      await a.page.waitForTimeout(150);
      const r = await a.frame.evaluate(() => {
        const box = (q) => document.querySelector(q).getBoundingClientRect();
        const i = box("#intention"), time = box(".plan-form input[type=time]"), b = box(".plan-form > button"), s = box(".plan-form");
        return { wide: document.documentElement.scrollWidth <= innerWidth, foot: Math.abs(i.bottom - time.bottom), button: Math.abs(time.bottom - b.bottom), end: Math.abs(b.right - s.right), below: b.top >= time.bottom };
      });
      assert.ok(r.wide, `${w}: nothing scrolls sideways`);
      assert.ok(r.end <= 1, `${w}: the button ends with the form ${JSON.stringify(r)}`);
      if (!r.below) assert.ok(r.foot <= 2 && r.button <= 2, `${w}: feet level ${JSON.stringify(r)}`);
    }
    await a.page.evaluate(() => { document.querySelector("#frame").style.width = "1180px"; });
  });
  await check("moves, undoes and deletes an hour from the keyboard", async () => {
    const f = a.frame, key = (k) => a.page.keyboard.press(k);
    await f.getByRole("button", { name: "More for Draft the announcement" }).focus();
    await key("Enter");
    await f.getByRole("menuitem", { name: "Start Focus timer" }).waitFor();
    await until("the menu has focus", () => f.evaluate(() => document.activeElement?.textContent), "Start Focus timer");
    await key("ArrowDown"); await key("Enter");
    const time = f.locator(".tl-editing input[type=time]");
    await time.waitFor();
    await until("the time has focus", () => time.evaluate((e) => e === document.activeElement), true);
    await a.page.keyboard.type("0400PM"); await key("Enter");
    await until("moved", today, ["14:00 Call the bank", "16:00 Draft the announcement"]);
    await until("focus on its menu", () => focused(f), "More for Draft the announcement");
    await key("Control+z");
    await until("undone", today, ["11:00 Draft the announcement", "14:00 Call the bank"]);
    await f.getByRole("button", { name: "More for Call the bank" }).focus();
    await key("Enter");
    await f.getByRole("menuitem", { name: "Delete hour" }).waitFor();
    await until("the menu has focus", () => f.evaluate(() => document.activeElement?.textContent), "Start Focus timer");
    await key("End"); await key("Enter");
    await until("deleted", today, ["11:00 Draft the announcement"]);
    await f.getByText("“Call the bank” deleted.").first().waitFor();
    await until("focus stays in the timeline", () => f.evaluate(() => !!document.activeElement?.closest(".timeline")), true);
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
    await f.getByText("3 hours from earlier days were never closed.").waitFor();
    await f.getByRole("button", { name: "Go through them" }).click();
    await f.getByRole("radio", { name: "4" }).click();
    await f.getByRole("button", { name: "Happened, all 3 of them" }).click();
    await f.locator(".left-open").waitFor({ state: "detached" });
    await f.getByRole("button", { name: "Undo", exact: true }).click();
    await f.getByRole("button", { name: "Did not happen: Sort the photos" }).click();
    await f.getByText("2 hours from earlier days were never closed.").waitFor();
    await snap(b.page, "capital-left-open");
    await f.getByRole("button", { name: "Hide" }).click();
  });
  await check("the day is planned in one go, and one Undo takes it back", async () => {
    const f = b.frame;
    await f.getByRole("button", { name: "Plan the day" }).click();
    await f.getByRole("button", { name: "Same as yesterday, 2 hours" }).click();
    await f.getByRole("checkbox", { name: /Learn one shortcut/ }).focus(); await b.page.keyboard.press("Space");
    if (board) { await f.getByText("On the Board, due this week").or(f.getByText("On the Board for today")).waitFor(); await f.getByRole("checkbox", { name: /Send the Q3 numbers/ }).focus(); await b.page.keyboard.press("Space"); }
    const laid = () => f.locator(".pd-day li").evaluateAll((els) => els.map((e) => `${e.querySelector("select").selectedOptions[0].textContent} ${e.querySelector("strong").textContent}`));
    // Yesterday's hours at their own time where it is free; 9 AM has gone by.
    await until("laid out", laid, ["12:00 PM Answer the mail", "1:00 PM Read the contract", "3:00 PM Learn one shortcut", ...(board ? ["4:00 PM Send the Q3 numbers"] : [])]);
    await f.getByLabel("Start time of Learn one shortcut").selectOption({ label: "12:00 PM" });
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
