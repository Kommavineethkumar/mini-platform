// "Where you want your hours to go" (Labs, `labsHourTargets`) as a person would do it: set the hours, see this week beside them,
// and take what planning offers first, from the keyboard. The page's clock stands at 10:13 AM on this week's Wednesday.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.capital", t = await setup(), pad = (n) => String(n).padStart(2, "0");
const now = new Date(); now.setDate(now.getDate() + (3 - now.getDay())); now.setHours(10, 13, 0, 0);
const iso = (n) => { const d = new Date(now); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const act = async (action, input) => { const r = await (await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) })).json(); assert.equal(r.status, "ok", JSON.stringify(r)); return r.output; };
const until = async (what, read, want) => { let got; for (let i = 0; i < 60; i++) { got = await read(); if (JSON.stringify(got) === JSON.stringify(want)) return; await new Promise((r) => setTimeout(r, 100)); } assert.deepEqual(got, want, what); };
// As they are kept, and as a person reads them (`categoryName` in apps/capital/src/core.ts).
const [L, A, O, U, W] = ["Learning", "Artifact Creation", "Opportunity Development", "Automation & Leverage", "Work & Domain Depth"];
const [sL, sA, sO, sU, sW] = ["Learning", "Making things", "Finding new work", "Saving time later", "Main work"];
const hour = (n, h, intention, category, status = "completed") => ({ id: `${n}-${h}`, date: iso(n), startTime: `${pad(h)}:00`, intention, category, workMode: "human", expectedOutput: "", status, ...(status === "completed" ? { score: 3 } : {}), createdAt: `${iso(n)}T00:00:00Z`, updatedAt: `${iso(n)}T00:00:00Z` });
const hours = [
  // Last week, then Monday, Tuesday and this morning; two are planned for later, and one comes from an old backup.
  ...[-9, -8, -7].flatMap((d) => [hour(d, 9, "French", L), hour(d, 10, "Slides", A), hour(d, 11, "Slides", A), hour(d, 14, "Budget", W)]),
  hour(-2, 9, "French", L), hour(-2, 10, "Budget", W), hour(-2, 11, "Budget", W), hour(-2, 14, "Slides", A), hour(-1, 9, "French", L), hour(-1, 10, "Budget", W), hour(-1, 14, "Scripts", U), hour(-1, 15, "Garden", "Home"), hour(0, 8, "Budget", W), hour(0, 9, "Budget", W),
  hour(1, 9, "Slides", A, "planned"), hour(2, 9, "French", L, "planned"),
];
const open = (o = {}) => t.open(APP, { w: 1180, h: 1000, settings: { labsHourTargets: true, labsPlanDayHours: true }, onPage: async (p) => { await p.clock.setFixedTime(now); }, ...o });
const focused = (f) => f.evaluate(() => { const e = document.activeElement; return e?.labels?.[0]?.textContent ?? e?.textContent ?? ""; });
const said = (f) => f.locator(".ht-list > li").evaluateAll((l) => l.map((r) => [...r.querySelectorAll(".ht-name, .ht-nums, .ht-diff")].map((x) => x.textContent).join(" | ")));
const width = (p, w) => p.evaluate((x) => { document.querySelector("#frame").style.width = `${x}px`; }, w);

try {
  if (t.host.install) await t.host.install(APP);
  await act("capital.backup.import.v1", { backup: { version: 1, hours, backlog: [], tasks: [] } });
  const a = await open(), f = a.frame, key = (k) => a.page.keyboard.press(k);
  await check("the hours are set from the keyboard, starting from the usual week", async () => {
    await f.getByRole("button", { name: "7-day patterns" }).click();
    await f.getByRole("heading", { name: "Where you want your hours to go" }).waitFor();
    await snap(a.page, "targets-empty");
    await f.getByRole("button", { name: "Set your hours" }).focus(); await key("Enter");
    await until("focus on the first number", () => focused(f), sL);
    assert.equal(await f.getByLabel(sA, { exact: true }).inputValue(), "6");
    await key("ArrowUp"); await key("ArrowUp"); // Learning from 3 to 5
    await key("Tab"); await key("ArrowDown"); await key("ArrowDown"); // Making things from 6 to 4
    await key("Tab"); await key("ArrowUp"); await key("ArrowUp"); // Finding new work from 0 to 2
    await snap(a.page, "targets-form");
    await key("Enter");
    await until("this week beside them", () => said(f), [`${sL} | 2 of 5 hours | With the 1 planned, 2 more by Friday get there.`, `${sA} | 1 of 4 hours | With the 1 planned, 2 more by Friday get there.`, `${sO} | 0 of 2 hours | 2 more by Friday get there.`, `${sW} | 5 of 3 hours | 2 more than you wanted.`]);
    await until("focus on Change", () => focused(f), "Change");
    await f.getByText(`Also this week: ${sU} 1, Something else 1.`).waitFor();
    await snap(a.page, "targets-week");
  });
  await check("planning offers what is furthest from it first, and the day too", async () => {
    await f.getByRole("button", { name: "Today", exact: true }).click();
    const chip = f.locator(".intent-chip").first();
    assert.equal(await chip.textContent(), `An hour for ${sO.toLowerCase()} · ${sO}, 0 of 2 hours this week`);
    await chip.focus(); await key("Enter");
    await a.page.waitForTimeout(100);
    await a.page.keyboard.type("Write to two editors"); await key("Enter");
    await until("planned in that category", async () => (await act("capital.hour.list.v1", { date: iso(0) })).hours.filter((h) => h.status === "planned").map((h) => `${h.intention}, ${h.category}`), [`Write to two editors, ${O}`]);
    await until("the next one is offered", () => chip.textContent(), `Slides · ${sA}, 1 of 4 hours this week, 1 planned`);
    await snap(a.page, "targets-today");
    await f.getByRole("button", { name: "Plan the day" }).click();
    await f.getByRole("group", { name: "Toward the hours you want" }).getByRole("checkbox").focus(); await key("Space");
    await f.getByRole("button", { name: "Plan 1 hour" }).waitFor();
    await snap(a.page, "targets-plan-day");
  });
  await check("nothing scrolls sideways, however narrow the pane, and it reads in the dark", async () => {
    await f.getByRole("button", { name: "7-day patterns" }).click();
    for (const w of [700, 420, 320]) {
      await width(a.page, w); await a.page.waitForTimeout(150);
      assert.ok(await f.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${w}`);
      if (w === 420) await snap(a.page, "targets-narrow");
    }
    await f.getByRole("button", { name: "Change" }).click();
    assert.ok(await f.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "the form at 320");
    await a.page.close();
    const d = await open({ theme: "dark" });
    await d.frame.getByRole("button", { name: "7-day patterns" }).click();
    await d.frame.locator(".ht-list").waitFor();
    await snap(d.page, "targets-dark");
    await d.page.close();
  });
} finally { await t.close(); }
// The dev host has no `actions.invoke`, so asking it which apps are there is a 404. On the real host every problem counts.
done(t.errors.filter((e) => t.host.install || !/status of 404/.test(e)));
