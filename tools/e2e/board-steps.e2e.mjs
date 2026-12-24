// Steps in a Board task against the real built package: a plain list becomes steps, they are ticked, added to, renamed, moved and
// deleted by hand and by keyboard, an agent writes in the same notes meanwhile, and the finished task goes to Done.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.teamboard";
const t = await setup();
if (t.host.install) await t.host.install(APP);
const act = async (action, input = {}) => {
  const r = await (await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) })).json();
  assert.equal(r.status, "ok", JSON.stringify(r));
  return r.output;
};
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const make = async (o) => (await act("teamboard.task.create.v1", o)).task ?? null;
const find = async (title) => (await act("teamboard.tasks.list.v1")).tasks.find((x) => x.title === title);
const notesOf = async (title) => (await find(title))?.notes;
const LONG = "Send the coach company the final headcount, with the names of the two people who join on the second day and need a seat near the front";

try {
  await make({ title: "Plan the team offsite", column: "Doing", due: day(4), notes: `Two days by the lake, twelve people.\n\n- Pick the dates\n- Ask the caterer about the nut allergy\n- ${LONG}\n- Share the packing list\n\nBudget is agreed.` });
  await make({ title: "Write the launch announcement", column: "To do", due: day(0), notes: "- [x] Draft\n- [x] Ask Priya to read it\n- [x] Add the pictures" });
  await make({ title: "Fix the sign-up form", column: "Doing", notes: "Two people reported it" });
  await make({ title: "Clean up the shared drive", column: "To do", notes: "- [ ] Old folders\n  - [x] 2023\n  - [ ] 2024\n- [ ] Shared photos" });

  const { page, frame } = await t.open(APP, { w: 1180, h: 760 });
  const card = (name) => frame.locator(".task", { hasText: name });
  const steps = frame.locator(".steps"), rows = steps.locator(".step");
  const box = (name) => steps.getByRole("checkbox", { name, exact: true });
  const words = async () => (await rows.locator(".step-text").allTextContents()).map((x) => x.slice(0, 12));
  const saved = async (want) => { for (let i = 0; ; i++) { const n = await notesOf("Plan the team offsite"); if (want(n)) return n; if (i > 40) assert.fail(`not saved: ${JSON.stringify(n)}`); await page.waitForTimeout(100); } };

  await check("cards say how many steps are done, only where there are steps", async () => {
    await card("Write the launch").waitFor();
    assert.match(await card("Write the launch").textContent(), /3 of 3/);
    assert.match(await card("Clean up").textContent(), /1 of 4/);
    assert.equal(await frame.locator(".steps-badge").count(), 2);
    await snap(page, "board-light");
  });
  await check("a plain list becomes steps, and a tick is saved at once", async () => {
    await card("Plan the team offsite").click();
    await frame.getByRole("button", { name: "Turn the list into steps" }).waitFor();
    await snap(page, "sheet-plain-list");
    await frame.getByRole("button", { name: "Turn the list into steps" }).click();
    await rows.nth(3).waitFor();
    await box("Pick the dates").press("Space");
    const n = await saved((x) => /\[x\] Pick/.test(x));
    assert.equal(n, `Two days by the lake, twelve people.\n\n- [x] Pick the dates\n- [ ] Ask the caterer about the nut allergy\n- [ ] ${LONG}\n- [ ] Share the packing list\n\nBudget is agreed.`);
    assert.match(await card("Plan the team offsite").textContent(), /1 of 4/);
  });
  await check("steps are added one after another, and pasted many at once", async () => {
    await steps.getByRole("button", { name: "Add a step" }).click();
    await page.keyboard.type("Book the boat"); await page.keyboard.press("Enter");
    await page.keyboard.type("Ask for photos 🎉"); await page.keyboard.press("Enter");
    await snap(page, "sheet-adding");
    await page.keyboard.press("Escape");
    assert.equal(await frame.locator(".mini-sheet").count(), 1);
    assert.equal(await frame.evaluate(() => document.activeElement?.textContent), "Add a step");
    await saved((x) => x.includes("- [ ] Share the packing list\n- [ ] Book the boat\n- [ ] Ask for photos 🎉\n\nBudget"));
  });
  await check("an agent's line in the same notes is kept", async () => {
    const mine = await find("Plan the team offsite");
    await act("teamboard.task.update.v1", { id: mine.id, notes: `${mine.notes}\nThe lake house is confirmed.` });
    await box("Book the boat").press("Space");
    await saved((x) => /\[x\] Book the boat/.test(x) && x.endsWith("The lake house is confirmed."));
  });
  await check("renamed, moved and deleted by keyboard, with the focus kept, and put back", async () => {
    await box("Ask for photos 🎉").focus();
    await page.keyboard.press("Alt+ArrowUp");
    await saved((x) => x.indexOf("Ask for photos") < x.indexOf("Book the boat"));
    assert.equal(await frame.evaluate(() => document.activeElement?.closest(".step")?.querySelector(".step-text")?.textContent), "Ask for photos 🎉");
    await page.keyboard.press("Enter");
    await page.keyboard.press("ControlOrMeta+a"); await page.keyboard.type("Collect photos"); await page.keyboard.press("Enter");
    await saved((x) => x.includes("- [ ] Collect photos"));
    await page.keyboard.press("ArrowUp"); await page.keyboard.press("ArrowDown"); await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Delete");
    await saved((x) => !x.includes("Collect photos"));
    await snap(page, "sheet-deleted");
    await steps.getByRole("button", { name: "Undo" }).click();
    await saved((x) => x.includes("- [ ] Collect photos\n- [x] Book the boat"));
  });
  await check("dragged to another place", async () => {
    await rows.nth(5).dragTo(rows.nth(0), { targetPosition: { x: 40, y: 3 } });
    await saved((x) => x.includes("people.\n\n- [x] Book the boat\n- [x] Pick the dates"));
    assert.deepEqual(await words(), ["Book the boa", "Pick the dat", "Ask the cate", "Send the coa", "Share the pa", "Collect phot"]);
    await rows.nth(3).hover();
    await snap(page, "sheet-steps");
    await rows.nth(3).getByRole("button", { name: /^More for/ }).click();
    await snap(page, "sheet-menu");
    await page.keyboard.press("Escape");
  });
  await check("the last tick offers Done, and the move can be undone", async () => {
    for (const name of ["Ask the caterer about the nut allergy", LONG, "Share the packing list", "Collect photos"]) await box(name).press("Space");
    await steps.getByRole("button", { name: "Move to Done" }).waitFor();
    await snap(page, "sheet-all-done");
    await steps.getByRole("button", { name: "Move to Done" }).click();
    await frame.locator(".tb-undo-btn").waitFor();
    await frame.locator(".mini-sheet").waitFor({ state: "detached" });
    await snap(page, "board-moved");
  });
  await check("the table says it too, and nested steps stand under their own", async () => {
    await frame.getByRole("button", { name: /^Clean up/ }).first().click();
    await rows.nth(3).waitFor();
    // nothing but steps: the same lines are not shown twice, and the text is one press away
    assert.equal(await frame.locator("#ts-notes").isVisible(), false);
    await snap(page, "sheet-nested");
    await frame.getByRole("button", { name: "Edit as text" }).click();
    assert.equal(await frame.locator("#ts-notes").inputValue(), "- [ ] Old folders\n  - [x] 2023\n  - [ ] 2024\n- [ ] Shared photos");
    await snap(page, "sheet-as-text");
    await page.keyboard.press("Escape");
    await page.keyboard.press("v");
    await frame.locator(".tv .steps-badge").first().waitFor();
    await snap(page, "table-light");
    // the view is kept, so the next windows open on the board again
    await page.keyboard.press("v"); await page.keyboard.press("v");
    await card("Clean up").waitFor();
    await page.waitForTimeout(500);
  });
  await page.close();

  await check("dark, and narrow, with two hundred steps", async () => {
    await make({ title: "Everything at once, a title that is long enough to need a second line on its card", column: "To do", due: day(-2), notes: `Before.\n\n${Array.from({ length: 200 }, (_, i) => `- [${i % 3 ? " " : "x"}] Step number ${i + 1}`).join("\n")}\n\nAfter.` });
    for (const [name, o] of [["dark", { w: 1180, h: 760, theme: "dark" }], ["narrow", { w: 420, h: 760 }]]) {
      const v = await t.open(APP, o);
      await v.frame.locator(".task", { hasText: "Everything at once" }).waitFor();
      await snap(v.page, `board-${name}`);
      await v.frame.locator(".task", { hasText: name === "dark" ? "Plan the team" : "Everything at once" }).click();
      await v.frame.locator(".step").nth(3).waitFor();
      assert.equal(await v.frame.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
      await v.frame.locator(".steps").scrollIntoViewIfNeeded();
      await snap(v.page, `sheet-${name}`);
      await v.page.close();
    }
  });
} finally { await t.close(); }
done(t.errors);
