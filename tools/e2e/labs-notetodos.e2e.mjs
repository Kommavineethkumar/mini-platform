// "To-dos from your notes" (Labs, Schedule setting `labsNoteTodos`) against the real built packages and host: Notes and Schedule
// together. Off shows nothing; on, a checkbox with a date is on its day in every view; a press asks for its note at its line.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.schedule", NOTES = "dev.mini.notes", on = { labsNoteTodos: true };
const t = await setup();
const act = async (action, input) => {
  const r = await (await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) })).json();
  assert.equal(r.status, "ok", JSON.stringify(r));
  return r.output;
};
const pad = (n) => String(n).padStart(2, "0");
// Days of this week, whatever today is: the week view shows Monday to Sunday (or Sunday to Saturday); today is always in it.
const now = new Date(), iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const inWeek = (n) => { const d = new Date(now); d.setDate(d.getDate() - d.getDay() + n); return d; };
const named = (d) => d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
const chips = (frame) => frame.locator(".ov-chip.notes");
const view = (frame, name) => frame.getByRole("tab", { name, exact: true }).or(frame.getByRole("radio", { name, exact: true })).or(frame.getByRole("button", { name, exact: true })).first().click();

try {
  await t.host.install(NOTES);
  const offsite = await act("notes.create.v1", { text: `Team offsite\n\nTwo days by the lake, twelve people.\n\n- [x] Pick the dates ${iso(now)}\n- [ ] Ask the caterer about the nut allergy by ${named(now)}\n- [ ] Share the packing list\n- [ ] Send the coach company the final headcount ${iso(inWeek(4))}` });
  await act("notes.create.v1", { text: `Website refresh #design\n\n- [ ] Review the [pricing page](https://example.com/pricing) ${named(inWeek(2))}\n- [ ] Choose photos for the front page, ${named(inWeek(4))}` });

  await check("switch off: no to-dos, and More does not name Notes", async () => {
    const { page, frame } = await t.open(APP, { w: 1240, h: 760 });
    await frame.waitForSelector(".day-head");
    await page.waitForTimeout(600);
    assert.equal(await chips(frame).count(), 0);
    await frame.getByRole("button", { name: /^More/ }).first().click();
    await frame.locator('[role="menu"]').waitFor();
    assert.equal(await frame.getByText("To-dos from Notes").count(), 0);
    await page.close();
  });

  const { page, frame } = await t.open(APP, { w: 1240, h: 760, settings: on });
  await frame.locator(".day-head").first().waitFor();
  for (const [id, d, time, minutes, title] of [["e1", 1, "10:00", 45, "Weekly planning"], ["e2", 2, "09:00", 90, "Design review"], ["e3", 3, "11:00", 60, "Coffee with Asha"], ["e4", 4, "10:00", 60, "Budget check"], ["e5", 4, "13:00", 45, "Call with the venue"], ["e6", 5, "09:30", 90, "Workshop"], ["e7", 5, "13:00", 60, "Coffee with Theo"], ["e8", 6, "11:00", 120, "Market visit"]]) {
    await page.evaluate(([i, a]) => window.__shell.send({ type: "command", name: "schedule.event.create.v1", id: i, args: a }), [id, { title, date: iso(inWeek(d)), time, minutes }]);
    const reply = await (await page.waitForFunction((i) => window.__shell.messages.find((m) => m.type === "commandResult" && m.re === i), id)).jsonValue();
    if (/already passed/.test(reply.output?.message ?? "")) continue; // earlier this week, or today
    assert.equal(reply.output?.created, true, JSON.stringify(reply));
    await frame.locator(`.ev-body[aria-label^="${title}"]`).first().waitFor();
  }
  await check("on: open to-dos stand on their day, without the date they end with", async () => {
    await chips(frame).first().waitFor();
    assert.deepEqual((await chips(frame).allTextContents()).sort(), ["Ask the caterer about the nut allergy", "Choose photos for the front page", "Review the pricing page", "Send the coach company the final headcount"]);
    await snap(page, "week-light");
  });
  await check("Day, Month and Agenda show them too", async () => {
    await view(frame, "Day");
    await frame.waitForFunction(() => document.querySelectorAll(".ov-chip.notes").length >= 1);
    await snap(page, "day-light");
    await view(frame, "Month");
    await frame.locator(".month-ev.ov.notes").first().waitFor();
    await snap(page, "month-light");
    await view(frame, "Agenda");
    await frame.getByText("Notes · Team offsite").first().waitFor();
    await snap(page, "agenda-light");
  });
  await check("a tick in Notes takes it off when the schedule is asked again", async () => {
    const { note } = await act("notes.get.v1", { id: offsite.id });
    await act("notes.update.v1", { id: offsite.id, text: note.text.replace("- [ ] Ask", "- [x] Ask") });
    const p2 = await t.open(APP, { w: 1240, h: 760, settings: on });
    await chips(p2.frame).first().waitFor();
    assert.equal(await p2.frame.getByText("Ask the caterer").count(), 0);
    await p2.page.close();
  });
  await check("More hides them, and they stay hidden", async () => {
    await view(frame, "Week");
    await chips(frame).first().waitFor();
    await frame.getByRole("button", { name: /^More/ }).first().click();
    await snap(page, "more-light");
    await frame.locator('[role^="menuitem"]', { hasText: "To-dos from Notes" }).click();
    await frame.waitForFunction(() => !document.querySelector(".ov-chip.notes"));
    const p2 = await t.open(APP, { w: 1240, h: 760, settings: on });
    await p2.frame.waitForSelector(".day-head");
    await p2.page.waitForTimeout(600);
    assert.equal(await chips(p2.frame).count(), 0);
    await p2.frame.getByRole("button", { name: /^More/ }).first().click();
    await p2.frame.locator('[role^="menuitem"]', { hasText: "To-dos from Notes" }).click();
    await chips(p2.frame).first().waitFor();
    await p2.page.close();
  });
  await page.close();

  await check("the note opens at that line, with the caret after its words", async () => {
    const { todos } = await act("notes.todos.dated.v1", { from: iso(inWeek(0)), to: iso(inWeek(6)), today: iso(now) });
    const it = todos.find((x) => x.text.startsWith("Send the coach"));
    const p2 = await t.open(NOTES, { w: 1100, h: 700, params: { noteId: it.noteId, todo: it.open } });
    await p2.frame.waitForSelector("textarea.body");
    await p2.frame.waitForFunction((w) => { const x = document.querySelector("textarea.body"); return x && x.value.slice(0, x.selectionStart).endsWith(w); }, `final headcount ${iso(inWeek(4))}`);
    await p2.page.close();
  });

  await check("dark, and narrow, and with this morning's Schedule labs on beside it", async () => {
    const all = { ...on, labsHoldFocus: true, labsDayLoad: true, labsSecondClock: true, labsFindTime: true, labsShareFree: true, labsEveryonesDay: true, labsTypeEvent: true, labsEndEarly: true, labsRiver: true };
    const d = await t.open(APP, { w: 1240, h: 760, theme: "dark", settings: all });
    await chips(d.frame).first().waitFor();
    assert.equal(await chips(d.frame).count(), 3);
    await d.frame.locator(".day-load").first().waitFor();
    await snap(d.page, "week-dark-all-labs");
    await d.page.close();
    const n = await t.open(APP, { w: 420, h: 760, settings: on });
    await n.frame.getByRole("button", { name: "New event" }).first().waitFor();
    await n.page.waitForTimeout(700);
    assert.equal(await n.frame.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    await snap(n.page, "narrow-light");
    await n.page.close();
  });
} finally { await t.close(); }
done(t.errors);
