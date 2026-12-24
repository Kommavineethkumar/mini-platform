// "Working hours" against the real built packages and host: a person sets a week of their own in Schedule, and Schedule, the Board
// and Capital go by it, in this workspace and in another one.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.schedule", BOARD = "dev.mini.teamboard", CAPITAL = "dev.mini.capital";
const t = await setup();
const call = async (method, path, body) => { const r = await fetch(t.host.url + path, { method, headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: body && JSON.stringify(body) }); return r.json(); };
const act = async (action, input) => { const r = await call("POST", "/api/v1/actions/invoke", { action, input }); assert.equal(r.status, "ok", JSON.stringify(r)); return r.output; };
/** What the host keeps for Schedule, as Mini's shell would hand it to the app. */
const kept = () => call("GET", `/api/v1/apps/${APP}/settings`);
const pad = (n) => String(n).padStart(2, "0");
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
// The page's clock stands at five past nine on the Wednesday after next, so the week is the same whenever this runs.
const wed = new Date(); wed.setHours(9, 5, 0, 0); wed.setDate(wed.getDate() + ((3 - wed.getDay() + 7) % 7) + 7);
const day = (n) => { const d = new Date(wed); d.setDate(d.getDate() + n); return d; };
const LABS = { labsHoldFocus: true, labsDayLoad: true, labsRiver: true, labsShareFree: true, labsEveryonesDay: true };
const open = async (o = {}, app = APP) => t.open(app, { w: 1180, h: 760, onPage: (p) => p.clock.setFixedTime(wed), ...o });
const event = async (page, frame, id, title, n, time, minutes) => {
  await page.evaluate(([i, a]) => window.__shell.send({ type: "command", name: "schedule.event.create.v1", id: i, args: a }), [id, { title, date: iso(day(n)), time, minutes }]);
  const reply = await (await page.waitForFunction((i) => window.__shell.messages.find((m) => m.type === "commandResult" && m.re === i), id)).jsonValue();
  assert.equal(reply.output?.created, true, JSON.stringify(reply));
};
const until = async (what, ask, ms = 8000) => { const by = Date.now() + ms; while (!(await ask())) { if (Date.now() > by) throw new Error(`waited in vain for: ${what}`); await new Promise((r) => setTimeout(r, 50)); } };
const active = (frame) => frame.evaluate(() => document.activeElement?.getAttribute("aria-label") || document.activeElement?.textContent || "");
const openHours = async (frame) => { await frame.getByRole("button", { name: /^More/ }).first().click(); await frame.getByRole("menuitem", { name: "Working hours" }).click(); await frame.getByRole("dialog").waitFor(); };
const said = (frame) => frame.locator(".hours-sum").textContent();

try {
  for (const app of [BOARD, CAPITAL]) await t.host.install(app);
  const { page, frame } = await open({ settings: LABS });
  await frame.locator(".day-head").first().waitFor();
  for (const [i, e] of [["Weekly planning", 0, "11:00", 60], ["Design review", 0, "14:30", 90], ["Workshop", 1, "10:00", 180], ["Budget check", 2, "09:30", 60]].entries()) await event(page, frame, `e${i}`, ...e);

  await check("nobody who has not set them sees any", async () => {
    assert.equal(await frame.locator(".off-hours").count(), 0);
    const usual = await act("schedule.hours.read.v1", { from: iso(day(0)), to: iso(day(3)) });
    assert.deepEqual([usual.own, usual.days.map((d) => d.off)], [false, [false, false, false, true]]);
    await openHours(frame);
    assert.equal(await said(frame), "Weekdays, 8 AM to 6 PM.");
    await snap(page, "dialog-usual-light");
  });
  await check("a week of one's own: days, hours and a break, in words as it is set", async () => {
    const dialog = frame.getByRole("dialog");
    await dialog.getByRole("button", { name: /^Sunday/ }).click();
    await dialog.getByRole("button", { name: /^Friday/ }).click();
    await dialog.getByLabel("Starts").first().fill("10:00");
    await dialog.getByLabel("Ends").first().fill("19:00");
    await dialog.getByLabel(/^Keep a break free/).check({ force: true });
    await dialog.getByLabel("Starts").nth(1).fill("13:00");
    await dialog.getByLabel("Ends").nth(1).fill("14:00");
    assert.equal(await said(frame), "Sunday to Thursday, 10 AM to 7 PM; 1 PM to 2 PM kept free.");
    await snap(page, "dialog-own-light");
    await dialog.getByRole("button", { name: "Save" }).click();
    await dialog.waitFor({ state: "detached" });
    assert.ok(await frame.locator(".off-hours").count() > 7);
    assert.match(await frame.locator(".hold-line").textContent(), /Hold (Wed|Thu|Sun)/);
    await snap(page, "week-light");
  });
  await check("the actions answer them, in another workspace too", async () => {
    const ask = async () => (await act("schedule.hours.read.v1", { from: iso(day(0)), to: iso(day(2)) }));
    const here = await ask();
    assert.deepEqual(here.days[0].hours.map((x) => [x.start.slice(11), x.end.slice(11)]), [["10:00", "13:00"], ["14:00", "19:00"]]);
    assert.deepEqual([here.own, here.days[2].off], [true, true]);
    const times = await act("schedule.time.open.v1", { minutes: 60, from: iso(day(2)), limit: 2 });
    assert.deepEqual(times.times.map((x) => x.start.slice(11)), ["10:00", "12:00"]); // Friday is off now, so this is Sunday
    const other = await call("POST", "/api/v1/local/workspaces", { name: "second", folder: `${t.host.workspace}/second` }).catch(() => null);
    if (other?.id) {
      await call("PUT", "/api/v1/contexts/active", { workspace: other.id });
      assert.deepEqual(await ask(), here);
      await call("PUT", "/api/v1/contexts/active", { workspace: t.host.workspaceId });
    } else console.log("       (no second workspace could be made)");
  });
  await check("Day, River, Everyone's day and the Agenda follow", async () => {
    await frame.getByRole("button", { name: "Day", exact: true }).or(frame.getByRole("radio", { name: "Day", exact: true })).first().click();
    await frame.locator(".col").first().waitFor();
    assert.equal(await frame.locator(".off-hours").count(), 3);
    await snap(page, "day-light");
    await frame.getByRole("button", { name: "River", exact: true }).or(frame.getByRole("radio", { name: "River", exact: true })).first().click();
    await frame.locator(".river-pool").first().waitFor();
    await snap(page, "river-light");
    await frame.getByRole("button", { name: "Agenda", exact: true }).or(frame.getByRole("radio", { name: "Agenda", exact: true })).first().click();
    assert.match(await frame.locator(".agenda-free").textContent(), /free until 7 PM/);
  });
  await page.close();

  await check("the Board's Plan today counts to 7 PM without the break", async () => {
    await act("teamboard.task.create.v1", { title: "Write the launch announcement", column: "To do", due: iso(wed) });
    const b = await open({ settings: { labsPlanToday: true } }, BOARD);
    await b.frame.getByText("Write the launch announcement").first().waitFor();
    await b.page.keyboard.press("t");
    await until("the sentence", async () => /before 7 PM/.test(await b.frame.locator(".pt-fit").textContent().catch(() => "")));
    assert.match(await b.frame.locator(".pt-fit").textContent(), /You have 5 hr 30 min free before 7 PM/); // 8 hr less an hour and an hour and a half
    await snap(b.page, "board-light");
    await b.page.close();
  });
  await check("Capital's Plan the day lays hours around the break", async () => {
    await act("capital.backlog.add.v1", { title: "Draft the offsite agenda", minutes: 60 }).catch(() => null);
    const c = await open({ settings: { labsPlanDayHours: true } }, CAPITAL);
    await c.frame.getByRole("button", { name: "Plan the day" }).click();
    await c.frame.locator(".plan-day .pd-source label").first().click();
    await c.frame.locator(".pd-time").waitFor();
    const starts = await c.frame.locator(".pd-time option").allTextContents();
    assert.deepEqual(starts.map((s) => s.replace(/\s/g, " ")), ["10:00 AM", "11:00 AM", "12:00 PM", "2:00 PM", "3:00 PM", "4:00 PM", "5:00 PM", "6:00 PM"]);
    await snap(c.page, "capital-light");
    await c.page.close();
  });

  await check("each day its own hours, by keyboard alone, in the dark", async () => {
    const d = await open({ settings: { ...LABS, ...(await kept()) }, theme: "dark" });
    await d.frame.locator(".off-hours").first().waitFor({ state: "attached" });
    await snap(d.page, "week-dark");
    await d.frame.getByRole("button", { name: /^More/ }).first().focus();
    await d.page.keyboard.press("Enter");
    await d.frame.locator('[role="menu"]').waitFor();
    for (let i = 0; i < 14 && !(await active(d.frame)).startsWith("Working hours"); i++) await d.page.keyboard.press("ArrowDown");
    await d.page.keyboard.press("Enter");
    await d.frame.getByRole("dialog").waitFor();
    const tab = async (want) => { for (let i = 0; i < 30 && !want.test(await active(d.frame)); i++) await d.page.keyboard.press("Tab"); assert.match(await active(d.frame), want); };
    await tab(/^Thursday/);
    await d.page.keyboard.press("Space");
    assert.match(await said(d.frame), /^Sunday to Wednesday/);
    await until("focus on the box", async () => { await d.page.keyboard.press("Tab"); return d.frame.evaluate(() => document.activeElement?.type === "checkbox"); });
    await d.page.keyboard.press("Space");
    await d.frame.locator(".hours-rows li").first().waitFor();
    await snap(d.page, "dialog-days-dark");
    await tab(/^Save$/);
    await d.page.keyboard.press("Enter");
    await d.frame.getByRole("dialog").waitFor({ state: "detached" });
    await until("focus back on More", async () => /^More/.test(await active(d.frame)));
    await d.page.close();
  });
  await check("a narrow pane, and what cannot be kept", async () => {
    const n = await open({ settings: { ...LABS, ...(await kept()) }, w: 420, h: 760 });
    await n.frame.locator(".off-hours").first().waitFor({ state: "attached" });
    await openHours(n.frame);
    await snap(n.page, "dialog-narrow-light");
    const dialog = n.frame.getByRole("dialog");
    await dialog.getByLabel("Same for all days").uncheck({ force: true });
    await snap(n.page, "dialog-narrow-days-light");
    await dialog.getByLabel("Sunday, ends").fill("06:00");
    assert.match(await said(n.frame), /run past midnight cannot be kept yet/);
    assert.equal(await dialog.getByRole("button", { name: "Save" }).isDisabled(), true);
    await snap(n.page, "dialog-wrong-light");
    await dialog.getByRole("button", { name: "Use the usual hours" }).click();
    await dialog.getByRole("button", { name: "Save" }).click();
    await dialog.waitFor({ state: "detached" });
    assert.equal(await n.frame.locator(".off-hours").count(), 0);
    assert.equal((await act("schedule.hours.read.v1", {})).own, false);
    await n.page.close();
  });
} finally { await t.close(); }
done(t.errors);
