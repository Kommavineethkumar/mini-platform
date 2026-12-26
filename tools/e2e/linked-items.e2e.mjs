// Links between items of different apps, on the real binary and in Mini's own shell: a bill is linked to a note found in the picker, the
// note says what it is linked from, a new name follows, a deleted item says no more than that it is gone, and a press opens the other app.
//
//   node tools/e2e/linked-items.e2e.mjs --binary target/debug/mini     (Platform tools, Bills, Notes, Watch and read packed)
import { check, done, setup, shots, snap } from "./lib.mjs";
import { mkdirSync } from "node:fs";

mkdirSync(shots, { recursive: true });
const BILLS = "dev.mini.bills", NOTES = "dev.mini.notes", WATCH = "dev.mini.watchread", PLATFORM = "dev.mini.platform";
const assert = (ok, msg) => { if (!ok) throw new Error(msg); };
const { host, open, errors, close } = await setup();
const invoke = async (action, input = {}) => {
  const r = await fetch(`${host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input, waitMs: 20000 }) }).then((x) => x.json());
  if (r.status !== "ok") throw new Error(`${action}: ${JSON.stringify(r).slice(0, 400)}`);
  return r.output;
};
try {
  for (const app of [PLATFORM, BILLS, NOTES, WATCH]) await host.install(app);
  const bill = (await invoke("bills.add.v1", { name: "Rent", amount: 900, howOften: "1 month" })).bill;
  const note = (await invoke("notes.create.v1", { text: "Rent notes\nThe secret line about the landlord" })).note;
  const title = (await invoke("watchread.add.v1", { text: "Rent film" })).titles[0];
  const { page } = await open(BILLS, { shell: "Bills", w: 1240, h: 720 });
  const theme = async (t) => { await page.emulateMedia({ colorScheme: t }); await page.waitForTimeout(300); };
  const frameOf = (app) => page.frames().find((f) => !f.isDetached() && f.url().includes(`/apps/${app}/`));

  await check("the picker suggests what has a word of the bill's name, by app, with a preview", async () => {
    await frameOf(BILLS).getByText(bill.name, { exact: true }).first().click();
    await page.keyboard.press("Escape").catch(() => undefined);
    await page.getByRole("button", { name: /View options/ }).first().click();
    await page.getByRole("menuitem", { name: "Linked items" }).click();
    await page.getByRole("button", { name: "Link an item" }).click();
    await page.getByRole("option", { name: /Rent notes/ }).waitFor();
    await page.getByRole("option", { name: /Rent, Film/ }).hover();
    await page.locator(".item-preview", { hasText: "To watch or read" }).waitFor();
    for (const t of ["light", "dark"]) { await theme(t); await snap(page, `linked-picker-${t}`); }
    assert(!(await page.locator(".linked").textContent()).includes("landlord"), "a line of the note was shown");
  });
  await check("the keyboard chooses the note, and both are there", async () => {
    await page.getByRole("combobox").fill("notes");
    await page.getByRole("option", { name: /Rent notes/ }).waitFor();
    await page.waitForFunction(() => document.querySelectorAll('[role="option"]').length === 1);
    await page.getByRole("combobox").press("Enter");
    await page.locator(".linked-list", { hasText: "Rent notes" }).waitFor();
    await invoke("platform.items.link.v1", { item: { app: BILLS, id: bill.id }, to: [{ app: WATCH, id: title.id }] });
    await page.locator(".linked-list", { hasText: "Film in Watch and read" }).waitFor();
    await page.getByRole("button", { name: "Done" }).click();
    for (const t of ["dark", "light"]) { await theme(t); await snap(page, `linked-list-${t}`); }
  });
  await check("a new name follows while the list is open, and a deleted one says only that it is gone", async () => {
    await invoke("notes.update.v1", { id: note.id, text: "House notes\nThe secret line about the landlord" });
    await page.locator(".linked-list", { hasText: "House notes" }).waitFor();
    await invoke("watchread.delete.v1", { id: title.id });
    await page.locator(".linked-gone", { hasText: "This item is gone, or you can’t open it." }).waitFor();
    assert(!(await page.locator(".linked-list").textContent()).includes("Film"), "the deleted title is still described");
  });
  await check("a press opens the note in Notes, where the bill stands under Linked from", async () => {
    await page.locator(".linked-list .mini-lr-main", { hasText: "House notes" }).click();
    const end = Date.now() + 20000;
    while (!frameOf(NOTES)) { assert(Date.now() < end, "Notes did not open"); await page.waitForTimeout(100); }
    await page.getByRole("button", { name: /1 linked item/ }).last().click();
    await page.getByRole("heading", { name: "Linked from" }).waitFor();
    assert((await page.locator(".linked section").textContent()).includes(bill.name), "the bill is not under Linked from");
    await page.getByRole("button", { name: `Details of ${bill.name}` }).click();
    for (const t of ["light", "dark"]) { await theme(t); await snap(page, `linked-from-${t}`); }
  });
} finally { await close(); }
done(errors);
