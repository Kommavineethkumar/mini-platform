// A check-in from the Board and back, against the real built packages and host: a draft that says only what is new, what became
// of the last plan (Labs `labsSaidAndDone`), and Up next put on the board after posting (Labs `labsNextToTasks`).
// Run: node tools/e2e/checkin-plan.e2e.mjs --binary <mini>
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.checkin", BOARD = "dev.mini.teamboard", NOTES = "dev.mini.notes", labs = { labsSaidAndDone: true, labsNextToTasks: true };
const t = await setup();
const api = async (path, body, token = t.host.shellToken) => (await fetch(`${t.host.url}/api/v1${path}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body ?? {}) })).json();
const act = async (action, input = {}) => { const r = await api("/actions/invoke", { action, input }); assert.equal(r.status, "ok", JSON.stringify(r)); return r.output; };
const iso = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const tasks = async () => (await act("teamboard.tasks.list.v1")).tasks;
const area = (frame, label) => frame.getByLabel(label, { exact: true });
const TITLE = "Write the launch announcement";

try {
  for (const app of [BOARD, NOTES, APP]) await t.host.install?.(app);
  for (const sample of await tasks()) await act("teamboard.task.delete.v1", { id: sample.id }); // a new board starts with a few
  const e = await t.open(APP, { w: 1180, h: 900, settings: labs });
  await check("nothing yet: a draft from an empty board says so, and no card shows", async () => {
    await e.frame.getByRole("button", { name: "Draft from my tasks" }).click();
    await e.frame.getByText("You have no tasks on the Board to add.").waitFor();
    assert.equal(await e.frame.locator(".said-card, .next-offer").count(), 0);
    await snap(e.page, "empty");
    await e.page.close();
  });

  for (const [title, column, due, labels] of [["Send the Q3 numbers to Priya", "To do", iso(-3)], ["Fix the sign-up form", "Doing", iso(-1)], [TITLE, "To do", iso(0)], ["Prepare slides for Monday", "Doing", iso(2)], ["Book the venue for the offsite", "To do", iso(4), ["blocked"]], ["Clean up the shared drive", "To do"], ["Archive last year's invoices", "To do"], ["Learn the new phone system", "To do", iso(40)], ["Renew the domain", "Done"], ["Reply to the caterer", "Done"], ["Publish the hiring page", "Done"]])
    await act("teamboard.task.create.v1", { title, column, ...(due ? { due } : {}), ...(labels ? { labels } : {}) });
  // The last check-in, two days ago: the domain is reported already, the rest was planned.
  const { token } = await api(`/apps/${APP}/token`);
  await api("/cap/storage.kv/set", { key: `checkin:${["local", t.host.workspaceId, ""].map(encodeURIComponent).join(":")}:updates`, value: [{ id: "before", health: "on_track", createdAt: Date.now() - 2 * 86_400_000, author: { name: "You" },
    body: "## Completed\n- Renew the domain\n\n## Up next\n- Reply to the caterer\n- Publish the hiring page\n- Fix the sign-up form\n- The launch announcement\n- Ask Theo about the budget for the summer campaign and whether the numbers from last year still hold\n\n## Blockers\nNone" }] }, token);

  await act("notes.create.v1", { text: `Launch plan\n- [ ] Send the slides ${iso(0)}\n- [ ] Someday, no date` });
  const { page, frame } = await t.open(APP, { w: 1180, h: 900, settings: labs });
  await check("one folded line says what became of the last plan", async () => {
    await frame.getByText(/^Last time you planned 5 things: 2 done, 1 under way, 1 not started, 1 not on the board\.$/).waitFor();
    await snap(page, "said-folded");
    await frame.getByRole("button", { name: /^Last time you planned/ }).focus();
    await page.keyboard.press("Enter");
    await frame.getByText("Not started", { exact: true }).waitFor();
    await snap(page, "said-open");
  });
  await check("by keyboard: what is not done goes into Up next, and comes out again", async () => {
    await frame.getByRole("button", { name: "Carry 3 into Up next" }).focus();
    await page.keyboard.press("Enter");
    assert.match(await area(frame, "Up next").inputValue(), /^- Fix the sign-up form\n- The launch announcement\n- Ask Theo/);
    await page.keyboard.press("Enter"); // the same button now takes them out
    assert.equal(await area(frame, "Up next").inputValue(), "");
  });
  await check("the draft says only what is new, beside typed text", async () => {
    await area(frame, "Completed").fill("Lunch with the new team");
    await frame.getByRole("button", { name: "Draft from my tasks" }).click();
    await frame.getByText(/^Added 7 lines from your tasks since your check-in on .+\.$/).first().waitFor();
    assert.equal(await area(frame, "Completed").inputValue(), "Lunch with the new team\n- Reply to the caterer\n- Publish the hiring page");
    const next = (await area(frame, "Up next").inputValue()).split("\n");
    assert.equal(next.length, 4, next.join("|"));
    assert.match(next.join("\n"), /- Send the Q3 numbers to Priya \(was due /);
    assert.equal(await area(frame, "Blockers").inputValue(), "- Book the venue for the offsite");
    await snap(page, "draft");
    await frame.getByRole("button", { name: "Add them" }).click();
    assert.equal((await area(frame, "Up next").inputValue()).split("\n").length, 7);
    await frame.getByRole("button", { name: "Undo" }).click(); // the last press only
    await frame.getByText("3 more open tasks.").waitFor();
    assert.equal(await area(frame, "Up next").inputValue(), next.join("\n"));
  });
  await check("Pick what to include starts from the same tasks and the same day, and offers due to-dos, unpicked", async () => {
    await frame.getByRole("button", { name: "More", exact: true }).click();
    await frame.getByRole("menuitem", { name: "Pick what to include" }).click();
    await frame.getByText(/^Since your check-in on .+\. Nothing is shared unless you pick it\.$/).waitFor();
    assert.equal(await frame.getByRole("checkbox", { name: /Send the slides/ }).isChecked(), false);
    assert.equal(await frame.getByText("Someday, no date").count(), 0);
    await frame.getByRole("button", { name: "Show 3 more open tasks" }).waitFor();
    await snap(page, "pick");
    await frame.getByRole("checkbox", { name: /Send the slides/ }).scrollIntoViewIfNeeded();
    await snap(page, "pick-notes");
    await frame.getByRole("button", { name: "Close" }).click();
    await frame.getByRole("button", { name: "Carry 1 into Up next" }).waitFor(); // the draft says the launch by its task's name
  });
  await check("by keyboard: after posting, two new lines go on the board, one with a date, once each", async () => {
    await area(frame, "Up next").fill(`${await area(frame, "Up next").inputValue()}\n- Call the venue about parking\n- Order the cake\n- Think about spring`);
    await page.keyboard.press("Control+Enter");
    await frame.getByText("Check-in posted. 3 lines in your Up next are not on the board.").waitFor();
    await snap(page, "offer");
    await frame.getByRole("button", { name: "Make them tasks" }).focus();
    await page.keyboard.press("Enter");
    const boxes = frame.locator(".next-row input[type=checkbox]");
    await boxes.nth(2).focus();
    await page.keyboard.press("Space");
    await frame.getByLabel("Due date for Call the venue about parking (optional)").fill(iso(5));
    await snap(page, "choose");
    await frame.getByRole("button", { name: "Make 2 tasks" }).focus();
    await page.keyboard.press("Enter");
    await frame.locator(".next-added button", { hasText: "Order the cake" }).waitFor();
    await snap(page, "added");
    const now = await tasks(), of = (title) => now.filter((x) => x.title === title);
    assert.deepEqual([of("Call the venue about parking").length, of("Order the cake").length, of("Think about spring").length], [1, 1, 0]);
    assert.equal(of("Call the venue about parking")[0].due, iso(5));
    assert.ok(of("Order the cake")[0].assignee, "it is mine");
    assert.equal(await frame.evaluate(() => document.activeElement?.textContent), "Call the venue about parkingOpen task");
  });
  await check("one undo takes the whole press back, and it can be made again", async () => {
    const mine = async () => (await tasks()).filter((x) => ["Call the venue about parking", "Order the cake"].includes(x.title)).length;
    await frame.locator(".next-card").getByRole("button", { name: "Undo" }).focus();
    await page.keyboard.press("Enter");
    await frame.getByText("2 tasks are off the board again.").waitFor();
    assert.equal(await mine(), 0);
    await frame.getByRole("button", { name: "Make 2 tasks" }).click();
    await frame.getByText("2 tasks are on the board.").waitFor();
    assert.equal(await mine(), 2);
  });
  await check("the blocker of the same check-in is made the same way, and finds the task it names", async () => {
    await frame.locator(".blocker-line").getByRole("button", { name: "Open task" }).waitFor(); // drafted from the Board, so it is there
    await snap(page, "posted-with-blocker");
  });
  await page.close();

  await check("an answer that is lost does not make a second task", async () => {
    let lose = true;
    const { page: p, frame: f } = await t.open(APP, { w: 1180, h: 900, settings: labs, onPage: (q) => q.route("**/api/v1/**", async (route) => {
      const creates = (route.request().postData() ?? "").includes("teamboard.task.create.v1");
      if (!lose || !creates) return route.continue();
      await route.fetch();
      await route.abort();
    }) });
    await area(f, "Up next").fill("Water the plants");
    await f.getByRole("button", { name: "Post check-in" }).click();
    await f.getByRole("button", { name: "Make it a task" }).click();
    await f.getByRole("button", { name: "Make 1 task" }).click();
    await f.locator(".next-added button", { hasText: "Water the plants" }).waitFor();
    lose = false;
    assert.equal((await tasks()).filter((x) => x.title === "Water the plants").length, 1);
    await p.close();
  });

  for (const [name, o] of [["dark", { w: 1180, theme: "dark" }], ["narrow", { w: 420 }], ["narrow-dark", { w: 420, theme: "dark" }]]) await check(`looks right: ${name}`, async () => {
    const { page: p, frame: f } = await t.open(APP, { h: 1000, settings: labs, ...o });
    await f.getByRole("button", { name: /^Last time you planned/ }).click();
    await f.getByRole("button", { name: "Draft from my tasks" }).click();
    await f.locator(".kept-draft").waitFor();
    await snap(p, `form-${name}`);
    await area(f, "Blockers").fill("Waiting for the signed contract from the venue");
    await area(f, "Up next").fill(`A line for ${name}\nAsk Theo about the budget for the summer campaign and whether the numbers from last year still hold (${name})`);
    await f.getByRole("button", { name: "Post check-in" }).click();
    await f.getByRole("button", { name: "Make them tasks" }).click();
    await f.locator(".next-row").first().scrollIntoViewIfNeeded();
    assert.equal(await f.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    await snap(p, `choose-${name}`);
    await p.close();
  });
} finally { await t.close(); }
done(t.errors.filter((e) => !/net::ERR_FAILED/.test(e))); // the answer lost on purpose
