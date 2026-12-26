// Watch this page and Watched pages, against the real host and the Browser's real worker: set up, pause, change, remove and put back,
// in light and dark, wide and narrow, by mouse and by keyboard. A check asks a site on the public web, which a test must not lean on, so
// only what a look at the page brings (`try`, `check`) is answered here; everything the person does goes through the host.
import assert from "node:assert/strict";
import { browserMenuRow, check, done, setup, snap } from "./lib.mjs";

const t = await setup(), APP = "dev.mini.browser", SITE = "https://hall.example/tickets";
const page = { title: "Tickets | City Concert Hall", lines: ["City Concert Hall", "Winter season 2027", "Friday 12 February, 19:30", "Sold out", "Saturday 13 February, 19:30", "Doors open an hour before."], extra: ["Home", "Contact"] };
const say = (output) => ({ status: 200, contentType: "application/json", body: JSON.stringify({ status: "ok", output }) });
const invoke = async (action, input = {}) => {
  const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) });
  return (await r.json()).output;
};
const open = async (o = {}) => {
  const v = await t.open(APP, {
    w: 900, h: 700, fresh: true, ...o,
    onPage: (p) => p.route("**/api/v1/actions/invoke", async (route) => {
      const { action } = route.request().postDataJSON() ?? {};
      if (action === "browser.watch.try.v1") { await new Promise((r) => setTimeout(r, 150)); return route.fulfill(say({ means: "", title: page.title, met: false, page })); }
      if (action === "browser.watch.check.v1") return route.fulfill(say({ check: { at: Date.now(), result: "first", ms: 1 } }));
      return route.continue();
    }),
  });
  await v.frame.getByLabel("Address and search").waitFor();
  return v;
};
const goTo = async (frame, text) => { const a = frame.getByLabel("Address and search"); await a.click(); await frame.waitForTimeout(150); await a.fill(text); await a.press("Enter"); await frame.waitForTimeout(500); };
const openMenu = async (frame, name) => {
  await frame.getByRole("button", { name: "More", exact: true }).click();
  await (await browserMenuRow(frame, name)).click();
};
const rows = (frame) => frame.getByTestId("watched-pages").locator(".wp-row");
/** Nothing in the page is wider than it is, and no words are cut off without a way to read them. */
const fits = (frame) => frame.evaluate(() => { const el = document.querySelector(".wd-form, .wp-page"); return el ? el.scrollWidth - el.clientWidth : -1; });

try {
  let { page: win, frame } = await open();
  await goTo(frame, SITE);
  await check("the menu of a web page opens the form, with the words ready to type and what this page suggests", async () => {
    await openMenu(frame, "Watch this page…");
    const dialog = frame.getByRole("dialog", { name: "Watch this page" });
    await dialog.getByText("Mini can read this page.").waitFor();
    assert.equal(await frame.evaluate(() => document.activeElement?.tagName), "TEXTAREA");
    await dialog.getByRole("button", { name: "When “Sold out” is gone" }).waitFor();
    await snap(win, "watch-form-light");
  });
  await check("the form answers from the page as the words change", async () => {
    await win.keyboard.type("when it says “Sold out”");
    await frame.getByText("The page says this already.").waitFor();
    await snap(win, "watch-form-already");
    await frame.getByRole("button", { name: "When “Sold out” is gone" }).click();
    await frame.getByText("It’s on the page now. Mini tells you when it’s gone.").waitFor();
  });
  await check("one press sets the pace, and Enter starts it", async () => {
    await frame.getByRole("radio", { name: "Day", exact: true }).click();
    await frame.getByLabel("At (optional)").waitFor();
    await frame.getByRole("button", { name: /More options/ }).click();
    await snap(win, "watch-form-more");
    assert.equal(await fits(frame), 0);
    await frame.getByLabel("What should Mini look for?").focus();
    await win.keyboard.press("Enter");
    await frame.getByText(/Watching “.*”\. Mini checks it every day and tells you right away\./).waitFor();
    const { watches } = await invoke("browser.watch.list.v1");
    assert.deepEqual(watches.map((w) => [w.url, w.ask, w.every, w.once]), [[SITE, "When “Sold out” is gone", 1440, true]]);
  });
  await check("the same menu row changes the watch now", async () => {
    await openMenu(frame, "Edit this watch…");
    await frame.getByRole("dialog", { name: "Edit watch" }).waitFor();
    assert.equal(await frame.getByRole("radio", { name: "Day", exact: true }).getAttribute("aria-checked"), "true");
    await win.keyboard.press("Escape");
  });

  for (const [url, ask, extra] of [["https://shop.example/bike", "", {}], ["https://jobs.example/designer", "when it says “Apply now”", { every: "week" }], ["https://news.example/budget", "", { days: 3 }], ["https://museum.example/late", "when it says “Late opening”", { every: "6h" }]])
    await invoke("browser.watch.create.v1", { url, ask, title: { "shop.example": "Trail bike, medium | Shop", "jobs.example": "Senior designer", "news.example": "City budget 2027", "museum.example": "Late nights at the museum" }[new URL(url).hostname], check: false, ...extra });
  await check("the list shows each one, by how it goes", async () => {
    await openMenu(frame, "Watched pages");
    await rows(frame).nth(4).waitFor();
    await snap(win, "watched-light");
    assert.equal(await fits(frame), 0);
  });
  await check("pause, go on, remove and Undo, and the keyboard stays with the row", async () => {
    const bike = () => rows(frame).filter({ hasText: "Trail bike" });
    await bike().getByRole("button", { name: /^More for/ }).focus();
    await win.keyboard.press("Enter");
    await frame.getByRole("menuitem", { name: "Pause" }).click();
    await bike().getByRole("button", { name: /^Resume/ }).waitFor();
    await frame.waitForTimeout(200);
    assert.match(await frame.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? ""), /^Resume: Trail bike/);
    await bike().getByRole("button", { name: /^More for/ }).click();
    await frame.getByRole("menuitem", { name: "Remove" }).click();
    await bike().waitFor({ state: "detached" });
    await frame.getByRole("button", { name: "Undo" }).last().click();
    await bike().getByRole("button", { name: /^Resume/ }).waitFor();
    await frame.locator(".lnk", { hasText: "Senior designer" }).focus();
    await win.keyboard.press("e");
    await frame.getByRole("dialog", { name: "Edit watch" }).waitFor();
    await win.keyboard.press("Escape");
  });
  await check("a log is kept from the row's own menu, and Mini's offers are switched beside the list", async () => {
    const job = () => rows(frame).filter({ hasText: "Senior designer" }).getByRole("button", { name: /^More for/ });
    await job().click();
    await snap(win, "watched-row-menu-light");
    await frame.getByRole("menuitem", { name: "Keep a log…" }).click();
    const dialog = frame.getByRole("dialog", { name: "Senior designer" });
    await dialog.getByRole("button", { name: "Start a log" }).click();
    await frame.getByRole("menuitem", { name: /New table/ }).waitFor();
    await snap(win, "watched-log-light");
    await win.keyboard.press("Escape");
    await dialog.getByRole("button", { name: "Done" }).click();
    for (const on of [true, false]) {
      await frame.getByRole("button", { name: "More for all pages" }).click();
      const offers = frame.getByRole("menuitem", { name: /^Offer to watch pages/ });
      assert.equal(await offers.getAttribute("aria-current"), on ? "true" : null);
      if (on) await snap(win, "watched-all-menu-light");
      await offers.click();
      await frame.waitForTimeout(300);
    }
  });
  // Months of use at once: one of each way it can go, put in through the Undo of the list, which takes a watch as it was.
  const now = Date.now(), DAY = 86_400_000, HOUR = 3_600_000;
  const past = (n, o) => ({ id: `w_seeded0${n}`, url: `https://site${n}.example/page`, title: `Page ${n}`, ask: "", rule: { kind: "change" }, every: 60, once: false, tell: "notice", allowModel: false, owner: { kind: "person" }, status: "on", createdAt: now - 60 * DAY - n, updatedAt: now - DAY, until: now + 40 * DAY, lastAt: now - 12 * 60_000, lastOkAt: now - 12 * 60_000, fails: 0, matches: 0, nextAt: null, ...o });
  const says = (words, not) => ({ ask: not ? `When “${words}” is gone` : `When it says “${words}”`, rule: { kind: "says", words, ...(not ? { not } : {}) }, once: true });
  for (const w of [
    past(1, { title: "Community garden plots", problem: { code: "sign_in", since: now - 3 * DAY, at: now - DAY, first: now - 3 * DAY, n: 4, told: true }, fails: 4 }),
    past(2, { title: "Old town walking tours", problem: { code: "gone", since: now - 3 * DAY, at: now - DAY, first: now - 3 * DAY, n: 4, told: true }, fails: 4 }),
    past(3, { title: "Swimming pool timetable", lastMatch: { at: now - 5 * HOUR, quote: "Lane swimming now starts at 06:30 on weekdays" }, matches: 2 }),
    past(4, { title: "Night train to Vienna", ...says("Sold out", true), status: "done", matches: 1, lastMatch: { at: now - 2 * DAY } }),
    past(5, { title: "Pottery course for beginners", ...says("Register"), status: "done", matches: 1, lastMatch: { at: now - 4 * DAY, quote: "Register by 10 January" }, owner: { kind: "agent" } }),
    past(6, { title: "Second-hand piano", status: "ended", until: now - 9 * DAY }),
    ...Array.from({ length: 12 }, (_, i) => past(10 + i, { title: ["Library opening hours", "Rent index", "School dinner menu", "Harbour tide table", "Bus line 14 diversion", "Local election results", "Theatre programme", "Street market dates", "Cinema listings", "Recycling days", "Marathon entry", "Museum shop"][i] })),
  ]) assert.deepEqual(await invoke("browser.watch.restore.v1", { watch: w }), { restored: true });
  await check("twenty at once: what needs the person first, what is over last, and a search", async () => {
    await rows(frame).filter({ hasText: "Night train to Vienna" }).waitFor();
    assert.deepEqual(await frame.getByTestId("watched-pages").locator("h2").allInnerTexts(), ["Can’t be checked", "Watching", "Paused", "Finished", "Pages you visit"]);
    await snap(win, "watched-many-light");
    await frame.locator(".int").evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await snap(win, "watched-many-end-light");
    await win.keyboard.press("/");
    await win.keyboard.type("sold out");
    await frame.getByText("2 found").waitFor();
    assert.equal(await rows(frame).count(), 2);
  });
  await frame.getByLabel("Search watched pages").fill("");
  // A season of a concert hall's page and a year of a price, as the checks would have kept them.
  const hall = ["Winter season in the large hall and the garden", "All concerts begin at half past seven unless the ticket says something else.", "Friday 12 February"];
  const seasons = [
    [40, [...hall, "Tickets go on sale soon"]], [31, [...hall, "Tickets go on sale on 3 December"]], [21, [...hall, "Buy tickets", "Seats from €24 to €60"]],
    [9, [...hall, "Buy tickets", "Seats from €28 to €60"]], [1, [...hall, "Few tickets left", "Seats from €28 to €60", "There is now a second evening on Saturday 13 February, with the same programme and the same orchestra."]], [0.1, [...hall, "Sold out", "There is now a second evening on Saturday 13 February, with the same programme and the same orchestra.", "Buy tickets for Saturday"]],
  ];
  const packed = (versions) => { const lines = [...new Set(versions.flatMap(([, l]) => l))]; return { v: 1, lines, versions: versions.map(([days, l, o], i) => ({ at: now - days * DAY, via: "fetch", runs: l.flatMap((x) => [lines.indexOf(x), 1]), ...(i ? { told: true } : { base: true }), ...o })) }; };
  const { token } = await (await fetch(`${t.host.url}/api/v1/apps/${APP}/token`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}` } })).json();
  const kv = async (op, args) => { const r = await fetch(`${t.host.url}/api/v1/cap/storage.kv/${op}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(args) }); assert.ok(r.ok, `${op}: ${r.status}`); return (await r.json()).value; };
  const eur = (n, o) => ({ n, u: "EUR", ...o }), lamp = ["Desk lamp in green glass", "Arrives in three days"], costs = [[70, 89], [44, 79], [30, 79, true], [12, 79], [3, 59]];
  assert.deepEqual(await invoke("browser.watch.restore.v1", { watch: past(40, { title: "Desk lamp in green glass", ask: "when the price drops", rule: { kind: "price" }, shop: { seen: eur(59), from: eur(79), stock: "in" } }), prices: costs.map(([d, n, out]) => ({ at: now - d * DAY, ...eur(n), ...(out ? { out: true } : {}) })) }), { restored: true });
  assert.deepEqual(await invoke("browser.watch.restore.v1", { watch: past(41, { title: "Winter concerts, City Hall", lastChangeAt: now - DAY / 10, matches: 5 }) }), { restored: true });
  await kv("set", { key: "browser.watch.history.w_seeded040", value: packed(costs.map(([d, n, out]) => [d, [...lamp, `€${n}.00`, out ? "Sold out" : "Add to basket"], { price: { at: now - d * DAY, ...eur(n), ...(out ? { out: true } : {}) } }])) });
  await kv("set", { key: "browser.watch.history.w_seeded041", value: packed(seasons) });
  const history = (f) => f.getByTestId("watched-history");
  // A line that changed is said in words for a screen reader, and shown in one line with the old words struck through.
  const said = (f) => history(f).locator(".wh-say").evaluateAll((all) => all.map((x) => (x.querySelector(".sr-only") ?? x).textContent));
  const openHistory = async (f, title) => {
    // On the row once the page has changed, else in its menu.
    const row = rows(f).filter({ hasText: title }), there = row.getByRole("button", { name: /^Changes over time/ });
    await there.waitFor({ timeout: 2000 }).catch(() => undefined); // the list is read again when it is opened
    if (await there.count()) await there.click();
    else { await row.getByRole("button", { name: /^More for/ }).click(); await f.getByRole("menuitem", { name: "Changes over time" }).click(); }
    await history(f).locator(".wh-step").first().waitFor();
    await f.waitForTimeout(300);
  };
  await check("one watched page shows how it changed over time, in words", async () => {
    await openHistory(frame, "Winter concerts");
    assert.deepEqual(await said(frame), [
      "“Few tickets left” became “Sold out”, and 2 more changes", "“Buy tickets” became “Few tickets left”, and 1 more change", "“Seats from €24 to €60” became “Seats from €28 to €60”",
      "“Tickets go on sale on 3 December” became “Buy tickets”, and 1 more change", "“Tickets go on sale soon” became “Tickets go on sale on 3 December”", "How the page was at first"]);
    assert.equal(await fits(frame), 0);
    assert.equal(await history(frame).getByRole("button", { name: /^Copy this change/ }).count(), 5);
    await snap(win, "watch-history-light");
  });
  await check("any two versions are compared, by keyboard too", async () => {
    await history(frame).getByRole("button", { name: "Compare two versions" }).focus();
    await win.keyboard.press("Enter");
    await frame.waitForTimeout(200);
    assert.equal(await frame.evaluate(() => document.activeElement?.tagName), "SELECT");
    await history(frame).getByLabel("From", { exact: true }).selectOption({ index: 3 });
    await history(frame).locator(".wh-compare [role=status]", { hasText: "“Buy tickets” became" }).waitFor();
    await snap(win, "watch-history-compare-light");
    await history(frame).getByRole("button", { name: "Done" }).click();
    await history(frame).getByRole("button", { name: "Watched pages" }).click();
    await frame.waitForTimeout(200);
    assert.match(await frame.evaluate(() => document.activeElement?.textContent ?? ""), /Winter concerts/);
  });
  await check("a price shows its line and every step, and its history can be deleted and brought back", async () => {
    await openHistory(frame, "Desk lamp");
    assert.deepEqual((await said(frame)).map((x) => x.replace(/\.00/g, "")), ["The price went down to €59, from €79", "Can be bought again, at €79", "Sold out", "The price went down to €79, from €89", "How the page was at first"]);
    await snap(win, "watch-history-price-light");
    await history(frame).getByRole("button", { name: "Delete history" }).click();
    await history(frame).getByText("No changes yet").waitFor();
    assert.equal(await kv("get", { key: "browser.watch.history.w_seeded040" }), null);
    await snap(win, "watch-history-empty-light");
    await frame.getByRole("button", { name: "Undo" }).last().click();
    await history(frame).locator(".wh-step").nth(4).waitFor();
    await history(frame).getByRole("button", { name: "Watched pages" }).click();
  });
  await check("Page updates leads to each change of a page that changed more than once", async () => {
    const about = { id: "w_seeded041", url: "https://site41.example/page", title: "Winter concerts, City Hall", ask: "" };
    await kv("set", { key: "browser.watch.events", value: { v: 1, next: 3, events: [{ seq: 1, kind: "match", at: now - DAY, watch: about, quote: "Few tickets left" }, { seq: 2, kind: "match", at: now - DAY / 10, watch: about, quote: "Sold out" }] } });
    await goTo(frame, "mini://updates");
    await frame.getByRole("button", { name: "More for Winter concerts, City Hall" }).click();
    await snap(win, "watch-history-from-updates-light");
    await frame.getByRole("menuitem", { name: "Changes over time" }).click();
    await history(frame).locator(".wh-step").nth(5).waitFor();
  });
  await win.close();

  for (const [name, o] of [["dark", { theme: "dark" }], ["narrow-light", { w: 360, h: 640 }], ["narrow-dark", { theme: "dark", w: 360, h: 640 }]]) await check(`the list and the form in ${name}`, async () => {
    ({ page: win, frame } = await open(o));
    if (!(await rows(frame).count())) await goTo(frame, "mini://watched");
    await rows(frame).nth(4).waitFor();
    assert.equal(await fits(frame), 0);
    await snap(win, `watched-${name}`);
    await openHistory(frame, "Winter concerts");
    await history(frame).getByRole("button", { name: "Compare two versions" }).click();
    await frame.waitForTimeout(200);
    assert.equal(await fits(frame), 0);
    await snap(win, `watch-history-${name}`);
    await history(frame).getByRole("button", { name: "Done" }).click();
    await history(frame).getByRole("button", { name: "Watched pages" }).click();
    await frame.getByRole("button", { name: "Watch a page" }).click();
    await frame.getByLabel("Address of the page").fill("hall.example/tickets");
    await frame.getByText("Mini can read this page.").waitFor();
    await frame.getByLabel("What should Mini look for?").fill("buy it when tickets go on sale");
    await frame.getByText("Mini can look and tell you.").waitFor();
    assert.equal(await fits(frame), 0);
    await snap(win, `watch-form-${name}`);
    await win.close();
  });
} finally { await t.close(); }
// 404: the new tab page asks the Dashboard for its widgets, and no Dashboard is installed here. 502: the host could not ask a made-up
// site whether it may be shown in a frame (apps/browser/src/frameRefused.ts).
done(t.errors.filter((e) => !/status of (?:404|502)/.test(e)));
