// End-to-end check of the Browser's lab "Add from a page" (`labsPageOffers`) against the real Mini host. Every page and person in
// it is made up. Two parts:
//   1. The panel, in the fake shell. It has no native page, so `host.webview` is answered here by a second page of the same Chrome
//      (as in labs-guide.e2e.mjs): the scripts and what they find are real.
//   2. Handing on, in Mini's own shell with the Chromium engine: Schedule, Tables, Cookbook, People and Trips fill their own
//      forms, and Schedule leads back to the page. That part is skipped, and says so, when there is no packed engine or no built shell.
// `--binary <mini>` or MINI_E2E_BINARY; CHROME for the engine; pictures go to MINI_SHOTS.
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromePath } from "../chrome-path.mjs";
import { check, done, setup, snap } from "./lib.mjs";

/** The menu's tools for a page wait in named groups, and a group a person opened stays open the next time. */
const saveGroup = async (on) => { const g = on.getByRole("menuitem", { name: "Save from this page" }); await g.waitFor(); if ((await g.getAttribute("aria-expanded")) !== "true") await g.click(); };

const root = resolve(fileURLToPath(new URL("../..", import.meta.url))), APP = "dev.mini.browser", CHROMIUM = "dev.mini.engine.chromium";
const fixture = (name) => readFileSync(join(root, "apps/browser/src/test-support/offers", `${name}.html`), "utf8").replace("<head>", `<head><style>body{font:16px/1.5 system-ui;margin:0 auto;max-width:760px;padding:24px;color:#1d2433}table{border-collapse:collapse}td,th{padding:4px 12px;border:1px solid #d5dae3;text-align:left}</style>`);
const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const talks = ["Boats of the old quay", "Bread without a tin", "Knots for beginners", "Reading the tide tables", "A walk along the sea wall", "Mending nets", "Songs of the harbour", "Lanterns after dark", "How the lock works", "Birds of the estuary", "Painting water", "The ferry that never sailed"];
const PAGES = {
  "/event": fixture("event").replaceAll("2027-03-27", day(24)).replace("Sat 27 March, ", ""), "/recipe": fixture("recipe"), "/contact": fixture("contact"),
  "/nothing": "<!doctype html><title>Tides</title><h1>Tides</h1><p>They come and they go.</p>",
  "/programme": `<!doctype html><title>Harbour week</title><h1>Harbour week</h1><p>Twelve talks by the water.</p><script type="application/ld+json">${JSON.stringify({ "@type": "ItemList", itemListElement: talks.map((name, i) => ({ item: { "@type": "Event", name, startDate: `${day(i * 2 - 5)}T18:30`, endDate: `${day(i * 2 - 5)}T20:00`, location: { "@type": "Place", name: i % 2 ? "Boat House" : "Harbour Hall", address: "Quay Street, Leeds" } } })) })}</script>`,
};
const respond = (path) => PAGES[path] ?? "<!doctype html><title>None</title>";

// ---------------------------------------------------------------- 1. the panel
const panelPart = async () => {
  const t = await setup();
  try {
    assert.ok(t.host.install, "labs-pageoffers.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
    for (const a of ["dev.mini.cookbook", "dev.mini.people", "dev.mini.trips", "dev.mini.notes", "dev.mini.schedule", "dev.mini.tables", "dev.mini.teamboard"]) await t.host.install(a);
    const site = await t.browser.newPage({ viewport: { width: 900, height: 700 } });
    await site.route("https://hall.example/**", (r) => r.fulfill({ contentType: "text/html", body: respond(new URL(r.request().url()).pathname) }));
    let looks = 0;
    // The engine says when a page has loaded on Mini's event socket; so does this one, on the same socket, beside the host's own words.
    const sockets = new Set(), loaded = () => { for (const ws of sockets) ws.send(JSON.stringify({ type: "webview.event", appId: APP, id: "wv_1", event: "loaded", url: site.url(), title: "" })); };
    const engine = async (op, a) => {
      if (op === "create") { const say = () => (sockets.size ? setTimeout(loaded, 400) : setTimeout(say, 100)); say(); }
      if (op === "create") return { id: "wv_1", engine: "system", kind: "native" };
      if (op === "eval") { if (a.script.includes("ld+json") && a.script.includes("recipeInstructions")) looks++; return { result: await site.evaluate(a.script).catch(() => null) }; }
      if (op === "capture") return { mime: "image/png", data: (await site.screenshot()).toString("base64") };
      return op === "list" ? { webviews: [{ id: "wv_1" }] } : {};
    };
    // Each check starts with a Browser that has no tabs: the ones before it closed without a word, still holding theirs.
    const forget = async () => {
      const ask = async (at, body, token) => (await fetch(`${t.host.url}/api/v1/${at}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) })).json();
      const { token } = await ask(`apps/${APP}/token`, {}, t.host.shellToken), { keys = [] } = await ask("cap/storage.kv/list", { prefix: "" }, token);
      for (const key of keys) await ask("cap/storage.kv/delete", { key }, token);
    };
    const open = async (path, o = {}) => {
      await t.host.install(APP); await forget();
      const url = `https://hall.example${path}`;
      await site.goto(url);
      return t.open(APP, { w: 900, h: 720, settings: { labsPageOffers: true }, params: { url }, ...o, onPage: (page) => {
        sockets.clear();
        void page.routeWebSocket(/\/events/, (ws) => { ws.connectToServer(); sockets.add(ws); ws.onClose(() => sockets.delete(ws)); });
        const json = (route, body, status = 200) => route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
        void page.route("**/api/v1/cap/host.webview/*", async (route) => { const op = new URL(route.request().url()).pathname.split("/").pop(); await json(route, await engine(op, route.request().postDataJSON() ?? {})); });
        void page.route("**/api/v1/status", async (route) => { const r = await route.fetch(); await json(route, { ...(await r.json()), role: "desktop" }); });
      } });
    };
    const more = async (frame) => { await frame.getByRole("button", { name: "More", exact: true }).first().click(); const all = frame.getByRole("menuitem", { name: "More…", exact: true }); await frame.waitForTimeout(1200); if (await all.count()) await all.click(); await saveGroup(frame); await frame.getByRole("menuitem", { name: "Get a table from this page…" }).waitFor(); };
    const panel = async (frame) => { await more(frame); await frame.getByRole("menuitem", { name: "Add from this page…" }).click(); const d = frame.getByRole("dialog", { name: "Add from this page" }); await d.waitFor(); return d; };

    await check("switch off: no row in the menu", async () => {
      const { page, frame } = await open("/event", { settings: {} });
      await more(frame);
      assert.equal(await frame.getByRole("menuitem", { name: "Add from this page…" }).count(), 0);
      assert.equal(looks, 0);
      await page.close();
    });
    await check("nothing is read before the panel opens; an event can go to the schedule and onto a task; the lab beside it has the row beside it", async () => {
      const { page, frame } = await open("/event", { settings: { labsPageOffers: true, labsCollect: true } });
      await more(frame);
      const rows = await frame.getByRole("menuitem").allTextContents(), at = rows.findIndex((x) => x.includes("Add from this page…"));
      assert.match(rows[at - 1], /Save what’s on this page…/); await snap(page, "offers-menu"); await page.keyboard.press("Escape"); assert.equal(looks, 0);
      const d = await panel(frame);
      await d.getByText("Spring workshop").waitFor();
      assert.equal(looks, 1);
      assert.match(await d.textContent(), /Harbour Hall, 1 Quay Street, Leeds, LS1 1AA/);
      await d.getByRole("button", { name: "Add to schedule: Spring workshop" }).waitFor(); await d.getByRole("button", { name: /Add to a task/ }).waitFor();
      await d.getByRole("button", { name: "Copy Spring workshop" }).waitFor();
      await snap(page, "offers-event-light");
      await page.close();
    });
    for (const [theme, w, name] of [["light", 900, "light"], ["dark", 900, "dark"], ["light", 340, "narrow"], ["dark", 340, "narrow-dark"]]) await check(`a contact page, ${name}`, async () => {
      const { page, frame } = await open("/contact", { theme, w });
      const d = await panel(frame);
      await d.getByRole("button", { name: "Add to People: Maya Lind" }).waitFor();
      assert.deepEqual(await d.locator("h3").allTextContents(), ["People and businesses", "Place", "Table"]);
      assert.equal(await d.getByRole("button", { name: "Add to a trip: Market stall" }).count(), 1);
      for (const b of ["Open in Tables", "Save to Notes"]) assert.equal(await d.getByRole("button", { name: `${b}: Opening hours` }).count(), 1);
      await snap(page, `offers-contact-${name}`);
      await d.locator(".po-row").last().scrollIntoViewIfNeeded(); await snap(page, `offers-contact-${name}-end`);
      await page.close();
    });
    for (const [w, name] of [[900, "wide"], [340, "narrow"]]) await check(`a programme, ${name}: the next first, what is over folded, and a field that narrows it`, async () => {
      const { page, frame } = await open("/programme", { w });
      const d = await panel(frame);
      await d.getByText("already over").waitFor();
      assert.match(await d.locator(".po-row strong").first().textContent(), /Reading the tide tables|A walk along/);
      await snap(page, `offers-programme-${name}`);
      await d.getByRole("searchbox").fill("boat"); await d.getByText(/of 12/).waitFor();
      await snap(page, `offers-programme-${name}-found`);
      await d.getByRole("searchbox").fill("zebra"); await d.getByText("Nothing in this list has those words.").waitFor();
      await page.close();
    });
    await check("a private tab: everything can be copied, nothing can be handed on, and the panel says so", async () => {
      const { page, frame } = await open("/contact");
      await frame.getByRole("button", { name: "More", exact: true }).first().click(); await frame.getByRole("menuitem", { name: /New private tab/ }).click(); await page.waitForTimeout(800);
      const field = frame.getByRole("combobox", { name: "Address and search" }).first();
      if (!(await field.isVisible().catch(() => false))) await frame.getByRole("button", { name: /^Address|Search or type an address/ }).first().click();
      await field.fill("https://hall.example/contact"); await field.press("Enter"); await page.waitForTimeout(2500);
      const d = await panel(frame);
      await d.getByRole("button", { name: "Copy Maya Lind" }).waitFor();
      assert.match(await d.textContent(), /In a private tab you can copy these, but not send them to another app\./);
      assert.equal(await d.getByRole("button", { name: /Add to|Save to/ }).count(), 0);
      await snap(page, "offers-private");
      await page.close();
    });
    await check("a recipe, dark, and a page with nothing", async () => {
      const a = await open("/recipe", { theme: "dark" }), d = await panel(a.frame);
      await d.getByRole("button", { name: "Save as a dish: Lemon tart" }).waitFor();
      await d.getByRole("button", { name: "Copy Lemon tart" }).click(); await d.getByText("Copied “Lemon tart”.").waitFor();
      await snap(a.page, "offers-recipe-dark"); await a.page.close();
      const b = await open("/nothing"), e = await panel(b.frame);
      await e.getByText("Nothing on this page that Mini can hand on", { exact: true }).waitFor();
      await snap(b.page, "offers-nothing"); await b.page.close();
    });
  } finally { await t.close(); }
  return t.errors;
};

// ---------------------------------------------------------------- 2. handing on
const handPart = async () => {
  const from = join(root, "packages/.local"), dir = mkdtempSync(join(tmpdir(), "mini-offers-")), need = [`${CHROMIUM}.minipkg`];
  if (!process.env.MINI_DEV_UI || !need.every((f) => existsSync(join(from, f)))) { console.log("  skip handing on: it needs MINI_DEV_UI (the built shell) and the packed Chromium engine"); return []; }
  process.env.MINI_ENGINE_LOCAL_DEV_MINI_ENGINE_CHROMIUM ??= chromePath();
  process.once("exit", () => rmSync(dir, { recursive: true, force: true }));
  const { unzipSync, zipSync, strFromU8, strToU8 } = createRequire(new URL("../../sdk/js/package.json", import.meta.url))("fflate");
  for (const a of [APP, "dev.mini.cookbook", "dev.mini.people", "dev.mini.trips", "dev.mini.notes", "dev.mini.schedule", "dev.mini.tables", "dev.mini.teamboard"]) copyFileSync(join(from, `${a}.minipkg`), join(dir, `${a}.minipkg`));
  const patched = (file, fn) => { const z = unzipSync(readFileSync(join(from, file))), m = JSON.parse(strFromU8(z["manifest.json"])); fn(m); z["manifest.json"] = strToU8(JSON.stringify(m)); writeFileSync(join(dir, file), zipSync(z)); };
  // The engine pack is dated today, as labs-pagecheck.e2e.mjs explains: it only opens this script's own localhost pages.
  patched(need[0], (m) => { m.engine.minUpstream = new Date().toISOString().slice(0, 10); });

  const srv = createServer((q, s) => { s.writeHead(200, { "content-type": "text/html; charset=utf-8" }); s.end(respond(new URL(q.url, "http://x").pathname)); });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  const base = `http://localhost:${srv.address().port}`, t = await setup({ packageDir: dir });
  const call = async (method, path, body) => { const r = await fetch(t.host.url + path, { method, headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }); return r.json().catch(() => null); };
  try {
    for (const a of [CHROMIUM, "dev.mini.cookbook", "dev.mini.people", "dev.mini.trips", "dev.mini.notes", "dev.mini.schedule", "dev.mini.tables", "dev.mini.teamboard"]) await t.host.install(a);
    const chosen = await call("PUT", "/api/v1/settings", { "browser.engine": CHROMIUM });
    assert.equal(chosen?.error, undefined, JSON.stringify(chosen).slice(0, 300));
    await t.host.install(APP); await call("PUT", `/api/v1/apps/${APP}/settings`, { labsPageOffers: true });
    const sent = [];
    const { page, frame } = await t.open(APP, { shell: "Browser", w: 1360, h: 820, onPage: (p) => p.on("request", (r) => { if (r.url().endsWith("/api/v1/intents/deliver")) sent.push(r.postDataJSON()); }) });
    await page.getByRole("button", { name: "Skip for now" }).click({ timeout: 1500 }).catch(() => {});
    const inApp = (app) => page.frames().find((f) => f.url().includes(app));
    const go = async (path) => {
      for (let n = 0; ; n++) {
        await page.getByRole("button", { name: /^Address|Search or type an address/ }).first().click({ timeout: 4000 });
        const field = page.getByRole("combobox", { name: "Address and search" }).first();
        await field.waitFor({ timeout: 4000 }); await field.fill(base + path); await page.waitForTimeout(400); await field.press("Enter"); await page.waitForTimeout(3000);
        if ((await page.getByRole("button", { name: /^Address: localhost/ }).count()) > 0) return;
        if (n === 2) { await snap(page, "offers-did-not-go"); assert.fail(`the Browser did not go to ${path}`); }
      }
    };
    const panel = async () => {
      await page.getByRole("button", { name: "More", exact: true }).first().click(); await page.waitForTimeout(400);
      const item = page.getByRole("menuitem", { name: "Add from this page…" });
      if (!(await item.count())) await page.getByRole("menuitem", { name: "More…", exact: true }).click();
      if (!(await item.count())) await saveGroup(page);
      await item.first().click(); const d = frame.getByRole("dialog", { name: "Add from this page" }); await d.waitFor(); return d;
    };
    /** Press a row's button, then the app in Mini's own chooser. */
    const give = async (path, button, app, shot) => {
      await go(path); const d = await panel();
      await d.getByRole("button", { name: button }).click();
      const chooser = page.getByRole("dialog").filter({ hasText: app }).first(); await chooser.waitFor();
      if (shot) await snap(page, shot);
      await chooser.getByRole("option").filter({ hasText: app }).first().click();
      await page.waitForTimeout(2500);
      return sent.at(-1);
    };
    const back = async () => { await page.getByRole("button", { name: "Browser", exact: true }).first().click().catch(() => {}); await page.waitForTimeout(800); await frame.getByRole("dialog", { name: "Add from this page" }).getByRole("button", { name: "Close" }).last().click({ timeout: 1500 }).catch(() => {}); };

    await check("a recipe reaches Cookbook's own form, filled in", async () => {
      const s = await give("/recipe", "Save as a dish: Lemon tart", "Cookbook", "offers-hand-chooser");
      assert.deepEqual(Object.keys(s.data).sort(), ["app", "back", "text", "title", "url"]);
      const f = inApp("cookbook"); await f.getByRole("heading", { name: "Save as a dish" }).waitFor();
      await snap(page, "offers-hand-cookbook");
      assert.match(await f.locator("body").evaluate((b) => [...b.querySelectorAll("input,textarea")].map((x) => x.value).join("\n")), /Lemon tart[\s\S]*200 g plain flour[\s\S]*Whisk the eggs/);
    });
    await check("a person reaches People's Add page, read as name, role, mail and phone", async () => {
      await back(); await give("/contact", "Add to People: Tom Okoro", "People");
      const f = inApp("people"); await f.getByText("tom@bakery.example").first().waitFor();
      await snap(page, "offers-hand-people");
    });
    await check("a place reaches Trips", async () => {
      await back(); await give("/contact", "Add to a trip: Market stall", "Trips");
      // With no trip yet, Trips asks for one first; the place comes after it.
      const f = inApp("trips"), first = f.getByRole("dialog", { name: "Add trip" }); await first.waitFor();
      await first.getByLabel("Name").fill("A weekend in Leeds"); await first.getByText("Not sure yet").click(); await first.getByRole("button", { name: "Add trip" }).click();
      await f.getByRole("button", { name: "Read the text" }).click();
      const booking = f.getByRole("dialog", { name: "Check the booking" }); await booking.waitFor();
      assert.match(await booking.evaluate((b) => [...b.querySelectorAll("input,textarea")].map((x) => x.value).join("\n")), /Market stall[\s\S]*Stall 14, Market Hall, Vicar Lane, Leeds LS2 7HY/);
      await snap(page, "offers-hand-trips");
    });
    const values = (f) => f.locator("body").evaluate((b) => [...b.querySelectorAll("input,textarea")].map((x) => x.value).join("\n"));
    /** A press that needs no chooser: one app here takes such a thing. */
    const direct = async (path, button) => { await go(path); const d = await panel(); await d.getByRole("button", { name: button }).click(); await page.waitForTimeout(2500); return sent.at(-1); };
    const again = async () => { await page.getByRole("button", { name: "Browser", exact: true }).first().click(); await page.waitForTimeout(800); return frame.getByRole("dialog", { name: "Add from this page" }); };
    const toSchedule = async () => { await page.getByRole("button", { name: /^Schedule/ }).first().click(); await page.waitForTimeout(1000); };
    for (const theme of ["light", "dark"]) await check(`an event fills Schedule's own form, ${theme}: title, day, hours, place and the page; the row says where it went`, async () => {
      await back(); await page.emulateMedia({ colorScheme: theme });
      const s = await direct("/event", "Add to schedule: Spring workshop");
      assert.equal(s.intent, "create.event");
      assert.deepEqual(Object.keys(s.data).sort(), ["back", "end", "notes", "start", "title", "url"]);
      assert.deepEqual([s.data.title, s.data.start, s.data.end], ["Spring workshop", `${day(24)}T10:00`, `${day(24)}T12:00`]);
      assert.deepEqual(s.data.back, { view: "main", params: { url: `${base}/event`, quote: "Spring workshop" } });
      const f = inApp("schedule"), form = f.getByRole("dialog").first(); await form.waitFor();
      await snap(page, `offers-hand-schedule-${theme}`);
      const v = await values(f); console.log(`    Schedule's form: ${JSON.stringify(v)}`);
      for (const w of ["Spring workshop", "Harbour Hall, 1 Quay Street", `${base}/event`]) assert.ok(v.includes(w), `${w} is not in the form`);
      const d = await again(); await d.getByText("Opened in Schedule").waitFor(); await snap(page, `offers-went-${theme}`);
      // One form at a time: the next event waits for this one to be closed.
      if (theme === "light") { await toSchedule(); await form.getByRole("button", { name: "Cancel" }).click(); await form.waitFor({ state: "hidden" }); }
    });
    await check("\"From Browser\" on Schedule's form leads back to the page, after the tab has gone elsewhere", async () => {
      await back(); await go("/nothing"); await toSchedule();
      await inApp("schedule").getByRole("button", { name: /From Browser/ }).first().click(); await page.waitForTimeout(2500);
      await snap(page, "offers-back");
      await page.getByText("Spring workshop · Harbour Hall").first().waitFor({ timeout: 5000 });
    });
    await check("a table opens in Tables, whole, with where it is from", async () => {
      await back(); const s = await direct("/contact", "Open in Tables: Opening hours");
      assert.equal(s.intent, "open.table"); assert.deepEqual(Object.keys(s.data).sort(), ["columns", "name", "rows", "source"]);
      const f = inApp("tables"); await f.getByText("Opening hours").first().waitFor(); await page.waitForTimeout(800);
      await snap(page, "offers-hand-tables");
      const d = await again(); await d.getByText("Opened in Tables").waitFor(); await snap(page, "offers-went-tables");
    });
    await check("an event's page goes on a task: Board asks which", async () => {
      await back(); const s = await direct("/event", /Add to a task… Spring workshop/);
      assert.equal(s.intent, "task.link"); assert.deepEqual(s.data, { title: "Spring workshop", back: { view: "main", params: { url: `${base}/event` } } });
      await snap(page, "offers-hand-board");
    });
  } finally { await t.close(); srv.close(); }
  return t.errors;
};
const only = process.argv.includes("--panel") ? "panel" : process.argv.includes("--hand") ? "hand" : "";
const errors = [...(only === "hand" ? [] : await panelPart()), ...(only === "panel" ? [] : await handPart())];
// Not this lab's: the fake shell's frame may not use the clipboard (the copy command does it), Chrome's note about a field that takes
// the focus in a frame, and Mini's own calls about an app that is not installed here and an engine page that is just being hidden.
done(errors.filter((e) => !/Clipboard API has been blocked|Blocked autofocusing|focus-without-user-activation|status of (?:404|502)/.test(e)));
