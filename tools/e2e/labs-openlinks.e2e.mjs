#!/usr/bin/env node
// "Open links together" (Labs, core setting `labs.openlinks`; docs/design/open-links.md) in a running Mini: the real host, the built shell in
// headless Chrome, and Notes, the Browser and Schedule from their packages. A note's links are opened from its More menu as one tab
// group, the group leads back to the note, the same note opens the same group again with only its new link, a reload opens nothing twice, Undo
// closes what was opened, and an event in Schedule does the same. Made-up pages are served here; nothing goes to the internet.
//
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile CHROME=/path/to/chrome MINI_SHOTS=/tmp/shots \
//     node tools/e2e/labs-openlinks.e2e.mjs --binary target/debug/mini
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { check, done, setup, snap } from "./lib.mjs";

const NOTES = "dev.mini.notes", BROWSER = "dev.mini.browser", SCHEDULE = "dev.mini.schedule";
const PAGES = ["Lake house rooms", "Coach times", "Boat hire", "Tile museum", "Rain or shine", "Good coffee nearby", "Packing for two days", "The way home"];
const site = createServer((q, r) => {
  const n = Number(/^\/p(\d+)/.exec(q.url)?.[1] ?? 0), title = PAGES[n - 1] ?? "Page";
  r.setHeader("content-type", "text/html");
  r.end(`<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:18px/1.6 Georgia,serif;margin:48px;color:#222;background:#fbf8f2"><h1>${title}</h1><p>A page made for this check.</p>`);
});
await new Promise((ok) => site.listen(0, "127.0.0.1", ok));
const at = (n) => `http://127.0.0.1:${site.address().port}/p${n}`;
const line = (n) => (n % 2 ? `- [${PAGES[n - 1]}](${at(n)})` : `- ${PAGES[n - 1]}: ${at(n)}`);
const note = (n) => `# Trip plan\n\nTwo days by the lake, twelve people.\n\n${Array.from({ length: n }, (_, i) => line(i + 1)).join("\n")}\n\nNot a link to open: \`${at(99)}\``;

const t = await setup();
const call = async (method, path, body) => {
  const r = await fetch(t.host.url + path, { method, headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  assert.ok(r.ok, `${method} ${path}: ${r.status} ${text.slice(0, 200)}`);
  return JSON.parse(text);
};
const act = async (action, input = {}) => { const r = await call("POST", "/api/v1/actions/invoke", { action, input, waitMs: 20000 }); assert.equal(r.status, "ok", `${action}: ${JSON.stringify(r).slice(0, 300)}`); return r.output; };
const until = async (what, ok, ms = 15000) => { const end = Date.now() + ms; for (;;) { const v = await ok(); if (v) return v; if (Date.now() > end) assert.fail(`timed out: ${what}`); await new Promise((r) => setTimeout(r, 150)); } };
const lab = async (on) => { await call("PUT", "/api/v1/settings", { "labs.openlinks": on }); await new Promise((r) => setTimeout(r, 900)); };
const tabsNow = async () => (await act("browser.tabs.list.v1")).tabs;
// Which address was not found, for the list of problems at the end: Chrome's own line does not say.
const gone = [];
const refused = [];
/** The Browser asks a page's site whether it may be shown in a frame (apps/browser/src/frameRefused.ts). The host does not ask an address of this computer, and a made-up one gives no answer. */
const asksSite = (q) => q.url().endsWith("/cap/net.fetch/request") && q.postDataJSON()?.method === "HEAD";
let notesOff = false;
const inGroup = async (name) => (await tabsNow()).filter((x) => x.group === name);

try {
  for (const a of [NOTES, BROWSER, SCHEDULE]) await t.host.install(a);
  await act("notes.create.v1", { text: note(7) });
  const { page } = await t.open(NOTES, { shell: "Notes", w: 1240, h: 760 });
  // The two addresses the event names are answered here too.
  await page.route("https://*.lake.example/**", (r) => r.fulfill({ contentType: "text/html", body: "<!doctype html><title>Lake</title><h1>Lake</h1>" }));
  page.on("response", (r) => { if (asksSite(r.request())) return; if (r.status() === 401 || r.status() === 403) refused.push(`${notesOff ? "off" : "on"} ${r.request().method()} ${r.url().replace(t.host.url, "")}`); });
  page.on("response", (r) => { if (r.status() === 404) gone.push(`${r.url().replace(t.host.url, "")} ${(r.request().postData() ?? "").slice(0, 120)}`); });
  const viewOf = (app) => page.frames().find((f) => !f.isDetached() && f.url().includes(`/apps/${app}/`) && new URL(f.url()).searchParams.get("view") === "main");
  const bar = page.getByRole("complementary", { name: "Sidebar" });
  const openNotes = async () => { await page.getByRole("toolbar", { name: "Favourites and apps" }).getByRole("button", { name: "Notes", exact: true }).first().click(); await until("Notes in front", () => viewOf(NOTES)?.locator("#app > *").first().isVisible()); };
  const openMore = async () => {
    const f = viewOf(NOTES);
    if (!(await f.locator(".editor .editor-actions").isVisible().catch(() => false))) await f.locator('.item:has-text("Trip plan")').first().click();
    await f.locator('.editor .editor-actions button[aria-label="More"]').click();
    await f.getByRole("menu", { name: "More" }).waitFor();
    return f;
  };
  const heading = (name) => bar.locator(".th-ghead").filter({ hasText: name }).first();
  const row = (f) => f.getByRole("menuitem", { name: /^Open \d+ links together$/ });

  await check("off, the note's menu has no such row", async () => {
    const f = await openMore();
    assert.equal(await row(f).count(), 0);
    await page.keyboard.press("Escape");
  });

  await lab(true);
  await check("on, the row counts the note's links and opens them as one group, the first page in front", async () => {
    const f = await openMore();
    assert.equal(await row(f).textContent(), "Open 7 links together");
    await snap(page, "1-note-menu-light");
    await row(f).click();
    await until("seven tabs in the group", async () => (await inGroup("Trip plan")).length === 7);
    const group = await inGroup("Trip plan");
    assert.deepEqual(group.map((x) => x.url), [1, 2, 3, 4, 5, 6, 7].map(at));
    assert.equal(group.find((x) => x.active)?.url, at(1));
    assert.deepEqual(group.map((x) => !!x.sleeping), [false, true, true, true, true, true, true]);
    await until("the toast", () => viewOf(BROWSER).getByText("Opened 7 pages in Trip plan. The “…” menu takes you back.").isVisible());
    await snap(page, "2-group-light");
    await page.setViewportSize({ width: 352, height: 780 });
    await until("a narrow pane", async () => (await viewOf(BROWSER).evaluate(() => innerWidth)) <= 345);
    await snap(page, "2a-group-narrow");
    await page.setViewportSize({ width: 1280, height: 920 });
    // The sidebar's list of tabs has no heading for a group, so a tab's own menu has the way back too.
    await bar.getByText("Boat hire", { exact: true }).first().click({ button: "right" });
    await page.getByRole("menuitem", { name: "More…" }).click();
    await page.getByRole("menuitem", { name: "Back to Trip plan" }).waitFor();
    await snap(page, "2b-tab-menu-light");
    await page.keyboard.press("Escape");
  });

  await check("a reload opens nothing a second time", async () => {
    // The sidebar's Groups view from here on: there a group has a heading of its own.
    await page.evaluate(() => { localStorage.setItem("mini.sidebar.lensByApp", JSON.stringify({ "dev.mini.browser": "stacks", "dev.mini.notes": "stacks", "dev.mini.schedule": "stacks" })); });
    await page.reload();
    await bar.waitFor();
    await until("the Browser back", () => viewOf(BROWSER)?.locator("#app > *").first().isVisible().catch(() => false));
    await new Promise((r) => setTimeout(r, 2500));
    assert.equal((await inGroup("Trip plan")).length, 7);
    assert.equal((await tabsNow()).filter((x) => x.url.startsWith("http")).length, 7);
  });

  await check("the group's menu in the sidebar leads back to the note", async () => {
    const head = heading("Trip plan");
    await head.click({ button: "right" });
    const back = page.getByRole("menuitem", { name: "Back to Trip plan" });
    await back.waitFor();
    await snap(page, "3-group-menu-light");
    await back.click();
    await until("the note open again", () => viewOf(NOTES)?.locator(".editor .editor-actions").isVisible().catch(() => false));
    await snap(page, "4-back-in-the-note");
  });

  await check("the same note again brings that group forward with only its new link", async () => {
    await viewOf(NOTES).locator("textarea.body").fill(note(8));
    const f = await until("the row counts eight", async () => { const x = await openMore(); if ((await row(x).textContent()) === "Open 8 links together") return x; await page.keyboard.press("Escape"); return null; });
    await row(f).click();
    await until("eight tabs in the group", async () => (await inGroup("Trip plan")).length === 8);
    assert.equal((await tabsNow()).filter((x) => x.url.startsWith("http")).length, 8);
    await until("the toast", () => viewOf(BROWSER).getByText("Added 1 page to Trip plan.").isVisible());
    await snap(page, "5-added-light");
  });

  await check("Undo takes back only that page", async () => {
    await viewOf(BROWSER).getByRole("button", { name: "Undo", exact: true }).last().click();
    await until("seven tabs again", async () => (await inGroup("Trip plan")).length === 7);
  });

  await check("the Browser's own menu has the way back, also in the dark", async () => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.getByRole("toolbar", { name: "Page", exact: true }).getByRole("button", { name: "More", exact: true }).click();
    const back = page.getByRole("menuitem", { name: "Back to Trip plan" });
    await back.waitFor(); // in sight at once, not behind "More…": the first message says that this menu takes you back
    await snap(page, "6-page-menu-dark");
    await page.keyboard.press("Escape");
    await heading("Trip plan").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Back to Trip plan" }).waitFor();
    await snap(page, "7-group-menu-dark");
    await page.keyboard.press("Escape");
  });

  await check("an event in Schedule opens its links the same way, and the group leads back to the event", async () => {
    const d = new Date(), day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    await page.getByRole("button", { name: /All apps/ }).first().click();
    await page.getByRole("dialog").getByRole("button", { name: "Schedule", exact: true }).first().click();
    await until("Schedule", () => viewOf(SCHEDULE)?.locator("#app > *").first().isVisible().catch(() => false));
    // Schedule opens only https addresses from an event's notes, so these two are names answered by the route above.
    // Late in the day, because Schedule refuses a time that has passed.
    const time = d.getHours() * 60 + d.getMinutes() < 23 * 60 + 25 ? "23:30" : "23:55";
    const made = await act("schedule.event.create.v1", { title: "Lake planning", date: day, time, minutes: 5, notes: "Read https://agenda.lake.example/a and https://rooms.lake.example/b first" });
    assert.ok(made.created, JSON.stringify(made));
    const f = viewOf(SCHEDULE);
    await f.locator("[data-event]").filter({ hasText: "Lake planning" }).first().click();
    await f.getByRole("button", { name: "Open 2 links together" }).click();
    await f.getByRole("button", { name: "Open", exact: true }).click();
    await until("two tabs in the group", async () => (await inGroup("Lake planning")).length === 2);
    await heading("Lake planning").click({ button: "right" });
    await snap(page, "8-event-group-dark");
    // Start afresh, so the event is opened by the way back and not still open from before.
    await page.reload();
    await bar.waitFor();
    await heading("Lake planning").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Back to Lake planning" }).click();
    await until("the event open", () => viewOf(SCHEDULE)?.getByRole("dialog").getByText("Edit event").isVisible().catch(() => false));
    await snap(page, "9-back-in-the-event");
  });

  await check("in a pane 340 px wide the row, the toast and the way back are whole", async () => {
    await page.emulateMedia({ colorScheme: "light" });
    await openNotes();
    // The sidebar steps aside in a window this narrow, so the pane is nearly all of it.
    await page.setViewportSize({ width: 352, height: 780 });
    const width = await until("a narrow pane", async () => { const w = await viewOf(NOTES).evaluate(() => innerWidth); return w <= 345 ? w : null; });
    const f = await openMore();
    await snap(page, "10-note-menu-narrow");
    await row(f).click();
    await until("the toast", () => viewOf(BROWSER).getByText("Added 1 page to Trip plan.").isVisible());
    await snap(page, "11-toast-narrow");
    for (const x of [row(f), viewOf(BROWSER).getByText("Added 1 page to Trip plan.")]) { const b = await x.boundingBox().catch(() => null); assert.ok(!b || b.x + b.width <= width + 12, "nothing runs out of the pane"); }
    await viewOf(BROWSER).locator('.br-bar button[aria-label="More"]').click(); // the Browser has a bar of its own here
    await viewOf(BROWSER).getByRole("menuitem", { name: "Back to Trip plan" }).waitFor();
    await snap(page, "12-page-menu-narrow");
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 1280, height: 920 });
  });

  await check("with Notes turned off the way back says so in a plain sentence, and nothing else changes", async () => {
    notesOff = true;
    await call("POST", `/api/v1/apps/${NOTES}/disable`);
    await heading("Trip plan").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Back to Trip plan" }).click();
    const said = page.locator(".mini-toast:not(.hidden)").filter({ hasText: "Notes is turned off. Turn it on in the Library." });
    await said.waitFor();
    await snap(page, "13-app-off");
    assert.ok((await inGroup("Trip plan")).length >= 7);
    await call("POST", `/api/v1/apps/${NOTES}/enable`);
    notesOff = false;
  });

  await check("off again, the group stays and offers no way back", async () => {
    await lab(false);
    // The Browser hears of the switch a moment after it is saved, and the sidebar after that.
    let left = 1;
    for (let i = 0; left && i < 20; i++) {
      await heading("Trip plan").click({ button: "right" });
      await page.getByRole("menuitem", { name: "Ungroup" }).waitFor();
      left = await page.getByRole("menuitem", { name: /^Back to/ }).count();
      await page.keyboard.press("Escape");
      if (left) await page.waitForTimeout(250);
    }
    assert.equal(left, 0);
  });
} finally { await t.close().catch(() => {}); site.close(); }
// The Browser's start page asks the Dashboard for its widgets, which is not installed here.
// Notes' own view, still open when Notes is turned off above, hears that the apps changed and asks for them with a key that has ended,
// and is refused a new one.
const known = (e) => /status of 502/.test(e) || (/status of 404/.test(e) && gone.every((g) => g.includes('"action":"dashboard.widgets.read.v1"')))
  || (e.startsWith(`[${NOTES}]`) && /status of 40[13]/.test(e) && refused.every((g) => g === "off GET /api/v1/apps?context=current" || g === `off POST /api/v1/apps/${NOTES}/token`));
if (refused.length) console.log("  refused:", [...new Set(refused)].join(", "));
done(t.errors.filter((e) => !known(e)));
