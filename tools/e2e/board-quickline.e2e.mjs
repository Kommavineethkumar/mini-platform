// Board: a task typed in one line. A person adds with a day, a label and a priority from a column's Add task and from the small
// box over any view (Q), puts a word back into the title, completes a label by keyboard, and finds an unfinished line again.
//   node tools/e2e/board-quickline.e2e.mjs --binary target/debug/mini   (or without --binary, on the dev host)
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.teamboard";
const t = await setup();
const act = async (action, input = {}) => {
  const r = await (await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) })).json();
  assert.equal(r.status, "ok", JSON.stringify(r));
  return r.output;
};
const pad = (n) => String(n).padStart(2, "0"), iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d; };
const friday = iso(day((5 - new Date().getDay() + 7) % 7));
const tasks = async () => (await act("teamboard.tasks.list.v1")).tasks;
const named = async (title) => (await tasks()).find((x) => x.title === title);
const open = async (o = {}) => {
  const v = await t.open(APP, { w: 1180, h: 760, ...o, onPage: (p) => p.route("**/cap/storage.kv/getGuarded", (r) => (t.host.install ? r.continue() : r.continue({ url: r.request().url().replace("getGuarded", "get") }))) });
  await v.frame.locator("[data-task]").first().waitFor();
  await v.frame.locator(".tb-personal").first().click();
  return v;
};
const onView = async (f, name) => { await f.locator('[data-mini-region="toolbar"] button', { hasText: name }).click(); await f.locator(".tb-personal").first().click(); };
const chips = (f) => f.locator(".ln-chip .mini-chip-t").allTextContents();
const read = async (f, n) => { await f.waitForFunction((k) => document.querySelectorAll(".ln-chip").length === k, n); return chips(f); };
const fits = (f) => f.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const LONG = "Order new badges for the front desk and the two meeting rooms upstairs, with the updated logo and the shorter names people asked for";

try {
  if (t.host.install) await t.host.install(APP);
  else { const v = await t.open(APP); await v.page.waitForTimeout(500); await v.page.close(); }
  await act("teamboard.task.create.v1", { title: "First" });
  for (const x of await tasks()) await act("teamboard.task.delete.v1", { id: x.id });
  for (const [title, column, labels] of [["Send the Q3 numbers to Priya", "To do", ["launch"]], ["Book the venue for the offsite", "To do", ["launch", "Offsite plans"]], ["Fix the sign-up form", "Doing", ["website"]], ["Renew the domain", "Done", ["website"]]])
    await act("teamboard.task.create.v1", { title, column, labels });

  const { page, frame } = await open();
  const box = frame.locator('[aria-label="New task in To do"]');
  await check("a column's Add task: a plain title is a plain title, and shows nothing", async () => {
    await page.keyboard.press("c");
    await box.waitFor();
    await page.keyboard.type("Read 1984");
    await page.waitForTimeout(500);
    assert.deepEqual(await chips(frame), []);
    await page.keyboard.press("Enter");
    await frame.locator('[data-task] .t-title', { hasText: "Read 1984" }).waitFor();
    assert.equal(await frame.evaluate(() => document.activeElement?.getAttribute("aria-label")), "New task in To do");
  });
  await check("a day, a priority and a new label are read from the end and shown while typing", async () => {
    await page.keyboard.type("Send the slides !high #press Fri");
    assert.equal((await read(frame, 3)).length, 3);
    await snap(page, "column-chips");
    await page.keyboard.press("Enter");
    await frame.locator("[data-task] .t-title", { hasText: "Send the slides" }).waitFor();
    const made = await named("Send the slides");
    assert.deepEqual([made.due, made.labels, made.fields?.Priority ?? made.fields?.priority], [friday, ["press"], "High"]);
    assert.equal(await box.inputValue(), "");
  });
  await check("a label completes from the board's own, by keyboard", async () => {
    await page.keyboard.type("Call the hotel #of");
    await frame.locator('[role="option"]', { hasText: "Offsite plans" }).waitFor();
    await snap(page, "column-list");
    await page.keyboard.press("Enter");
    await page.keyboard.type("tomorrow");
    assert.equal((await read(frame, 2))[0].trim(), "Offsite plans");
    await page.keyboard.press("Enter");
    await frame.locator("[data-task] .t-title", { hasText: "Call the hotel" }).waitFor();
    const made = await named("Call the hotel");
    assert.deepEqual([made.due, made.labels], [iso(day(1)), ["Offsite plans"]]);
  });
  await check("a chip's x puts its words back into the title, and the rest stays read", async () => {
    await page.keyboard.type("Watch Good Omens !low Friday");
    await read(frame, 2);
    await frame.getByRole("button", { name: "Keep “Friday” in the title" }).click();
    await read(frame, 1);
    await page.waitForTimeout(60);
    assert.equal(await frame.evaluate(() => document.activeElement?.getAttribute("aria-label")), "New task in To do");
    await page.keyboard.press("Enter");
    await frame.locator("[data-task] .t-title", { hasText: "Watch Good Omens Friday" }).waitFor();
    assert.equal((await named("Watch Good Omens Friday")).due ?? null, null);
    await page.keyboard.press("Escape");
    await box.waitFor({ state: "detached" });
  });

  const catchBox = frame.locator('[role="dialog"] input[aria-label="New task"]');
  await check("Q opens the small box over the table and the timeline, adds to a chosen column, and is ready for the next one", async () => {
    await onView(frame, "Timeline");
    await page.keyboard.press("q");
    await catchBox.waitFor();
    await snap(page, "catch-empty");
    await page.keyboard.type("Ask for a quote #website next Monday");
    await read(frame, 2);
    await frame.locator('[role="dialog"] select').selectOption({ label: "Doing" });
    await snap(page, "catch-full");
    await page.keyboard.press("Enter");
    await frame.locator(".qc-done").waitFor();
    assert.equal(await catchBox.inputValue(), "");
    assert.equal((await named("Ask for a quote")).column, "Doing");
    await snap(page, "catch-added");
  });
  await check("Escape closes the list, then the box; an unfinished line is there next time, also in a new window", async () => {
    await page.keyboard.type("Thank Theo #la");
    await frame.locator('[role="option"]').first().waitFor();
    await page.keyboard.press("Escape");
    await frame.locator('[role="listbox"]').waitFor({ state: "detached" });
    assert.equal(await catchBox.count(), 1);
    await page.keyboard.press("Escape");
    await catchBox.waitFor({ state: "detached" });
    await page.keyboard.press("q");
    await catchBox.waitFor().catch(async () => { console.log(await frame.evaluate(() => [document.activeElement?.outerHTML.slice(0, 200), document.querySelector('[role="dialog"]')?.outerHTML.slice(0, 300)])); throw new Error("not open again"); });
    assert.equal(await catchBox.inputValue(), "Thank Theo #la");
    await page.keyboard.press("Escape");
    await onView(frame, "Board");
    const again = await open({ w: 420, h: 720 });
    await again.page.keyboard.press("q");
    const line = again.frame.locator('[role="dialog"] input[aria-label="New task"]');
    await line.waitFor();
    assert.equal(await line.inputValue(), "Thank Theo #la");
    await again.page.keyboard.press("Escape"); await again.page.keyboard.press("Escape");
    await again.page.close();
  });
  await page.close();

  await check("narrow and dark, with a long line, nothing sticks out", async () => {
    for (const [name, o] of [["narrow", { w: 420, h: 760 }], ["dark", { theme: "dark" }]]) {
      const v = await open(o);
      await v.page.keyboard.press("q");
      const line = v.frame.locator('[role="dialog"] input[aria-label="New task"]');
      await line.fill(`${LONG} #launch #website #offsite-plans !urgent tomorrow`);
      await read(v.frame, 5);
      assert.ok(await fits(v.frame));
      await snap(v.page, `catch-${name}`);
      await line.fill("");
      await v.page.keyboard.press("Escape");
      await v.page.keyboard.press("c");
      await v.frame.locator('[aria-label="New task in To do"]').fill("Pay the florist #launch !high Fri");
      await read(v.frame, 3);
      assert.ok(await fits(v.frame));
      await snap(v.page, `column-${name}`);
      await v.frame.locator('[aria-label="New task in To do"]').fill("Pay the florist, @bob");
      await v.frame.locator(".ln-say").waitFor();
      await snap(v.page, `column-hint-${name}`);
      await v.page.close();
    }
  });
} finally { await t.close(); }
done(t.errors);
