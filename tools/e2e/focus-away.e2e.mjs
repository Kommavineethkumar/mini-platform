// What pulled you away (Labs, Focus setting `labsPulledAway`): a paused block asks what it was, one press keeps it, the finished
// block says it, and "Where your time went" says the week. By keyboard, in light, dark and narrow.
//
//   node tools/e2e/focus-away.e2e.mjs [--binary path/to/mini]
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const FOCUS = "dev.mini.focus", on = { labsPulledAway: true };
const t = await setup();
const shellToken = t.host.shellToken ?? (await (await fetch(`${t.host.url}/api/v1/dev/shell-token`)).json()).token;
const post = async (path, token, body) => { const r = await fetch(`${t.host.url}/api/v1/${path}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body ?? {}) }); assert.equal(r.status, 200, `${path} answered ${r.status}`); return r.json(); };

try {
  if (t.host.install) await t.host.install(FOCUS);
  const token = (await post(`apps/${FOCUS}/token`, shellToken)).token;
  const kv = (op, args) => post(`cap/storage.kv/${op}`, token, args);
  const open = async (o = {}) => t.open(FOCUS, { w: 1180, h: 900, settings: on, ...o, ...(t.host.install ? {} : { onPage: (page) => { void page.route("**/api/v1/cap/storage.kv/getGuarded", (route) => route.continue({ url: route.request().url().replace("getGuarded", "get") })); } }) });
  const button = (frame, name) => frame.getByRole("button", { name });
  const list = async () => (await kv("get", { key: "focus.pauses" })).value?.list ?? [];

  const { page, frame } = await open();
  const press = (key) => page.keyboard.press(key);
  const at = () => frame.evaluate(() => (document.activeElement?.getAttribute("aria-label") || document.activeElement?.textContent || "").trim());
  const tabTo = async (name) => { for (let i = 0; i < 60; i++) { if (name.test(await at())) return; await press("Tab"); } throw new Error(`The keyboard never reached ${name}`); };

  await check("by keyboard: a pause asks what it was, and one press keeps it with the block", async () => {
    await frame.locator("label.intention input").fill("Write the launch announcement");
    await frame.locator(".btn.cta:enabled").waitFor(); // the timer has been read
    await press("Enter");
    await frame.getByRole("region", { name: "Focus timer" }).waitFor();
    assert.equal(await frame.locator(".away").count(), 0, "nothing is asked while it runs");
    await frame.getByRole("region", { name: "Focus timer" }).focus(); await press("Space");
    await frame.getByText("What pulled you away?").waitFor();
    assert.equal(await frame.locator(".btn.primary").innerText(), "Resume");
    await tabTo(/^A message/); await press("Enter");
    await frame.locator(".away [aria-pressed=true]", { hasText: "A message" }).waitFor();
    for (let i = 0; i < 20 && !(await list())[0]?.reason; i++) await page.waitForTimeout(100); // shown at once, written just after
    assert.deepEqual((await list()).map((p) => p.reason), ["message"]);
    await snap(page, "away-paused-light");
  });

  await check("own words are kept, and offered at the next pause", async () => {
    await button(frame, "Resume").click(); await button(frame, "Pause").click();
    await button(frame, "Something else").click();
    await press("P"); await page.keyboard.type("hone call"); await press("Enter");
    await frame.locator(".away [aria-pressed=true]", { hasText: "Phone call" }).waitFor();
    await button(frame, "Resume").click(); await button(frame, "Pause").click();
    await frame.locator(".away .mini-chip", { hasText: "Phone call" }).waitFor();
    assert.equal(await frame.locator(".away [aria-pressed=true]").count(), 0, "a new pause has no answer yet");
  });

  await check("the finished block says why it was paused, and its record does not", async () => {
    await button(frame, "Finish early").click();
    await frame.getByText("Paused 3 times: a message, Phone call").first().waitFor();
    await snap(page, "away-done-light");
    assert.doesNotMatch(JSON.stringify((await kv("get", { key: "focus.digests" })).value), /message|Phone call/);
  });

  await check("the week says what pulled away most, and copies it", async () => {
    const now = new Date(), day = (h) => new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, 10).getTime();
    const p = (h, reason, i) => ({ block: `b${i}`, end: `e${i}`, at: day(h), ...(reason ? { reason } : {}) });
    await kv("set", { key: "focus.pauses", value: { own: [], list: [[14, "message"], [14, "message"], [15, "message"], [15, "message"], [14, "message"], [15, "asked"], [9, "asked"], [11, "thought"], [17]].map(([h, r], i) => p(h, r, i)) } });
    await button(frame, "Where your time went").click();
    assert.equal(await frame.locator('.spent-row').first().evaluate((e) => getComputedStyle(e).display), 'grid', 'each bar stands under its own row');
    await frame.getByText(/^Paused 9 times this week, 5 of them for messages, mostly between 2 and 4\sPM\.$/).waitFor();
    await button(frame, "Copy as text").click();
    await frame.locator(".spent-body [role=status]", { hasText: "Copied." }).waitFor();
    await frame.locator(".away-week").scrollIntoViewIfNeeded();
    await snap(page, "away-week-light");
  });
  await page.close();

  await check("dark, and narrow with Park a thought and the other labs on: A thought opens its field", async () => {
    const all = { ...on, labsParkThought: true, labsNextStep: true, labsBlockPlan: true, labsQuietDial: true, labsFocusGoal: true };
    const slim = await open({ w: 420, h: 900, theme: "dark", settings: all });
    await slim.frame.locator(".btn.cta").click();
    await slim.frame.getByLabel("Park a thought").waitFor();
    await button(slim.frame, "Pause").click();
    await slim.frame.locator(".away").waitFor();
    assert.equal(await slim.frame.locator(".park").count(), 0, "one thing at a time under a paused timer");
    await snap(slim.page, "away-narrow-dark");
    await button(slim.frame, "A thought").click();
    await slim.frame.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Park a thought");
    await snap(slim.page, "away-thought-dark");
    assert.deepEqual(await slim.frame.evaluate(() => [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1).map((e) => e.className || e.tagName)), []);
    await slim.page.close();
  });
} finally { await t.close(); }
done(t.errors.filter((e) => !/Clipboard API has been blocked/.test(e) && (t.host.install || !/WebSocket connection .*LOCAL_NETWORK_ACCESS/.test(e))));
