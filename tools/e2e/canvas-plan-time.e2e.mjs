// "Plan time" on a shape of the board (Labs, Canvas setting `labsBoardTime`), with the real packages of Canvas and Schedule on the real
// host: a time is set aside from a sticky note, its mark follows the event as it moves and goes, and each app leads to the other.
//
//   node tools/e2e/canvas-plan-time.e2e.mjs --binary target/debug/mini
//
// The two apps are open side by side, each in a page of its own; Mini's window opens Schedule by itself, and this one does not. What one
// app asks the window to open (`openView`) is read from what it sent, and handed to the other app the way the window hands it over.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const CANVAS = "dev.mini.canvas", SCHEDULE = "dev.mini.schedule", on = { labsBoardTime: true };
const t = await setup();
if (!t.host.install) { await t.close(); throw new Error("canvas-plan-time needs the real host: pass --binary target/debug/mini"); }
const until = async (what, ask, ms = 10000) => { const by = Date.now() + ms; for (;;) { const got = await ask(); if (got) return got; if (Date.now() > by) throw new Error(`waited in vain for: ${what}`); await new Promise((r) => setTimeout(r, 60)); } };
/** The view params this app last asked Mini to open the other one with. */
const opened = async (page, app) => (await until(`${app} to be opened`, () => page.evaluate((id) => window.__shell.messages.filter((m) => m.type === "openView" && m.app === id).at(-1), app))).params;
const hand = (page, params) => page.evaluate((args) => window.__shell.send({ type: "command", name: "view.params", id: crypto.randomUUID(), args }), params);
const forget = (page) => page.evaluate(() => { window.__shell.messages.length = 0; });
/** The person looks at this app again. */
const comeBack = async (page) => { await page.waitForTimeout(1100); await page.evaluate(() => { window.__shell.send({ type: "visibility", visible: false }); window.__shell.send({ type: "visibility", visible: true }); }); };

const board = async (o = {}) => { const v = await t.open(CANVAS, { w: 1100, h: 720, settings: on, ...o }); await v.frame.locator("canvas").first().waitFor(); await v.page.waitForTimeout(400); return v; };
const box = (frame) => frame.locator("canvas").first().boundingBox();
const at = async ({ page, frame }, x, y, button = "left") => { const b = await box(frame); await page.mouse.click(b.x + x, b.y + y, { button }); };
const sticky = async (v, x, y, words) => {
  await at(v, x, y, "right");
  await v.frame.getByRole("menuitem", { name: "Add a sticky note" }).click();
  await v.frame.locator("textarea.text-edit").waitFor();
  await v.page.keyboard.type(words);
  await v.page.keyboard.press("Escape");
};
/** The shape menu with the rows behind "More…". */
const menu = async (v, x, y) => { await at(v, x, y, "right"); await v.frame.getByRole("menuitem", { name: "More…" }).click(); };
const mark = (frame) => frame.locator(".plan-mark");
const words = async (frame) => (await mark(frame).allTextContents()).join("|");
const panel = (frame) => frame.getByRole("dialog", { name: "Plan time for this sticky note" });

try {
  await check("switch off: no row, no mark, and Schedule is not asked", async () => {
    let asked = 0;
    const v = await board({ settings: {}, onPage: (p) => p.on("request", (r) => { if (/schedule\./.test(r.postData() ?? "")) asked++; }) });
    await sticky(v, 420, 260, "Write the launch announcement");
    await menu(v, 440, 280);
    assert.equal(await v.frame.getByRole("menuitem", { name: /Plan/ }).count(), 0);
    assert.equal(await mark(v.frame).count(), 0);
    assert.equal(asked, 0);
    await v.page.close();
  });

  const cal = await t.open(SCHEDULE, { w: 1100, h: 760 });
  await cal.frame.locator(".day-head").first().waitFor();
  const v = await board(), { page, frame } = v;
  let first;

  await check("a sticky note gets a time in two presses, with Undo and a mark under it", async () => {
    await menu(v, 440, 280);
    await snap(page, "plan-menu-light");
    await frame.getByRole("menuitem", { name: "Plan time…" }).click();
    await panel(frame).locator(".plan-times button").nth(3).waitFor();
    await snap(page, "plan-panel-light");
    first = (await panel(frame).locator(".plan-times button").first().textContent()).trim();
    await panel(frame).locator(".plan-times button").first().click();
    await mark(frame).waitFor();
    await frame.getByText("Only you see it.").waitFor();
    await snap(page, "plan-mark-light");
    const said = await words(frame);
    assert.ok(first.replace(/^\w{3}, /, "").startsWith(said.replace(/ [AP]M$/, "")), `${said} is the start of ${first}`);
    assert.match(await mark(frame).getAttribute("aria-label"), /^Time for “Write the launch announcement”: .*Only you see this\. Open it in Schedule$/);
  });

  await check("Undo takes it off the Schedule, and the mark goes", async () => {
    await frame.locator(".mini-toast").getByRole("button", { name: "Undo" }).click();
    await until("the mark to go", async () => (await mark(frame).count()) === 0);
    await page.waitForFunction(() => window.__shell.toasts.includes("Taken off your Schedule."));
  });

  await check("the whole job by keyboard, from the command menu", async () => {
    await at(v, 440, 280);
    await page.keyboard.press("ControlOrMeta+j");
    await page.keyboard.type("plan time");
    await frame.getByText("Plan time", { exact: true }).first().waitFor();
    await page.keyboard.press("Enter");
    await panel(frame).locator(".plan-times button").nth(3).waitFor();
    for (let i = 0; i < 6 && !(await frame.evaluate(() => !!document.activeElement?.closest(".plan-times"))); i++) await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await mark(frame).waitFor();
    assert.equal(await frame.evaluate(() => document.activeElement?.tagName), "CANVAS");
  });

  let day, event;
  await check("the mark opens Schedule on that day, and the event leads back to the note", async () => {
    await forget(page);
    await mark(frame).click();
    const params = await opened(page, SCHEDULE);
    day = params.day;
    assert.match(day, /^\d{4}-\d{2}-\d{2}$/);
    await hand(cal.page, params);
    event = cal.frame.locator('.ev-body[aria-label^="Write the launch announcement"]').first();
    await event.click();
    const line = cal.frame.locator(".about-line");
    await line.waitFor();
    assert.equal((await line.textContent()).trim(), "For a note on Canvas: Write the launch announcement");
    await snap(cal.page, "plan-event-light");
    await forget(cal.page);
    await line.locator("button").click();
    const back = await opened(cal.page, CANVAS);
    assert.match(back.task, /^go=[a-z0-9]+:\d+&ws=/);
    // Somewhere else on the board first, so going back is seen.
    await at(v, 900, 600);
    await page.mouse.wheel(1400, 0);
    await page.waitForTimeout(300);
    await hand(page, back);
    await until("the note in view", async () => { const m = await mark(frame).boundingBox(), b = await box(frame); return m && m.x > b.x && m.x < b.x + b.width; });
    await page.waitForTimeout(500);
    await snap(page, "plan-back-light");
    await cal.page.keyboard.press("Escape");
  });

  await check("moved in Schedule, the mark says the new time when the person comes back", async () => {
    const was = await words(frame);
    await event.focus();
    await cal.page.keyboard.press("Alt+ArrowDown");
    await cal.page.waitForTimeout(900);
    await comeBack(page);
    await until("the new time", async () => { const now = await words(frame); return now && now !== was; });
  });

  await check("deleted there, the mark goes; with Undo there, it is back", async () => {
    await event.click();
    await cal.frame.getByRole("button", { name: "Delete", exact: true }).click();
    await cal.frame.getByRole("button", { name: "Delete", exact: true }).last().click();
    await until("the event to go", async () => (await cal.frame.locator('.ev-body[aria-label^="Write the launch"]').count()) === 0);
    await comeBack(page);
    await until("the mark to go", async () => (await mark(frame).count()) === 0);
    await cal.page.evaluate(() => window.__shell.send({ type: "command", name: "toast.action", id: crypto.randomUUID(), args: { action: "Undo" } }));
    await cal.frame.locator('.ev-body[aria-label^="Write the launch"]').first().waitFor();
    await comeBack(page);
    await mark(frame).waitFor();
  });

  await check("no event of the note's reaches the apps that read time blocks, and the board itself holds none of it", async () => {
    const r = await (await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action: "schedule.blocks.list.v1", input: { from: day, to: day } }) })).json();
    assert.equal(r.status, "ok");
    assert.deepEqual(r.output.blocks, []);
  });
  await page.close();

  await check("a board opened again asks once and shows the mark; dark", async () => {
    const d = await board({ theme: "dark" });
    await mark(d.frame).waitFor();
    await snap(d.page, "plan-mark-dark");
    await at(d, 440, 280);
    const m = await mark(d.frame).boundingBox(), b = await box(d.frame);
    await menu(d, m.x - b.x, m.y - b.y - 30);
    await d.frame.getByRole("menuitem", { name: "Plan more time…" }).click();
    await panel(d.frame).locator(".plan-times button").nth(3).waitFor();
    await snap(d.page, "plan-panel-dark");
    await d.page.close();
  });

  await check("a narrow pane: the panel and the notice stay inside it", async () => {
    const n = await board({ w: 400, h: 720 });
    await mark(n.frame).waitFor();
    const m = await mark(n.frame).boundingBox(), b = await box(n.frame);
    await menu(n, m.x - b.x, m.y - b.y - 30);
    await n.frame.getByRole("menuitem", { name: "Plan more time…" }).click();
    await panel(n.frame).locator(".plan-times button").nth(3).waitFor();
    const p = await panel(n.frame).boundingBox();
    assert.ok(p.x >= b.x && p.x + p.width <= b.x + b.width + 1, JSON.stringify([p, b]));
    await snap(n.page, "plan-panel-narrow");
    await panel(n.frame).locator(".plan-times button").first().click();
    await n.frame.getByText("Only you see it.").waitFor();
    await until("two times", async () => /and 1 more$/.test(await words(n.frame)));
    await snap(n.page, "plan-mark-narrow");
    await n.page.close();
  });
} finally { await t.close(); }
done(t.errors);
