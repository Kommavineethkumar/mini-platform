import type { DbCell, DbChanges, DbTable } from "@mini/types";
import { expect, it } from "vitest";
import { aboutOf } from "../../src/database/about";
import { isJson, lookOf, momentOf, raw, show, timeOf, toCsv, toJson, toTabs } from "../../src/database/cells";
import { checkSql, declaredLinks, equals, holdsTrue, keyWords, likelyLinks, nameOf, oneOf } from "../../src/database/links";
import { isDatabaseName, isDatabaseStart } from "../../src/database/names";
import { MOST, PAGE, Pages } from "../../src/database/pages";
import { changesText, changeWords, headline, notCompared, rowsWords, sorted } from "../../src/database/words";

const table = (name: string, columns: string, more: Partial<DbTable> = {}): DbTable => ({
  name, kind: "table", rows: 1, links: [], ...more,
  columns: columns.split(",").map((c) => { const [n = "", type = "", key] = c.trim().split(/\s+/); return { name: n, type, ...(key ? { key: Number(key) } : {}) }; }),
});

it("knows a database by its name or its first bytes", () => {
  for (const n of ["a.db", "A.SQLITE", "x.sqlite3", "b.db3"]) expect(isDatabaseName(n)).toBe(true);
  for (const n of ["a.db-wal", "db", "a.dbx", "a.db.txt"]) expect(isDatabaseName(n)).toBe(false);
  expect(isDatabaseStart("SQLite format 3\0")).toBe(true);
  expect(isDatabaseStart("SQLite format 2\0")).toBe(false);
});

it("reads numbers as the dates they are, only where name and size agree", () => {
  const at = Date.UTC(2026, 11, 24, 8), is = (name: string, type: string, ...v: DbCell[]) => lookOf({ name, type }, v);
  expect(is("created_at", "INTEGER", at, null)).toEqual({ is: "date", unit: "ms" });
  expect(is("createdAt", "", at / 1000)).toEqual({ is: "date", unit: "s" });
  expect(is("last_visit_time", "INTEGER", { int: String((at + 11_644_473_600_000) * 1000) })).toEqual({ is: "date", unit: "chrome" });
  expect(is("ZCREATIONDATE", "TIMESTAMP", at / 1000 - 978_307_200)).toEqual({ is: "date", unit: "apple" });
  for (const [unit, n] of [["s", at / 1000], ["ms", at], ["us", at * 1000], ["ns", at * 1e6], ["apple", at / 1000 - 978_307_200], ["chrome", (at + 11_644_473_600_000) * 1000]] as const) expect(timeOf(n, unit)).toBe(at);
  expect(is("total", "INTEGER", at)).toEqual({ is: "number" });
  expect(is("created_at", "INTEGER", 12, 14)).toEqual({ is: "number" });
  expect(is("created_at", "TEXT", "2026-12-24")).toEqual({ is: "text" });
  expect(is("is_member", "INTEGER", 0, 1, null)).toEqual({ is: "yesno" });
  expect(is("quantity", "INTEGER", 0, 1)).toEqual({ is: "number" });
  expect(is("anything", "BOOLEAN", 1)).toEqual({ is: "yesno" });
});

it("says what is there and what is not", () => {
  expect(show(null)).toMatchObject({ text: "–", tone: "none", kept: "NULL" });
  expect(show("")).toMatchObject({ text: "empty", tone: "none" });
  expect(show(1, { is: "yesno" })).toEqual({ text: "Yes", kept: "1" });
  const at = new Date(2026, 11, 24, 14, 2).getTime();
  expect(show(at, { is: "date", unit: "ms" })).toEqual({ text: momentOf(at), kept: String(at) });
  expect(show(0, { is: "date", unit: "ms" }).text).toBe("0");
  expect(show({ int: "9223372036854775807" }).text).toBe("9223372036854775807");
  expect(show({ text: "long", size: 5000 }).text).toBe("long…");
  expect(show({ text: "later", size: 5000, from: 900 }).text).toBe("… later…");
  expect(show({ blob: 2048 })).toMatchObject({ text: "Bytes, 2 KB", tone: "quiet" });
  expect(show({ blob: 3, type: "image/png", data: "AAAA" }).picture).toBe("data:image/png;base64,AAAA");
  expect(show({ blob: 3, type: "text/html", data: "AAAA" }).picture).toBeUndefined();
  expect([isJson('{"a":1}'), isJson("[1]"), isJson("{a}"), isJson("3")]).toEqual([true, true, false, false]);
});

it("copies rows as a spreadsheet, a CSV and JSON take them", () => {
  const rows: DbCell[][] = [["a, b", 'say "x"', null], ["two\nlines", { int: "9007199254740993" }, { blob: 1200 }]];
  expect(toCsv(["x", "y", "z"], rows)).toBe('x,y,z\r\n"a, b","say ""x""",\r\n"two\nlines",9007199254740993,"(1,200 bytes)"');
  expect(JSON.parse(toJson(["id", "id"], [[1, 2]]))).toEqual([{ id: 1, "id 2": 2 }]);
  expect(toTabs(rows)).toBe('a, b\tsay "x"\t\ntwo lines\t9007199254740993\t(1,200 bytes)');
  expect(raw({ real: "Infinity" })).toBe("Infinity");
});

const SHOP = [
  table("customers", "id INTEGER 1, name TEXT"), table("orders", "id INTEGER 1, customer_id INTEGER, total REAL", { links: [{ columns: ["customer_id"], table: "Customers", to: [] }] }),
  table("carts", "id INTEGER 1, customerId INTEGER, paid INTEGER"), table("app_categories", "id INTEGER 1, parent_id INTEGER, name TEXT"), table("products", "id INTEGER 1, category_id INTEGER, sku TEXT"),
  table("notes", "id INTEGER 1, order_id TEXT, valid INTEGER"), table("logs", "id INTEGER 1, order_id INTEGER"), table("prices", "sku TEXT 1, day TEXT 2"), table("offers", "id INTEGER 1, price_id INTEGER"),
];
it("finds where columns lead: as declared, or by their names", () => {
  expect(declaredLinks(SHOP)).toEqual([{ from: "orders", column: "customer_id", to: "customers", key: "id", guess: false }]);
  expect(likelyLinks(SHOP).map((l) => `${l.from}.${l.column} ${l.to}.${l.key}`)).toEqual(["carts.customerId customers.id", "app_categories.parent_id app_categories.id", "products.category_id app_categories.id", "logs.order_id orders.id"]);
  // Two tables that could be meant are none.
  expect(likelyLinks([table("a_users", "id INTEGER 1"), table("b_users", "id INTEGER 1"), table("x", "user_id INTEGER")])).toEqual([]);
  const sql = checkSql({ from: 'a"b', column: "c", to: "t", key: "id", guess: true });
  expect(sql).toContain('FROM "a""b" WHERE "c" IS NOT NULL LIMIT 5000');
  expect([holdsTrue(0, 0), holdsTrue(100, 96), holdsTrue(100, 60)]).toEqual([false, true, false]);
  expect([equals("c", null), equals("c", 3), equals("c", { int: "9" }), equals("c", { blob: 3 }), equals("c", { text: "x", size: 9 })]).toEqual([{ column: "c", is: "empty" }, { column: "c", is: "equals", value: 3 }, { column: "c", is: "equals", value: { int: "9" } }, null, null]);
});
it("calls a row by its name, or by its key", () => {
  expect(nameOf(["id", "email", "name"], [1, "a@example.com", "Asha"])).toBe("Asha");
  expect(nameOf(["id", "first_name", "last_name"], [1, "Asha", "Rao"])).toBe("Asha Rao");
  expect(nameOf(["id", "file_name", "product_name"], [1, "x", "Tea"])).toBe("Tea");
  expect(nameOf(["id", "total"], [1, 3])).toBe("");
  expect(keyWords({ key: ["tea", "mon"] }, ["day", "sku"], ["mon", "tea"], SHOP[7])).toBe("tea, mon");
  expect(keyWords({ row: "7" }, ["a"], ["x"], table("t", "a TEXT"))).toBe("7");
  expect(["customers", "categories", "boxes", "status", "address", "news_item"].map(oneOf)).toEqual(["customer", "category", "box", "status", "address", "news_item"]);
  const orders = table("orders", "id INTEGER 1, customer_id INTEGER, status TEXT, is_gift INTEGER, total REAL, note TEXT");
  expect(aboutOf(orders, ["id", "customer_id", "status", "is_gift", "total", "note"], [1, 8, "paid", 1, 41.5, "x"], (c) => c === "customer_id")).toBe("paid · total 41.5");
});

it("puts what a person came for first, and what the program keeps for itself away", () => {
  const all = [table("orders", "id"), table("sqlite_schema", "x"), table("schema_migrations", "x"), table("notes_data", "x", { kind: "shadow" }), table("open", "id", { kind: "view", rows: null })];
  const s = sorted(all);
  expect([s.main, s.views, s.inside].map((l) => l.map((t) => t.name))).toEqual([["orders"], ["open"], ["sqlite_schema", "schema_migrations", "notes_data"]]);
  expect(rowsWords(table("a", "id", { rows: 12480 }))).toBe("12,480 rows");
  expect(rowsWords(table("a", "id", { rows: 1 }))).toBe("1 row");
  expect(rowsWords(table("a", "id", { rows: null }))).toBe("many rows");
});

const CHANGES: DbChanges = { stamp: "s", at: 0, same: ["prices"], tables: [
  { name: "orders", status: "changed", before: 3, after: 3, added: 1, changed: 1, removed: 1, by: "key", columns: ["id", "total", "note"], rows: [
    { change: "changed", key: { row: "1" }, before: [1, 9.5, null], after: [1, 10, null], cells: [1] }, { change: "removed", key: { row: "2" }, before: [2, 80, null] }] },
  { name: "logs", status: "tooLarge", before: 5_000_000, after: 5_000_040 },
  { name: "carts", status: "new", before: null, after: 0, added: 0, changed: 0, removed: 0, columns: ["id"], rows: [] },
] };
it("says what changed, and what it could not compare", () => {
  expect(headline(CHANGES)).toBe("1 row added, 1 changed and 1 removed");
  expect(CHANGES.tables.map(changeWords)).toEqual(["1 added, 1 changed and 1 removed", "not compared", "new table"]);
  const large = CHANGES.tables[1];
  expect(large && notCompared(large)).toBe("It is too large to compare row by row. It has 40 rows more than before.");
  expect(headline({ ...CHANGES, tables: [] })).toBe("Nothing changed");
  expect(headline({ ...CHANGES, tables: CHANGES.tables.slice(1, 2) })).toBe("No change found in what could be compared");
  expect(changesText("shop.db", "14:02:11", "14:02:40", CHANGES)).toBe(`What changed in shop.db between 14:02:11 and 14:02:40
1 row added, 1 changed and 1 removed

orders: 1 added, 1 changed and 1 removed
  ~ 1  total: 9.5 → 10
  - 2  id: 2, total: 80
  and 1 more row

logs: not compared
  It is too large to compare row by row. It has 40 rows more than before.

carts: new table`);
});

const flush = () => new Promise((r) => setTimeout(r, 0));
it("asks for rows as they come into view, once, and again when the file changed", async () => {
  const asked: string[] = [];
  let total = 950, age = "a";
  const pages = new Pages(async (offset, limit, count) => { asked.push(`${offset}${count ? " count" : ""}`); return { columns: ["n"], rows: Array.from({ length: Math.min(limit, total - offset) }, (_, i) => [`${age}${offset + i}`]), ...(count ? { total } : {}) }; }, () => {});
  await flush();
  expect([pages.ready, pages.length, pages.row(3)]).toEqual([true, 950, ["a3"]]);
  pages.need(90, 110); pages.need(95, 120);
  await flush();
  expect(asked).toEqual(["0 count", "100"]);
  expect(pages.row(101)).toEqual(["a101"]);
  total = 951; age = "b";
  pages.refresh();
  expect(pages.row(101)).toEqual(["a101"]); // still there until the new ones are
  pages.need(90, 110);
  await flush();
  expect([pages.length, pages.row(3), pages.row(101)]).toEqual([951, ["b3"], ["b101"]]);
});
it("goes on where the number of rows is not known, and does not ask twice for what cannot be read", async () => {
  const pages = new Pages(async (offset) => ({ columns: ["n"], rows: Array.from({ length: offset ? 40 : PAGE }, () => [1]), total: offset ? undefined : null }), () => {});
  await flush();
  expect(pages.length).toBe(PAGE * 2);
  pages.need(100, 140); await flush();
  expect(pages.length).toBe(PAGE + 40);
  let tries = 0;
  const bad = new Pages(async (offset) => { if (offset) { tries++; throw new Error("damaged"); } return { columns: ["n"], rows: Array.from({ length: PAGE }, () => [1]), total: 5e7 }; }, () => {});
  await flush();
  expect([bad.length, bad.cut]).toEqual([MOST, true]);
  bad.need(100, 120); await flush(); bad.need(100, 120); await flush();
  expect([tries, (bad.error as Error).message]).toEqual([1, "damaged"]);
});
