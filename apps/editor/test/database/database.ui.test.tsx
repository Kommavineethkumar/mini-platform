// @vitest-environment happy-dom
// "Look inside a database file" (Labs) through the app: which files show as one, following a value to its row and back, what
// changed between Start and Stop, a query, what went wrong with a file, and the switch off. The real host, scrolling and the
// look of it are checked in tools/e2e/labs-database.e2e.mjs.
import { EditorView } from "@codemirror/view";
import type { DbCell, DbCondition, DbTable } from "@mini/types";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../../src/App";
import { WORKSPACE } from "../../src/paths";

const mocks = vi.hoisted(() => ({
  fs: { write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn() },
  db: { tables: vi.fn(), rows: vi.fn(), cell: vi.fn(), query: vi.fn(), mark: vi.fn(), changes: vi.fn(), unmark: vi.fn() },
  send: vi.fn(), listeners: new Set<(s: Record<string, unknown>) => void>(), settings: {} as Record<string, unknown>,
}));
vi.mock("../../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: mocks.fs, db: mocks.db, intents: { send: mocks.send }, context: { workspace: "ws-db" }, get settings() { return mocks.settings; },
  kv: { get: async () => undefined, set: async () => {} },
  on: (name: string, fn: (s: Record<string, unknown>) => void) => { if (name !== "settings") return () => {}; mocks.listeners.add(fn); return () => { mocks.listeners.delete(fn); }; },
  handle: () => () => {}, view: {}, ui: { setTitle: () => {}, toast: () => {}, toastError: () => {} },
} }));

const col = (name: string, type: string, key?: number) => ({ name, type, ...(key ? { key } : {}) });
const TABLES: DbTable[] = [
  { name: "customers", kind: "table", rows: 2, links: [], columns: [col("id", "INTEGER", 1), col("name", "TEXT")], sql: "CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT)" },
  { name: "orders", kind: "table", rows: 3, links: [{ columns: ["customer_id"], table: "customers", to: ["id"] }], columns: [col("id", "INTEGER", 1), col("customer_id", "INTEGER"), col("total", "REAL")] },
  { name: "visits", kind: "table", rows: 1, links: [], columns: [col("id", "INTEGER", 1), col("customer_id", "INTEGER")] },
  { name: "sqlite_schema", kind: "table", rows: 3, links: [], columns: [col("type", "TEXT")] },
];
let DATA: Record<string, DbCell[][]>;
const fail = (reason: string, message: string, at?: number) => Object.assign(new Error(message), { code: "invalid_input", detail: { reason, at } });
const path = (name: string) => `${WORKSPACE}/${name}`;
const FILES = ["shop.db", "archive.bin", "notes.txt", "locked.db", "photo.bin"];
let mtime = 1;

const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("missing"); return x; };
let root: HTMLDivElement;
const settle = (ms = 30) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const until = (fn: () => void) => vi.waitFor(async () => { await settle(); fn(); }, { timeout: 4000 });
const start = async () => { root = document.createElement("div"); document.body.appendChild(root); await act(async () => { render(<App />, root); }); };
const open = async (name: string) => {
  await until(() => expect(root.querySelector(`.trow[title="${name}"]`)).not.toBeNull());
  await act(async () => { must(root.querySelector<HTMLElement>(`.trow[title="${name}"]`)).click(); });
  await until(() => expect(root.querySelector(`.tabs .tab[data-on="true"][title="${name}"]`)).not.toBeNull());
};
const click = async (el: Element | null | undefined) => { await act(async () => { must(el as HTMLElement | null).click(); }); await settle(); };
const byText = (sel: string, text: string, from: ParentNode = root) => [...from.querySelectorAll<HTMLElement>(sel)].find((e) => (e.textContent ?? "").includes(text));
const list = () => [...root.querySelectorAll(".db-side .db-t-row")].map((r) => r.textContent);
const shown = () => [...root.querySelectorAll('.db-grid [role="row"][data-r]')].map((r) => [...r.querySelectorAll('[role="gridcell"]')].map((c) => c.textContent));

beforeEach(() => {
  vi.spyOn(EditorView.prototype, "focus").mockImplementation(() => {});
  DATA = { customers: [[7, "Asha"], [8, "Bo"]], orders: [[1, 7, 9.5], [2, 7, 80], [3, 8, 12]], visits: [[1, 8]], sqlite_schema: [["table"]] };
  mtime = 1;
  mocks.settings = { labsDatabase: true }; mocks.listeners.clear();
  for (const f of [...Object.values(mocks.fs), ...Object.values(mocks.db), mocks.send]) f.mockReset();
  mocks.send.mockResolvedValue({ ok: true });
  mocks.fs.list.mockResolvedValue(FILES.map((name) => ({ name, kind: "file" })));
  mocks.fs.stat.mockImplementation(async (p: string) => (p.endsWith("-wal") ? { exists: false } : { exists: true, kind: "file", size: 4096, mtime }));
  mocks.fs.read.mockImplementation(async (p: string, o?: { length?: number }) => {
    if (o?.length === 16) return { data: btoa(p.includes("archive") ? "SQLite format 3\0" : "\u0089PNG and the rest"), size: 4096 };
    if (p.endsWith("notes.txt")) return "Milk\n";
    throw Object.assign(new Error("file is not valid UTF-8 text; read it with encoding \"base64\""), { code: "invalid_input" });
  });
  mocks.db.tables.mockImplementation(async (p: string) => { if (p.includes("locked")) throw fail("encrypted", "This looks like an encrypted database."); return { stamp: String(mtime), size: 4096, wal: false, more: false, tables: TABLES }; });
  mocks.db.rows.mockImplementation(async (_p: string, o: { table: string; where?: DbCondition[]; key?: { row: string }; limit: number; offset?: number; sort?: { column: string; down?: boolean } }) => {
    const columns = must(TABLES.find((t) => t.name === o.table)).columns.map((c) => c.name);
    let rows = DATA[o.table] ?? [];
    for (const c of o.where ?? []) rows = rows.filter((r) => "value" in c && r[columns.indexOf(c.column)] === c.value);
    if (o.key) rows = rows.filter((r) => String(r[0]) === o.key?.row);
    const { sort } = o;
    if (sort) rows = [...rows].sort((a, b) => (Number(a[columns.indexOf(sort.column)]) - Number(b[columns.indexOf(sort.column)])) * (sort.down ? -1 : 1));
    const page = rows.slice(o.offset ?? 0, (o.offset ?? 0) + (o.limit ?? 100));
    return { stamp: String(mtime), columns, rows: page, keys: page.map((r) => ({ row: String(r[0]) })), total: rows.length };
  });
  mocks.db.query.mockResolvedValue({ stamp: "1", columns: ["a", "b"], rows: [[1, 1]], more: false, ms: 2 });
  mocks.db.mark.mockResolvedValue({ markId: "dbm_1", at: Date.now(), stamp: "1" });
  mocks.db.unmark.mockResolvedValue(undefined);
});
afterEach(() => { act(() => render(null, root)); root.remove(); localStorage.clear(); });

it("with the switch off a database is a binary file, and nothing is asked of it", async () => {
  mocks.settings = {};
  await start(); await open("shop.db");
  await until(() => expect(root.textContent).toContain("This looks like a binary file"));
  expect(root.querySelector(".db-view")).toBeNull();
  expect(mocks.db.tables).not.toHaveBeenCalled();
});

it("opens as its tables, follows a value to its row, tells what points there, and goes back", async () => {
  await start(); await open("shop.db");
  await until(() => expect(list()).toEqual(["customers, 2 rows", "orders, 3 rows", "visits, 1 row"]));
  await until(() => expect(shown()).toEqual([["7", "Asha"], ["8", "Bo"]]));
  await click(byText(".db-t-more", "More"));
  expect(list()).toContain("sqlite_schema, 3 rows");
  await click(byText(".db-t-row", "orders"));
  await until(() => expect(shown()[0]).toEqual(["1", "7", "9.5"]));
  await click(root.querySelector('[data-r="1"] .db-go'));
  await until(() => expect(root.querySelector(".db-title")?.textContent).toBe("Asha"));
  await until(() => expect(root.querySelector(".db-here")?.textContent).toContain("2 orders"));
  // A guess from the name, which the values bore out, is marked; and this customer has none.
  await until(() => expect(root.querySelector(".db-here")?.textContent).toContain("Nothing in visits points here."));
  expect(mocks.db.query).toHaveBeenCalledTimes(1);
  await click(byText(".db-pointing-all", "2 orders"));
  await until(() => expect(shown().map((r) => r[0])).toEqual(["1", "2"]));
  expect(root.querySelector(".db-chip")?.textContent).toContain("customer_id is 7");
  await click(root.querySelector(".db-x"));
  await until(() => expect(shown().length).toBe(3));
  await click(byText(".db-trail button", "Asha"));
  await until(() => expect(root.querySelector(".db-title")?.textContent).toBe("Asha"));
  await click(root.querySelector(".db-back"));
  await until(() => expect(shown().length).toBe(3));
  expect(mocks.fs.write).not.toHaveBeenCalled();
});

it("sorts from the heading and opens a row from the keyboard", async () => {
  await start(); await open("shop.db");
  await until(() => expect(list().length).toBe(3));
  await click(byText(".db-t-row", "orders"));
  await until(() => expect(shown().length).toBe(3));
  const head = () => root.querySelector('.db-hcell button[title^="total"]');
  await click(head()); await click(head());
  await until(() => expect(shown().map((r) => r[2])).toEqual(["80", "12", "9.5"]));
  expect(must(head()).closest("[aria-sort]")?.getAttribute("aria-sort")).toBe("descending");
  const grid = must(root.querySelector<HTMLElement>(".db-grid"));
  const key = (k: string) => act(async () => { grid.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); });
  grid.focus();
  await key("ArrowDown"); await key("ArrowDown");
  expect(root.querySelector(".db-foot")?.textContent).toContain("id 3");
  await key("Enter");
  await until(() => expect(root.querySelector(".db-title")?.textContent).toBe("order 3"));
  await until(() => expect(root.querySelector(".db-link")?.textContent).toContain("Bo"));
});

it("lists what changed between Start and Stop, and gives the kept state back", async () => {
  await start(); await open("shop.db");
  await until(() => expect(shown().length).toBe(2));
  await click(root.querySelector('[aria-label="What changed"]'));
  await click(byText("button", "Start"));
  await until(() => expect(root.querySelector(".db-watch")?.textContent).toContain("Do something in your program"));
  DATA.orders = [[1, 7, 10], [2, 7, 80], [3, 8, 12]]; mtime = 2;
  await vi.waitFor(async () => { await settle(200); expect(root.querySelector(".db-watch")?.textContent).toContain("The file has changed"); }, { timeout: 5000 });
  mocks.db.changes.mockResolvedValue({ stamp: "2", at: 1, same: ["customers"], tables: [{ name: "orders", status: "changed", before: 3, after: 3, added: 0, changed: 1, removed: 0, by: "key", columns: ["id", "customer_id", "total"], rows: [{ change: "changed", key: { row: "1" }, before: [1, 7, 9.5], after: [1, 7, 10], cells: [2] }] }] });
  await click(byText("button", "Stop"));
  await until(() => expect(root.querySelector(".db-title")?.textContent).toBe("1 row changed"));
  expect(root.querySelector(".db-ch")?.textContent).toContain("total9.5→ is now 10");
  expect(root.querySelector(".db-same")?.textContent).toBe("customers is as before");
  expect(mocks.db.changes).toHaveBeenCalledWith(path("shop.db"), "dbm_1");
  expect(mocks.db.unmark).toHaveBeenCalledWith("dbm_1");
  await click(root.querySelector(".db-ch"));
  await until(() => expect(root.querySelector(".db-title")?.textContent).toBe("order 1"));
}, 12_000);

it("gives the kept state back when the tab closes while it watches", async () => {
  await start(); await open("shop.db");
  await until(() => expect(shown().length).toBe(2));
  await click(root.querySelector('[aria-label="What changed"]'));
  await click(byText("button", "Start"));
  await until(() => expect(root.querySelector(".db-watch")?.textContent).toContain("Watching since"));
  await click(root.querySelector('[aria-label="Close shop.db"]'));
  await until(() => expect(mocks.db.unmark).toHaveBeenCalledWith("dbm_1"));
});

it("runs a query, and says what is wrong at its place", async () => {
  await start(); await open("shop.db");
  await until(() => expect(shown().length).toBe(2));
  await click(root.querySelector('[aria-label="More for this database"]'));
  await click(byText('[role="menuitem"]', "Write a query", document));
  const area = must(root.querySelector<HTMLTextAreaElement>("#db-sql"));
  const type = (v: string) => act(async () => { area.value = v; area.dispatchEvent(new Event("input", { bubbles: true })); });
  mocks.db.query.mockRejectedValueOnce(fail("sql", "There is no column called nme.", 7));
  await type("SELECT nme FROM customers");
  await click(byText(".db-ask button", "Run"));
  await until(() => expect(root.querySelector(".db-wrong")?.textContent).toContain("There is no column called nme."));
  expect([area.selectionStart, area.selectionEnd]).toEqual([7, 10]);
  mocks.db.query.mockResolvedValue({ stamp: "1", columns: ["name"], rows: [["Asha"], ["Bo"]], more: false, ms: 3 });
  await type("SELECT name FROM customers");
  await click(byText(".db-ask button", "Run"));
  await until(() => expect(shown()).toEqual([["Asha"], ["Bo"]]));
  expect(root.querySelector(".db-wrong")).toBeNull();
});

it("knows a database by its first bytes, leaves other files alone, and says when one is encrypted", async () => {
  await start(); await open("archive.bin");
  await until(() => expect(list().length).toBe(3));
  await open("photo.bin");
  await until(() => expect(root.textContent).toContain("This looks like a binary file"));
  await open("locked.db");
  await until(() => expect(root.querySelector(".db-view")?.textContent).toContain("This database is encrypted"));
  await click(byText(".db-view button", "Show in Files"));
  expect(mocks.send).toHaveBeenCalledWith({ intent: "show.file", data: { path: path("locked.db") } });
  // Turned off while it shows: the file is a binary one again.
  await act(async () => { mocks.settings = {}; for (const f of mocks.listeners) f({}); });
  expect(root.querySelector(".db-view")).toBeNull();
});

it("with many tables, a search that finds none is read out", async () => {
  const many = Array.from({ length: 13 }, (_, i) => ({ ...must(TABLES[0]), name: `table_${i}` }));
  mocks.db.tables.mockImplementation(async () => ({ stamp: String(mtime), size: 4096, wal: false, more: false, tables: many }));
  await start(); await open("shop.db");
  await until(() => expect(root.querySelector('input[aria-label="Find a table"]')).not.toBeNull());
  const field = must(root.querySelector<HTMLInputElement>('input[aria-label="Find a table"]')), said = field.closest(".db-t-find")?.parentElement?.querySelector('.sr-only[role="status"]');
  await act(async () => { field.value = "zzz"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(said?.textContent).toBe("No table is called that.");
  // Enter that ends a word of an input method is no press: it opens nothing.
  const shows = () => root.querySelector('.db-t-row[aria-current="true"]')?.getAttribute("title") ?? "";
  await act(async () => { field.value = "table_12"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  const enter = (isComposing: boolean) => act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, isComposing })); });
  await enter(true);
  await act(async () => { field.value = ""; field.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(shows()).not.toBe("table_12");
  await act(async () => { field.value = "table_12"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await enter(false);
  await until(() => expect(shows()).toBe("table_12"));
});

it("styles nothing that the kit's dialogs are made of", async () => {
  const { readFileSync } = await import("node:fs"), { resolve } = await import("node:path");
  expect(readFileSync(resolve(__dirname, "../../src/database/database.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "")).not.toMatch(/\.(?:db|dh|df|mini-[\w-]+)(?![-\w])/);
});

it("sorts the column one is in from the menu, and the keyboard goes along to a row, back, and down from Find", async () => {
  await start(); await open("shop.db");
  await until(() => expect(list().length).toBe(3));
  await click(byText(".db-t-row", "orders"));
  await until(() => expect(shown().length).toBe(3));
  const grid = () => must(root.querySelector<HTMLElement>(".db-grid"));
  const key = (k: string, el: HTMLElement = grid()) => act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
  grid().focus();
  await key("ArrowDown"); await key("End");
  const sort = async (words: string) => { await click(root.querySelector('[aria-label="More for this database"]')); await click(byText('[role="menuitem"]', words, document)); };
  await sort("Sort by total");
  await until(() => expect(shown().map((r) => r[2])).toEqual(["9.5", "12", "80"]));
  await sort("Sort by total, last to first");
  await until(() => expect(shown().map((r) => r[2])).toEqual(["80", "12", "9.5"]));
  await sort("Stop sorting");
  await until(() => expect(shown().map((r) => r[2])).toEqual(["9.5", "80", "12"]));
  // The grid goes when a row opens: its name has the keyboard then, and on the way back the grid.
  grid().focus();
  await key("ArrowDown"); await key("Enter");
  await until(() => expect(root.querySelector(".db-title")?.textContent).toBe("order 1"));
  expect(document.activeElement).toBe(root.querySelector(".db-title"));
  const back = must(root.querySelector<HTMLElement>(".db-back"));
  back.focus(); await click(back);
  await until(() => expect(shown().length).toBe(3));
  expect(document.activeElement).toBe(grid());
  const find = must(root.querySelector<HTMLElement>('[aria-label="Find in orders"]'));
  find.focus();
  await key("ArrowDown", find);
  expect(document.activeElement).toBe(grid());
});
