// "Review your week" (Labs `labsWeekReview`) against the real built packages and host, with the Board, Schedule and Focus beside it:
// the five steps by keyboard, tasks that slipped moved on the Board and back, a review left half way and gone on with, the check-in
// it makes, and the three things that stand at the top of Check-ins and tick themselves.
// Run: node tools/e2e/checkin-review.e2e.mjs --binary <mini>
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.checkin", BOARD = "dev.mini.teamboard", SCHEDULE = "dev.mini.schedule", FOCUS = "dev.mini.focus", labs = { labsWeekReview: true };
const t = await setup();
const api = async (path, body, token = t.host.shellToken) => (await fetch(`${t.host.url}/api/v1${path}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body ?? {}) })).json();
const act = async (action, input = {}) => { const r = await api("/actions/invoke", { action, input }); assert.equal(r.status, "ok", JSON.stringify(r)); return r.output; };
const pad = (n) => String(n).padStart(2, "0"), iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const plus = (d, n, h = d.getHours(), m = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, h, m);
// The review is offered from Thursday noon to Monday evening. On another day the page is told it is Thursday afternoon.
const real = new Date(), day = (real.getDay() + 6) % 7, during = day > 3 || (day === 3 && real.getHours() >= 13);
const monday = plus(real, -day, 0), NOW = during ? real : plus(monday, 3, 15), next = plus(monday, 7, 0);
const at = (when) => (page) => { void page.clock.setFixedTime(when); };
const open = (o = {}) => t.open(APP, { w: 1180, h: 820, settings: labs, onPage: during ? undefined : at(NOW), ...o });
const tasks = async () => (await act("teamboard.tasks.list.v1")).tasks, find = async (title) => (await tasks()).find((x) => x.title === title);
const title = (frame, name) => frame.getByRole("heading", { level: 2, name, exact: true });
const focused = (frame) => frame.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent);
const fits = async (frame) => assert.equal(await frame.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "nothing slides sideways");
const LONG = "Agree with the venue on the summer campaign budget, the catering for forty people and whether last year's numbers still hold";

try {
  for (const app of [BOARD, SCHEDULE, FOCUS, APP]) await t.host.install?.(app);
  for (const sample of await tasks()) await act("teamboard.task.delete.v1", { id: sample.id });

  await check("nothing yet: two steps, no error, and Escape goes back to where it was opened", async () => {
    const { page, frame } = await open();
    await frame.getByRole("button", { name: "Review your week" }).click();
    await title(frame, "The week ahead").waitFor();
    await frame.getByText("1 of 2").waitFor();
    await snap(page, "review-empty-ahead");
    await page.keyboard.press("Control+Enter");
    await title(frame, "Say it").waitFor();
    await snap(page, "review-empty-say");
    await page.keyboard.press("Escape");
    await frame.getByRole("button", { name: "Continue your review" }).waitFor();
    assert.equal(await focused(frame), "Continue your review");
    await page.close();
  });

  for (const [name, column, due, tags] of [["Send the Q3 numbers to Priya", "To do", plus(NOW, -9)], ["Fix the sign-up form", "Doing", plus(NOW, -1)], [LONG, "To do", plus(NOW, -2)], ["Update the hiring page", "To do", plus(NOW, -3)],
    ["Prepare slides for the board", "Doing", plus(next, 1)], ["Book the travel", "To do", plus(next, 1)], ["Order new badges", "To do", plus(next, 3)], ["Sign the lease", "To do", null, ["blocked"]], ["Clean up the shared drive", "To do", null],
    ["Renew the domain", "Done"], ["Reply to the caterer", "Done"], ["Publish the hiring page", "Done"], ["Interview two designers", "Done"], ["Close the October books", "Done"]])
    await act("teamboard.task.create.v1", { title: name, column, ...(due ? { due: iso(due) } : {}), ...(tags ? { labels: tags } : {}) });
  // Time focused this week, by task and by title, and a check-in with two blockers.
  const store = async (app, key, value) => api("/cap/storage.kv/set", { key, value }, (await api(`/apps/${app}/token`)).token);
  const block = (name, n, focusedMin, task) => ({ id: `${name}${n}`, title: name, startedAt: plus(monday, n, 9).toISOString(), completedAt: plus(monday, n, 10).toISOString(), plannedMin: focusedMin, focusedMin, summary: "", ...(task ? { linkedTaskId: task } : {}) });
  await store(FOCUS, "focus.digests", [block("Interview two designers", 0, 90, (await find("Interview two designers")).id), block("Close the October books", 1, 145), block("Email", 2, 40), block("Sign-up form", 2, 55, (await find("Fix the sign-up form")).id)]);
  const feedKey = `checkin:${["local", t.host.workspaceId, ""].map(encodeURIComponent).join(":")}:updates`;
  await store(APP, feedKey, [{ id: "before", health: "at_risk", createdAt: plus(monday, 1, 10).getTime(), author: { name: "You" }, body: "## Completed\nNone\n\n## Up next\n- Sign the lease\n\n## Blockers\n- Keys for the new office\n- The printer on the second floor" }]);
  // Events are made in Schedule on Monday morning, so the week behind has some too.
  const s = await t.open(SCHEDULE, { w: 1180, h: 760, onPage: at(plus(monday, 0, 7)) });
  await s.frame.locator(".day-head").first().waitFor();
  for (const [i, [name, n, time, minutes]] of [["Weekly planning", 0, "10:00", 45], ["Design review", 1, "09:00", 90], ["Budget check", 2, "13:00", 60], ["Offsite", 7, "09:00", 240], ["Team lunch", 7, "13:00", 60], ["Hiring sync", 7, "15:00", 60], ["Design review", 8, "09:00", 90], ["Call with the bank", 10, "11:00", 30]].entries()) {
    await s.page.evaluate(([id, a]) => window.__shell.send({ type: "command", name: "schedule.event.create.v1", id, args: a }), [`e${i}`, { title: name, date: iso(plus(monday, n)), time, minutes }]);
    const reply = await (await s.page.waitForFunction((id) => window.__shell.messages.find((m) => m.type === "commandResult" && m.re === id), `e${i}`)).jsonValue();
    assert.equal(reply.output?.created, true, JSON.stringify(reply));
  }
  await s.page.close();

  const { page, frame } = await open();
  await check("what got done: the numbers, a star and a line of their own", async () => {
    await frame.getByRole("button", { name: /^(Continue your review|Review your week)$/ }).click();
    // The review was left on its last step; going back shows what is there now.
    await title(frame, "Say it").waitFor();
    for (const name of ["The week ahead", "What is in the way", "What slipped", "What got done"]) { await frame.getByRole("button", { name: "Back" }).click(); await title(frame, name).waitFor(); }
    await frame.locator(".rev-figures", { hasText: "5 tasks finished" }).waitFor();
    assert.match(await frame.locator(".rev-figures").textContent(), /5 h 30 min focused/);
    await snap(page, "review-done");
    await frame.getByRole("button", { name: "Star: Publish the hiring page" }).focus();
    await page.keyboard.press("Space");
    await frame.getByLabel("Something else that got done").fill("Helped Ana with her talk");
  });
  await check("by keyboard: what slipped gets a day, a later week or no date, and the Board has it", async () => {
    await page.keyboard.press("Control+Enter");
    await title(frame, "What slipped").waitFor();
    assert.equal(await focused(frame), "What slipped");
    await snap(page, "review-slipped");
    await page.keyboard.press("Tab"); await page.keyboard.press("Tab"); // past Next Monday for all
    assert.equal(await focused(frame), "This coming week: Send the Q3 numbers to Priya");
    await page.keyboard.press("Enter");
    await frame.getByRole("menuitem", { name: /^Tuesday/ }).waitFor();
    await snap(page, "review-slipped-menu");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await frame.locator(".rev-settled", { hasText: "Moved to Tuesday" }).waitFor();
    assert.match(await focused(frame), /^This coming week: Update the hiring page/);
    assert.equal((await find("Send the Q3 numbers to Priya")).due, iso(plus(next, 1)));
    await frame.getByRole("button", { name: "Let it go: Update the hiring page" }).focus();
    await page.keyboard.press("Enter");
    await frame.getByText("No date now, and still on the board", { exact: true }).waitFor();
    assert.equal((await find("Update the hiring page")).due, null);
    await frame.getByRole("button", { name: "Undo: Update the hiring page" }).click();
    await frame.getByRole("button", { name: "Let it go: Update the hiring page" }).waitFor();
    assert.equal((await find("Update the hiring page")).due, iso(plus(NOW, -3)));
    await frame.getByRole("button", { name: "Next Monday for the rest" }).click();
    await frame.getByRole("button", { name: "Undo all" }).waitFor();
    await snap(page, "review-slipped-settled");
    assert.deepEqual((await Promise.all([find("Fix the sign-up form"), find(LONG), find("Update the hiring page")])).map((x) => x.due), [iso(next), iso(next), iso(next)]);
  });
  await check("what is in the way: one becomes a task, one is solved, a blocked task is let through", async () => {
    await frame.getByRole("button", { name: "Next", exact: true }).click();
    await title(frame, "What is in the way").waitFor();
    await frame.getByRole("button", { name: "Make a task: Keys for the new office" }).click();
    await frame.getByRole("button", { name: "Open the task: Keys for the new office" }).waitFor();
    assert.ok((await find("Keys for the new office")).assignee);
    await frame.getByRole("button", { name: "Mark solved: The printer on the second floor" }).click();
    await frame.getByRole("button", { name: "Undo: The printer on the second floor" }).waitFor();
    await frame.getByRole("button", { name: "Mark solved: Sign the lease" }).click();
    await frame.getByRole("button", { name: "Undo: Sign the lease" }).waitFor();
    assert.deepEqual((await find("Sign the lease")).labels, []);
    await snap(page, "review-way");
  });
  await check("the week ahead: full days in words, and three things picked or typed", async () => {
    await frame.getByRole("button", { name: "Next", exact: true }).click();
    await title(frame, "The week ahead").waitFor();
    await frame.getByText(/^Monday is full: 3 events, 6 h/).waitFor();
    await snap(page, "review-ahead");
    const field = frame.getByLabel("Something that matters next week");
    await field.fill("slides");
    await frame.getByRole("button", { name: "Pick: Prepare slides for the board" }).click();
    await field.fill("Ring Theo about the summer");
    await page.keyboard.press("Enter");
    await frame.getByRole("button", { name: "Make it a task: Ring Theo about the summer" }).waitFor();
    await field.fill("Rest on Friday afternoon");
    await page.keyboard.press("Enter");
    await field.waitFor({ state: "detached" });
    await frame.getByRole("button", { name: "Make it a task: Ring Theo about the summer" }).click();
    await frame.getByRole("button", { name: "Make it a task: Ring Theo about the summer" }).waitFor({ state: "detached" });
    assert.ok(await find("Ring Theo about the summer"));
    await frame.locator(".rev-picks").scrollIntoViewIfNeeded();
    await snap(page, "review-ahead-picked");
  });
  await check("left half way, it goes on where it was", async () => {
    await page.keyboard.press("Escape");
    await frame.getByRole("button", { name: "Continue your review" }).click();
    await title(frame, "The week ahead").waitFor();
    assert.equal(await frame.locator(".rev-picks > li").count(), 3);
  });
  await check("the check-in it makes: nothing is posted until the press, and the note stays out", async () => {
    await frame.getByRole("button", { name: "Next", exact: true }).click();
    await title(frame, "Say it").waitFor();
    assert.equal((await frame.locator(".review").getByLabel("Completed", { exact: true }).inputValue()).split("\n").slice(0, 2).join("\n"), "- Publish the hiring page\n- Helped Ana with her talk");
    assert.match(await frame.locator(".review").getByLabel("Up next", { exact: true }).inputValue(), /^- Prepare slides for the board\n- Ring Theo about the summer\n- Rest on Friday afternoon\n/);
    assert.equal(await frame.locator(".review").getByLabel("Blockers", { exact: true }).inputValue(), "- Keys for the new office");
    await frame.getByLabel("Your note").fill("Say no to one meeting a day.");
    await snap(page, "review-say");
    await page.keyboard.press("Control+Enter");
    await frame.getByText("Check-in posted.").waitFor();
    const text = await frame.locator(".entry").first().textContent();
    assert.match(text, /Helped Ana with her talk/);
    assert.doesNotMatch(text, /Say no to one meeting/);
    await frame.locator(".three-item").first().waitFor();
    assert.equal(await frame.getByRole("button", { name: /your (week|review)$/ }).count(), 0, "the button has gone");
    await snap(page, "review-three");
  });
  await check("the three things: one ticks itself when the Board says done, one is ticked here", async () => {
    await frame.getByRole("button", { name: "Rest on Friday afternoon" }).click();
    await act("teamboard.task.update.v1", { id: (await find("Prepare slides for the board")).id, column: "Done" });
    await page.close();
    const again = await open();
    await again.frame.locator(".three-item[data-done]").nth(1).waitFor();
    assert.deepEqual(await again.frame.locator(".three-item[data-done] .three-text").allTextContents(), ["Prepare slides for the board", "Rest on Friday afternoon"]);
    await again.page.close();
  });
  await check("the next review opens with them, from the More menu too", async () => {
    await act("teamboard.task.update.v1", { id: (await find("Ring Theo about the summer")).id, due: iso(plus(next, 9)) });
    const later = await open({ onPage: at(plus(next, 4, 14)) });
    await later.frame.getByRole("button", { name: "More", exact: true }).click();
    await later.frame.getByRole("menuitem", { name: "Review your week" }).click();
    await later.frame.getByRole("heading", { name: "Last week you picked three things: 2 done, 1 moved." }).waitFor();
    await later.frame.getByText("Say no to one meeting a day.").waitFor();
    await snap(later.page, "review-next-week");
    await later.page.close();
  });

  await act("teamboard.task.update.v1", { id: (await find(LONG)).id, due: iso(plus(NOW, -2)) });
  await act("teamboard.task.update.v1", { id: (await find("Fix the sign-up form")).id, due: iso(plus(NOW, -1)) });
  await act("teamboard.task.update.v1", { id: (await find("Clean up the shared drive")).id, labels: ["blocked"] });
  for (const [name, o] of [["dark", { theme: "dark" }], ["narrow", { w: 420 }], ["narrow-dark", { w: 420, theme: "dark" }]]) await check(`looks right: ${name}`, async () => {
    const { page: p, frame: f } = await open(o);
    await f.locator(".three-item").first().waitFor();
    await fits(f);
    await snap(p, `three-${name}`);
    await f.getByRole("button", { name: "More", exact: true }).click();
    await f.getByRole("menuitem", { name: "Review your week" }).click();
    // It opens where the last page left it, so the walk goes back to the start and then on.
    const turn = async (which) => { const was = await f.locator(".rev-title").textContent(); await f.locator(".rev-foot").getByRole("button", { name: which, exact: true }).click(); await f.waitForFunction((w) => document.querySelector(".rev-title")?.textContent !== w, was); };
    await f.locator(".rev-next").waitFor();
    while (!(await title(f, "What got done").count())) await turn("Back");
    for (const step of ["What got done", "What slipped", "What is in the way", "The week ahead", "Say it"]) {
      while (!(await title(f, step).count())) await turn("Next");
      await p.waitForTimeout(350);
      await fits(f);
      await snap(p, `review-${step.split(" ").at(-1).toLowerCase()}-${name}`);
    }
    await p.close();
  });
  await check("switched off: no button, no menu row, no line", async () => {
    const off = await t.open(APP, { w: 900, h: 700, onPage: during ? undefined : at(NOW) });
    await off.frame.getByRole("button", { name: "More", exact: true }).click();
    await off.frame.getByRole("menuitem", { name: "Pick what to include" }).waitFor();
    assert.equal(await off.frame.getByText("Review your week").count() + await off.frame.locator(".three").count(), 0);
    await off.page.close();
  });
} finally { await t.close(); }
done(t.errors);
