// Trips and Schedule side by side in the fake shell: a trip made in one call goes on Schedule, follows when it moves, goes when
// the trip is deleted and comes back with Undo. Schedule's side runs in its open view, as in Mini.
//   node tools/pack-apps.mjs --apps schedule,trips,sharedcosts      after building the three
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const two = (n) => String(n).padStart(2, "0");
/** A local calendar day `offset` days from the Monday three weeks on, so that a trip never runs over a week's end. */
const day = (offset) => { const d = new Date(); d.setDate(d.getDate() + 21 - ((d.getDay() + 6) % 7) + offset); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
const localDay = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };

const t = await setup();
const run = async (action, input) => {
  const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${t.host.shellToken}` }, body: JSON.stringify({ action, input }) });
  const said = await r.json();
  assert.ok(r.ok, `${action}: ${JSON.stringify(said)}`);
  return said.output;
};
try {
  const schedule = await t.open("dev.mini.schedule", { w: 1100, h: 700 });
  const { page, frame } = await t.open("dev.mini.trips", { w: 900, h: 700 });
  let trip;
  /** The trip's days on Schedule, as [first day, day after the last]. */
  const there = async () => (await run("schedule.origin.events.v1", { app: "dev.mini.trips", params: { trip } })).events.map((e) => [localDay(e.start), localDay(e.end)]);
  const until = async (want) => { for (let n = 0; n < 40; n++) { if (JSON.stringify(await there()) === JSON.stringify(want)) return; await page.waitForTimeout(100); } assert.deepEqual(await there(), want); };
  const pick = async (name) => { await frame.getByRole("button", { name: /^More/ }).first().click(); await frame.getByRole("menuitem", { name }).click(); };

  await check("one call sets up the plan, a hotel to book, what to do before and the packing list", async () => {
    const r = await run("trips.add.v1", {
      name: "Lisbon with Asha", from: day(1), to: day(4), places: "Lisbon, Sintra",
      plan: [{ text: "Tram 28", day: day(2), time: "10:00" }, { text: "Sintra", day: day(3) }],
      bookings: [{ kind: "stay", title: "Hotel near Alfama", from: day(1), to: day(4), who: "" }],
      todo: [{ text: "Buy a transit card", day: day(-3) }], packing: { usual: true, weather: "warm" },
    });
    trip = r.trip.id;
    assert.deepEqual([r.with.plan, r.with.bookings, r.with.todo], [2, 1, 1]);
    assert.ok(r.with.packing > 10);
    await frame.getByText("Lisbon with Asha").first().click();
    await frame.getByText("Buy a transit card").waitFor();
  });
  await check("Add to Schedule puts its days there", async () => {
    await pick("Add to Schedule");
    await until([[day(1), day(5)]]);
    for (let n = 0; n < 3; n++) await schedule.frame.getByRole("button", { name: /^Next/ }).first().click();
    await schedule.frame.getByText("Lisbon with Asha").first().waitFor();
    await snap(schedule.page, "trips-schedule-added");
  });
  await check("moving the trip moves its plan and its days on Schedule", async () => {
    await pick("Edit trip…");
    const dialog = frame.getByRole("dialog");
    await dialog.getByLabel("First day").fill(day(2));
    await dialog.getByLabel("Last day").fill(day(5));
    await dialog.getByLabel("Move the plan along").check({ force: true });
    await snap(page, "trips-schedule-edit");
    await dialog.getByRole("button", { name: "Save changes" }).click();
    await until([[day(2), day(6)]]);
    await snap(page, "trips-schedule-moved");
  });
  await check("deleting the trip takes them off, and Undo brings both back", async () => {
    await pick("Delete trip");
    await until([]);
    // The notice about the move may still be up behind this one, with an Undo of its own.
    await frame.getByText("Deleted: Lisbon with Asha").waitFor();
    await snap(page, "trips-schedule-deleted");
    await frame.locator(".mini-toast", { hasText: "Deleted: Lisbon with Asha" }).getByRole("button", { name: "Undo" }).click();
    await until([[day(2), day(6)]]);
  });
  await check("Take off Schedule leaves the trip", async () => {
    await frame.getByText("Deleted: Lisbon with Asha").waitFor({ state: "detached" });
    // Undo brings the trip back on the list. The list's own way in is the trip's name.
    await frame.getByText("Lisbon with Asha").first().click();
    await frame.getByRole("tab", { name: "Packing" }).waitFor();
    await pick("Take off Schedule");
    await until([]);
    await frame.getByText("Tram 28").waitFor();
  });
} finally { await t.close(); }
done();
