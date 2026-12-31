// "Remind me to check in" of a project, in Mini's own shell, with one person on a real Portal: set it in the dialog, wait for the real
// minute with Check-ins closed, answer the card at the top of Mini from another workspace, and Later. Takes about two minutes. (In a
// workspace of one's own the reminder is the line under Recent check-ins, apps/checkin/src/OwnReminder.tsx.)
// Run: node tools/e2e/checkin-remind.e2e.mjs --binary <mini>
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";
import { loadTs } from "../team-window.mjs";
import { argBinary, check, done, snap } from "./lib.mjs";

const APP = "dev.mini.checkin", BOARD = "dev.mini.teamboard", FOCUS = "dev.mini.focus", RUN = "checkin.remind.run.v1";
if (argBinary()) process.env.MINI_E2E_BINARY = argBinary();
const { team } = await loadTs("tools/e2e/two-people.ts");
const t = await team({ people: ["Asha"], apps: [BOARD, FOCUS, APP], project: "Launch" });
const me = t.of("Asha"), HOME = me.context, errors = [];
const browser = await chromium.launch({ executablePath: chromePath(), args: ["--no-sandbox", "--no-proxy-server"] });
const api = me.call;
const act = async (action, input = {}, context) => { const r = await api("POST", "/actions/invoke", { action, input, ...(context ? { context } : {}) }); assert.equal(r.status, "ok", JSON.stringify(r)); return r.output; };
const until = async (fn, what, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) throw new Error(`timed out: ${what}`); await new Promise((r) => setTimeout(r, 200)); } };
/** The project's reminder is called after the project. */
const ID = HOME.project.split("/").at(-1);
const two = (n) => String(n).padStart(2, "0");
const bar = (page) => page.frames().find((f) => !f.isDetached() && f.url().includes("/apps/dev.mini.island/")) ?? page;
/** Check-ins in the project, in Mini's own shell. */
const open = async ({ theme = "light", w = 1100, h = 640 } = {}) => {
  await api("PUT", "/contexts/active", HOME);
  await api("PUT", "/settings", { onboarding: { done: true }, appearance: theme });
  const page = await browser.newPage({ viewport: { width: w + 40, height: h + 160 }, colorScheme: theme });
  page.setDefaultTimeout(30_000); // long enough for a computer that is busy with other things
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.goto(`${me.url}/`);
  const shown = () => page.frames().find((f) => !f.isDetached() && f.url().includes(`/apps/${APP}/`));
  const ask = () => api("POST", "/views/open", { appId: APP, viewId: "main" });
  await ask();
  // A window that has only just come up is not listening yet: asked once more.
  await until(async () => shown(), "Check-ins", 4000).catch(ask);
  const frame = await until(async () => { const f = shown(); return f && (await f.getByRole("button", { name: "More", exact: true }).count()) ? f : null; }, "Check-ins", 30_000);
  return { page, frame };
};

try {
  for (const sample of (await act("teamboard.tasks.list.v1")).tasks) await act("teamboard.task.delete.v1", { id: sample.id });
  for (const title of ["Send the numbers", "Fix the form", "Book the room"]) await act("teamboard.task.create.v1", { title, column: "Done", assignee: "Asha" });

  const { page, frame } = await open();
  await check("by keyboard: the dialog says the choice back in words", async () => {
    await frame.getByRole("button", { name: "More", exact: true }).focus();
    await page.keyboard.press("Enter");
    const item = frame.getByRole("menuitem", { name: "Remind me to check in" });
    await item.focus();
    await page.keyboard.press("Enter");
    const dialog = frame.getByRole("dialog", { name: "Remind me to check in" });
    await dialog.getByText(/^Weekdays at (5:30 PM|17:30)$/).waitFor();
    await snap(page, "dialog");
    await dialog.getByRole("radio", { name: "Pick days" }).click();
    await dialog.getByRole("button", { name: "Friday" }).click();
    await dialog.getByText(/^Mon, Tue, Wed and Thu at /).waitFor();
    await snap(page, "dialog-pick");
    await dialog.getByRole("radio", { name: "Every day" }).click();
    // The next whole minute that is at least 20 seconds away.
    const at = new Date(Date.now() + 75_000);
    await dialog.getByLabel("Time").fill(`${two(at.getHours())}:${two(at.getMinutes())}`);
    await dialog.getByLabel("Time").press("Enter");
    await frame.getByText(/^Reminder set every day at /).waitFor();
    await snap(page, "set");
  });
  const other = await api("POST", "/local/workspaces", { name: "Second" });
  await check("Check-ins closed and another workspace in front: the card comes by itself", async () => {
    await api("PUT", "/contexts/active", { workspace: other.id });
    await page.reload();
    await page.getByRole("complementary", { name: "Sidebar" }).waitFor();
    await until(async () => (await bar(page).getByText("Time to check in").count()) > 0, "the card", 100_000);
    await snap(page, "card-shut");
    await bar(page).getByText("Time to check in").first().click();
    await until(async () => (await bar(page).getByRole("button", { name: "Write it" }).count()) > 0, "the card's buttons");
    await bar(page).getByText("3 things finished in the last 7 days").first().waitFor();
    await snap(page, "card");
  });
  /** Check-ins as it is in the first workspace; the press opened one in the second too, which stays out of sight. */
  let app;
  await check("Write it goes to that workspace and opens the form with the draft in it, nothing posted", async () => {
    await bar(page).getByRole("button", { name: "Write it" }).first().click();
    app = await until(async () => {
      for (const f of page.frames()) if (!f.isDetached() && f.url().includes(`/apps/${APP}/`) && (await f.getByLabel("Completed", { exact: true }).inputValue().catch(() => "")).includes("Fix the form")) return f;
      return null;
    }, "the draft", 40_000);
    assert.equal((await api("GET", "/contexts")).active.workspace, HOME.workspace);
    assert.equal(await app.locator(".entry").count(), 0);
    await snap(page, "written");
    assert.equal(await bar(page).getByRole("button", { name: "Write it" }).count(), 0, "the card is gone");
  });
  const fire = () => act(RUN, { id: ID }, HOME);
  await check("Later takes the card away and asks again in an hour", async () => {
    assert.equal((await fire()).shown, true);
    await bar(page).getByText("Time to check in").first().click();
    await bar(page).getByRole("button", { name: "Later" }).first().click();
    await page.getByText(/^Mini asks again at /).waitFor();
    await snap(page, "later");
    const { token } = await api("POST", `/apps/${APP}/token`, { context: HOME });
    const { schedules } = await (await fetch(`${me.url}/api/v1/cap/schedule/list`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" }, body: "{}" })).json();
    const again = schedules.find((s) => s.id === `again.${ID}`);
    assert.ok(Math.abs(again.nextAt - Date.now() - 3_600_000) < 120_000, JSON.stringify(again));
  });
  await check("a focus block holds it until the block ends", async () => {
    await act("focus.session.start.v1", { minutes: 25 }, HOME);
    assert.deepEqual(await fire(), { shown: false, why: "waits" });
    await act("focus.session.cancel.v1", {}, HOME);
  });
  await check("silent once the check-in is posted, and Turn off can be taken back", async () => {
    assert.equal((await fire()).shown, true);
    await snap(page, "band");
    await app.getByRole("button", { name: "Post check-in" }).focus();
    await page.keyboard.press("Enter");
    await app.getByText("Check-in posted.").waitFor();
    await until(async () => (await bar(page).getByText("Time to check in").count()) === 0, "the card to go");
    assert.deepEqual(await fire(), { shown: false, why: "checked_in" });
    await app.getByRole("button", { name: "More", exact: true }).click();
    await app.getByRole("menuitem", { name: /^Remind me to check in/ }).click();
    await snap(page, "dialog-set");
    await app.getByRole("button", { name: "Turn off" }).click();
    await app.getByText("Reminder turned off.").waitFor();
    assert.deepEqual(await fire(), { shown: false, why: "gone" });
    await app.getByRole("button", { name: "Undo" }).click();
    await app.getByText(/^Reminder set every day at /).waitFor();
  });
  await page.close();

  for (const [name, o] of [["dark", { w: 1100, theme: "dark" }], ["narrow", { w: 420 }], ["narrow-dark", { w: 420, theme: "dark" }]]) await check(`looks right: ${name}`, async () => {
    const { page: p, frame: f } = await open(o);
    await f.getByRole("button", { name: "More", exact: true }).click();
    await snap(p, `menu-${name}`);
    await f.getByRole("menuitem", { name: /^Remind me to check in/ }).click();
    await f.getByRole("radio", { name: "Pick days" }).click();
    assert.equal(await f.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    await snap(p, `dialog-${name}`);
    await p.close();
  });
} finally { await browser.close(); await t.end(); }
done(errors);
