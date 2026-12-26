// Undo and version history against the real built packages and the real host: a change in Countdowns, one by the Agent's kind of caller,
// a look at an older version, bringing it back over a newer change, undo of that, and a deleted item.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.countdowns", CAR = "dev.mini.vehicles";
const t = await setup();
if (t.host.install) { await t.host.install(APP); await t.host.install(CAR); }
const act = async (action, input = {}) => {
  const r = await (await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) })).json();
  assert.equal(r.status, "ok", JSON.stringify(r));
  return r.output;
};
const list = async () => (await act("countdowns.list.v1")).countdowns;
const year = new Date().getFullYear() + 1;
try {
  const { countdown: c } = await act("countdowns.add.v1", { name: "Launch day", date: `${year}-03-03`, note: "Room 4", tone: "blue" });
  await act("countdowns.update.v1", { id: c.id, date: `${year}-03-10`, steps: [{ text: "Book the hall" }, { text: "Send the invitations" }] });
  await act("countdowns.update.v1", { id: c.id, name: "Launch party", note: "The large room on the second floor", tone: "violet" });
  const { page, frame } = await t.open(APP, { w: 1100, h: 760 });

  await check("what changed, when and by whom, and how it was", async () => {
    await frame.getByRole("button", { name: /Launch party/ }).click();
    await frame.getByRole("button", { name: "More" }).click();
    await frame.getByRole("menuitem", { name: "History…" }).click();
    await frame.getByText("All of it", { exact: true }).waitFor();
    assert.equal(await frame.locator(".hist-row").count(), 3);
    assert.match(await frame.locator(".hist-row").first().textContent(), /^You changed name, note and colour/);
    await snap(page, "history-light");
    await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowDown"); await page.keyboard.press("Enter");
    await frame.getByText("Now: Launch party").waitFor();
    await snap(page, "history-look-light");
  });
  await check("a newer change is shown, not written over", async () => {
    // The page reads the list again when the storage says so; the version looked at stays the one that was seen.
    await act("countdowns.update.v1", { id: c.id, note: "Changed by somebody quicker" });
    await frame.locator(".hist-row").nth(3).waitFor();
    assert.equal((await list())[0].note, "Changed by somebody quicker");
  });
  await check("a version is brought back, and that is undone", async () => {
    await frame.getByText("Now: Changed by somebody quicker").waitFor();
    await frame.getByRole("button", { name: "Bring this version back" }).click();
    await frame.getByText(/What was there before is kept/).waitFor();
    assert.deepEqual((({ name, date, note }) => ({ name, date, note }))((await list())[0]), { name: "Launch day", date: `${year}-03-03`, note: "Room 4" });
    await snap(page, "history-back-light");
    await frame.locator(".hist-done").getByRole("button", { name: "Undo" }).click();
    await frame.locator(".hist-row").nth(5).waitFor();
    assert.equal((await list())[0].note, "Changed by somebody quicker");
    await page.keyboard.press("Escape");
  });
  await check("undo and redo with the keys", async () => {
    await frame.locator(".hist-dialog").waitFor({ state: "detached" });
    await page.keyboard.press("Control+z");
    await frame.getByText(/^Undone/).first().waitFor();
    assert.equal((await list())[0].name, "Launch day");
    await page.keyboard.press("Control+Shift+z");
    await frame.getByText(/^Redone/).first().waitFor();
    assert.equal((await list())[0].name, "Launch party");
  });
  await check("a deleted one comes back, and dark and narrow hold", async () => {
    await act("countdowns.add.v1", { name: "Keep this one", date: `${year}-05-05` });
    await act("countdowns.delete.v1", { id: c.id });
    const dark = await t.open(APP, { w: 1100, h: 760, theme: "dark", fresh: true });
    await dark.frame.getByRole("button", { name: "More" }).click();
    await dark.frame.getByRole("menuitem", { name: "Deleted countdowns" }).click();
    await dark.frame.getByRole("button", { name: "Bring back Launch party" }).click();
    await dark.frame.getByRole("button", { name: "Bring back Launch party" }).waitFor({ state: "detached" });
    assert.equal((await list()).length, 2);
    await dark.page.keyboard.press("Escape");
    await dark.frame.getByRole("button", { name: /Launch party/ }).click();
    await dark.frame.getByRole("button", { name: "More" }).click();
    await dark.frame.getByRole("menuitem", { name: "History…" }).click();
    await dark.frame.locator(".hist-row").last().click();
    await dark.frame.getByText("All of it then").waitFor();
    await snap(dark.page, "history-dark");
    assert.deepEqual([...new Set((await dark.frame.locator(".hist-row b").allTextContents()).map((x) => x.split(" ")[0]))], ["You"]);
    const small = await t.open(APP, { w: 400, h: 700, theme: "dark", fresh: true });
    await small.frame.getByRole("button", { name: /Launch party/ }).click();
    await small.frame.getByRole("button", { name: "More" }).click();
    await small.frame.getByRole("menuitem", { name: "History…" }).click();
    await small.frame.locator(".hist-row").first().waitFor();
    await snap(small.page, "history-narrow-list");
    await small.frame.locator(".hist-row").last().click();
    await small.frame.getByRole("button", { name: "All versions" }).waitFor();
    await snap(small.page, "history-narrow-dark");
  });
  await check("Car and bike: the history of a fill-up", async () => {
    const car = await act("vehicles.vehicle.v1", { name: "Swift" });
    const f = await act("vehicles.fill.v1", { vehicle: car.id, odometer: 23410, amount: 32.5, cost: 3200 });
    await act("vehicles.fill.v1", { id: f.id, amount: 35 });
    const v = await t.open(CAR, { w: 900, h: 760 });
    await v.frame.getByRole("button", { name: /35 L/ }).click();
    await v.frame.getByRole("button", { name: "History" }).click();
    await v.frame.getByText("You changed how much").waitFor();
    await snap(v.page, "history-fill-light");
    await act("vehicles.delete.v1", { id: car.id });
    const gone = await t.open(CAR, { w: 900, h: 760, theme: "dark", fresh: true });
    await gone.frame.getByRole("button", { name: "Recently deleted" }).click();
    await gone.frame.getByRole("button", { name: "Bring back Swift" }).waitFor();
    await snap(gone.page, "deleted-dark");
    await gone.frame.getByRole("button", { name: "Bring back Swift" }).click();
    await gone.frame.getByRole("button", { name: /35 L/ }).waitFor();
  });
  // The form for a fill-up puts the keyboard in its first field, which Chrome refuses in the fake shell's frame.
  done(t.errors.filter((e) => !/Blocked autofocusing on a <input> element in a cross-origin subframe/.test(e)));
} finally { await t.close(); }
