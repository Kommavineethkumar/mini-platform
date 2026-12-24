// Tasks that repeat on the Board, against the real built package: chosen by hand and by keyboard, finished by a drag, from the
// sheet, in the table and by a widget's tick, taken back with one Undo, skipped, and made by an agent in words.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.teamboard";
const t = await setup();
if (t.host.install) await t.host.install(APP);
const act = async (action, input = {}, ok = true) => {
  const r = await (await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) })).json();
  if (ok) assert.equal(r.status, "ok", JSON.stringify(r));
  return ok ? r.output : r;
};
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };
const words = (s) => new Date(`${s}T12:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
const weekday = (s) => new Date(`${s}T12:00:00`).toLocaleDateString("en-US", { weekday: "long" });
const make = async (o) => (await act("teamboard.task.create.v1", o)).task;
const all = async (title) => (await act("teamboard.tasks.list.v1")).tasks.filter((x) => x.title === title);

try {
  await make({ title: "Send the weekly report", due: day(0), labels: ["Reports"], fields: { Priority: "High" }, notes: "Numbers come from Asha.\n\n- [x] Ask for the numbers\n- [ ] Write the summary" });
  await make({ title: "Pay the rent", due: day(3), repeat: "every month" });
  await make({ title: "Fix the sign-up form", column: "Doing", due: day(1) });
  await make({ title: "Water the plants in the office, the ones by the window and the two in the meeting room", due: day(-9), repeat: "every 3 days" });

  const { page, frame } = await t.open(APP, { w: 1180, h: 800 });
  const card = (name) => frame.locator(".task", { hasText: name });
  const col = (name) => frame.locator(".col", { has: frame.getByRole("heading", { name, exact: true }) });
  const repeat = frame.getByLabel("Repeat", { exact: true }), said = frame.locator("#ts-repeat-said");
  const until = async (read, want) => { for (let i = 0; ; i++) { const v = await read(); if (want(v)) return v; if (i > 60) assert.fail(`never so: ${JSON.stringify(v)}`); await page.waitForTimeout(100); } };
  const save = async () => { await frame.getByRole("button", { name: "Save", exact: true }).click(); await frame.locator(".mini-sheet").waitFor({ state: "detached" }); };

  await check("an agent makes one in words, and the list says how it repeats", async () => {
    const [rent] = await all("Pay the rent");
    assert.match(rent.repeat, /^every month on the \d+(st|nd|rd|th)$/);
    assert.equal(rent.notes, undefined);
    const no = await act("teamboard.task.create.v1", { title: "x", repeat: "sometimes" }, false);
    assert.match(JSON.stringify(no), /every weekday/);
  });
  await check("it is off until somebody chooses it, and is said back in words", async () => {
    await card("Send the weekly").click();
    await repeat.waitFor();
    assert.equal(await repeat.inputValue(), "");
    await snap(page, "sheet-off");
    await repeat.selectOption({ label: `Every week on ${weekday(day(0))}` });
    assert.equal((await said.textContent()).trim(), `Next: ${words(day(7))}.`);
    assert.equal(await frame.locator("#ts-notes").inputValue(), "Numbers come from Asha.\n\n- [x] Ask for the numbers\n- [ ] Write the summary");
    await snap(page, "sheet-weekly");
    await repeat.selectOption({ label: "Custom…" });
    await frame.getByLabel("Every", { exact: true }).fill("2");
    await frame.getByLabel("The next one starts in").selectOption({ label: "Doing" });
    assert.match(await said.textContent(), new RegExp(`Every 2 weeks on ${weekday(day(0))}\\. Next: ${words(day(14))}`));
    await snap(page, "sheet-custom");
    await frame.getByLabel("Every", { exact: true }).fill("1");
    await frame.getByLabel("The next one starts in").selectOption({ label: "To do" });
    await save();
    assert.equal((await all("Send the weekly report"))[0].repeat, `every week on ${weekday(day(0))}`);
    assert.match(await card("Send the weekly").textContent(), /Repeats every week on/);
    await snap(page, "board-light");
  });
  await check("dragged to Done: the next one is there, all open, and one Undo takes back both", async () => {
    const bar = frame.locator(".tb-undo-msg", { hasText: `Next one is due ${words(day(7))}` });
    // On a busy machine a drag can end before the browser saw it over the column: a person would drag again.
    for (let i = 0; i < 3 && !(await bar.count()); i++) {
      await card("Send the weekly").first().dragTo(col("Done").locator(".col-body"));
      await bar.waitFor({ timeout: 6000 }).catch(() => {});
    }
    await bar.waitFor();
    await snap(page, "board-finished");
    let both = await all("Send the weekly report");
    assert.equal(both.length, 2);
    const next = both.find((x) => x.column === "To do");
    assert.deepEqual([next.due, next.notes, next.labels, next.fields.Priority], [day(7), "Numbers come from Asha.\n\n- [ ] Ask for the numbers\n- [ ] Write the summary", ["Reports"], "High"]);
    assert.equal(both.find((x) => x.column === "Done").repeat, undefined);
    await frame.locator(".tb-undo-btn").click();
    both = await until(() => all("Send the weekly report"), (x) => x.length === 1 && x[0].column === "To do" && !!x[0].repeat);
    assert.equal(both[0].due, day(0));
  });
  await check("finished from its sheet by keyboard alone, late: one task, still to come", async () => {
    await card("Water the plants").focus();
    await page.keyboard.press("Enter");
    await frame.getByLabel("Status", { exact: true }).focus();
    await page.keyboard.type("Done");
    await page.keyboard.press("ControlOrMeta+Enter");
    await frame.locator(".tb-undo-msg", { hasText: "Next one is due" }).waitFor();
    const two = await all("Water the plants in the office, the ones by the window and the two in the meeting room");
    assert.deepEqual(two.map((x) => [x.column, x.due]).sort(), [["Done", day(-9)], ["To do", day(3)]]);
  });
  await check("the finished one says when the next is due and opens it", async () => {
    await col("Done").locator(".task", { hasText: "Water the plants" }).click();
    await frame.locator(".repeat-said", { hasText: `The next one is due ${words(day(3))}` }).waitFor();
    await snap(page, "sheet-finished");
    await frame.getByRole("button", { name: "Open the next one" }).click();
    await until(() => frame.getByLabel("Status", { exact: true }).inputValue(), (v) => v === "todo");
    await page.keyboard.press("Escape");
  });
  await check("skipped to its next date, and back", async () => {
    await card("Pay the rent").click();
    await frame.getByRole("button", { name: "More task actions" }).click();
    await frame.getByRole("menuitem", { name: "Skip this one" }).waitFor();
    await snap(page, "sheet-menu");
    await frame.getByRole("menuitem", { name: "Skip this one" }).click();
    await until(async () => (await all("Pay the rent"))[0].due, (d) => d > day(20) && d <= day(34));
    await frame.locator(".tb-undo-btn").click();
    await until(async () => (await all("Pay the rent"))[0].due, (d) => d === day(3));
  });
  await check("a widget's tick, and its Undo, do the same; twice over makes nothing twice", async () => {
    const w = await act("teamboard.widget.due.v1");
    const item = w.items.find((x) => x.title === "Pay the rent");
    const [one, two] = await Promise.all([act(item.action.id, item.action.input), act(item.action.id, item.action.input)]);
    assert.equal([one, two].filter((x) => x.next).length, 1);
    await act(item.action.id, item.action.input);
    assert.equal((await all("Pay the rent")).length, 2);
    const back = await act(item.action.undo.id, item.action.undo.input);
    assert.match(back.note, /taken away/);
    assert.equal((await all("Pay the rent")).length, 1);
  });
  await check("the table shows it, and its status finishes it too", async () => {
    await page.keyboard.press("v");
    await frame.locator(".tv .tv-c-due .repeat-badge").first().waitFor();
    await snap(page, "table-light");
    await frame.getByLabel("Status of Pay the rent").selectOption({ label: "Done" });
    await until(() => all("Pay the rent"), (x) => x.length === 2);
    await frame.locator(".tb-undo-msg", { hasText: "Next one is due" }).waitFor();
    await page.keyboard.press("z");
    await until(() => all("Pay the rent"), (x) => x.length === 1);
    await page.keyboard.press("v"); await page.keyboard.press("v");
    await until(() => card("Pay the rent").count(), (n) => n === 1);
    await page.waitForTimeout(400);
  });
  await check("new notes from an agent leave it repeating, and none stops it", async () => {
    const [r] = await all("Send the weekly report");
    await act("teamboard.task.update.v1", { id: r.id, notes: "All new words" });
    assert.equal((await all("Send the weekly report"))[0].repeat, r.repeat);
    await act("teamboard.task.update.v1", { id: r.id, repeat: "none" });
    assert.equal((await all("Send the weekly report"))[0].repeat, undefined);
    await act("teamboard.task.update.v1", { id: r.id, repeat: "every month on the 31st" });
  });
  await page.close();

  await check("dark, and narrow", async () => {
    for (const [name, o] of [["dark", { w: 1180, h: 800, theme: "dark" }], ["narrow", { w: 420, h: 800 }]]) {
      const v = await t.open(APP, o);
      await v.frame.locator(".task", { hasText: "Send the weekly" }).click();
      await v.frame.getByLabel("Repeat", { exact: true }).selectOption({ label: "Custom…" });
      await v.frame.getByLabel("Days, weeks or months").selectOption({ label: "week" });
      await v.frame.getByRole("button", { name: "Thursday" }).click();
      assert.equal(await v.frame.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
      await snap(v.page, `sheet-${name}`);
      await v.page.keyboard.press("Escape");
      await v.frame.getByRole("button", { name: "Discard", exact: true }).click();
      await v.frame.locator(".mini-sheet").waitFor({ state: "detached" });
      await snap(v.page, `board-${name}`);
      await v.page.close();
    }
  });
} finally { await t.close(); }
done(t.errors);
