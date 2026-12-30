// "Repeat a week" (Labs, Schedule setting `labsRepeatWeek`) against the real built package and host, on screen: off, More does not name it;
// on, the ticked events of one week are made again on the same weekdays and clock times of another, the unticked one is not, and Undo takes
// them back. The week it copies is the next one, so nothing in it has passed whatever today is.
//
//   MINI_SHOTS=/tmp/shots-repeatweek node tools/e2e/labs-repeatweek.e2e.mjs --binary target/debug/mini
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.schedule";
const t = await setup();
const pad = (n) => String(n).padStart(2, "0"), iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** Day `n` (0 is Sunday) of the week `w` weeks after this one. */
const day = (w, n) => { const d = new Date(); d.setDate(d.getDate() - d.getDay() + 7 * w + n); return d; };
const more = async (frame) => { await frame.getByRole("button", { name: /^More/ }).first().click(); await frame.locator('[role="menu"]').waitFor(); };
const PLAN = [[1, "10:00", 45, "Weekly planning"], [2, "09:00", 90, "Design review"], [4, "16:30", 30, "Coffee with Asha"]];
/** The events on screen by weekday, as they are named. */
const shown = (frame) => frame.locator(".ev-body").evaluateAll((all) => all.map((e) => e.getAttribute("aria-label") ?? "").sort());
const until = async (what, ask, ms = 8000) => { const by = Date.now() + ms; while (!(await ask())) { if (Date.now() > by) throw new Error(`waited in vain for: ${what}`); await new Promise((r) => setTimeout(r, 60)); } };
const said = (page) => page.evaluate(() => window.__shell.messages.filter((m) => m.type === "toast").at(-1) ?? {});

try {
  await check("switch off: More does not name it", async () => {
    const { page, frame } = await t.open(APP, { w: 1240, h: 760 });
    await frame.locator(".day-head").first().waitFor();
    await more(frame);
    assert.equal(await frame.getByRole("menuitem", { name: /^Repeat a week/ }).count(), 0);
    await page.close();
  });

  const { page, frame } = await t.open(APP, { w: 1240, h: 760, settings: { labsRepeatWeek: true } });
  await frame.locator(".day-head").first().waitFor();
  for (const [n, time, minutes, title] of PLAN) {
    const id = `make-${n}`;
    await page.evaluate(([i, a]) => window.__shell.send({ type: "command", name: "schedule.event.create.v1", id: i, args: a }), [id, { title, date: iso(day(1, n)), time, minutes }]);
    const reply = await (await page.waitForFunction((i) => window.__shell.messages.find((m) => m.type === "commandResult" && m.re === i), id)).jsonValue();
    assert.equal(reply.output?.created, true, JSON.stringify(reply));
  }
  const dialog = frame.getByRole("dialog", { name: "Repeat a week" });

  await check("the week's own events are listed by day, each with a tick", async () => {
    await frame.getByRole("button", { name: /^Next/ }).first().click();
    await until("the week with the three events", async () => (await shown(frame)).length === 3);
    await more(frame);
    await frame.getByRole("menuitem", { name: /^Repeat a week/ }).click();
    await dialog.waitFor();
    for (const [, , , title] of PLAN) await dialog.getByRole("checkbox", { name: new RegExp(title) }).waitFor();
    await dialog.getByRole("button", { name: "Add 3 events" }).waitFor();
    await snap(page, "dialog");
  });
  await check("what is ticked is made again a week later, on the same weekday and clock time, and the rest is not", async () => {
    await dialog.getByRole("checkbox", { name: /Coffee with Asha/ }).click();
    await dialog.getByRole("button", { name: "Add 2 events" }).click();
    await dialog.waitFor({ state: "detached" });
    assert.match((await said(page)).text ?? "", /^Added 2 events to /);
    if (!(await frame.locator(".day-head", { hasText: String(day(2, 1).getDate()) }).count())) await frame.getByRole("button", { name: /^Next/ }).first().click();
    await until("the two copies", async () => (await shown(frame)).length === 2);
    const copies = await shown(frame);
    assert.match(copies[0] ?? "", /Design review.*9(:00)? ?– ?10:30/s); assert.match(copies[1] ?? "", /Weekly planning.*10(:00)? ?– ?10:45/s);
    await snap(page, "copied");
  });
  await check("Undo takes the copies back and leaves the week they came from", async () => {
    assert.equal((await said(page)).action, "Undo");
    await page.evaluate(() => window.__shell.send({ type: "command", name: "toast.action", id: crypto.randomUUID(), args: { action: "Undo" } }));
    await until("the copies gone", async () => (await shown(frame)).length === 0);
    await frame.getByRole("button", { name: /^Previous/ }).first().click();
    await until("the three it copied", async () => (await shown(frame)).length === 3);
  });
  await check("narrow: the dialog fits", async () => {
    const narrow = await t.open(APP, { w: 420, h: 760, settings: { labsRepeatWeek: true } });
    await narrow.frame.locator(".day-head").first().waitFor();
    await more(narrow.frame);
    await narrow.frame.getByRole("menuitem", { name: /^Repeat a week/ }).click();
    await narrow.frame.getByRole("dialog", { name: "Repeat a week" }).waitFor();
    assert.equal(await narrow.frame.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    await snap(narrow.page, "dialog-narrow");
  });
} finally { await t.close(); }
done(t.errors);
