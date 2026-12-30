// A timeline on a board (Labs, Canvas setting `labsBoardTime`), with the real packages of Canvas and Schedule on the real host: a frame
// that knows its days, notes dated by where they stand, and Schedule showing the same days.
//
//   node tools/e2e/canvas-timeline.e2e.mjs --binary target/debug/mini
//
// What the board draws is a canvas, so what it says of a shape is read where a screen reader reads it: the board's description.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const CANVAS = "dev.mini.canvas", SCHEDULE = "dev.mini.schedule", on = { labsBoardTime: true };
const t = await setup();
if (!t.host.install) { await t.close(); throw new Error("canvas-timeline needs the real host: pass --binary target/debug/mini"); }
const save = async (app, settings) => {
  const r = await fetch(`${t.host.url}/api/v1/apps/${app}/settings`, { method: "PUT", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify(settings) });
  assert.equal(r.ok, true, await r.text());
};
const until = async (what, ask, ms = 8000) => { const by = Date.now() + ms; let last; for (;;) { last = await ask(); if (last) return last; if (Date.now() > by) throw new Error(`waited in vain for: ${what}`); await new Promise((r) => setTimeout(r, 40)); } };
const DAY = 86_400_000, key = (d) => new Date(d).toISOString().slice(0, 10), utc = (day) => Date.parse(`${day}T00:00:00Z`), plus = (day, n) => key(utc(day) + n * DAY);
const now = new Date(), today = key(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
// This browser's calendars start on Sunday (en-US).
const sunday = plus(today, -new Date(utc(today)).getUTCDay());
/** A date as the board writes it with nothing set in "Where you are": the day before the month, and the year when it is another one. */
const part = (day, o) => new Date(utc(day)).toLocaleDateString("en-US", { ...o, timeZone: "UTC" });
const dated = (day) => `${Number(day.slice(8))} ${part(day, { month: "short" })}`;
const say = (day) => `On ${part(day, { weekday: "short" })} ${dated(day)}${day.slice(0, 4) === today.slice(0, 4) ? "" : ` ${day.slice(0, 4)}`}.`;

await t.host.install(CANVAS);
await t.host.install(SCHEDULE);
const board = async (o = {}) => { const v = await t.open(CANVAS, { w: 1280, h: 760, settings: on, ...o }); await v.frame.locator(".tool-tab").first().waitFor({ state: "attached" }); await v.page.waitForTimeout(500); return v; };
const origin = (v) => v.frame.locator("canvas").first().boundingBox();
const at = async (v, x, y, o) => { const b = await origin(v); await v.page.mouse.click(b.x + x, b.y + y, o); };
/** What the board says of the one selected shape. */
const said = (v) => v.frame.evaluate(() => { const c = document.querySelector("canvas[aria-describedby]"); return (c && document.getElementById(c.getAttribute("aria-describedby"))?.textContent) ?? ""; });
const saysDate = (v, day) => until(`the note to be ${say(day)} It says: `, async () => (await said(v)).includes(say(day))).catch(async (e) => { throw new Error(`${e.message}${await said(v)}`); });
const drag = async (v, from, to, { snapAs, hold } = {}) => {
  const b = await origin(v);
  await v.page.mouse.move(b.x + from[0], b.y + from[1]);
  await v.page.mouse.down();
  for (let i = 1; i <= 8; i++) await v.page.mouse.move(b.x + from[0] + ((to[0] - from[0]) * i) / 8, b.y + from[1] + ((to[1] - from[1]) * i) / 8);
  if (hold) await v.page.waitForTimeout(hold);
  if (snapAs) await snap(v.page, snapAs);
  await v.page.mouse.up();
  await v.page.waitForTimeout(260);
};
const command = async (v, words, name = words) => {
  await v.frame.locator("canvas").first().focus();
  await v.page.keyboard.press("ControlOrMeta+j");
  await v.frame.locator(".canvas-cmd-input:focus").waitFor();
  await v.page.keyboard.type(words);
  const row = v.frame.getByRole("option", { name, exact: false }).first();
  const there = await row.waitFor({ timeout: 1500 }).then(() => true, () => false);
  if (there) await row.click(); else await v.page.keyboard.press("Escape");
  return there;
};
const panel = (v, name) => v.frame.getByRole("dialog", { name });
const type = async (v, words) => { await v.frame.locator("textarea.text-edit").waitFor(); await v.page.keyboard.type(words); await v.page.keyboard.press("Escape"); };
/** The view on the board, from where the zoom readout and a fit of the timeline put it: 14 columns of 176 with 64 px at each side. */
const COLUMN = 176, W = 14 * COLUMN;
let zoom, left, top;
const measure = async (v) => { const b = await origin(v); zoom = Math.min((b.width - 128) / W, (b.height - 128) / 640, 1); left = (b.width - W * zoom) / 2; top = (b.height - 640 * zoom) / 2; };
/** The middle of a note in column `i`, `lane` rows down. */
const spot = (i, lane = 0) => [left + (i * COLUMN + 88) * zoom, top + (64 + 24 + lane * 184 + 80) * zoom];

try {
  await check("switched off: no card, no command, and nothing about timelines", async () => {
    const v = await board({ settings: {} });
    await v.frame.locator(".starter-card").first().waitFor();
    assert.equal(await v.frame.locator('[data-starter="timeline"]').count(), 0);
    assert.equal(await command(v, "timeline"), false);
    await v.page.close();
  });
  await save(CANVAS, on);

  const v = await board();
  await check("a timeline of two weeks, made from the command menu", async () => {
    await snap(v.page, "first-run");
    assert.ok(await command(v, "add a timeline"));
    await panel(v, "Add a timeline").waitFor();
    assert.equal(await panel(v, "Add a timeline").getByLabel("Start").inputValue(), sunday);
    await snap(v.page, "panel");
    await panel(v, "Add a timeline").getByRole("button", { name: "Add timeline" }).click();
    await until("the timeline to be said", async () => /A timeline from /.test(await said(v)));
    await v.page.waitForTimeout(500);
    await measure(v);
    await snap(v.page, "empty-light");
  });

  await check("a note dropped on it is on that day, and moves with a drag, the keys, Undo and a date", async () => {
    await at(v, ...spot(2), { button: "right" });
    await v.page.keyboard.press("Escape");
    await v.page.keyboard.press("Escape");
    // A press with the sticky tool puts one there, and it settles on the day.
    await v.page.keyboard.press("s");
    await at(v, spot(2)[0] + 60 * zoom, spot(2)[1] - 80 * zoom);
    await type(v, "Write the brief");
    await saysDate(v, plus(sunday, 2));
    await drag(v, spot(2), [spot(5)[0] + 14, spot(5, 1)[1]], { snapAs: "dragging-light", hold: 300 });
    await saysDate(v, plus(sunday, 5));
    await v.page.keyboard.press("ControlOrMeta+z");
    await saysDate(v, plus(sunday, 2));
    await v.page.keyboard.press("ControlOrMeta+Shift+z");
    await saysDate(v, plus(sunday, 5));
    await v.page.keyboard.press("ControlOrMeta+ArrowRight");
    await saysDate(v, plus(sunday, 6));
    await v.page.keyboard.press("ControlOrMeta+ArrowLeft");
    await saysDate(v, plus(sunday, 5));
    // The arrow keys still only nudge.
    await v.page.keyboard.press("ArrowDown");
    await saysDate(v, plus(sunday, 5));
    assert.ok(await command(v, "set its date"));
    await v.frame.getByLabel("Date", { exact: true }).fill(plus(sunday, 3));
    await snap(v.page, "date-panel");
    await v.page.keyboard.press("Enter");
    await saysDate(v, plus(sunday, 3));
  });

  await check("resized over several days it fills them", async () => {
    const [x, y] = spot(3, 1), half = 80 * zoom;
    await drag(v, [x + half, y], [x + half + 2 * COLUMN * zoom - 12, y], { snapAs: "resizing-light", hold: 200 });
    await until("three days", async () => / to /.test(await said(v)));
    // The first day keeps its month only when the last one is in another month.
    const first = plus(sunday, 3), last = plus(sunday, 5);
    assert.ok((await said(v)).includes(`From ${first.slice(0, 7) === last.slice(0, 7) ? Number(first.slice(8)) : dated(first)}`) && (await said(v)).includes(` to ${dated(last)}`), await said(v));
  });

  await check("other days keep every date, and a range that leaves one out is refused", async () => {
    const was = await said(v);
    await at(v, left + 20, top + 640 * zoom - 6);
    await until("the frame to be selected", async () => /A timeline from/.test(await said(v)));
    assert.ok(await command(v, "change its days"));
    const p = panel(v, "Change its days");
    await p.getByLabel("Start").fill(plus(sunday, 10));
    await p.getByText("One thing stands on days outside this range.").waitFor();
    assert.equal(await p.getByRole("button", { name: "Change days" }).isDisabled(), true);
    await snap(v.page, "change-refused");
    await p.getByLabel("Start").fill(plus(sunday, 2));
    await p.getByRole("button", { name: "Change days" }).click();
    await v.page.waitForTimeout(400);
    await at(v, ...spot(2, 1));
    await until("the same days", async () => (await said(v)) === was);
    await v.page.keyboard.press("ControlOrMeta+z");
    await v.page.waitForTimeout(300);
  });

  await check("the timeline made wider takes its notes along on their days", async () => {
    const was = await said(v), side = [left + W * zoom, top + 320 * zoom];
    await at(v, left + 20, top + 640 * zoom - 6);
    await until("the frame to be selected", async () => /A timeline from/.test(await said(v)));
    await drag(v, side, [side[0] - 380, side[1]], { snapAs: "narrower-light", hold: 300 });
    await at(v, left + 4 * COLUMN * zoom * (1 - 380 / (W * zoom)), spot(4, 1)[1]);
    await until("the note on the same days", async () => (await said(v)) === was);
    await v.page.keyboard.press("ControlOrMeta+z");
    await v.page.waitForTimeout(300);
    await at(v, ...spot(3, 1));
    assert.equal(await said(v), was);
  });

  let link;
  await check("Schedule shows the note on its days once Canvas is picked, and leads back to it", async () => {
    await save(SCHEDULE, { labsAppDates: true });
    const s = await t.open(SCHEDULE, { w: 1180, h: 760, settings: { labsAppDates: true } });
    await s.frame.locator(".day-head").first().waitFor();
    await s.frame.getByRole("button", { name: "More", exact: true }).click();
    await s.frame.getByRole("menuitem", { name: /Dates from your apps/ }).click();
    const d = s.frame.getByRole("dialog", { name: "Dates from your apps" });
    await d.getByRole("switch", { name: /Canvas/ }).click();
    await snap(s.page, "schedule-pick");
    await s.page.keyboard.press("Escape");
    const item = s.frame.getByRole("button", { name: /Write the brief/ }).first();
    await item.waitFor();
    await snap(s.page, "schedule-light");
    await item.click();
    link = await until("Schedule to open Canvas", () => s.page.evaluate((id) => window.__shell.messages.filter((m) => m.type === "openView" && m.app === id).at(-1)?.params, CANVAS));
    assert.match(link.go, /^[a-z0-9]+:\d+$/);
    await s.page.close();
    const c = await board({ params: link });
    await until("the note to be selected", async () => /Write the brief/.test(await said(c)));
    await c.page.close();
  });

  await check("a board full of notes: near, half way out and far out, light and dark", async () => {
    const free = Array.from({ length: 42 }, (_, i) => [i % 14, Math.floor(i / 14)]).filter(([c, lane]) => !(lane === 1 && c >= 3 && c <= 5));
    for (const [i, [c, lane]] of free.entries()) {
      await v.page.keyboard.press("Escape");
      await v.page.keyboard.press("s");
      await at(v, spot(c, lane)[0], spot(c, lane)[1] - 80 * zoom);
      await type(v, ["Brief", "Draft two", "Call Asha", "Send invoices", "Review", "Book room", "Print"][i % 7]);
    }
    await v.page.mouse.move(2, 2);
    await v.page.keyboard.press("Escape");
    await snap(v.page, "forty-fit");
    const go = await board({ params: link, theme: "dark" });
    await until("the note", async () => /Write the brief/.test(await said(go)));
    await go.frame.locator("canvas").first().focus();
    await go.page.keyboard.press("Shift+Digit0");
    await go.page.waitForTimeout(400);
    await snap(go.page, "forty-100-dark");
    await go.page.keyboard.press("Shift+Digit1");
    await go.page.waitForTimeout(400);
    await snap(go.page, "forty-fit-dark");
    for (let i = 0; i < 4; i++) await go.page.keyboard.press("ControlOrMeta+-");
    await go.page.waitForTimeout(400);
    await snap(go.page, "forty-20-dark");
    await go.page.close();
  });

  await check("the starter and the year, wide and at 420 px", async () => {
    // A board of its own for each: the shared one is full by now.
    for (const [name, o, show] of [["weeks-light", {}, null], ["year-dark", { theme: "dark" }, "A year"], ["weeks-narrow", { w: 420, h: 720 }, null], ["days-narrow-dark", { w: 420, h: 720, theme: "dark" }, "2 weeks"]]) {
      const c = await board({ ...o, params: { board: `canvas.copy.shot-${name}` } });
      if (show) {
        assert.ok(await command(c, "add a timeline"));
        await panel(c, "Add a timeline").getByRole("radio", { name: show }).click();
        if (o.w) await snap(c.page, `panel-${name}`);
        await panel(c, "Add a timeline").getByRole("button", { name: "Add timeline" }).click();
      } else await c.frame.locator('[data-starter="timeline"]').click();
      await until("the timeline", async () => /A timeline from /.test(await said(c)));
      await c.page.waitForTimeout(500);
      await c.page.keyboard.press("Escape");
      await snap(c.page, name);
      await c.page.close();
    }
  });

  await check("switched off again: its ruler and dates stay, and Schedule is told nothing", async () => {
    await save(CANVAS, { labsBoardTime: false });
    const c = await board({ params: link, settings: {} });
    await until("the note's date", async () => /Write the brief selected\. From /.test(await said(c)));
    assert.equal(await command(c, "change its days"), false);
    await c.page.close();
    const s = await t.open(SCHEDULE, { w: 1180, h: 760, settings: { labsAppDates: true } });
    await s.frame.locator(".day-head").first().waitFor();
    await s.page.waitForTimeout(900);
    assert.equal(await s.frame.getByRole("button", { name: /Write the brief/ }).count(), 0);
    await s.page.close();
  });
} finally { await t.close(); }
done(t.errors);
