// "Keep it up to date in Tables" against the real host (`--binary target/debug/mini` or MINI_E2E_BINARY): the panel in the Browser, the
// file that Tables' worker makes and brings up to date in Mini's own runtime, the line over the table, and what the person does meanwhile.
// A check of a page asks the public web, which a test must not lean on (link.test.ts has it), so the page is a made-up one in a second tab
// of the same Chrome, and the look at it is done here with the Browser's own reader. Everything after that goes through the host.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { browserMenuRow, check, done, setup, snap } from "./lib.mjs";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url))), APP = "dev.mini.browser", PAGE = "https://rates.example/today", FILE = "Rates today.csv";
// The Browser's reader of a page's tables, as it is.
const temp = mkdtempSync(join(tmpdir(), "page-table-")), reader = join(temp, "reader.mjs");
createRequire(createRequire(join(root, "package.json")).resolve("vite"))("esbuild").buildSync({ stdin: { contents: `export { readTables } from "./core/pageTables"; export { tablesOfHtml } from "./core/pageTablesHtml"; export { findTable, refOf } from "./watch/table/ref";`, resolveDir: join(root, "apps/browser/src"), loader: "ts" }, bundle: true, format: "esm", outfile: reader });
const { readTables, tablesOfHtml, findTable } = await import(pathToFileURL(reader));

const COLUMNS = ["Currency", "Buy", "Sell", "Day"], ROWS = [["US dollar", "84.10", "85.90", "24 Dec"], ["Euro", "91.20", "93.40", "24 Dec"], ["Pound", "107.00", "110.10", "24 Dec"], ["Yen", "0.5410", "0.5630", "24 Dec"], ["Franc", "95.00", "97.80", "24 Dec"], ["Dirham", "22.80", "23.50", "24 Dec"], ["Krona", "7.90", "8.30", "24 Dec"]];
const html = (rows = ROWS, columns = COLUMNS) => `<!doctype html><title>Money today</title><style>body{font:16px/1.5 system-ui;margin:24px auto;max-width:720px;color:#1d2433}table{border-collapse:collapse;width:100%}td,th{padding:6px 12px;border-bottom:1px solid #d5dae3;text-align:left}</style><h1>Rates today</h1><p>What our counters pay for money, every morning at nine.</p><table><caption>Rates today</caption><tr>${columns.map((c) => `<th>${c}</th>`).join("")}</tr>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</table>`;
const but = (f) => { const rows = ROWS.map((r) => [...r]); return f(rows) ?? rows; };

const t = await setup();
try {
  assert.ok(t.host.install, "page-table.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  for (const app of ["tables", "browser"]) await t.host.install(`dev.mini.${app}`);
  const api = async (at, body, token = t.host.shellToken) => (await fetch(`${t.host.url}/api/v1/${at}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) })).json();
  const run = async (action, input) => { const v = await api("actions/invoke", { action, input }); assert.equal(v.status, "ok", JSON.stringify(v)); return v.output; };
  const disk = (p) => join(t.host.workspace, p), text = (p = FILE) => readFileSync(disk(p), "utf8").replace(/^\ufeff/, ""), lines = (p) => text(p).split(/\r?\n/), line = (starts, p) => lines(p).find((l) => l.startsWith(starts));
  const until = async (ok, what) => { for (let i = 0; i < 60; i++) { if (ok()) return; await new Promise((r) => setTimeout(r, 200)); } assert.fail(what); };

  // What the Browser's worker does with a page it has read (watch/table/link.ts), with the page of this test.
  let now = html(), watch = null, clock = 0;
  const stamp = () => `2026-12-24 ${String(9 + Math.floor(clock / 60)).padStart(2, "0")}:${String(clock++ % 60).padStart(2, "0")}`;
  const payload = (table) => ({ columns: table.columns, header: table.header, rows: table.rows });
  const kv = async (op, body) => { const { token } = await api(`apps/${APP}/token`, {}); return api(`cap/storage.kv/${op}`, body, token); };
  const keep = async ({ url, title, table, take, every }) => {
    ({ watch } = await run("browser.watch.create.v1", { url, title, table, every, check: false }));
    const found = findTable(readTables(tablesOfHtml(now, PAGE)).tables, table);
    const { path, key } = await run("tables.page.start.v1", { id: watch.id, url, title, name: found.table.name, when: stamp(), table: payload(found.table), take });
    await kv("set", { key: `browser.watch.table.${watch.id}`, value: { v: 1, path, key, since: Date.now(), zone: "UTC", at: Date.now() } });
    return { path, key, watch };
  };
  const look = async (page, id = watch.id) => { now = page; return run("tables.page.update.v1", { id, when: stamp(), table: payload(findTable(readTables(tablesOfHtml(page, PAGE)).tables, watch.table).table) }); };

  const site = await t.browser.newPage({ viewport: { width: 900, height: 700 } });
  await site.route("https://rates.example/**", (r) => r.fulfill({ contentType: "text/html", body: now }));
  await site.goto(PAGE);
  const open = async (o = {}) => {
    const sockets = new Set(), loaded = () => { for (const ws of sockets) ws.send(JSON.stringify({ type: "webview.event", appId: APP, id: "wv_1", event: "loaded", url: site.url(), title: "Money today" })); };
    const engine = async (op, a) => {
      if (op === "create") { const say = () => (sockets.size ? setTimeout(loaded, 400) : setTimeout(say, 100)); say(); return { id: "wv_1", engine: "system", kind: "native" }; }
      if (op === "eval") return { result: await site.evaluate(a.script).catch(() => null) };
      if (op === "capture") return { mime: "image/png", data: (await site.screenshot()).toString("base64") };
      return op === "list" ? { webviews: [{ id: "wv_1" }] } : {};
    };
    return t.open(APP, { w: 900, h: 740, params: { url: PAGE }, ...o, onPage: (page) => {
      void page.routeWebSocket(/\/events/, (ws) => { ws.connectToServer(); sockets.add(ws); ws.onClose(() => sockets.delete(ws)); });
      const json = (route, body, status = 200) => route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
      void page.route("**/api/v1/cap/host.webview/*", async (route) => { const op = new URL(route.request().url()).pathname.split("/").pop(); await json(route, await engine(op, route.request().postDataJSON() ?? {})); });
      void page.route("**/api/v1/status", async (route) => { const r = await route.fetch(); await json(route, { ...(await r.json()), role: "desktop" }); });
      void page.route("**/api/v1/actions/invoke", async (route) => { const { action, input } = route.request().postDataJSON() ?? {}; return action === "browser.table.keep.v1" ? json(route, { status: "ok", output: await keep(input) }) : route.continue(); });
    } });
  };
  const panel = async (frame) => {
    await frame.getByRole("button", { name: "More", exact: true }).first().click();
    const all = frame.getByRole("menuitem", { name: "More…", exact: true });
    await frame.waitForTimeout(1200); if (await all.count()) await all.click();
    const g = frame.getByRole("menuitem", { name: "Save from this page" }); await g.waitFor(); if ((await g.getAttribute("aria-expanded")) !== "true") await g.click();
    await frame.getByRole("menuitem", { name: "Get a table from this page…" }).click();
    const d = frame.getByRole("dialog", { name: "Get a table from this page" }); await d.getByText("7 rows, 4 columns").waitFor(); return d;
  };

  await check("one tick in the panel makes a file that follows the page", async () => {
    const { page, frame } = await open(), d = await panel(frame);
    await d.locator("label", { hasText: "Keep it up to date in Tables" }).click();
    await d.getByText("Columns, notes and figures of your own stay.").waitFor();
    assert.equal(await d.getByRole("button", { name: "Copy as Markdown" }).count(), 0);
    await snap(page, "page-table-panel");
    await d.getByRole("button", { name: "Make the table" }).click();
    await until(() => { try { return line("Euro") === "Euro,91.20,93.40,24 Dec"; } catch { return false; } }, "no file");
    assert.equal(lines()[0], "Currency,Buy,Sell,Day");
    await page.close();
  });

  await check("a page with its columns moved, new figures, a new row and one that is gone: only that changes, and the line says so", async () => {
    const { page, frame } = await t.open("dev.mini.tables", { params: { path: FILE }, w: 1000, h: 640 });
    await frame.getByText("Follows “Rates today” on rates.example. Nothing changed up to").waitFor();
    const next = but((r) => { r[1][1] = "91.55"; r[4][2] = "98.10"; r.push(["Rand", "4.60", "4.90", "24 Dec"]); return r.filter((x) => x[0] !== "Yen"); });
    const said = await look(html(next.map(([a, b, c, d]) => [d, a, c, b]), ["Day", "Currency", "Sell", "Buy"]));
    assert.deepEqual({ ...said, at: 0 }, { path: FILE, at: 0, changed: 2, added: 1, gone: 1, back: 0, kept: 0 });
    assert.match(line("Euro"), /^Euro,91\.55,93\.40,24 Dec,2026-12-24 \d\d:\d\d Changed: Buy was 91\.20$/);
    assert.match(line("Yen"), /^Yen,0\.5410,0\.5630,24 Dec,.* Not on the page$/);
    assert.match(lines()[8], /^Rand,4\.60,4\.90,24 Dec,.* New$/);
    await frame.getByText(/2 rows changed, 1 new, 1 not on the page any more\./).waitFor();
    await frame.getByText("98.10").waitFor();
    await snap(page, "page-table-followed");
    await frame.getByRole("button", { name: "Show them" }).click();
    await frame.getByText("22.80").waitFor({ state: "detached" });
    for (const s of ["91.55", "98.10", "4.90"]) await frame.getByText(s).first().waitFor();
    await snap(page, "page-table-changes");
    await page.close();
  });

  await check("the person's own figure, column and order stay", async () => {
    // A note column in front, the pound's figure theirs, and the rows sorted another way.
    const [head, ...rows] = lines().filter(Boolean), own = rows.map((l) => (l.startsWith("Pound") ? l.replace("107.00", "106.00") : l)).sort();
    writeFileSync(disk(FILE), [`Note,${head}`, ...own.map((l) => `${l.startsWith("Euro") ? "\"for the trip, in May\"" : ""},${l}`)].join("\r\n"));
    const said = await look(html(but((r) => { r[2][1] = "108.00"; r[0][1] = "84.30"; r[1][1] = "91.55"; r[4][2] = "98.10"; r.push(["Rand", "4.60", "4.90", "24 Dec"]); return r.filter((x) => x[0] !== "Yen"); })));
    assert.equal(said.changed, 1); assert.equal(said.kept, 1);
    assert.match(line(",Pound"), /^,Pound,106\.00,.* Yours kept: Buy on the page is 108\.00$/);
    assert.match(line(",US dollar"), /^,US dollar,84\.30,/);
    assert.match(line('"for the trip, in May",Euro'), /91\.55/);
    assert.deepEqual(lines().filter(Boolean).slice(1).map((l) => l.replace(/^(?:"[^"]*")?,/, "").split(",")[0]), own.map((l) => l.split(",")[0]));
  });

  await check("while a change is not saved the page waits, and goes in by itself after the save", async () => {
    const { page, frame } = await t.open("dev.mini.tables", { params: { path: FILE }, w: 1000, h: 640 });
    await frame.getByText("8 rows", { exact: true }).first().waitFor(); // What "Show them" looked for is of an earlier change by now.
    await frame.getByText("for the trip, in May").dblclick();
    await page.keyboard.press("End"); await page.keyboard.type(" or June"); await page.keyboard.press("Enter");
    await page.waitForTimeout(1200);
    const before = text(), said = await look(html(but((r) => { r[1][1] = "92.00"; r[4][2] = "98.10"; })));
    assert.equal(said.why, "unsaved"); assert.equal(text(), before);
    await frame.getByText("The page's changes wait until you save them").waitFor();
    await snap(page, "page-table-waits");
    await page.keyboard.press(process.platform === "darwin" ? "Meta+s" : "Control+s");
    await until(() => /or June",Euro,92\.00/.test(text()), "the page's change did not go in after the save");
    await frame.getByText(/1 row changed|rows changed/).waitFor();
    await page.close();
  });

  await check("another page layout pauses it, in the file nothing changes, and it goes on when the person says so", async () => {
    const before = text(), other = html(but((r) => { r[5][1] = "22.95"; }), ["Currency", "We pay", "Sell", "Day"]);
    const { page, frame } = await t.open("dev.mini.tables", { params: { path: FILE }, w: 1000, h: 640 });
    assert.equal((await look(other)).why, "columns");
    await frame.getByText("This table is paused.").waitFor();
    await frame.getByText("The table on the page has no column “Buy” any more. It has “We pay” now.").waitFor();
    assert.equal(text(), before);
    await snap(page, "page-table-paused");
    await frame.getByRole("button", { name: "Go on with the page as it is now" }).click();
    await frame.getByText("This table is paused.").waitFor({ state: "detached" });
    // The column that is gone is the person's from now on.
    assert.equal(line(",Dirham").split(",")[2], "22.80");
    await page.close();
    for (const [name, o] of [["dark", { theme: "dark" }], ["narrow", { w: 380 }]]) {
      await look(html(ROWS, ["Currency", "We pay", "They pay", "Day"]));
      const v = await t.open("dev.mini.tables", { params: { path: FILE }, w: 1000, h: 640, ...o });
      await v.frame.getByText("This table is paused.").waitFor();
      assert.ok(await v.frame.evaluate(() => { const l = document.querySelector(".line"); return l.scrollWidth <= l.clientWidth; }), "the line is wider than the view");
      await snap(v.page, `page-table-paused-${name}`);
      await v.page.close();
    }
  });

  await check("Watched pages names the file, why it is paused, and has a panel for it", async () => {
    await kv("set", { key: `browser.watch.table.${watch.id}`, value: { v: 1, path: FILE, key: ["Currency"], since: 1, zone: "UTC", at: Date.now(), held: { words: "The table on the page has no column “Sell” any more. It has “They pay” now.", wait: false, anyway: true, since: Date.now(), told: true } } });
    const { page, frame } = await open();
    await frame.getByRole("button", { name: "More", exact: true }).first().click();
    await frame.waitForTimeout(1200);
    await (await browserMenuRow(frame, "Watched pages")).click();
    const row = frame.locator(".wp-row");
    await row.getByText("Rates today.csv is paused.").waitFor();
    await snap(page, "page-table-watched");
    await row.getByRole("button", { name: /^See why/ }).click();
    const d = frame.getByRole("dialog", { name: "Table kept up to date" });
    await d.getByText("Paused. The table on the page has no column “Sell” any more.").waitFor();
    await d.getByText("Rows go by").waitFor();
    await snap(page, "page-table-kept");
    await d.getByRole("button", { name: "Go on with the page as it is now" }).click();
    await d.getByText(/^Paused/).waitFor({ state: "detached" });
    await page.close();
  });

  await check("a file that was renamed is shown to Mini from the panel, and the table goes on in it", async () => {
    const moved = "Money for May.csv";
    renameSync(disk(FILE), disk(moved)); writeFileSync(disk("Cities.csv"), "City,Country\r\nOslo,Norway\r\n");
    const gone = await look(html(but((r) => { r[0][1] = "83.30"; }), ["Currency", "We pay", "They pay", "Day"]));
    assert.equal(gone.why, "gone");
    await kv("set", { key: `browser.watch.table.${watch.id}`, value: { v: 1, path: FILE, key: ["Currency"], since: 1, zone: "UTC", at: Date.now(), held: { words: gone.words, wait: false, lost: true, since: Date.now(), told: true } } });
    const { page, frame } = await open();
    // The check before left Watched pages open, in a tab that comes back.
    if (!(await frame.locator(".wp-row").waitFor({ timeout: 3000 }).then(() => true, () => false))) {
      await frame.getByRole("button", { name: "More", exact: true }).first().click();
      const all = frame.getByRole("menuitem", { name: "More…", exact: true });
      await frame.waitForTimeout(1200); if (await all.count()) await all.click();
      const lists = frame.getByRole("menuitem", { name: "Your lists" });
      if (await lists.count()) await lists.click();
      await frame.getByRole("menuitem", { name: "Watched pages" }).click();
    }
    await frame.locator(".wp-row").getByRole("button", { name: /^See why/ }).click();
    const d = frame.getByRole("dialog", { name: "Table kept up to date" }), list = frame.getByRole("dialog", { name: "Choose the file" });
    await d.getByRole("button", { name: "Choose the file…" }).click();
    await list.getByRole("button", { name: moved }).waitFor();
    await snap(page, "page-table-lost");
    await list.getByRole("button", { name: "Cities.csv" }).click();
    await d.getByText("Cities.csv does not hold the rows of this table.").waitFor();
    await d.getByRole("button", { name: "Choose the file…" }).click();
    await list.getByRole("button", { name: moved }).click();
    await d.getByText(moved).waitFor();
    const { value } = await kv("get", { key: `browser.watch.table.${watch.id}` });
    assert.equal(value.path, moved); assert.ok(!value.held?.lost, JSON.stringify(value));
    assert.ok(text(moved).includes("for the trip, in May or June"));
    renameSync(disk(moved), disk(FILE));
    await page.close();
  });

  await check("a colleague who saves the same file at the same time loses nothing", async () => {
    const { path } = await run("tables.page.start.v1", { id: "w_together", url: PAGE, title: "Money", name: "Together", when: stamp(), table: { columns: COLUMNS.slice(0, 3), rows: ROWS.map((r) => r.slice(0, 3)) } });
    writeFileSync(disk(path), text(path).split("\r\n").map((l, i) => (i ? l && `${l},` : `${l},Note`)).join("\r\n"));
    let notes = 0;
    for (let n = 1; n <= 20; n++) {
      const update = run("tables.page.update.v1", { id: "w_together", when: stamp(), table: { columns: COLUMNS.slice(0, 3), rows: ROWS.map((r, i) => (i === n % 7 ? [r[0], `${n}.50`, r[2]] : r.slice(0, 3))) } });
      await new Promise((r) => setTimeout(r, n * 3 % 40));
      const [head, ...rows] = text(path).split("\r\n"), at = head.split(",").indexOf("Note"), i = n % 7, cells = rows[i].split(",");
      cells[at] = `${cells[at]}n${n} `; rows[i] = cells.join(","); notes++;
      writeFileSync(disk(path), [head, ...rows].join("\r\n"));
      const said = await update;
      assert.ok(!said.why || said.wait, JSON.stringify(said));
    }
    const all = text(path);
    assert.equal(all.match(/n\d+ /g).length, notes, all);
    assert.equal(all.trim().split("\r\n").length, 8, all);
  });

  await check("figures that Excel wrote its own way are no edits, and new ones are written that way", async () => {
    const PRICES = [["Lamp", "$1,204.50"], ["Chair", "$80.00"], ["Desk", "$310.00"], ["Rug", "$45.00"], ["Vase", "$9.50"]], ask = (rows) => ({ columns: ["Item", "Price"], rows });
    const { path } = await run("tables.page.start.v1", { id: "w_styles", url: PAGE, title: "Shop", name: "Prices", when: stamp(), table: ask(PRICES) });
    writeFileSync(disk(path), "Item;Price\r\nLamp;1204,5\r\nChair;80\r\nDesk;310\r\nRug;45\r\nVase;9,5\r\n");
    const said = await run("tables.page.update.v1", { id: "w_styles", when: stamp(), table: ask([["Lamp", "$1,199.75"], ...PRICES.slice(1)]) });
    assert.equal(said.changed, 1); assert.equal(said.kept, 0);
    assert.match(line("Lamp", path), /^Lamp;1199,75;/);
    const euro = await run("tables.page.update.v1", { id: "w_styles", when: stamp(), table: ask(PRICES.map(([a, b]) => [a, b.replace("$", "€")])) });
    assert.equal(euro.why, "money"); assert.match(euro.words, /“Price” was in \$ on the page and is in € now/);
  });

  await check("the longest table the Browser reads is brought up to date in under 6 seconds", async () => {
    const rows = Array.from({ length: 2000 }, (_, i) => [`C${i}`, `Thing number ${i} of a long list`, `${(i * 1.37 + 1).toFixed(2)}`, `${i % 9} left`, "24 Dec", "Leeds"]), columns = ["Code", "Name", "Price", "Stock", "Day", "Shop"];
    const { path } = await run("tables.page.start.v1", { id: "w_longest", url: PAGE, title: "Shop", name: "Long list", when: stamp(), table: { columns, rows } });
    const from = Date.now(), said = await run("tables.page.update.v1", { id: "w_longest", when: stamp(), table: { columns, rows: rows.slice(10).map((r, i) => (i % 2 ? [r[0], r[1], "5.00", ...r.slice(3)] : r)).reverse() } }), ms = Date.now() - from;
    console.log(`    2,000 rows: ${ms} ms`);
    assert.deepEqual([said.changed, said.gone, lines(path).length], [995, 10, 2002]);
    assert.ok(ms < 6000, `${ms} ms`);
  });
} finally { await t.close(); rmSync(temp, { recursive: true, force: true }); }
done(t.errors.filter((e) => !/status of 404/.test(e)));
