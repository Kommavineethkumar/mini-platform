// End-to-end check of "Add from this page…" to its end: a booking, dates, an event and a bill go from a web page to the form of
// Trips, Schedule and Bills, are saved there with the form's own button, and are kept with the right details and a way back to the
// page. Also Cancel, the same page a second time, and going back to the Browser. Mini's own shell, the real host and the Chromium
// engine; every page is made up. The pages stand at a made-up public address, since the apps keep no link to a page of this computer:
// the engine finds it here through its own `--host-resolver-rules`.
// `--binary <mini>` or MINI_E2E_BINARY; MINI_DEV_UI: the built shell; CHROME for the engine; pictures go to MINI_SHOTS.
import assert from "node:assert/strict";
import { chmodSync, copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromePath } from "../chrome-path.mjs";
import { check, done, setup, snap } from "./lib.mjs";

// Bills keeps its amounts in the money of the computer's time zone, and the bill's page here is priced in dollars.
process.env.TZ = "UTC";
const root = resolve(fileURLToPath(new URL("../..", import.meta.url))), from = join(root, "packages/.local"), APP = "dev.mini.browser", CHROMIUM = "dev.mini.engine.chromium", SITE = "http://hall.example";
const APPS = ["dev.mini.trips", "dev.mini.schedule", "dev.mini.bills"];
if (!process.env.MINI_DEV_UI || ![CHROMIUM, APP, ...APPS].every((a) => existsSync(join(from, `${a}.minipkg`)))) { console.log("  skip: it needs MINI_DEV_UI (the built shell), the packed apps and the packed Chromium engine"); process.exit(0); }

const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const said = (n) => new Date(Date.now() + n * 86_400_000).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const doc = (title, body, data) => `<!doctype html><html lang="en"><head><title>${title}</title>${data ? `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", ...data })}</script>` : ""}<style>body{font:16px/1.5 system-ui;margin:0 auto;max-width:760px;padding:24px}</style></head><body><main>${body}</main></body></html>`;
const EITHER = new Date().getFullYear() + 1;
const PAGES = {
  "/flight": doc("Your trip", `<h1>Your trip is booked</h1><p>Leaves ${said(30)}, 09:40</p><p>Booking code HX7K2P</p>`, { "@type": "FlightReservation", reservationNumber: "HX7K2P", reservationFor: { "@type": "Flight", flightNumber: "121", airline: { name: "Harbour Air", iataCode: "HB" }, departureAirport: { name: "Leeds", iataCode: "LBA" }, arrivalAirport: { name: "Lisbon", iataCode: "LIS" }, departureTime: `${day(30)}T09:40:00+00:00`, arrivalTime: `${day(30)}T12:35:00+00:00` } }),
  "/calendar": doc("School calendar", `<h1>Spring term</h1><ul><li>${said(20)}: Term begins</li><li>${said(41)}: Sports day, 10:00</li></ul>`),
  "/event": doc("Spring workshop · Harbour Hall", `<h1>Spring workshop</h1><p>${said(24)}, 10:00 to 12:00</p><p>A morning of bread and butter.</p>`, { "@type": "Event", name: "Spring workshop", startDate: `${day(24)}T10:00`, endDate: `${day(24)}T12:00`, location: { "@type": "Place", name: "Harbour Hall", address: "1 Quay Street, Leeds" } }),
  "/plan": doc("Your plan · Harbour Radio", `<meta property="og:site_name" content="Harbour Radio"><h1>Your plan</h1><p>Harbour Radio Plus</p><p>$12.00 / month</p><p>Next payment: ${said(11)}</p>`),
  // The day first or the month first: the page does not say.
  "/either": doc("Your membership · Quay Pool", `<meta property="og:site_name" content="Quay Pool"><h1>Your membership</h1><p>$30.00 / month</p><p>Next payment: 5/1/${EITHER}</p>`),
};

const TITLES = Object.fromEntries(Object.entries(PAGES).map(([p, html]) => [p, /<title>(.*?)<\/title>/.exec(html)[1]]));

const dir = mkdtempSync(join(tmpdir(), "mini-saved-"));
process.once("exit", () => rmSync(dir, { recursive: true, force: true }));
const srv = createServer((q, s) => { const { pathname } = new URL(q.url, "http://x"); s.writeHead(PAGES[pathname] ? 200 : 404, { "content-type": "text/html; charset=utf-8" }); s.end(PAGES[pathname] ?? ""); });
await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
const engine = join(dir, "engine.sh");
writeFileSync(engine, `#!/bin/sh\nexec "${chromePath()}" --no-proxy-server --host-resolver-rules="MAP hall.example:80 127.0.0.1:${srv.address().port}" "$@"\n`); chmodSync(engine, 0o755);
process.env.MINI_ENGINE_LOCAL_DEV_MINI_ENGINE_CHROMIUM = engine;
{
  const { unzipSync, zipSync, strFromU8, strToU8 } = createRequire(new URL("../../sdk/js/package.json", import.meta.url))("fflate");
  for (const a of [APP, ...APPS]) copyFileSync(join(from, `${a}.minipkg`), join(dir, `${a}.minipkg`));
  // The engine pack is dated today, as labs-pagecheck.e2e.mjs explains: it only opens this script's own pages.
  const z = unzipSync(readFileSync(join(from, `${CHROMIUM}.minipkg`))), m = JSON.parse(strFromU8(z["manifest.json"]));
  m.engine.minUpstream = new Date().toISOString().slice(0, 10); z["manifest.json"] = strToU8(JSON.stringify(m)); writeFileSync(join(dir, `${CHROMIUM}.minipkg`), zipSync(z));
}

const t = await setup({ packageDir: dir });
const call = async (method, path, body) => { const r = await fetch(t.host.url + path, { method, headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }); return r.json().catch(() => null); };
/** Ask an app, as the person. */
const act = async (id, input = {}) => { const r = await call("POST", "/api/v1/actions/invoke", { action: id, input, waitMs: 20000 }); assert.equal(r?.status, "ok", `${id}: ${JSON.stringify(r).slice(0, 300)}`); return r.output; };
try {
  for (const a of [CHROMIUM, ...APPS]) await t.host.install(a);
  assert.equal((await call("PUT", "/api/v1/settings", { "browser.engine": CHROMIUM }))?.error, undefined);
  await t.host.install(APP); await call("PUT", `/api/v1/apps/${APP}/settings`, { labsPageOffers: true });
  const { page } = await t.open(APP, { shell: "Browser", w: 1360, h: 820 });
  await page.getByRole("button", { name: "Skip for now" }).click({ timeout: 1500 }).catch(() => {});
  const inApp = (app) => { const f = page.frames().find((x) => x.url().includes(app)); assert.ok(f, `${app} did not open`); return f; };
  const front = async (name) => { await page.getByRole("button", { name: new RegExp(`^${name}`) }).first().click(); await page.waitForTimeout(800); };
  /** Whether this page is in front: the address button is named after it. */
  const shows = async (path) => ((await page.getByRole("button", { name: /^Address: hall\.example/ }).first().getAttribute("aria-label", { timeout: 1500 }).catch(() => "")) ?? "").includes(TITLES[path]);
  const go = async (path) => {
    await front("Browser");
    if (await shows(path)) return;
    for (let n = 0; ; n++) {
      // The address bar may close on its own just as it is typed in, so what counts is the page that was asked for.
      await page.getByRole("button", { name: /^Address|Search or type an address/ }).first().click({ timeout: 4000 }).catch(() => {});
      const field = page.getByRole("combobox", { name: "Address and search" }).first();
      await field.fill(SITE + path, { timeout: 3000 }).then(() => page.waitForTimeout(400)).then(() => field.press("Enter", { timeout: 2000 })).catch(() => {});
      await page.waitForTimeout(2500);
      if (await shows(path)) return;
      if (n === 4) { await snap(page, "saved-did-not-go"); assert.fail(`the Browser did not go to ${path}`); }
    }
  };
  /** The menu row, on the page in front. */
  const add = async (path) => {
    await go(path);
    await page.getByRole("button", { name: "More", exact: true }).first().click(); await page.waitForTimeout(400);
    const item = page.getByRole("menuitem", { name: "Add from this page…" });
    if (!(await item.count())) await page.getByRole("menuitem", { name: "More…", exact: true }).click();
    if (!(await item.count())) { const g = page.getByRole("menuitem", { name: "Save from this page" }); if ((await g.getAttribute("aria-expanded")) !== "true") await g.click(); }
    await item.first().click(); await page.waitForTimeout(2500);
  };
  const dialog = async (app) => { const d = inApp(app).getByRole("dialog").first(); await d.waitFor(); return d; };

  const nothing = async (app) => assert.equal(await inApp(app).getByRole("dialog").count(), 0, `${app} still has a form open`);
  const cancel = async (path, app) => { await add(path); await (await dialog(app)).getByRole("button", { name: "Cancel" }).click(); await page.waitForTimeout(600); await nothing(app); };
  /** Back on the page, which is still open and ready for the next thing: no list and no form over it. */
  const backAt = async (path, title) => {
    await front("Browser"); await page.getByRole("button", { name: /^Address: hall\.example/ }).first().waitFor();
    assert.ok(await shows(path)); assert.equal(await inApp("browser").getByRole("dialog").count(), 0);
    assert.ok((await page.getByText(title).count()) > 0, `${title} is not in front`);
  };
  /** A press on a link to the page shows that page in the Browser, from another one. */
  const leadsBack = async (from, press, path, title) => { await go(from); await press(); await page.waitForTimeout(1000);
    // Apps that came with Mini open a site at once. These were installed from a file, so Mini asks first, as for anybody's app.
    const ask = page.getByRole("dialog", { name: "Open with" }); if (await ask.count()) await ask.getByRole("button", { name: "Open", exact: true }).click();
    await page.waitForTimeout(2500); await snap(page, `saved-back-${path.slice(1)}`); await page.getByText(title).first().waitFor(); assert.ok(await shows(path), `the link did not lead back to ${path}`); };

  await check("a booking: Cancel keeps nothing; saved, it is in its trip with its times, code and page, and once", async () => {
    await cancel("/flight", "trips"); assert.equal((await act("trips.list.v1")).trips.length, 0);
    await backAt("/flight", "Your trip");
    await add("/flight"); await (await dialog("trips")).getByRole("button", { name: "Add booking" }).click(); await page.waitForTimeout(1500);
    await nothing("trips"); await snap(page, "saved-booking");
    const [trip] = (await act("trips.list.v1")).trips, [b, ...more] = (await act("trips.get.v1", { trip: trip.id, bookings: true })).bookings;
    assert.equal(trip.name, "Lisbon"); assert.equal(more.length, 0);
    assert.deepEqual([b.type, b.title, b.from, b.fromTime, b.toTime, b.code], ["flight", "Flight HB 121, Leeds to Lisbon", day(30), "09:40", "12:35", "HX7K2P"]);
    await inApp("trips").getByText("From hall.example").waitFor();
    await backAt("/flight", "Your trip"); await add("/flight");
    const again = await dialog("trips"); assert.match(await again.innerText(), /It is in a trip already[\s\S]*Lisbon/); await snap(page, "saved-booking-again");
    await again.getByRole("button", { name: "Open the booking" }).click(); await page.waitForTimeout(600); await nothing("trips");
    assert.equal((await act("trips.get.v1", { trip: trip.id, bookings: true })).bookings.length, 1);
    await leadsBack("/plan", async () => { await front("Trips"); await inApp("trips").getByRole("button", { name: /Open the page of Flight HB 121/ }).click(); }, "/flight", "Your trip");
  });
  await check("an event: Cancel keeps nothing; saved, it has its day, hours, place and page, and a second one is said to be there", async () => {
    const f = () => inApp("schedule"), on = () => f().getByRole("button", { name: /Spring workshop/ });
    await cancel("/event", "schedule"); assert.equal(await on().count(), 0); await backAt("/event", "Spring workshop · Harbour Hall");
    await add("/event"); await (await dialog("schedule")).getByRole("button", { name: "Create event" }).click(); await page.waitForTimeout(1500); await nothing("schedule");
    await snap(page, "saved-event"); assert.equal(await on().count(), 1);
    await add("/event"); const again = await dialog("schedule");
    await again.getByText("“Spring workshop” is on your schedule already, 10 AM – 12 PM.").waitFor(); assert.equal(await again.getByRole("button", { name: /instead/ }).count(), 0); await snap(page, "saved-event-again");
    await again.getByRole("button", { name: "Cancel" }).click(); await page.waitForTimeout(600);
    await on().first().click(); await page.waitForTimeout(800); await snap(page, "saved-event-open");
    const values = await f().getByRole("dialog").first().evaluate((d) => [...d.querySelectorAll("input,textarea")].map((x) => x.value).join("\n"));
    for (const w of ["Spring workshop", day(24), "10:00", "12:00", "Harbour Hall, 1 Quay Street, Leeds", `${SITE}/event`]) assert.ok(values.includes(w), `${w} is not in the event`);
    await f().getByRole("dialog").first().getByRole("button", { name: "Cancel" }).click(); await page.waitForTimeout(600);
    await leadsBack("/plan", async () => { await front("Schedule"); if (!(await f().getByRole("button", { name: /From Browser/ }).count())) { await on().first().click(); await page.waitForTimeout(800); } await f().getByRole("button", { name: /From Browser/ }).first().click(); }, "/event", "Spring workshop · Harbour Hall");
    await front("Schedule"); await f().getByRole("dialog").first().getByRole("button", { name: "Cancel" }).click(); await page.waitForTimeout(600);
  });
  await check("a bill: Cancel keeps nothing; saved, it has its price, rhythm, day and page, and the same one is not taken twice", async () => {
    await cancel("/plan", "bills"); assert.equal((await act("bills.list.v1")).bills.length, 0); await backAt("/plan", "Your plan · Harbour Radio");
    await add("/plan"); await (await dialog("bills")).getByRole("button", { name: "Add bill" }).click(); await page.waitForTimeout(1500); await nothing("bills"); await snap(page, "saved-bill");
    const kept = async () => (await act("bills.list.v1")).bills, [b] = await kept();
    assert.deepEqual([b.name, b.amount, b.howOften, b.next, b.fromPage], ["Harbour Radio", 12, "every month", day(11), { site: "hall.example", url: `${SITE}/plan` }]);
    await add("/plan"); const again = await dialog("bills"); await again.getByText("You already have Harbour Radio: $12 every month.").waitFor(); await snap(page, "saved-bill-again");
    await again.getByRole("button", { name: "Add bill" }).click(); await again.getByText(/You already have a bill called/).waitFor(); assert.equal((await kept()).length, 1);
    await again.getByRole("button", { name: "Open it" }).click(); await page.waitForTimeout(1000); await snap(page, "saved-bill-open");
    await leadsBack("/calendar", async () => { await front("Bills"); await inApp("bills").getByRole("button", { name: "Open hall.example" }).click(); }, "/plan", "Your plan · Harbour Radio");
  });
  await check("a bill whose day can be read two ways: both are offered, and the picked one is saved", async () => {
    await add("/either"); const d = await dialog("bills"); await d.getByText(`The page says 5/1/${EITHER}. Choose the day it means.`).waitFor();
    await d.getByRole("button", { name: `1 May ${EITHER}` }).waitFor(); await snap(page, "saved-either");
    await d.getByRole("button", { name: `5 January ${EITHER}` }).click(); await snap(page, "saved-either-picked"); await d.getByRole("button", { name: "Add bill" }).click(); await page.waitForTimeout(1500); await nothing("bills");
    assert.equal((await act("bills.list.v1")).bills.find((b) => b.name === "Quay Pool")?.next, `${EITHER}-01-05`);
  });
  await check("dates: Cancel keeps nothing; the ticked one is saved, and the next time it is said to be there", async () => {
    const f = () => inApp("schedule");
    await cancel("/calendar", "schedule"); await add("/calendar"); const d = await dialog("schedule");
    await d.getByRole("checkbox", { name: /Sports day/ }).click(); await d.getByRole("button", { name: /^Add/ }).click(); await page.waitForTimeout(1500); await nothing("schedule"); await snap(page, "saved-dates");
    assert.equal(await f().getByRole("button", { name: /Sports day/ }).count(), 1);
    await add("/calendar"); const again = await dialog("schedule"); assert.match(await again.innerText(), /Sports day\s+On your schedule already\./); await snap(page, "saved-dates-again");
    await again.getByRole("button", { name: "Cancel" }).click(); await backAt("/calendar", "School calendar");
  });
} finally { await t.close(); srv.close(); }
done(t.errors.filter((e) => !/Clipboard API has been blocked|Blocked autofocusing|focus-without-user-activation|status of (?:404|409|502)/.test(e)));
