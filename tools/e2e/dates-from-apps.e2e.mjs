// "Dates from your apps" in Schedule beside the apps that give them: what runs out for a car shows on its day, is gone while Car and
// bike is off, and is back when it is on again; a trip's to-do that is late stands on today.
// Needs the real host (--binary).
//   node tools/pack-apps.mjs --apps schedule,trips,vehicles      after building the three
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const two = (n) => String(n).padStart(2, "0");
const day = (offset) => { const d = new Date(); d.setDate(d.getDate() + offset); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };

const t = await setup();
const post = (path, body, method = "POST") => fetch(`${t.host.url}/api/v1${path}`, { method, headers: { "content-type": "application/json", authorization: `Bearer ${t.host.shellToken}` }, body: JSON.stringify(body) });
const run = async (action, input) => {
  const r = await post("/actions/invoke", { action, input }), said = await r.json();
  assert.ok(r.ok && said.output, `${action}: ${JSON.stringify(said).slice(0, 400)}`);
  return said.output;
};
try {
  const cars = await t.open("dev.mini.vehicles", { w: 700, h: 600 }), trips = await t.open("dev.mini.trips", { w: 700, h: 600 });
  await cars.page.close(); await trips.page.close();
  await run("vehicles.vehicle.v1", { name: "Swift", currency: "INR" });
  await run("vehicles.paper.v1", { what: "Insurance", until: day(0) });
  const { trip } = await run("trips.add.v1", { name: "Lisbon", from: day(20), to: day(24) });
  await run("trips.todo.add.v1", { trip: trip.id, text: "Renew the passport", day: day(-9) });

  // In Mini's own shell, which is what hears that an app was turned off.
  await t.host.install("dev.mini.schedule");
  assert.ok((await post("/apps/dev.mini.schedule/settings", { labsAppDates: true }, "PUT")).ok);
  const { page, frame } = await t.open("dev.mini.schedule", { w: 1240, h: 800, shell: "Schedule" });
  await check("the apps that have dates are offered, Car and bike too, and show once they are picked", async () => {
    await frame.getByRole("button", { name: /^More/ }).first().click();
    await frame.getByRole("menuitem", { name: "Dates from your apps…" }).click();
    const list = frame.getByRole("list", { name: "Apps with dates" });
    for (const name of ["Car and bike", "Trips"]) await list.getByRole("switch", { name }).click({ force: true });
    await snap(page, "dates-from-apps-picked");
    await frame.getByRole("button", { name: "Done" }).click();
    await frame.getByText("Swift: Insurance").first().waitFor();
    await frame.getByText("Renew the passport").first().waitFor();
    await snap(page, "dates-from-apps-week");
  });
  await check("an app that is turned off takes its dates away and nothing else, and gives them back", async () => {
    // Schedule asks again each time a person comes back to it.
    const back = () => t.open("dev.mini.schedule", { w: 1240, h: 800, shell: "Schedule" });
    assert.ok((await post("/apps/dev.mini.vehicles/disable", {})).ok);
    const off = await back();
    await off.frame.getByText("Renew the passport").first().waitFor();
    assert.equal(await off.frame.getByText("Swift: Insurance").count(), 0);
    await off.page.close();
    assert.ok((await post("/apps/dev.mini.vehicles/enable", {})).ok);
    const on = await back();
    await on.frame.getByText("Swift: Insurance").first().waitFor();
    await on.page.close();
  });
  await check("a press on a date opens it in its own app", async () => {
    await frame.getByText("Swift: Insurance").first().click();
    await page.getByRole("button", { name: /Car and bike/ }).first().waitFor();
    await snap(page, "dates-from-apps-open");
  });
} finally { await t.close(); }
done();
