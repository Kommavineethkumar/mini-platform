// A board for a meeting ("Time on the board", Labs, Canvas setting `labsBoardTime`) against the real built packages and host:
// from an event in Schedule to its frame on the board and back, the same frame again, last time's, Undo, and nothing with it off.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const SCHEDULE = "dev.mini.schedule", CANVAS = "dev.mini.canvas", on = { labsBoardTime: true };
const t = await setup();
const save = async (settings) => {
  const r = await fetch(`${t.host.url}/api/v1/apps/${CANVAS}/settings`, { method: "PUT", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify(settings) });
  assert.equal(r.ok, true, await r.text());
};
const pad = (n) => String(n).padStart(2, "0");
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };
const until = async (what, ask, ms = 10000) => { const by = Date.now() + ms; while (!(await ask())) { if (Date.now() > by) throw new Error(`waited in vain for: ${what}`); await new Promise((r) => setTimeout(r, 50)); } };
/** The last view the app asked the shell to open, once it asked for one more than before. */
const asked = async (page, press) => {
  const views = () => page.evaluate(() => window.__shell.messages.filter((m) => m.type === "openView"));
  const before = (await views()).length;
  await press();
  await until("a view to open", async () => (await views()).length > before);
  const { app, view, params } = (await views()).at(-1);
  return { app, view, params };
};
const schedule = (o = {}) => t.open(SCHEDULE, { w: 1180, h: 860, ...o });
const canvas = (params, o = {}) => t.open(CANVAS, { w: 1280, h: 800, settings: on, params, ...o });
const event = async (page, title, date, time, notes) => {
  await page.evaluate((a) => window.__shell.send({ type: "command", name: "schedule.event.create.v1", id: a.title, args: a }), { title, date, time, minutes: 60, ...(notes ? { notes } : {}) });
  const reply = await (await page.waitForFunction((i) => window.__shell.messages.find((m) => m.type === "commandResult" && m.re === i), title)).jsonValue();
  assert.equal(reply.output?.created, true, JSON.stringify(reply));
  return reply.output.id;
};
/** Schedule at one event, as the launcher and the mark open it. */
const at = async (eventId, date, o) => { const p = await schedule({ params: { eventId, day: date }, ...o }); await p.frame.locator('[role="dialog"]').waitFor(); return p; };
const its = (frame) => frame.getByRole("button", { name: "Open its board" });
const marks = (frame) => frame.locator(".meeting-mark");
const field = (frame, name) => frame.getByRole("textbox", { name, exact: true });
let one, weekly, day1, day2, mark;

try {
  for (const app of [SCHEDULE, CANVAS]) await t.host.install(app);
  await check("the event is made, and with the switch off it offers no board", async () => {
    const { page, frame } = await schedule();
    await frame.locator(".day-head").first().waitFor();
    day1 = day(1); day2 = day(8);
    one = await event(page, "Weekly planning", day1, "15:00", "Agenda:\n- Budget for the spring offsite\n- Who leads the hiring round\n- Move the release to Thursday\n- Questions from support\nhttps://meet.example.com/abc");
    weekly = await event(page, "Design review", day1, "10:00", "- Look at the new icons");
    assert.ok(one && weekly, "the answer names the events");
    await page.close();
    const p = await at(one, day1);
    await p.page.waitForTimeout(700);
    assert.equal(await its(p.frame).count(), 0);
    await p.page.close();
  });
  await save(on);

  await check("the press sends the meeting and no more, and Canvas makes its frame", async () => {
    const p = await at(one, day1);
    await its(p.frame).waitFor();
    const view = await asked(p.page, () => its(p.frame).click());
    assert.deepEqual([view.app, view.view, Object.keys(view.params).sort(), Object.keys(view.params.meeting).sort()], [CANVAS, "main", ["at", "meeting"], ["agenda", "end", "key", "start", "title", "v"]]);
    await p.page.close();
    const c = await canvas(view.params);
    await marks(c.frame).first().waitFor();
    mark = await marks(c.frame).first().textContent();
    assert.match(mark, /3:00.PM$/);
    await c.frame.getByText("Made a frame for “Weekly planning”").waitFor();
    await c.frame.getByText("4 lines from the event are in it as sticky notes.", { exact: true }).waitFor();
    // The first note under Notes is open to type into.
    await until("a note to type into", () => field(c.frame, "Text").evaluate((el) => el === document.activeElement && el.value === "" && el.placeholder !== "").catch(() => false));
    await snap(c.page, "frame-light");
    await c.page.keyboard.type("Offsite in May, two nights");
    await c.page.keyboard.press("Escape");
    await field(c.frame, "Text").waitFor({ state: "detached" });
    const back = await asked(c.page, () => marks(c.frame).first().click());
    assert.deepEqual(back, { app: SCHEDULE, view: "main", params: { eventId: one, day: day1 } });
    // The same view opened again with what it was opened with, as a restored window is: nothing more happens.
    await c.page.reload();
    const again = await (await c.page.waitForSelector("#frame")).contentFrame();
    await marks(again).first().waitFor();
    await again.waitForTimeout(500);
    assert.equal(await marks(again).count(), 1);
    assert.equal(await again.getByText("Made a frame for").count(), 0);
    await c.page.close();
    const s = await at(back.params.eventId, back.params.day);
    assert.equal(await s.frame.getByLabel("Title").inputValue(), "Weekly planning");
    await s.page.close();
  });

  await check("the next press opens the same frame; dark, and narrow", async () => {
    const p = await at(one, day1, { theme: "dark" });
    await its(p.frame).waitFor();
    const view = await asked(p.page, () => its(p.frame).click());
    await p.page.close();
    const c = await canvas(view.params, { theme: "dark" });
    await marks(c.frame).first().waitFor();
    await c.page.waitForTimeout(500);
    assert.equal(await marks(c.frame).count(), 1);
    assert.equal(await c.frame.getByText("Made a frame for").count(), 0);
    await snap(c.page, "frame-dark");
    await c.page.close();
    const n = await canvas({ ...view.params, at: Date.now() }, { w: 420, h: 760 });
    await marks(n.frame).first().waitFor();
    await snap(n.page, "frame-narrow");
    await n.page.close();
  });

  // That a name a person gave the frame stays is in apps/canvas/test/meetingBoard.ui.test.tsx.
  await check("renamed in Schedule, the frame takes the new name at the next press", async () => {
    const p = await at(one, day1);
    await field(p.frame, "Title").fill("Spring planning");
    await p.frame.getByRole("button", { name: "Save", exact: true }).click();
    await p.frame.locator('[role="dialog"]').waitFor({ state: "detached" });
    await p.frame.locator("button[data-event]").filter({ hasText: "Spring planning" }).first().click();
    await its(p.frame).waitFor();
    const view = await asked(p.page, () => its(p.frame).click());
    await p.page.close();
    const c = await canvas(view.params);
    await c.frame.getByRole("button", { name: /^Spring planning, / }).waitFor();
    await c.page.waitForTimeout(300);
    // The frame is selected, so Enter opens its name.
    await c.frame.locator("canvas").first().focus();
    await c.page.keyboard.press("Enter");
    await field(c.frame, "Frame name").waitFor();
    assert.equal(await field(c.frame, "Frame name").inputValue(), "Spring planning");
    await c.page.close();
  });

  await check("a repeating meeting has a frame for each time, and leads to last time's", async () => {
    const p = await at(weekly, day1);
    // It has notes, so "More options" is open from the start.
    await p.frame.getByLabel("Repeat", { exact: true }).selectOption("weekly");
    await p.frame.getByRole("button", { name: "Save" }).click();
    await p.frame.locator('[role="dialog"]').waitFor({ state: "detached" });
    await p.page.close();
    for (const [i, date] of [day1, day2].entries()) {
      const s = await at(weekly, date);
      await its(s.frame).waitFor();
      const view = await asked(s.page, () => its(s.frame).click());
      assert.equal(view.params.meeting.key, `${weekly}@${date}`);
      await s.page.close();
      const c = await canvas(view.params);
      await c.frame.getByText("Made a frame for “Design review”").waitFor();
      const last = c.frame.getByRole("button", { name: /^Last time/ });
      if (!i) assert.equal(await last.count(), 0);
      else {
        await last.waitFor();
        await snap(c.page, "series-light");
        await c.page.keyboard.press("Escape");
        await last.click();
        await last.waitFor({ state: "detached" });
        await c.page.waitForTimeout(400);
        await snap(c.page, "series-last-light");
        const back = await asked(c.page, () => c.frame.getByRole("button", { name: /^Design review, .*Open it in Schedule$/ }).first().press("Enter"));
        assert.equal(back.params.eventId, weekly);
      }
      await c.page.close();
    }
  });

  await check("a long name and eight points; nothing to talk about; and the mark from near and from far", async () => {
    const start = Date.now() + 86_400_000, view = (key, title, lines) => ({ meeting: { v: 1, key, title, start, end: start + 3_600_000, agenda: lines.join("\n") }, at: Date.now() });
    const long = "Quarterly planning with design, engineering, support and the whole sales team, first round of two before the break";
    const c = await canvas(view("long", long, ["Budget for the offsite", "Who leads the hiring round", "Move the release", "Questions from support",
      "What we learned from the last incident, and what we change because of it in the two weeks before the freeze", "Holiday cover", "New logo", "Anything else"]));
    await c.frame.getByText("8 lines from the event are in it as sticky notes.", { exact: true }).waitFor();
    await snap(c.page, "frame-eight-light");
    await c.page.keyboard.press("Escape");
    await c.page.mouse.move(640, 440);
    for (const [name, steps] of [["far", 2], ["farther", 3]]) {
      await c.page.keyboard.down("Control");
      for (let i = 0; i < steps; i++) await c.page.mouse.wheel(0, 25);
      await c.page.keyboard.up("Control");
      await snap(c.page, `mark-${name}-light`);
      assert.ok(await marks(c.frame).count() >= 1);
    }
    await c.page.keyboard.down("Control");
    for (let i = 0; i < 8; i++) await c.page.mouse.wheel(0, 100);
    await c.page.keyboard.up("Control");
    // So far out that frames have no names, they have no marks either.
    await until("the marks to go", async () => !(await marks(c.frame).count()));
    await c.page.close();
    for (const [name, o] of [["wide", { theme: "dark" }], ["narrow", { w: 420, h: 760 }]]) {
      const n = await canvas(view(`none-${name}`, "Coffee chat", []), o);
      await field(n.frame, "Text").waitFor();
      await snap(n.page, `frame-none-${name}`);
      await n.page.close();
    }
  });

  await check("the event with everything that can be done with it beside its board", async () => {
    for (const app of ["dev.mini.notes", "dev.mini.recipes"]) await t.host.install(app);
    for (const [name, o] of [["light", {}], ["dark", { theme: "dark" }], ["narrow", { w: 420, h: 860 }]]) {
      const p = await at(weekly, day2, o);
      for (const b of ["Take notes", "Open its board", "Run a recipe on this…"]) await p.frame.getByRole("button", { name: b }).waitFor();
      await field(p.frame, "Title").fill("Design review, moved");
      await its(p.frame).scrollIntoViewIfNeeded();
      await snap(p.page, `event-all-${name}`);
      await p.page.close();
    }
  });

  await check("Undo takes the frame away and frees the meeting", async () => {
    const p = await schedule();
    await p.frame.locator(".day-head").first().waitFor();
    const id = await event(p.page, "Coffee with Asha", day1, "12:00");
    await p.page.close();
    const s = await at(id, day1);
    await its(s.frame).waitFor();
    const view = await asked(s.page, () => its(s.frame).click());
    await s.page.close();
    const mine = (f) => f.getByRole("button", { name: /^Coffee with Asha, / });
    const c = await canvas(view.params);
    await mine(c.frame).waitFor();
    await c.frame.locator(".handoff-notice").getByRole("button", { name: "Undo" }).click();
    await mine(c.frame).waitFor({ state: "detached" });
    await c.page.evaluate((p) => window.__shell.send({ type: "command", name: "view.params", id: "again", args: p }), { ...view.params, at: Date.now() });
    await mine(c.frame).waitFor();
    await c.frame.getByText("Made a frame for “Coffee with Asha”").waitFor();
    await c.page.close();
  });

  await check("switched off again: no mark on the board, nothing on the event, and a press from before does nothing", async () => {
    await save({ labsBoardTime: false });
    const p = await at(one, day1);
    await p.page.waitForTimeout(700);
    assert.equal(await its(p.frame).count(), 0);
    await p.page.close();
    const c = await canvas({ meeting: { v: 1, key: "other", title: "Other", start: Date.now(), end: Date.now() + 1 }, at: Date.now() }, { settings: {} });
    await c.page.waitForTimeout(1200);
    assert.equal(await marks(c.frame).count(), 0);
    assert.equal(await c.frame.getByText("Made a frame for").count(), 0);
    await c.page.close();
  });
} finally { await t.close(); }
done(t.errors);
