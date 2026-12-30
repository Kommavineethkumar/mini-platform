// An event for everyone from the team's board (Labs, Canvas setting `labsBoardTime`), with two people at two computers (two real hosts on
// one real Portal) and the real packages of Canvas and Schedule: Alice makes the event from a frame, Bob's board says when it is and
// leads him to it and back, and the mark goes where the event goes.
//
//   node tools/e2e/canvas-team-event.e2e.mjs --binary target/debug/mini
//
// Each app is open in a page of its own, as in canvas-plan-time.e2e.mjs: what one asks the window to open is read from what it sent and
// handed to the other the way the window hands it over. The two computers name the workspace differently, so what the event keeps has to
// lead to the right board on each.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";
import { startOrg } from "./org-rig.mjs";

const CANVAS = "dev.mini.canvas", SCHEDULE = "dev.mini.schedule", BOARD = "dev.mini.teamboard", on = { labsBoardTime: true };
const alice = await setup(), bob = await setup();
if (!alice.host.install) { await alice.close(); await bob.close(); throw new Error("canvas-team-event needs the real host: pass --binary target/debug/mini"); }
const until = async (what, ask, ms = 15000) => { const by = Date.now() + ms; for (;;) { const got = await ask(); if (got) return got; if (Date.now() > by) throw new Error(`waited in vain for: ${what}`); await new Promise((r) => setTimeout(r, 60)); } };
const opened = async (page, app) => (await until(`${app} to be opened`, () => page.evaluate((id) => window.__shell.messages.filter((m) => m.type === "openView" && m.app === id).at(-1), app))).params;
/** As Mini's window does it (`viewParamsCommand`): the params, and beside them the same as `params`. */
const hand = (page, params) => page.evaluate((args) => window.__shell.send({ type: "command", name: "view.params", id: crypto.randomUUID(), args }), { ...params, params });
const forget = (page) => page.evaluate(() => { window.__shell.messages.length = 0; });
/** The person looks at this app again. */
const comeBack = async (page) => { await page.waitForTimeout(1100); await page.evaluate(() => { window.__shell.send({ type: "visibility", visible: false }); window.__shell.send({ type: "visibility", visible: true }); }); };
/** Looks again until it is so: a change made on another computer takes a moment to arrive here. */
const seen = (v, what, ask) => until(what, async () => { await comeBack(v.page); await v.page.waitForTimeout(250); return ask(); }, 20000);

const box = (frame) => frame.locator("canvas").first().boundingBox();
const at = async ({ page, frame }, x, y, button = "left") => { const b = await box(frame); await page.mouse.click(b.x + x, b.y + y, { button }); };
const sticky = async (v, x, y, words) => {
  await at(v, x, y, "right");
  await v.frame.getByRole("menuitem", { name: "Add a sticky note" }).click();
  await v.frame.locator("textarea.text-edit").waitFor();
  await v.page.keyboard.type(words);
  await v.page.keyboard.press("Escape");
};
const menu = async (v, x, y) => { await at(v, x, y, "right"); await v.frame.getByRole("menuitem", { name: "More…" }).click(); };
const team = (frame) => frame.locator(".team-mark"), own = (frame) => frame.locator(".plan-mark:not(.team-mark)");
const panel = (frame, what) => frame.getByRole("dialog", { name: `Plan time for this ${what}` });
const plan = async (v, x, y, what, row = "Plan time…") => {
  await menu(v, x, y);
  await v.frame.getByRole("menuitem", { name: row }).click();
  await panel(v.frame, what).locator(".plan-times").first().locator("button").nth(3).waitFor();
};
const away = (v) => v.page.mouse.move(2, 2);
const apart = (a, b) => a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
const event = (cal, title) => cal.frame.locator(`.ev-body[aria-label^="${title}"]`).first();
const MAKE = "Make an event for everyone…", OPEN_IT = "Open its event in Schedule";
/** The marks under one shape, each as [people or person's own, words]. */
const all = async (frame) => frame.locator(".plan-mark").evaluateAll((els) => els.map((el) => [el.classList.contains("team-mark") ? "team" : "own", el.textContent]));

let org;
try {
  org = await startOrg(alice.host);
  const his = await org.join(bob.host, "Bob"), hers = { context: org.context, collab: org.collab };
  assert.notEqual(his.context.workspace, hers.context.workspace, "the two computers name the workspace differently");
  // Before Schedule opens: it leads to an app that is here when it looks.
  await Promise.all([alice.host.install(BOARD), alice.host.install(CANVAS), bob.host.install(CANVAS)]);
  const board = async (t, who, o = {}) => { const v = await t.open(CANVAS, { w: 1100, h: 720, settings: on, ...who, ...o }); await v.frame.locator(".tool-tab").first().waitFor({ state: "attached" }); await v.page.waitForTimeout(500); return v; };
  const calendar = async (t, who) => { const v = await t.open(SCHEDULE, { w: 1100, h: 860, ...who }); await v.frame.locator(".day-head").first().waitFor(); return v; };
  const aliceCal = await calendar(alice, hers), bobCal = await calendar(bob, his);
  const a = await board(alice, hers);
  let b;

  await check("Alice makes an event for everyone from a frame: the form is filled in, and nothing is saved until she says so", async () => {
    await sticky(a, 220, 200, "Warm-up: what went well");
    await menu(a, 220, 200);
    await a.frame.getByRole("menuitem", { name: "Put in a new frame" }).click();
    await a.page.waitForTimeout(300);
    const name = a.frame.getByRole("textbox", { name: "Frame name", exact: true });
    if (!(await name.count())) { await a.frame.locator("canvas").first().focus(); await a.page.keyboard.press("Enter"); }
    await name.fill("Workshop");
    await a.page.keyboard.press("Enter");
    await a.frame.locator("canvas").first().focus();
    await a.page.keyboard.press("Shift+F10");
    await a.frame.getByRole("menuitem", { name: "More…" }).press("Enter");
    await a.frame.getByRole("menuitem", { name: "Plan time…" }).press("Enter");
    await panel(a.frame, "frame").locator(".plan-times").first().locator("button").nth(3).waitFor();
    await away(a);
    await snap(a.page, "team-panel-light");
    await forget(a.page);
    await panel(a.frame, "frame").getByRole("button", { name: MAKE }).click();
    const params = await opened(a.page, SCHEDULE);
    await hand(aliceCal.page, params);
    const form = aliceCal.frame.locator('[role="dialog"]');
    await form.waitFor();
    assert.equal(await form.getByLabel("Title").inputValue(), "Workshop");
    assert.equal((await form.locator(".origin-open").textContent()).trim(), "From Canvas");
    assert.match(await form.getByLabel("Notes").inputValue(), /^- Warm-up: what went well$/);
    assert.equal(await form.getByText("Only you see this line.").count(), 0);
    await snap(aliceCal.page, "team-form-light");
    assert.equal(await event(aliceCal, "Workshop").count(), 0);
    await form.getByRole("button", { name: "Create event", exact: true }).click();
    await form.waitFor({ state: "detached" });
    await seen(a, "the mark on Alice's board", async () => (await team(a.frame).count()) === 1);
    await away(a);
    await snap(a.page, "team-mark-light");
  });

  await check("Bob opens the board and sees when it is; a press lands on the event, and the event leads him back to the frame", async () => {
    await event(bobCal, "Workshop").waitFor();
    b = await board(bob, his);
    await team(b.frame).waitFor();
    assert.deepEqual(await all(b.frame), await all(a.frame));
    assert.match(await team(b.frame).getAttribute("aria-label"), /^Event for everyone from “Workshop”: .*\. Open it in Schedule$/);
    await forget(b.page);
    await team(b.frame).click();
    await hand(bobCal.page, await opened(b.page, SCHEDULE));
    const dialog = bobCal.frame.locator('[role="dialog"]');
    await dialog.waitFor();
    assert.equal(await dialog.getByLabel("Title").inputValue(), "Workshop");
    await snap(bobCal.page, "team-event-bob");
    await forget(bobCal.page);
    await dialog.locator("button.origin-open").click();
    const back = await opened(bobCal.page, CANVAS);
    assert.deepEqual(Object.keys(back).sort(), ["go", "prj", "ws"]);
    assert.equal(back.ws, his.context.workspace);
    await at(b, 900, 600);
    await b.page.mouse.wheel(1400, 0);
    await b.page.waitForTimeout(300);
    await hand(b.page, back);
    await until("the frame in view", async () => { const m = await team(b.frame).boundingBox(), s = await box(b.frame); return m && m.x > s.x && m.x < s.x + s.width; });
    assert.equal(await b.frame.getByText("That link is for another workspace").count(), 0);
    await b.page.waitForTimeout(600);
    await snap(b.page, "team-back-bob");
    await bobCal.page.keyboard.press("Escape");
  });

  await check("the frame leads to its event now, and does not offer a second one", async () => {
    await a.frame.locator("canvas").first().focus();
    await a.page.keyboard.press("Shift+F10");
    await a.frame.getByRole("menuitem", { name: "More…" }).press("Enter");
    await a.frame.getByRole("menuitem", { name: "Plan time…" }).press("Enter");
    await panel(a.frame, "frame").getByRole("button", { name: OPEN_IT }).waitFor();
    assert.equal(await panel(a.frame, "frame").getByRole("button", { name: MAKE }).count(), 0);
    await a.page.keyboard.press("Escape");
  });

  await check("Alice moves it, and Bob sees the new time when he comes back", async () => {
    const was = JSON.stringify(await all(b.frame));
    await event(aliceCal, "Workshop").focus();
    await aliceCal.page.keyboard.press("Alt+ArrowDown");
    await seen(b, "the new time on Bob's board", async () => { const now = JSON.stringify(await all(b.frame)); return now !== was && now.includes("team"); });
  });

  await check("a note with a task, a team event and her own time: two calm lines, and Bob sees nothing of her own", async () => {
    await sticky(a, 640, 200, "Design review");
    await at(a, 640, 200, "right");
    await a.frame.getByRole("menuitem", { name: "Make a task" }).click();
    await a.frame.getByRole("button", { name: "Create task", exact: true }).click();
    const task = a.frame.locator(".task-pins:not(.plan-pins) .task-mark");
    await task.waitFor();
    await plan(a, 640, 200, "sticky note");
    await forget(a.page);
    await panel(a.frame, "sticky note").getByRole("button", { name: MAKE }).click();
    await hand(aliceCal.page, await opened(a.page, SCHEDULE));
    await aliceCal.frame.locator('[role="dialog"]').getByRole("button", { name: "Create event", exact: true }).click();
    await seen(a, "both team marks", async () => (await team(a.frame).count()) === 2);
    await plan(a, 640, 200, "sticky note");
    await panel(a.frame, "sticky note").locator(".plan-times").first().locator("button").nth(1).click();
    await own(a.frame).waitFor();
    await a.frame.locator(".mini-toast").getByRole("button", { name: /Dismiss|Close/ }).click();
    await away(a);
    await a.page.waitForTimeout(400);
    await snap(a.page, "team-three-light");
    const line = a.frame.locator(".mark-line");
    const [t, m] = [await task.boundingBox(), await line.boundingBox()];
    assert.ok(m.y >= t.y + t.height && m.y - t.y - t.height < 10, JSON.stringify([t, m]));
    assert.ok(apart(await own(a.frame).boundingBox(), await line.locator(".team-mark").boundingBox()));
    assert.match(await own(a.frame).getAttribute("aria-label"), /Only you see this/);
    assert.equal(await own(a.frame).locator("span").isVisible(), false);
    const stays = await line.locator(".team-mark").boundingBox();
    await own(a.frame).hover();
    await own(a.frame).locator("span").waitFor();
    await snap(a.page, "team-three-hover");
    assert.ok(Math.abs((await line.locator(".team-mark").boundingBox()).x - stays.x) < 1, "the team's mark stays where it is");
    await away(a);
    await seen(b, "Bob's marks", async () => (await team(b.frame).count()) === 2);
    assert.equal(await own(b.frame).count(), 0);
  });

  await check("two marks without a task, one under the other; dark, and narrow", async () => {
    await sticky(a, 420, 520, "Retro");
    await plan(a, 420, 520, "sticky note");
    await forget(a.page);
    await panel(a.frame, "sticky note").getByRole("button", { name: MAKE }).click();
    await hand(aliceCal.page, await opened(a.page, SCHEDULE));
    await aliceCal.frame.locator('[role="dialog"]').getByRole("button", { name: "Create event", exact: true }).click();
    await seen(a, "three team marks", async () => (await team(a.frame).count()) === 3);
    await plan(a, 420, 520, "sticky note");
    await panel(a.frame, "sticky note").locator(".plan-times").first().locator("button").nth(2).click();
    await until("two times of her own", async () => (await own(a.frame).count()) === 2);
    await a.page.close();
    const d = await board(alice, hers, { theme: "dark" });
    await until("the marks", async () => (await team(d.frame).count()) === 3 && (await own(d.frame).count()) === 2);
    await away(d);
    await snap(d.page, "team-marks-dark");
    const boxes = await Promise.all((await d.frame.locator(".plan-mark").all()).map((l) => l.boundingBox()));
    for (const [i, one] of boxes.entries()) for (const other of boxes.slice(i + 1)) assert.ok(apart(one, other), JSON.stringify([one, other]));
    await plan(d, 420, 520, "sticky note", "Plan more time…");
    await snap(d.page, "team-panel-dark");
    await d.page.close();
    const n = await board(alice, hers, { w: 420, h: 720 });
    await team(n.frame).first().waitFor();
    await plan(n, 220, 240, "sticky note");
    const p = await panel(n.frame, "sticky note").boundingBox(), s = await box(n.frame);
    assert.ok(p.x >= s.x && p.y >= s.y - 60 && p.x + p.width <= s.x + s.width + 1 && p.y + p.height <= s.y + s.height + 1, JSON.stringify([p, s]));
    await snap(n.page, "team-panel-narrow");
    await n.page.close();
  });

  await check("deleted, the mark goes, for Bob too", async () => {
    await event(aliceCal, "Workshop").click();
    await aliceCal.frame.getByRole("button", { name: "Delete", exact: true }).click();
    await aliceCal.frame.getByRole("button", { name: "Delete", exact: true }).last().click();
    await until("the event to go", async () => (await event(aliceCal, "Workshop").count()) === 0);
    await seen(b, "two marks on Bob's board", async () => (await team(b.frame).count()) === 2);
  });

  await check("switched off, Bob's board shows and asks nothing", async () => {
    await b.page.close();
    let asked = 0;
    const off = await board(bob, his, { settings: {}, onPage: (p) => p.on("request", (r) => { if (/schedule\./.test(r.postData() ?? "")) asked++; }) });
    await off.page.waitForTimeout(700);
    assert.deepEqual([await off.frame.locator(".plan-mark").count(), asked], [0, 0]);
    await off.page.close();
  });
// The windows go before the Portal: a calendar still open while the Portal stops asks it for its rooms and writes the refusal to the console.
} finally { await alice.close(); await bob.close(); await org?.stop(); }
// Chrome's note on a field with autofocus in the borrowed shell page: Mini's own window has no such frame around it.
done([...alice.errors, ...bob.errors].filter((e) => !/Blocked autofocusing on a <input> element in a cross-origin subframe/.test(e)));
