// A planned day done from Focus: "Start what you planned" (Labs, Focus setting `labsPlannedNext`), marking the block's task
// done on the real Team board and taking it back, one place for what Schedule says, and "Where your time went" from the blocks Focus kept.
//
//   node tools/e2e/focus-planned.e2e.mjs [--binary path/to/mini]
// With --binary Focus's own calls go through the real host, its rules included.
//
// The board, its tasks and Focus are the real packages. The two answers that make up the plan (`schedule.blocks.list.v1` and
// `teamboard.today.list.v1`) are given by the script in the agreed shape, so the plan is the same whatever the clock says.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const FOCUS = "dev.mini.focus", BOARD = "dev.mini.teamboard", BLOCKS = "schedule.blocks.list.v1", EVENTS = "schedule.events.list.v1", TODAY = "teamboard.today.list.v1";
const on = { labsPlannedNext: true }, MIN = 60_000, LONG = "Write the launch announcement for the spring release and send it round for a last look";
const t = await setup();
const shellToken = t.host.shellToken ?? (await (await fetch(`${t.host.url}/api/v1/dev/shell-token`)).json()).token;
const post = async (path, token, body) => { const r = await fetch(`${t.host.url}/api/v1/${path}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body ?? {}) }); assert.equal(r.status, 200, `${path} answered ${r.status}`); return r.json(); };
const tokenOf = async (app) => (await post(`apps/${app}/token`, shellToken)).token;
const pad = (n) => String(n).padStart(2, "0"), dayOf = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

try {
  if (t.host.install) { await t.host.install(BOARD); await t.host.install(FOCUS); }
  const boardToken = await tokenOf(BOARD), focusToken = await tokenOf(FOCUS);
  const act = async (token, action, input) => (await post("actions/invoke", token, { action, input })).output;
  const make = (title, column) => act(boardToken, "teamboard.task.create.v1", { title, column }).then((r) => r.task.id);
  const announce = await make(LONG, "Doing"), budget = await make("Review Theo's budget draft", "To do"), venue = await make("Book the venue", "To do");
  const columnOf = async (id) => { const { board, tasks } = await act(boardToken, "teamboard.tasks.list.v1", {}); return board.columns.findIndex((c) => c.id === tasks.find((x) => x.id === id).columnId) - (board.columns.length - 1); };
  const kv = (op, args) => post(`cap/storage.kv/${op}`, focusToken, args);

  // Noon to noon keeps the plan inside one day at any hour this runs, except the last hour of the evening.
  const now = Date.now(), blocks = [
    { id: "b1", title: LONG, start: now - 10 * MIN, end: now + 47 * MIN + 20_000, taskId: announce },
    { id: "b2", title: "Focus time", start: now + 60 * MIN, end: now + 105 * MIN },
  ].map((b) => ({ ...b, day: dayOf(b.start) }));
  // What Schedule tells Focus of the same day: the time blocks as busy ones without a title, and a meeting straight after the first.
  const stamp = (ms) => { const d = new Date(ms); return `${dayOf(ms)}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const events = [...blocks.map((b) => ({ title: "Busy", busy: true, start: stamp(b.start), end: stamp(b.end), day: b.day })), { id: "m1", title: "Design review", start: stamp(now + 49 * MIN), end: stamp(now + 60 * MIN), day: dayOf(now) }];
  const plan = async (page) => {
    await page.route("**/api/v1/cap/actions.invoke/list", async (route) => {
      const response = await route.fetch(), body = await response.json().catch(() => undefined), list = Array.isArray(body) ? body : body?.actions;
      // The dev host has no `actions.invoke` capability, so there the board's two actions are named here and the next route runs them.
      const known = list ?? [{ id: "teamboard.tasks.list.v1" }, { id: "teamboard.task.update.v1" }];
      for (const id of [BLOCKS, TODAY, EVENTS]) if (!known.some((a) => a.id === id)) known.push({ id });
      await route.fulfill({ json: Array.isArray(body) ? known : { ...(list ? body : {}), actions: known } });
    });
    if (!t.host.install) await page.route("**/api/v1/cap/storage.kv/getGuarded", (route) => route.continue({ url: route.request().url().replace("getGuarded", "get") }));
    if (!t.host.install) await page.route("**/api/v1/cap/actions.invoke/invoke", async (route) => {
      const { action, input } = route.request().postDataJSON();
      await route.fulfill({ json: { status: "ok", output: await act(boardToken, action, input) } });
    });
    await page.route("**/api/v1/actions/invoke", async (route) => {
      const action = route.request().postDataJSON()?.action;
      if (action === BLOCKS) return route.fulfill({ json: { status: "ok", output: { blocks, now: Date.now() } } });
      if (action === EVENTS) return route.fulfill({ json: { status: "ok", output: { events, now: "", truncated: false } } });
      if (action !== TODAY) return route.continue();
      const { tasks } = await act(boardToken, "teamboard.tasks.list.v1", {});
      const picks = await Promise.all([budget, venue].map(async (id) => ({ ...tasks.find((x) => x.id === id), minutes: id === budget ? 30 : null, done: (await columnOf(id)) === 0 })));
      await route.fulfill({ json: { status: "ok", output: { day: dayOf(Date.now()), tasks: picks } } });
    });
  };
  const open = (o = {}) => { let ready; return t.open(FOCUS, { w: 1180, h: 900, settings: on, ...o, onPage: (page) => { ready = plan(page); } }).then(async (r) => { await ready; return r; }); };
  /** What coming back to the window does: Focus reads its timer and its blocks again. The real host says so by itself. */
  const lookAgain = (frame) => frame.evaluate(() => { document.dispatchEvent(new Event("visibilitychange")); });
  const button = (frame, name) => frame.getByRole("button", { name });

  await check("switch off: no card, whatever is planned", async () => {
    const { page, frame } = await open({ settings: {} });
    await button(frame, /^Start 25m focus$/).waitFor();
    await page.waitForTimeout(400);
    assert.equal(await frame.locator(".planned").count(), 0);
    await page.close();
  });

  const { page, frame } = await open();
  const press = async (key) => page.keyboard.press(key);
  const tabTo = async (name) => { for (let i = 0; i < 40; i++) { if (await frame.evaluate(() => (document.activeElement?.getAttribute("aria-label") || document.activeElement?.textContent || "").trim()).then((n) => name.test(n))) return; await press("Tab"); } throw new Error(`The keyboard never reached ${name}`); };
  await check("by keyboard: the block that is on now starts from its card, and ends with it", async () => {
    await frame.locator(".planned .next-say").filter({ hasText: /^Planned now, until .*Write the launch/ }).waitFor();
    await frame.locator(".planned .event-line", { hasText: /^Design review starts at/ }).waitFor();
    assert.equal(await frame.locator(".event-line").count(), 1, "one place says what is on the schedule");
    await snap(page, "planned-light");
    await tabTo(/^Later today/); await press("Enter");
    assert.deepEqual(await frame.locator(".planned-t").allTextContents(), ["Focus time", "Review Theo's budget draft", "Book the venue"]);
    await snap(page, "planned-later-light");
    await tabTo(/^Start 25m/).catch(() => undefined);
    await frame.locator(".btn.cta").focus();
    await tabTo(/^Start Write the launch/); await press("Enter");
    await frame.getByRole("region", { name: "Focus timer" }).getByRole("heading", { name: LONG }).waitFor();
    const { value } = await kv("get", { key: "focus.session" });
    assert.equal(value.linkedTaskId, announce);
    assert.equal(value.durationMin, 47);
    assert.equal(await frame.locator(".planned").count(), 0);
  });

  await check("by keyboard: the finished block's task goes to done on the board, and comes back", async () => {
    // The time is up: the block ends by itself, as it would after 47 minutes.
    const { value } = await kv("get", { key: "focus.session" });
    await kv("set", { key: "focus.session", value: { ...value, endsAt: new Date(Date.now() - 500).toISOString() } });
    await lookAgain(frame);
    await button(frame, "Mark done on Board").waitFor();
    await button(frame, "Keep going").waitFor();
    assert.equal(await frame.locator(".planned").count(), 0, "the plan waits for the answer");
    await snap(page, "finished-light");
    await tabTo(/^Mark done on Board/); await press("Enter");
    await frame.locator(".task-after", { hasText: "Moved to Done on Board." }).waitFor();
    assert.equal(await columnOf(announce), 0);
    await frame.locator(".planned .next-say", { hasText: "Focus time" }).waitFor();
    await snap(page, "done-light");
    // Focus is on Undo already.
    await press("Enter");
    await frame.locator(".task-after", { hasText: "Moved back to Doing." }).waitFor();
    assert.notEqual(await columnOf(announce), 0);
    await tabTo(/^Mark done on Board/); await press("Enter");
    await frame.locator(".task-after", { hasText: "Moved to Done on Board." }).waitFor();
  });

  await check("Not now puts the card aside, with an undo", async () => {
    await button(frame, /^Not now/).click();
    await frame.getByText("Put aside for today.").waitFor();
    await press("Enter");
    await frame.locator(".planned .next-card").waitFor();
  });

  await check("where the time went: this week and last week, by task", async () => {
    const monday = (() => { const d = new Date(now); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)).getTime(); })();
    const kept = (title, focusedMin, at, linkedTaskId) => { const iso = new Date(at).toISOString(); return { id: `${title}${at}`, title, startedAt: iso, completedAt: iso, plannedMin: focusedMin, focusedMin, summary: `Focused ${focusedMin} min on "${title}"`, ...(linkedTaskId ? { linkedTaskId } : {}) }; };
    const { value: log } = await kv("get", { key: "focus.digests" });
    const last = monday - 7 * 24 * 60 * MIN, early = monday + 1000;
    await kv("set", { key: "focus.digests", value: [
      kept("Slides for Monday", 90, last + 9 * 60 * MIN), kept("Email", 25, last + 11 * 60 * MIN),
      ...[["Review Theo's budget draft", 50, budget], ["email", 25], ["Email ", 15], ["Plan the offsite with the whole team", 40], ["Update the hiring page", 25], ["Read the survey", 20], ["Clean up the shared drive", 15], ["Expenses", 15]].map(([a, b, c], i) => kept(a, b, Math.min(early + i * 1000, now), c)),
      ...log,
    ] });
    await lookAgain(frame);
    await button(frame, "Where your time went").click();
    await frame.locator(".spent li").first().waitFor();
    const rows = await frame.locator(".spent li").allTextContents();
    assert.equal(rows.length, 6, rows.join(" | "));
    assert.match(rows[0], /Review Theo's budget draft|Write the launch/);
    assert.ok(rows.some((r) => /^email\s?40 min · 2 blocks/i.test(r)), rows.join(" | "));
    assert.match(rows[5], /^Other \(\d more\)/);
    await frame.locator(".spent-body").scrollIntoViewIfNeeded();
    await snap(page, "time-light");
    await frame.getByRole("radio", { name: "Last week" }).click();
    await frame.getByText("1 h 55 min in 2 blocks last week.").waitFor();
    await button(frame, "Copy as text").click();
    await frame.locator(".spent-body [role=status]", { hasText: "Copied." }).waitFor();
  });
  await page.close();

  await check("dark, and narrow, with nothing cut off", async () => {
    await kv("set", { key: "focus.plannedSkips", value: null });
    const dark = await open({ theme: "dark" });
    await dark.frame.locator(".planned .next-card").waitFor();
    await button(dark.frame, "Where your time went").click();
    await dark.frame.locator(".spent li").first().waitFor();
    await snap(dark.page, "all-dark");
    await dark.page.close();
    const slim = await open({ w: 420, h: 1000, settings: { ...on, labsFocusTasks: true, labsNextStep: true, labsBlockPlan: true, labsParkThought: true } });
    await slim.frame.locator(".planned .next-card").waitFor();
    await button(slim.frame, /^Later today/).click();
    assert.equal(await slim.frame.locator(".next-card").count(), 1);
    await snap(slim.page, "narrow-all-labs");
    assert.deepEqual(await slim.frame.evaluate(() => [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1).map((e) => e.className || e.tagName)), []);
    await slim.page.close();
  });
} finally { await t.close(); }
// The borrowed shell page gives the frame no clipboard permission, so Focus copies the older way; and on the dev host it may not
// open its event stream from here.
done(t.errors.filter((e) => !/Clipboard API has been blocked/.test(e) && (t.host.install || !/WebSocket connection .*LOCAL_NETWORK_ACCESS/.test(e))));
