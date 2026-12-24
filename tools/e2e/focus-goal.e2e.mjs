// A goal for the week, set and followed in Focus (Labs, Focus setting `labsFocusGoal`): set by keyboard from the person's own
// average, the line that says what it takes from here, the opened week, a changed goal with Undo, and its place under the timer.
//
//   node tools/e2e/focus-goal.e2e.mjs [--binary path/to/mini]
//
// The finished blocks are written the way Focus writes them, laid over last week and the days of this one up to now, so the check
// runs on any day of the week. What is said for each day of the week is covered by apps/focus/test/focusGoal.test.ts.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const FOCUS = "dev.mini.focus", on = { labsFocusGoal: true }, LONG = "Write the launch announcement for the spring release and send it round for a last look";
const t = await setup();
const shellToken = t.host.shellToken ?? (await (await fetch(`${t.host.url}/api/v1/dev/shell-token`)).json()).token;
const post = async (path, token, body) => { const r = await fetch(`${t.host.url}/api/v1/${path}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body ?? {}) }); assert.equal(r.status, 200, `${path} answered ${r.status}`); return r.json(); };

try {
  if (t.host.install) await t.host.install(FOCUS);
  const token = (await post(`apps/${FOCUS}/token`, shellToken)).token;
  const kv = (op, args) => post(`cap/storage.kv/${op}`, token, args);
  const open = async (o = {}) => t.open(FOCUS, { w: 1180, h: 900, settings: on, ...o, ...(t.host.install ? {} : { onPage: (page) => { void page.route("**/api/v1/cap/storage.kv/getGuarded", (route) => route.continue({ url: route.request().url().replace("getGuarded", "get") })); } }) });
  const head = (frame) => frame.locator(".week-goal .mini-disc-head");

  const now = new Date(), monday = (back) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7) - 7 * back);
  const kept = (title, focusedMin, at, more = {}) => { const iso = new Date(at).toISOString(); return { id: `${title}${at}`, title, startedAt: iso, completedAt: iso, plannedMin: 50, focusedMin, summary: "", ...more }; };
  const on9 = (d, i, h = 9) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + i, h).getTime();

  await check("an empty first week: a goal can be set at once", async () => {
    const { page, frame } = await open();
    await head(frame).filter({ hasText: "Set a goal for the week" }).click();
    await frame.getByText("There is no full week to go by yet.", { exact: false }).waitFor();
    assert.equal(await frame.getByLabel("Hours a week").inputValue(), "5");
    await snap(page, "goal-empty-form");
    await page.close();
  });

  // Two full weeks before this one, and one block on each day of this week so far.
  const log = [];
  for (const back of [2, 1]) for (let i = 0; i < 5; i++) { log.push(kept(LONG, 50, on9(monday(back), i))); if (i < 2) log.push(kept("Email", 25, on9(monday(back), i, 14), { category: "Admin" })); }
  for (let i = 0; on9(monday(0), i) < now.getTime() || i === 0; i++) { const at = Math.min(on9(monday(0), i), now.getTime() - 60_000 + i); log.push(kept(i % 2 ? "Email" : LONG, i % 2 ? 25 : 50, at, i % 2 ? { category: "Admin" } : {})); if (on9(monday(0), i) > now.getTime()) break; }
  await kv("set", { key: "focus.digests", value: log });

  const { page, frame } = await open();
  const press = (key) => page.keyboard.press(key);
  const at = () => frame.evaluate(() => (document.activeElement?.getAttribute("aria-label") || document.activeElement?.labels?.[0]?.textContent || document.activeElement?.textContent || "").trim());
  const tabTo = async (name) => { for (let i = 0; i < 60; i++) { if (name.test(await at())) return; await press("Tab"); } throw new Error(`The keyboard never reached ${name}`); };

  await check("by keyboard: a goal from the person's own average, with hours for one thing", async () => {
    await head(frame).waitFor();
    assert.equal(await frame.locator(".stage-card .week-goal").count(), 1, "nothing else speaks, so it stands under Start");
    await tabTo(/^Set a goal for the week/); await press("Enter");
    await frame.getByText("You averaged 5 h a week over the last 2 weeks.").waitFor();
    await tabTo(/^Hours a week/); await press("ArrowUp"); await press("ArrowUp"); // 6
    assert.equal(await frame.getByLabel("Hours a week").inputValue(), "6");
    await tabTo(/^Add Write the launch/); await press("Enter");
    assert.match(await at(), /^Hours for Write the launch/);
    await press("ArrowUp");
    await snap(page, "goal-form-light");
    await press("Enter");
    await head(frame).filter({ hasText: / of 6 h this week|^Goal reached/ }).waitFor();
    await frame.waitForFunction(() => document.activeElement?.classList.contains("mini-disc-head"));
    const { value } = await kv("get", { key: "focus.weekGoal" });
    assert.deepEqual({ minutes: value.minutes, things: value.things.map((x) => x.minutes) }, { minutes: 360, things: [90] });
    assert.equal(await frame.locator(".goal-chart li").count(), 7);
    await snap(page, "goal-week-light");
  });

  await check("by keyboard: the goal is changed, and Undo brings the old one back", async () => {
    await tabTo(/^Edit goal/); await press("Enter");
    assert.match(await at(), /^Hours a week/);
    await press("ArrowDown"); await press("Enter");
    await head(frame).filter({ hasText: /5 h 30 min/ }).waitFor();
    await tabTo(/^Undo/); await press("Enter");
    await head(frame).filter({ hasText: / of 6 h this week/ }).waitFor();
  });

  await check("a finished block counts, and the line steps aside while one runs", async () => {
    const before = await head(frame).textContent();
    await frame.locator(".btn.cta").click();
    await frame.getByRole("region", { name: "Focus timer" }).waitFor();
    assert.equal(await frame.locator(".week-goal").count(), 0);
    const { value } = await kv("get", { key: "focus.session" });
    await kv("set", { key: "focus.session", value: { ...value, endsAt: new Date(Date.now() - 500).toISOString() } });
    await frame.evaluate(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await head(frame).waitFor();
    await frame.waitForFunction((was) => { const l = document.querySelector(".week-goal .mini-disc-head")?.textContent; return l && l !== was; }, before);
    await snap(page, "goal-after-block-light");
  });
  await page.close();

  await check("dark, narrow and with every lab on, one thing speaks under the timer and nothing is cut off", async () => {
    const dark = await open({ theme: "dark" });
    await head(dark.frame).click(); await dark.frame.locator(".goal-chart").waitFor();
    await snap(dark.page, "goal-week-dark"); await dark.page.close();
    // The block that has just ended asks for its own next step first, so it is put away.
    await kv("set", { key: "focus.session", value: null });
    await kv("set", { key: "focus.nextSteps", value: [{ id: "s", title: "Spec", step: "draft the risks", at: Date.now() - 1000 }] });
    const slim = await open({ w: 420, h: 1100, settings: { ...on, labsFocusTasks: true, labsNextStep: true, labsBlockPlan: true, labsParkThought: true, labsPlannedNext: true } });
    await slim.frame.locator(".next-card").waitFor();
    assert.equal(await slim.frame.locator(".stage-card .week-goal").count(), 0, "a next step speaks first");
    await head(slim.frame).click(); await slim.frame.locator(".goal-chart").waitFor();
    await slim.frame.getByRole("button", { name: "Edit goal" }).click();
    await slim.frame.getByLabel("Hours a week").fill("1");
    await snap(slim.page, "goal-narrow-form");
    assert.deepEqual(await slim.frame.evaluate(() => [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1).map((e) => e.className || e.tagName)), []);
    await slim.page.close();
  });
} finally { await t.close(); }
done(t.errors.filter((e) => t.host.install || !/WebSocket connection .*LOCAL_NETWORK_ACCESS/.test(e)));
