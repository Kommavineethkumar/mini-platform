// Editor Labs "Look inside a database file" (labsDatabase) against the real host: a shop's database that a second process keeps
// open and writes to (WAL mode), its tables, a value that leads to another row, what points at a row, what changed between Start
// and Stop, a query, files that are no database, and the switch off. The view only reads: the file's own bytes are checked too.
//
//   node tools/build-js.mjs && MINI_SHOTS=/tmp/shots/db node tools/e2e/labs-database.e2e.mjs --binary target/debug/mini
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
if (!t.host.binary) { console.log("needs the real host: pass --binary"); await t.close(); process.exit(1); }
const EDITOR = "dev.mini.editor", ON = { labsDatabase: true };
const at = (name) => join(t.host.workspace, name);
const until = async (what, fn) => { for (let i = 0; i < 120; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 100)); } assert.fail(`timed out: ${what}`); };

/** The program that owns a database: a process of its own that holds the file open and runs what it is told. */
function program(file) {
  const child = spawn(process.execPath, ["--no-warnings", "-e", `
    const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync(process.argv[1]);
    let left = "";
    process.stdin.on("data", (d) => { left += d; const parts = left.split("\\0"); left = parts.pop(); for (const p of parts) { try { db.exec(p); console.log("ok"); } catch (e) { console.log("no " + e.message); } } });
    process.stdin.on("end", () => { db.close(); });
  `, file], { stdio: ["pipe", "pipe", "inherit"] });
  const waiting = [];
  child.stdout.on("data", (d) => { for (const line of String(d).split("\n").filter(Boolean)) waiting.shift()?.(line); });
  return { sql: async (text) => { const said = new Promise((r) => waiting.push(r)); child.stdin.write(`${text}\0`); assert.equal(await said, "ok"); }, end: () => new Promise((r) => { child.once("exit", r); child.stdin.end(); }) };
}

const PNG = (r, g, b) => { // a small picture of one colour with a lighter corner
  const zlib = require_("node:zlib"), w = 24, h = 24, raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * (w * 3 + 1) + 1 + x * 3, k = x + y < 20 ? 40 : 0; raw[i] = Math.min(255, r + k); raw[i + 1] = Math.min(255, g + k); raw[i + 2] = Math.min(255, b + k); }
  const chunk = (type, data) => { const len = Buffer.alloc(4), crc = Buffer.alloc(4), body = Buffer.concat([Buffer.from(type), data]); len.writeUInt32BE(data.length); crc.writeUInt32BE(zlib.crc32(body)); return Buffer.concat([len, body, crc]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]).toString("hex");
};
const { createRequire } = await import("node:module");
const require_ = createRequire(import.meta.url);

const NAMES = ["Asha Rao", "Ben Okafor", "Chen Wei", "Dina Haddad", "Emil Sørensen", "Farah Aziz", "Goran Petrović", "Hana Kim", "Ivan Novak", "Julia Costa", "Kofi Mensah", "Lucía Vega"], CITIES = ["Chennai", "Lagos", "Taipei", "Amman", "Aarhus", "Lahore"];
const DAY = Date.UTC(2026, 11, 20, 8);
const shop = program(at("shop.db"));
await shop.sql(`PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0;
CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE, city TEXT, is_member INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE products (id INTEGER PRIMARY KEY, sku TEXT NOT NULL UNIQUE, title TEXT NOT NULL, price REAL NOT NULL, photo BLOB, details TEXT);
CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customers(id), status TEXT NOT NULL, total REAL NOT NULL, note TEXT, placed_at INTEGER NOT NULL);
CREATE TABLE order_items (id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id), product_id INTEGER NOT NULL, quantity INTEGER NOT NULL);
CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, customer_id INTEGER, last_seen_at INTEGER) WITHOUT ROWID;
CREATE TABLE carts (id INTEGER PRIMARY KEY, customer_id INTEGER, updated_at INTEGER);
CREATE TABLE schema_migrations (version TEXT PRIMARY KEY); INSERT INTO schema_migrations VALUES ('0001'), ('0002');
CREATE VIEW open_orders AS SELECT id, customer_id, total FROM orders WHERE status = 'open';
CREATE INDEX orders_by_customer ON orders(customer_id);`);
await shop.sql(`BEGIN; ${NAMES.map((n, i) => `INSERT INTO customers VALUES (${i + 1}, '${n}', '${n.split(" ")[0].toLowerCase().normalize("NFD").replace(/[^a-z]/g, "")}@example.com', ${i === 7 ? "NULL" : `'${CITIES[i % CITIES.length]}'`}, ${i % 3 === 0 ? 1 : 0}, ${DAY - i * 86_400_000 * 9});`).join("")}
${[["TEA-01", "Green tea", 4.5, [60, 140, 90]], ["CUP-02", "Stoneware cup", 18, [190, 120, 80]], ["POT-03", "Iron teapot", 64, [70, 80, 100]], ["TIN-04", "Storage tin", 12.25, [200, 160, 60]]].map(([sku, title, price, c], i) => `INSERT INTO products VALUES (${i + 1}, '${sku}', '${title}', ${price}, x'${PNG(...c)}', '${JSON.stringify({ origin: CITIES[i], weight: { grams: 100 * (i + 1) }, tags: ["kitchen", "gift"] })}');`).join("")}
WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n WHERE x < 12480) INSERT INTO orders SELECT x, 1 + (x * 7919) % 12, CASE x % 5 WHEN 0 THEN 'open' WHEN 1 THEN 'returned' ELSE 'paid' END, round(4.5 + (x * 37) % 240, 2), CASE WHEN x % 11 = 0 THEN 'Leave at the door' END, ${DAY - 12480 * 60_000} + x * 60000 FROM n;
WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n WHERE x < 20000) INSERT INTO order_items SELECT x, 1 + (x * 31) % 12480, 1 + x % 4, 1 + x % 3 FROM n;
INSERT INTO sessions VALUES ('9f2c', 1, ${DAY}), ('b771', 3, ${DAY - 5e6}); COMMIT;`);

writeFileSync(at("notes.db"), "These are only words.\n");
writeFileSync(at("vault.db"), Buffer.concat(Array.from({ length: 256 }, (_, i) => createHash("sha256").update(String(i)).digest())));
{ const p = program(at("renamed.bin")); await p.sql("CREATE TABLE things (id INTEGER PRIMARY KEY, label TEXT); INSERT INTO things VALUES (1, 'one')"); await p.end(); }
{ const p = program(at("torn.sqlite")); await p.sql("CREATE TABLE logs (id INTEGER PRIMARY KEY, line TEXT); WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n WHERE x < 4000) INSERT INTO logs SELECT x, 'a line of the log, number ' || x FROM n; CREATE TABLE fine (id INTEGER PRIMARY KEY); INSERT INTO fine VALUES (1)"); await p.end(); const b = readFileSync(at("torn.sqlite")); b.fill(0x5a, b.length / 2, b.length - 8192); writeFileSync(at("torn.sqlite"), b); }

const view = (name, opts = {}) => t.open(EDITOR, { settings: ON, w: 1180, h: 720, params: { path: name }, ...opts });
const tableRow = (f, name) => f.locator(".db-side .db-t-row", { hasText: name }).first();
const cell = (f, row, col) => f.locator(`.db-row[data-r="${row}"] [data-c="${col}"]`);
const files = () => readdirSync(t.host.workspace).filter((n) => n.startsWith("shop.db")).map((n) => `${n} ${createHash("sha256").update(readFileSync(at(n))).digest("hex")}`).join("\n");
const untouched = files();

await check("switch off: a .db is a binary file, as before", async () => {
  const { page, frame } = await t.open(EDITOR, { params: { path: "shop.db" } });
  await frame.getByText("This looks like a binary file").waitFor();
  assert.equal(await frame.locator(".db").count(), 0);
  await page.close();
});

const { page, frame } = await view("shop.db");
await check("tables with their counts, what is inside and the views apart", async () => {
  await tableRow(frame, "orders").waitFor();
  assert.match(await tableRow(frame, "customers").textContent(), /12 rows/);
  assert.match(await frame.locator(".db-side").textContent(), /12,480 rows/);
  assert.ok(!(await frame.locator(".db-side").textContent()).includes("schema_migrations"));
  await cell(frame, 0, 1).waitFor();
  await snap(page, "table-light");
  await frame.locator(".db-t-more").click();
  await tableRow(frame, "schema_migrations").waitFor();
  await frame.locator(".db-t-more").click();
});
await check("dates, yes and no, and nothing read as words", async () => {
  await tableRow(frame, "customers").click();
  await until("customers", async () => (await cell(frame, 0, 1).textContent()) === "Asha Rao");
  assert.equal(await cell(frame, 0, 4).textContent(), "Yes");
  assert.match(await cell(frame, 0, 5).textContent(), /20 Dec 2026/);
  assert.equal(await cell(frame, 7, 3).textContent(), "–");
  await snap(page, "customers-light");
});
await check("sort, find and scroll are the database's work", async () => {
  await frame.locator(".db-side .db-t-row").filter({ hasText: /^orders,/ }).click();
  await until("orders", async () => (await frame.locator(".db-now").textContent()) === "orders" && (await cell(frame, 0, 0).count()));
  await frame.locator('.db-hcell button[title^="total"]').click();
  await frame.locator('.db-hcell button[title^="total"]').click();
  await until("dearest first", async () => Number(await cell(frame, 0, 3).textContent()) > 243);
  await frame.getByLabel("Find in orders").fill("door");
  await until("found", async () => /of 12,480 rows/.test(await frame.locator(".db-total").textContent()));
  await frame.getByLabel("Find in orders").fill("");
  await until("all", async () => (await frame.locator(".db-total").textContent()) === "12,480 rows");
  await frame.locator('.db-hcell button[title^="total"]').click();
  await frame.locator(".db-grid").focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Control+End");
  await until("the last row", async () => (await cell(frame, 12479, 0).count()) && (await cell(frame, 12479, 0).textContent()) === "12480");
  assert.ok(await frame.locator(".db-row").count() < 60);
});
await check("a value leads to its row, which says what points at it", async () => {
  await page.keyboard.press("Control+Home");
  await until("top", async () => cell(frame, 0, 1).count());
  await cell(frame, 0, 1).locator(".db-go").click();
  await frame.locator(".db-title").waitFor();
  assert.equal(await frame.locator(".db-title").textContent(), "Lucía Vega");
  await frame.locator(".db-pointing-all", { hasText: "1,040 orders" }).waitFor();
  await until("looked", async () => (await frame.locator(".db-here").textContent()).includes("Nothing in"));
  await snap(page, "row-light");
  await frame.locator(".db-pointing-all", { hasText: "1,040 orders" }).click();
  await frame.locator(".db-chip", { hasText: "customer_id" }).waitFor();
  await snap(page, "row-orders-light");
  await frame.locator(".db-row[data-r='2'] [data-open]").click();
  await frame.locator(".db-pointing-all", { hasText: "order_items" }).waitFor();
  await until("the customer by name", async () => (await frame.locator(".db-link").textContent()).includes("Lucía Vega"));
  await frame.locator(".db-firsts button").first().click();
  await until("a guess, checked", async () => (await frame.locator(".db-fields").textContent()).includes("in products, a guess"));
  await frame.locator(".db-link", { hasText: "products" }).click();
  await frame.locator(".db-picture img").waitFor();
  await frame.locator(".jv").waitFor();
  await snap(page, "product-light");
  await frame.locator(".db-back").click();
  await frame.locator(".db-trail li button", { hasText: "Lucía Vega" }).click();
  await until("back at the person", async () => (await frame.locator(".db-title").textContent()) === "Lucía Vega");
});
await check("what changed between Start and Stop, while the program goes on", async () => {
  assert.equal(files(), untouched, "looking changed nothing");
  await frame.getByRole("button", { name: /What changed/ }).click();
  await snap(page, "watch-start-light");
  await frame.getByRole("button", { name: "Start", exact: true }).click();
  await frame.locator(".db-watch b", { hasText: "Watching since" }).waitFor();
  await tableRow(frame, "customers").click();
  await shop.sql(`BEGIN; INSERT INTO orders VALUES (12481, 8, 'open', 22.5, 'Gift wrap, please', ${DAY + 3e6}); INSERT INTO order_items VALUES (20001, 12481, 1, 1), (20002, 12481, 2, 1); COMMIT`);
  await until("noticed", async () => /The file has changed/.test(await frame.locator(".db-watch").textContent()));
  await shop.sql(`UPDATE customers SET city = 'Busan', is_member = 1 WHERE id = 8; DELETE FROM sessions WHERE token_hash = 'b771'; UPDATE orders SET status = 'paid', note = NULL WHERE id = 11`);
  await until("the row on screen follows", async () => (await cell(frame, 7, 3).textContent()) === "Busan");
  await snap(page, "watching-light");
  await frame.getByRole("button", { name: "Stop", exact: true }).click();
  await frame.locator(".db-title", { hasText: "3 rows added, 2 changed and 1 removed" }).waitFor();
  const said = await frame.locator(".db-page").textContent();
  for (const words of ["Busan", "Gift wrap, please", "b771", "no value"]) assert.ok(said.includes(words), words);
  await snap(page, "changes-light");
  await frame.locator(".db-ch.changed", { hasText: "Hana Kim" }).click();
  await until("opens the row", async () => (await frame.locator(".db-title").textContent()) === "Hana Kim");
});
await check("the program was never held up, and nothing was left beside the file", async () => {
  await shop.sql("BEGIN IMMEDIATE; UPDATE carts SET updated_at = 1; COMMIT");
  assert.deepEqual(readdirSync(t.host.workspace).filter((n) => n.startsWith("shop.db")).sort(), ["shop.db", "shop.db-shm", "shop.db-wal"]);
});
await check("a query, its mistake at its place, and its rows", async () => {
  await frame.getByRole("button", { name: "More for this database" }).click();
  await snap(page, "more-light");
  await frame.getByRole("menuitem", { name: /Write a query/ }).click();
  await frame.locator("#db-sql").fill("SELECT c.name, count(*) AS orders, round(sum(o.totl)) AS spent\nFROM customers c JOIN orders o ON o.customer_id = c.id\nGROUP BY c.id ORDER BY spent DESC");
  await page.keyboard.press("Control+Enter");
  await frame.locator(".db-wrong", { hasText: "There is no column called o.totl." }).waitFor();
  await snap(page, "query-wrong-light");
  await frame.locator("#db-sql").fill("SELECT c.name, count(*) AS orders, round(sum(o.total)) AS spent\nFROM customers c JOIN orders o ON o.customer_id = c.id\nGROUP BY c.id ORDER BY spent DESC");
  await page.keyboard.press("Control+Enter");
  await until("rows", async () => (await frame.locator(".db-query .db-row").count()) === 12);
  await snap(page, "query-light");
  await frame.locator("#db-sql").fill("DELETE FROM orders");
  await page.keyboard.press("Control+Enter");
  await frame.locator(".db-wrong", { hasText: "Mini only reads this file" }).waitFor();
});
await page.close();

for (const [name, words, shot] of [["notes.db", "is not a database", null], ["vault.db", "This database is encrypted", "encrypted-light"], ["renamed.bin", null, null], ["torn.sqlite", null, "torn-light"]]) {
  await check(`${name}: ${words ?? "opens"}`, async () => {
    const { page: p, frame: f } = await view(name, { h: 560 });
    // A few words in a file called .db are text, and the Editor shows them as that.
    if (name === "notes.db") { await f.locator(".cm-content", { hasText: "only words" }).waitFor(); await p.close(); return; }
    if (words) await f.getByText(words).first().waitFor();
    else if (name === "renamed.bin") await until("its row", async () => (await cell(f, 0, 1).count()) && (await cell(f, 0, 1).textContent()) === "one");
    else { await tableRow(f, "fine").waitFor(); await tableRow(f, "logs").click(); await until("what can be read", async () => /cannot be read/.test(await tableRow(f, "logs").textContent())); }
    if (shot) await snap(p, shot);
    await p.close();
  });
}

await check("dark, and narrow", async () => {
  const dark = await view("shop.db", { theme: "dark" });
  // The files left open earlier come back; this one is brought to the front.
  await dark.frame.locator('.trow[title="shop.db"]').click();
  await tableRow(dark.frame, "products").click();
  await until("products", async () => (await cell(dark.frame, 0, 2).count()) && (await cell(dark.frame, 0, 2).textContent()) === "Green tea");
  await snap(dark.page, "table-dark");
  await dark.frame.getByRole("button", { name: /What changed/ }).click();
  await dark.frame.getByRole("button", { name: "Start", exact: true }).click();
  await dark.frame.locator(".db-watch b", { hasText: "Watching since" }).waitFor();
  await shop.sql(`UPDATE products SET price = 5.25, details = '{"origin":"Nantou","weight":{"grams":100},"tags":["kitchen"]}' WHERE id = 1; INSERT INTO carts VALUES (1, 4, ${DAY}); DELETE FROM order_items WHERE order_id = 12481; CREATE TABLE refunds (id INTEGER PRIMARY KEY, order_id INTEGER, reason TEXT); INSERT INTO refunds VALUES (1, 12481, 'Arrived broken')`);
  await dark.frame.getByRole("button", { name: "Stop", exact: true }).click();
  await dark.frame.locator(".db-title", { hasText: "added" }).waitFor();
  await snap(dark.page, "changes-dark");
  await dark.page.close();

  const slim = await view("shop.db", { w: 360, h: 640 });
  await slim.frame.locator('.tabs [data-tab="shop.db"][data-on="true"]').waitFor();
  await cell(slim.frame, 0, 0).waitFor();
  await snap(slim.page, "table-narrow");
  await slim.frame.getByRole("button", { name: "Choose a table" }).click();
  await slim.frame.locator(".db-drop .db-t-row", { hasText: "orders" }).first().waitFor();
  await snap(slim.page, "tables-narrow");
  await slim.frame.locator(".db-drop .db-t-row").filter({ hasText: /^orders,/ }).click();
  await until("orders", async () => cell(slim.frame, 0, 1).locator(".db-go").count());
  await cell(slim.frame, 0, 1).locator(".db-go").click();
  await slim.frame.locator(".db-title").waitFor();
  await slim.frame.locator(".db-pointing-all", { hasText: "orders" }).waitFor();
  await snap(slim.page, "row-narrow");
  await slim.frame.getByRole("button", { name: /What changed/ }).click();
  await slim.frame.getByRole("button", { name: "Start", exact: true }).click();
  await slim.frame.locator(".db-watch b", { hasText: "Watching since" }).waitFor();
  await shop.sql("UPDATE orders SET status = 'returned', note = 'Too small' WHERE id = 12");
  await slim.frame.getByRole("button", { name: "Stop", exact: true }).click();
  await slim.frame.locator(".db-title", { hasText: "1 row changed" }).waitFor();
  await snap(slim.page, "changes-narrow");
  await slim.page.close();
});

await shop.end();
await t.close();
// The refused query and the files that are no database answer 4xx, which the browser notes; nothing else may be said there.
done(t.errors.filter((e) => !/status of 40[03]/.test(e)));
