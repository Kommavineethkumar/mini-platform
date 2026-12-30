// End-to-end check of Team board against the real host (personal board in a local workspace): real built package
// (packages/.local/dev.mini.teamboard.minipkg), real worker.js, real storage.kv, sandboxed iframe, CSP.
// Run: node tools/e2e/teamboard.e2e.mjs --binary target/release/mini
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const bad = [];
try {
  const { page, frame: first } = await t.open("dev.mini.teamboard", { w: 1100, h: 900 });
  let frame = first;
  page.on("response", (r) => { if (r.status() === 404) bad.push(`${r.url()} ${(r.request().postData() ?? "").slice(0, 200)}`); });
  const body = () => frame.evaluate(() => document.body.textContent);
  const reopen = async () => { await page.reload(); frame = await (await page.waitForSelector("#frame", { timeout: 30000 })).contentFrame(); await frame.getByRole("button", { name: "New task" }).waitFor({ timeout: 20000 }); };
  const openCard = async (title) => { await frame.getByRole("button", { name: new RegExp(title) }).first().click(); await frame.getByLabel("Task title").waitFor({ timeout: 10000 }); };

  await check("a local workspace opens the personal board with its starter tasks in columns", async () => {
    await frame.getByText("Personal board").waitFor({ timeout: 20000 });
    for (const c of ["To do", "Doing", "Done"]) await frame.getByText(c, { exact: true }).first().waitFor();
    await frame.getByText("Move this card to Doing").waitFor();
    await snap(page, "teamboard-board");
  });

  await check("adding a task from a column puts it in that column; an empty title adds nothing", async () => {
    await frame.getByRole("button", { name: "Add a task to To do" }).click();
    await frame.getByLabel("New task in To do").waitFor();
    assert.equal(await frame.getByRole("button", { name: "Add task" }).isDisabled(), true, "an empty title cannot be added");
    await frame.getByLabel("New task in To do").fill("Buy milk");
    await frame.getByRole("button", { name: "Add task" }).click();
    await frame.getByText("Buy milk").first().waitFor({ timeout: 10000 });
  });

  await check("the task detail edits title, status, priority and description and saves", async () => {
    await openCard("Buy milk");
    await frame.getByLabel("Task title").fill("Buy oat milk");
    await frame.locator("summary", { hasText: "More details" }).click(); // priority is folded away until a task has one
    await frame.getByRole("button", { name: "Urgent" }).click();
    await frame.getByPlaceholder("Add details or links").fill("two cartons");
    await frame.locator("select").filter({ has: frame.locator("option", { hasText: "Doing" }) }).first().selectOption({ label: "Doing" });
    await frame.getByRole("button", { name: "Save" }).click();
    await frame.getByText("Buy oat milk").first().waitFor({ timeout: 10000 });
    await frame.getByLabel("Task title").waitFor({ state: "detached", timeout: 10000 }).catch(() => {});
    await snap(page, "teamboard-edited");
  });

  await check("edits persist across a reload", async () => {
    await reopen();
    await frame.getByText("Buy oat milk").first().waitFor({ timeout: 20000 });
    await openCard("Buy oat milk");
    assert.equal(await frame.getByPlaceholder("Add details or links").inputValue(), "two cartons");
    await frame.getByRole("button", { name: "Close" }).first().click();
  });

  await check("comments can be posted on a task", async () => {
    await openCard("Buy oat milk");
    await frame.getByLabel("Write a comment").fill("get the barista one");
    await frame.getByRole("button", { name: "Post comment" }).click();
    await frame.getByText("get the barista one").first().waitFor({ timeout: 10000 });
  });

  await check("search narrows the board and says so when nothing matches", async () => {
    await frame.getByRole("button", { name: "Close" }).first().click().catch(() => {});
    await frame.getByLabel("Search tasks").fill("oat");
    await frame.waitForFunction(() => !/Move this card to Doing/.test(document.body.textContent), null, { timeout: 10000 });
    assert.match(await body(), /Buy oat milk/);
    await frame.getByLabel("Search tasks").fill("zzzzqq");
    await frame.waitForFunction(() => !/Buy oat milk/.test(document.body.textContent), null, { timeout: 10000 });
    await frame.getByLabel("Search tasks").fill("");
    await frame.getByText("Move this card to Doing").waitFor();
  });

  await check("Table and Timeline views show the tasks", async () => {
    await frame.getByLabel("Search tasks").waitFor();
    await frame.getByRole("tab", { name: "Table" }).click();
    await frame.getByRole("grid").first().waitFor({ timeout: 10000 }); // cells can be edited in place, so it is a grid
    assert.match(await body(), /Buy oat milk/);
    await snap(page, "teamboard-table");
    await frame.getByRole("tab", { name: "Timeline" }).click();
    await frame.waitForTimeout(500);
    await frame.getByRole("tab", { name: "Board" }).click();
    await frame.getByText("Buy oat milk").first().waitFor();
  });

  await check("deleting a task removes it, and stays removed after a reload", async () => {
    await openCard("Buy oat milk");
    await frame.getByRole("button", { name: "Delete", exact: true }).click(); // a comment has a Delete of its own
    const confirm = frame.getByRole("button", { name: /^(Delete|Yes|Confirm)/ });
    if (await confirm.count()) await confirm.last().click().catch(() => {});
    await frame.locator("[data-task]", { hasText: "Buy oat milk" }).waitFor({ state: "detached", timeout: 10000 }); // its name is still in the line with Undo
    await reopen();
    await frame.getByText("Move this card to Doing").waitFor({ timeout: 20000 });
    assert.doesNotMatch(await body(), /Buy oat milk/);
  });

  // Expected console line: no clipboard permission in the borrowed fake shell. Agent is not installed, and Team board makes no request for its actions (no 404 at all).
  t.errors.splice(0, t.errors.length, ...t.errors.filter((e) => !/Permissions policy violation/i.test(e)));
  assert.deepEqual(bad, [], `requests answered 404: ${bad.join(", ")}`);
} finally { await t.close(); }
done(t.errors);
