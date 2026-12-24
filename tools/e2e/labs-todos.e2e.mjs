// End-to-end check of "To-dos in one place" (Labs, Notes setting `labsTodos`): off shows nothing new; on, every open checkbox is
// on one page by date, a tick is saved in its note, Undo puts it back, and the words open the note at that line.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const invoke = async (action, input = {}) => {
  const r = await (await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) })).json();
  assert.equal(r.status, "ok", JSON.stringify(r));
  return r.output;
};
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const named = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getDate()} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getMonth()]}`; };
const NOTES = [
  "Reading list\nBooks for the winter break.",
  `Team offsite\n\nTwo days by the lake, twelve people.\n\n- [x] Pick the dates\n- [ ] Ask the caterer about the nut allergy\n- [ ] Share the packing list\n- [ ] Book the coach for ${named(20)}`,
  `Website refresh #design\n\n- [ ] Send Ana the new photos ${day(-4)}\n- [ ] Check the menu on a small phone, in both languages, with the text size turned up\n- [x] Agree the colours\n- [ ] Rewrite the [pricing page](https://example.com/pricing)`,
  `Supplier call\n\nThey can hold the price for ten days.\n\n- [ ] Reply about the **new terms** by ${named(0)}\n- [ ] Ask for the delivery dates\n- [ ] Sign off the order ${named(9)}`,
];

try {
  for (const app of ["dev.mini.notes"]) await t.host.install(app);
  const ids = {};
  for (const text of NOTES) ids[text.split("\n")[0].replace(/ #.*/, "")] = (await invoke("notes.create.v1", { text })).id;
  const textOf = async (name) => (await invoke("notes.get.v1", { id: ids[name] })).note.text;

  await check("switch off: the notes list has nothing new", async () => {
    const { page, frame } = await t.open("dev.mini.notes", { w: 1100, h: 700 });
    await frame.waitForSelector(".item");
    assert.equal(await frame.locator(".todo-way, .todo-page").count(), 0);
    assert.equal(await frame.getByRole("button", { name: /To-dos/ }).count(), 0);
    await snap(page, "todos-off");
    await page.close();
  });

  const { page, frame } = await t.open("dev.mini.notes", { w: 1100, h: 700, settings: { labsTodos: true } });
  await check("on: one row with the count opens the page, by date", async () => {
    const row = frame.locator(".todo-way button");
    await row.waitFor();
    assert.match(await row.textContent(), /To-dos, open: 9$/);
    await row.click();
    await frame.waitForSelector(".todo-page");
    const heads = await frame.locator(".todo-when").allTextContents();
    assert.deepEqual([heads[0], heads[1], heads.at(-1)], ["Overdue", "Today", "No date"]);
    await snap(page, "todos-wide-light");
  });

  await check("a tick is saved in its note, stays with Undo, then goes", async () => {
    await frame.locator('.todo-row:has-text("Share the packing list") .mini-check').click();
    await frame.locator('.todo-row.done:has-text("Share the packing list") .todo-undo').waitFor();
    assert.match(await textOf("Team offsite"), /- \[x\] Share the packing list/);
    await snap(page, "todos-ticked-light");
    await page.mouse.move(5, 5);
    await frame.locator('.todo-row:has-text("Share the packing list")').waitFor({ state: "detached", timeout: 9000 });
    assert.equal(await frame.locator(".todo-row").count(), 8);
  });

  await check("Undo puts the box back as it was", async () => {
    const before = await textOf("Supplier call");
    await frame.locator('.todo-row:has-text("Ask for the delivery dates") .mini-check').click();
    await frame.locator(".todo-undo").click();
    await frame.locator('.todo-row:not(.done):has-text("Ask for the delivery dates")').waitFor();
    assert.equal(await textOf("Supplier call"), before);
  });

  await check("a line that changed since is left alone, and the page says so", async () => {
    const was = await textOf("Website refresh");
    await invoke("notes.update.v1", { id: ids["Website refresh"], text: was.replace("Check the menu on a small phone", "Check the menu on a tablet") });
    await frame.locator('.todo-row:has-text("Check the menu") .mini-check').click();
    await frame.waitForSelector("text=is different now");
    await frame.waitForSelector('.todo-row:has-text("Check the menu on a tablet")');
    assert.doesNotMatch(await textOf("Website refresh"), /\[x\] Check the menu/);
    await snap(page, "todos-changed-light");
  });

  await check("the filter narrows, and says when nothing matches", async () => {
    await frame.fill('input[aria-label="Filter to-dos"]', "offsite");
    await frame.waitForFunction(() => document.querySelectorAll(".todo-row").length === 2);
    await frame.fill('input[aria-label="Filter to-dos"]', "zebra");
    await frame.waitForSelector("text=No matches");
    await frame.click("text=Show all to-dos");
    await frame.waitForFunction(() => document.querySelectorAll(".todo-row").length === 8);
  });

  await check("keyboard: arrows walk, Space ticks and unticks, Enter opens the note at the line", async () => {
    await frame.locator(".todo-row input").first().focus();
    await page.keyboard.press("ArrowDown");
    const key = await frame.evaluate(() => document.activeElement.closest(".todo-row").dataset.todo);
    await page.keyboard.press("Space");
    await frame.waitForSelector(".todo-row.done .todo-undo");
    await page.keyboard.press("Space");
    await frame.waitForFunction(() => !document.querySelector(".todo-row.done"));
    assert.equal(await frame.evaluate(() => document.activeElement.closest(".todo-row")?.dataset.todo), key);
    await frame.locator('.todo-open:has-text("Sign off the order")').focus();
    await page.keyboard.press("Enter");
    await frame.waitForSelector("textarea.body");
    await frame.waitForFunction(() => { const ta = document.querySelector("textarea.body"); return document.activeElement === ta && ta.value.slice(0, ta.selectionEnd).includes("Sign off the order"); });
    await snap(page, "todos-opened-light");
  });

  await check("words being typed in a note are saved before the page takes its place", async () => {
    await frame.click('.item:has-text("Reading list")');
    await frame.waitForFunction(() => document.querySelector("textarea.body")?.value.startsWith("Reading list"));
    await frame.fill("textarea.body", "Reading list\nBooks for the winter break.\n- [ ] Return the library books");
    await frame.locator(".todo-way button").click();
    await frame.waitForSelector('.todo-row:has-text("Return the library books")');
    assert.match(await textOf("Reading list"), /Return the library books/);
  });
  await page.close();

  const dark = await t.open("dev.mini.notes", { w: 1100, h: 700, theme: "dark", settings: { labsTodos: true } });
  await dark.frame.locator(".todo-way button").click();
  await dark.frame.waitForSelector(".todo-row");
  await dark.frame.locator('.todo-row:has-text("Ask for the delivery dates") .mini-check').click();
  await dark.frame.waitForSelector(".todo-undo");
  await snap(dark.page, "todos-wide-dark");
  await dark.page.close();

  await check("narrow: the page takes the pane, and Back returns to the list and, from a note, to the same to-do", async () => {
    const n = await t.open("dev.mini.notes", { w: 420, h: 700, settings: { labsTodos: true } });
    await n.frame.waitForSelector(".todo-way");
    await snap(n.page, "todos-list-narrow-light");
    await n.frame.locator(".todo-way button").click();
    await n.frame.waitForSelector(".todo-page");
    assert.equal(await n.frame.locator(".list").count(), 0);
    await snap(n.page, "todos-narrow-light");
    await n.frame.click('.todo-open:has-text("Rewrite the pricing page")');
    await n.frame.waitForSelector("textarea.body");
    await n.frame.click('button[aria-label="Back to notes"]');
    await n.frame.waitForSelector(".todo-page");
    assert.match(await n.frame.evaluate(() => document.activeElement.textContent), /Rewrite the pricing page/);
    await n.frame.click('button[aria-label="Back to notes"]');
    await n.frame.waitForSelector(".list");
    await n.page.close();
    const d = await t.open("dev.mini.notes", { w: 420, h: 700, theme: "dark", settings: { labsTodos: true } });
    await d.frame.locator(".todo-way button").click();
    await d.frame.waitForSelector(".todo-page");
    await snap(d.page, "todos-narrow-dark");
    await d.page.close();
  });
} finally { await t.close(); }
done(t.errors);
