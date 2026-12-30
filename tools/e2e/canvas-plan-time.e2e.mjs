// "Plan time" on a shape of the board (Labs, Canvas setting `labsBoardTime`), with the real packages of Canvas and Schedule on the real
// host: a time is set aside from a sticky note, its mark follows the event as it moves and goes, and each app leads to the other.
//
//   node tools/e2e/canvas-plan-time.e2e.mjs --binary target/debug/mini
//
// The two apps are open side by side, each in a page of its own; Mini's window opens Schedule by itself, and this one does not. What one
// app asks the window to open (`openView`) is read from what it sent, and handed to the other app the way the window hands it over.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";
import { startOrg } from "./org-rig.mjs";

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

/** A board that can be drawn on: until its room is open there are no tools, and a right-click does nothing. */
const board = async (o = {}) => { const v = await t.open(CANVAS, { w: 1100, h: 720, settings: on, ...o }); await v.frame.locator(".tool-tab").first().waitFor({ state: "attached" }); await v.page.waitForTimeout(300); return v; };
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
const panel = (frame, what = "sticky note") => frame.getByRole("dialog", { name: `Plan time for this ${what}` });
const times = (frame, what) => panel(frame, what).locator(".plan-times button");
const apart = (a, b) => a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
const inside = (a, b) => a.x >= b.x && a.y >= b.y && a.x + a.width <= b.x + b.width + 1 && a.y + a.height <= b.y + b.height + 1;
/** The pointer off the board's marks and rows, so a picture shows them at rest. */
const away = (v) => v.page.mouse.move(2, 2);

try {
  await check("switch off: no row, no mark, and Schedule is not asked", async () => {
    let asked = 0;
    const v = await board({ settings: {}, onPage: (p) => p.on("request", (r) => { if (/schedule\./.test(r.postData() ?? "")) asked++; }) });
    await sticky(v, 220, 480, "Write the launch announcement");
    await menu(v, 220, 480);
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
    await menu(v, 220, 480);
    await snap(page, "plan-menu-light");
    await frame.getByRole("menuitem", { name: "Plan time…" }).click();
    await times(frame).nth(3).waitFor();
    // The note stays in sight beside its panel: 160 wide with its top left corner at 140, 400 here.
    const b = await box(frame);
    assert.ok(apart(await panel(frame).boundingBox(), { x: b.x + 140, y: b.y + 400, width: 160, height: 160 }), "the panel covers the note");
    await away(v);
    await snap(page, "plan-panel-light");
    first = (await times(frame).first().textContent()).trim();
    await times(frame).first().click();
    await mark(frame).waitFor();
    await frame.locator(".mini-toast, [role=status]").getByText("Only you see it.").first().waitFor();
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
    await at(v, 220, 480);
    await page.keyboard.press("ControlOrMeta+j");
    // Letters typed before the menu has the keyboard would pick tools.
    await frame.locator(".canvas-cmd-input:focus").waitFor();
    await page.keyboard.type("plan time");
    await frame.getByText("Plan time", { exact: true }).first().waitFor();
    await page.keyboard.press("Enter");
    await times(frame).nth(3).waitFor();
    for (let i = 0; i < 6 && !(await frame.evaluate(() => !!document.activeElement?.closest(".plan-times"))); i++) await page.keyboard.press("Tab");
    await snap(page, "plan-panel-keyboard");
    await page.keyboard.press("Enter");
    await mark(frame).waitFor();
    assert.equal(await frame.evaluate(() => document.activeElement?.tagName), "CANVAS");
    // From the board the mark is a Tab away, with its ring.
    const onMark = () => frame.evaluate(() => !!document.activeElement?.matches(".plan-mark:focus-visible"));
    let tabs = 0;
    while (!(await onMark()) && tabs < 20) { await page.keyboard.press("Tab"); tabs++; }
    assert.ok(await onMark(), "the mark is reached with Tab");
    await snap(page, "plan-mark-focus");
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
    await times(d.frame).nth(3).waitFor();
    await snap(d.page, "plan-panel-dark");
    await d.page.close();
  });

  await check("a narrow pane: the panel and the notice stay inside it", async () => {
    const n = await board({ w: 400, h: 720 });
    await mark(n.frame).waitFor();
    const m = await mark(n.frame).boundingBox(), b = await box(n.frame);
    await menu(n, m.x - b.x, m.y - b.y - 30);
    await n.frame.getByRole("menuitem", { name: "Plan more time…" }).click();
    await times(n.frame).nth(3).waitFor();
    const p = await panel(n.frame).boundingBox();
    assert.ok(p.x >= b.x && p.x + p.width <= b.x + b.width + 1, JSON.stringify([p, b]));
    await snap(n.page, "plan-panel-narrow");
    await times(n.frame).first().click();
    await n.frame.getByText("Only you see it.").waitFor();
    await until("two times", async () => /and 1 more$/.test(await words(n.frame)));
    await snap(n.page, "plan-mark-narrow");
    await n.page.close();
  });

  await cal.page.close(); // one Schedule at a time answers for a workspace, as in Mini's window
  let org;
  try {
    org = await startOrg(t.host);
    await t.host.install("dev.mini.teamboard");
    const team = { context: org.context, collab: org.collab };
    // An event is written by Schedule's own screen, open on the same project here (Mini's window opens it by itself).
    const teamCal = await t.open(SCHEDULE, { w: 1100, h: 760, ...team });
    await teamCal.frame.locator(".day-head").first().waitFor();
    const w = await board(team);

    await check("on a team's board, a note's task and its planned time stand one under the other", async () => {
      await sticky(w, 220, 200, "Book the venue");
      await at(w, 220, 200, "right");
      await w.frame.getByRole("menuitem", { name: "Make a task" }).click();
      await w.frame.getByRole("button", { name: "Create task", exact: true }).click();
      const task = w.frame.locator(".task-pins:not(.plan-pins) .task-mark");
      await task.waitFor();
      await menu(w, 220, 200);
      await w.frame.getByRole("menuitem", { name: "Plan time…" }).click();
      await times(w.frame).nth(3).waitFor();
      await times(w.frame).first().click();
      await mark(w.frame).waitFor();
      await away(w);
      await snap(w.page, "plan-team-both");
      const [a, m] = [await task.boundingBox(), await mark(w.frame).boundingBox()];
      assert.ok(m.y >= a.y + a.height && Math.abs(m.x + m.width - a.x - a.width) < 2, JSON.stringify([a, m]));
    });

    await check("a frame gets a time from its menu by keyboard; far out, the marks are icons side by side", async () => {
      await menu(w, 220, 200);
      await w.frame.getByRole("menuitem", { name: "Put in a new frame" }).click();
      await w.page.keyboard.press("Escape"); // its name, if that is being typed
      await w.page.keyboard.press("Shift+F10");
      await w.frame.getByRole("menuitem", { name: "More…" }).press("Enter");
      await w.frame.getByRole("menuitem", { name: "Plan time…" }).press("Enter");
      await times(w.frame, "frame").nth(3).waitFor();
      await times(w.frame, "frame").first().press("Enter");
      await until("two marks", async () => (await mark(w.frame).count()) === 2);
      await away(w);
      await snap(w.page, "plan-team-frame");
      const [one, two] = [await mark(w.frame).nth(0).boundingBox(), await mark(w.frame).nth(1).boundingBox()];
      assert.ok(apart(one, two), `the frame's mark and the note's lie over each other: ${JSON.stringify([one, two])}`);
      await at(w, 900, 600);
      const b = await box(w.frame);
      await w.page.mouse.move(b.x + 220, b.y + 200);
      await w.page.keyboard.down("Control");
      const zoom = async () => Number.parseInt(await w.frame.locator("header.bar").getByText(/^\d+%$/).first().textContent(), 10);
      for (let i = 0; i < 30 && (await zoom()) > 40; i++) { await w.page.mouse.wheel(0, 20); await w.page.waitForTimeout(150); }
      await w.page.keyboard.up("Control");
      await w.frame.locator(".plan-pins[data-small]").waitFor();
      await away(w);
      await snap(w.page, "plan-team-icons");
    });
    await w.page.close();

    await check("near the bottom right corner of a narrow pane the panel stays inside it, clear of the note", async () => {
      const n = await board({ ...team, w: 420, h: 640 });
      await mark(n.frame).first().waitFor();
      await sticky(n, 320, 500, "Call the caterer");
      await menu(n, 320, 500);
      await n.frame.getByRole("menuitem", { name: "Plan time…" }).click();
      await times(n.frame).nth(3).waitFor();
      await away(n);
      await snap(n.page, "plan-panel-corner");
      const p = await panel(n.frame).boundingBox(), b = await box(n.frame);
      assert.ok(inside(p, b), JSON.stringify([p, b]));
      assert.ok(apart(p, { x: b.x + 240, y: b.y + 420, width: 160, height: 160 }), "the panel covers the note");
      await n.page.close();
    });
  // The windows go before the Portal: a calendar still open while the Portal stops asks it for its rooms and writes the refusal to the console.
  } finally { await t.browser.close(); await org?.stop(); }
} finally { await t.close(); }
// Chrome's note on a field with autofocus in the borrowed shell page: Mini's own window has no such frame around it.
done(t.errors.filter((e) => !/Blocked autofocusing on a <input> element in a cross-origin subframe/.test(e)));
