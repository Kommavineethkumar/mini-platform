// "Your own views of the board" (Labs, Board setting `labsSavedViews`) against the real built package and host: a person filters
// the board, saves that as a view, has it back in one press the next time, and looks after it by keyboard with Undo.
//   node tools/e2e/labs-savedviews.e2e.mjs --binary target/debug/mini   (or without --binary, on the dev host)
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.teamboard", on = { labsSavedViews: true };
const t = await setup();
const act = async (action, input = {}) => {
  const r = await (await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) })).json();
  assert.equal(r.status, "ok", JSON.stringify(r));
  return r.output;
};
const pad = (n) => String(n).padStart(2, "0"), iso = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const open = async (o = {}) => {
  const v = await t.open(APP, { w: 1180, h: 760, settings: on, ...o, onPage: (p) => p.route("**/cap/storage.kv/getGuarded", (r) => (t.host.install ? r.continue() : r.continue({ url: r.request().url().replace("getGuarded", "get") }))) });
  await v.frame.locator("[data-task]").first().waitFor();
  await v.frame.locator(".tb-personal").first().click();
  return v;
};
const chips = (f) => f.locator(".sv .mini-chip").evaluateAll((all) => all.map((c) => `${c.getAttribute("aria-pressed") === "true" ? ">" : ""}${c.querySelector(".mini-chip-t")?.textContent} ${c.querySelector(".mini-chip-n")?.getAttribute("data-value") ?? ""}`.trim()));
const cards = (f) => f.locator("[data-task]").count();
const fits = (f) => f.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const chip = (f, name) => f.locator(".sv .mini-chip", { hasText: name });
const quick = (f, name) => f.locator("#tb-filters .mini-chip", { hasText: name });
const filters = (f) => f.locator('.tb-bar > .btn[aria-expanded]', { hasText: "Filters" });

try {
  if (t.host.install) await t.host.install(APP);
  else { const v = await t.open(APP); await v.page.waitForTimeout(500); await v.page.close(); }
  await act("teamboard.task.create.v1", { title: "First" });
  for (const x of (await act("teamboard.tasks.list.v1")).tasks) await act("teamboard.task.delete.v1", { id: x.id });
  for (const [title, column, due, labels, priority] of [["Send the Q3 numbers to Priya", "To do", -3, ["finance"], "High"], ["Fix the sign-up form", "Doing", -1, ["website"], "Urgent"], ["Write the launch announcement", "To do", 0, ["launch"], "High"], ["Review Theo's budget draft", "To do", 1, ["finance"], "Low"],
    ["Prepare slides for Monday", "Doing", 2, ["launch"], "Medium"], ["Book the venue for the offsite", "To do", 9, [], "Medium"], ["Update the hiring page", "To do", null, ["website"], "Low"], ["Renew the domain", "Done", -2, ["website"], "Low"]])
    await act("teamboard.task.create.v1", { title, column, labels, fields: { Priority: priority }, ...(due === null ? {} : { due: iso(due) }) });

  await check("switch off: nothing offers to save a view", async () => {
    const v = await open({ settings: {} });
    await filters(v.frame).click(); await quick(v.frame, "Overdue").click();
    assert.deepEqual([await v.frame.getByText("Save this view").count(), await v.frame.locator(".sv").count()], [0, 0]);
    await v.page.close();
  });

  const { page, frame } = await open();
  await check("a filter gets a name that is suggested, and folds into a chip that has the keyboard", async () => {
    await filters(frame).click(); await quick(frame, "Overdue").click();
    await frame.getByRole("button", { name: "Save this view" }).click();
    assert.equal(await frame.locator(".sv-name input").inputValue(), "Overdue");
    await snap(page, "views-name");
    await page.keyboard.press("Enter");
    await chip(frame, "Overdue").waitFor();
    assert.equal(await cards(frame), 2);
    assert.equal(await frame.evaluate(() => document.activeElement?.closest("[data-view]") !== null), true);
    assert.equal(await frame.locator("#tb-filters").isVisible(), false);
    await snap(page, "views-one");
  });
  await check("pressed again it shows everything; three more views, one of them the table by date", async () => {
    await page.keyboard.press("Enter");
    await frame.waitForFunction(() => document.querySelectorAll("[data-task]").length > 5);
    for (const [field, value] of [["Priority", "High"]]) {
      await filters(frame).click();
      await frame.locator('[aria-label="Filter by field"]').selectOption({ label: field });
      await frame.locator(`[aria-label="${field} is"]`).selectOption({ label: value });
      await quick(frame, "Due soon").click();
      await frame.getByRole("button", { name: "Save this view" }).click();
      assert.equal(await frame.locator(".sv-name input").inputValue(), "Due soon, High");
      await page.keyboard.press("Enter");
      await chip(frame, "Due soon, High").click();
    }
    await frame.locator('[data-mini-region="toolbar"] button', { hasText: "Table" }).click();
    await frame.locator(".tv-sort", { hasText: "Due" }).click();
    await frame.locator('input[type="search"]').fill("launch");
    await filters(frame).click();
    await frame.getByRole("button", { name: "Save this view" }).click();
    await page.keyboard.type("Launch, by date"); await page.keyboard.press("Enter");
    await chip(frame, "Launch, by date").waitFor();
    await snap(page, "views-table");
    await chip(frame, "Overdue").click();
    await frame.locator(".tb-cols").waitFor();
    assert.equal(await cards(frame), 2);
    assert.equal(await frame.locator('input[type="search"]').inputValue(), "");
  });
  await check("a view changed on the way says so, is updated from its menu, and Z takes that back, all by keyboard", async () => {
    await page.keyboard.press("f");
    await quick(frame, "Due soon").focus(); await page.keyboard.press("Enter");
    await frame.locator(".sv-changed").waitFor();
    await snap(page, "views-changed");
    await frame.locator('[aria-label="Options for Overdue"]').focus(); await page.keyboard.press("Enter");
    await frame.locator('[role="menu"]').waitFor();
    await snap(page, "views-menu");
    await frame.getByRole("menuitem", { name: "Update to what is on screen" }).focus(); await page.keyboard.press("Enter");
    await frame.locator(".tb-undo").waitFor();
    assert.equal(await frame.locator(".sv-changed").count(), 0);
    await page.keyboard.press("z");
    await frame.locator(".sv-changed").waitFor();
  });
  await check("deleted from the right-click menu of a view that is not on, and back with Undo", async () => {
    await chip(frame, "Due soon, High").click({ button: "right" });
    await frame.getByRole("menuitem", { name: "Delete" }).click();
    await frame.waitForFunction(() => document.querySelectorAll(".sv .mini-chip").length === 2);
    await frame.locator(".tb-undo-btn").click();
    await frame.waitForFunction(() => document.querySelectorAll(".sv .mini-chip").length === 3);
  });
  await page.close();

  await check("the next time they are there, in light and dark, wide and narrow, five in sight at most", async () => {
    const v = await open();
    for (const [i, word] of ["finance", "website", "Write", "Book"].entries()) {
      await v.frame.locator('input[type="search"]').fill(word);
      await filters(v.frame).click();
      await v.frame.getByRole("button", { name: "Save this view" }).click();
      if (i === 1) await v.page.keyboard.type("Everything about the website and its form");
      await v.page.keyboard.press("Enter");
      await v.frame.waitForFunction(() => !document.querySelector(".sv-name"));
      await v.frame.locator('.sv .mini-chip[aria-pressed="true"]').click();
    }
    assert.equal((await chips(v.frame)).length, 5);
    await v.frame.locator('.sv [aria-haspopup="menu"]').last().click();
    await v.frame.locator('[role="menu"]').waitFor();
    await snap(v.page, "views-more");
    await v.page.close();
    for (const [name, o] of [["narrow", { w: 420, h: 760 }], ["dark", { theme: "dark" }]]) {
      const n = await open(o);
      await chip(n.frame, "Overdue").click();
      assert.ok(await fits(n.frame));
      assert.ok((await chips(n.frame)).length <= (name === "narrow" ? 2 : 5));
      await snap(n.page, `views-${name}`);
      await n.page.close();
    }
  });
} finally { await t.close(); }
done(t.errors);
