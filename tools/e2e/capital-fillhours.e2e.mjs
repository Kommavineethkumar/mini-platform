// "Fill in hours from your day" (Labs, `labsFillHours`) as a person would do it, on the real host with Schedule, Focus and the
// Board installed: the quiet line on Today, the list it opens, one press and one Undo, once with the mouse and once from the
// keyboard alone. The page's clock stands at 5:10 PM. Run with --binary <mini>.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.capital", t = await setup(), pad = (n) => String(n).padStart(2, "0");
const now = new Date(); now.setHours(17, 10, 0, 0);
const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
const at = (h, m = 0) => new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m);
const api = async (method, path, body) => { const r = await fetch(t.host.url + path, { method, headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify(body) }); const j = await r.json(); assert.ok(r.ok, `${path}: ${JSON.stringify(j)}`); return j; };
const act = async (action, input) => { const r = await api("POST", "/api/v1/actions/invoke", { action, input }); assert.equal(r.status, "ok", JSON.stringify(r)); return r.output; };
const today = async () => (await act("capital.hour.list.v1", { date: day })).hours.map((h) => `${h.startTime} ${h.intention}${h.status === "completed" ? ` done ${h.score ?? "-"}` : ""}`).sort();
const until = async (what, read, want) => { let got; for (let i = 0; i < 60; i++) { got = await read(); if (JSON.stringify(got) === JSON.stringify(want)) return; await new Promise((r) => setTimeout(r, 100)); } assert.deepEqual(got, want, what); };
/** Schedule keeps a personal workspace's events to itself, and Focus writes its blocks as they end, so both answers are given here:
 *  what Capital makes of them is what this checks. The Board and Capital answer for themselves. */
const neighbours = (page) => page.route("**/api/v1/actions/invoke", async (route) => {
  const { action } = route.request().postDataJSON() ?? {};
  const e = (title, from, to, extra = {}) => ({ title, day, start: `${day}T${from}`, end: `${day}T${to}`, yours: true, ...extra });
  const b = (title, h, m, minutes, extra = {}) => ({ title, startedAt: at(h, m).toISOString(), completedAt: new Date(at(h, m).getTime() + minutes * 6e4).toISOString(), focusedMin: minutes, ...extra });
  const output = action === "schedule.events.list.v1" ? { events: [e("Design review", "09:00", "10:00"), e("Standup", "10:00", "10:15"), e("Budget with the finance team and the people from the Lisbon office", "14:00", "15:30"), e("A private event", "12:00", "13:00", { busy: true })], now: `${day}T17:10`, truncated: false }
    : action === "focus.digest.list.v1" ? { digests: [b("Slides for Monday", 10, 15, 45), b("Write the letter", 11, 0, 50), b("Slides for Monday", 16, 0, 50)] } : null;
  if (!output) return route.continue();
  await route.fulfill({ json: { status: "ok", output } });
});
const open = (o = {}) => t.open(APP, { w: 1180, h: 900, settings: { labsFillHours: true }, onPage: async (p) => { await neighbours(p); await p.clock.setFixedTime(now); }, ...o });
const line = (f) => f.locator(".fill-line").textContent();
const focused = (f) => f.evaluate(() => { const e = document.activeElement; return e?.getAttribute("aria-label") ?? e?.textContent ?? ""; });

try {
  for (const a of [APP, "dev.mini.schedule", "dev.mini.focus", "dev.mini.teamboard"]) await t.host.install(a);
  await act("capital.hour.plan.v1", { intention: "Write the letter", category: "Artifact Creation", workMode: "human", date: day, startTime: "11:00" });
  const a = await open(), f = a.frame;
  await check("one line says what of today is missing", async () => {
    await f.locator(".fill-line").waitFor();
    assert.equal(await line(f), "6 hours of today are not here yet: 2 meetings, 1 focus block and 1 private event. 1 planned hour can be closed with what happened.Fill them in");
    await snap(a.page, "fill-line");
  });
  await check("the list is changed and added with one press, and one Undo takes it back", async () => {
    await f.getByRole("button", { name: "Fill them in" }).click();
    await until("focus on the heading", () => focused(f), "Fill in today");
    await snap(a.page, "fill-list");
    await f.getByRole("radiogroup", { name: /^Value of Design review/ }).getByRole("radio", { name: "4" }).click();
    await f.getByRole("button", { name: /^Change Budget.* at 2:00/ }).click();
    await f.getByLabel("What it was").fill("Budget");
    await f.getByLabel("What it was").press("Enter");
    await until("focus back on its button", async () => (await focused(f)).replace(/\s/g, " "), "Change Budget at 2:00 PM");
    await f.getByRole("button", { name: "Add 5 hours and close 1" }).click();
    await until("added", today, ["09:00 Design review done 4", "10:00 Slides for Monday done -", "11:00 Write the letter done -", "14:00 Budget done -", "15:00 Budget with the finance team and the people from the Lisbon office done -", "16:00 Slides for Monday done -"]);
    await f.getByText("1 hour was left out.").waitFor();
    await snap(a.page, "fill-added");
    await f.getByRole("button", { name: "Undo", exact: true }).click();
    await until("taken back", today, ["11:00 Write the letter"]);
  });
  await check("the same from the keyboard alone", async () => {
    const key = (k) => a.page.keyboard.press(k);
    await f.getByRole("button", { name: "Bring it back" }).focus(); await key("Enter");
    await until("on to the line's button", () => focused(f), "Fill them in");
    await key("Enter");
    await until("focus on the heading", () => focused(f), "Fill in today");
    await key("Tab"); await key("Tab"); await key("Space"); // Close, then the first hour: left out
    await key("Tab"); await key("Tab"); await key("ArrowRight"); // the second hour's value
    await until("the last hour is out, the next has a value", () => f.locator(".fill-hours li").evaluateAll((l) => l.slice(0, 2).map((x) => `${x.querySelector("input").checked} ${x.querySelector('[aria-checked="true"]')?.textContent ?? "-"}`)), ["false -", "true 2"]);
    await f.getByRole("button", { name: "Add 4 hours and close 1" }).focus(); await key("Enter");
    await until("added", async () => (await today())[0], "10:00 Slides for Monday done 2");
    await f.getByText("Added 4 hours and closed 1").first().waitFor();
    await key("Control+z");
    await until("taken back", today, ["11:00 Write the letter"]);
  });
  await check("nothing scrolls sideways, however narrow the pane, and it reads in the dark", async () => {
    await f.getByRole("button", { name: "Bring them back" }).click();
    await f.getByRole("button", { name: "Fill them in" }).click();
    for (const w of [700, 420, 320]) {
      await a.page.evaluate((x) => { document.querySelector("#frame").style.width = `${x}px`; }, w);
      await a.page.waitForTimeout(150);
      assert.ok(await f.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${w}`);
      if (w === 420) await snap(a.page, "fill-narrow");
    }
    await a.page.close();
    const d = await open({ theme: "dark" });
    await d.frame.getByRole("button", { name: "Fill them in" }).click();
    await d.frame.getByRole("button", { name: /^Change Design review/ }).click();
    await snap(d.page, "fill-dark");
    await d.page.close();
  });
} finally { await t.close(); }
done(t.errors);
