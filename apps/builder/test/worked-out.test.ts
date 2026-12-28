// @vitest-environment happy-dom
// Fields that work themselves out (core/app/worked.ts, docs/design/builder-worked-out.md): what a declaration may say, the sum itself,
// and that the page, the Agent's actions, imports, exports and jobs all show the same and never keep or take it.
import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import { recordWriter, rowTaker, cellReader } from "../src/core/app/bring";
import { sheetWriter } from "../src/core/app/takeOut";
import { checkApp } from "../src/core/app/check";
import { jobTables } from "../src/core/app/jobs";
import { lossesBetween } from "../src/core/app/keeps";
import { type AppRecord, readTables, RECORD_LIMITS, recordTools, tablesOf } from "../src/core/app/records";
import { appBootSource } from "../src/core/app/runtime";
import { surfacesOf } from "../src/core/app/surfaces";
import { readWork, workText } from "../src/core/app/worked";
import { draftOf } from "../src/core/blueprints";
import { applyFields, fieldsAsk, fieldsModelAsk, readFields, type TableRows, takenIn } from "../src/core/fieldsEdit";
import { type FieldRow, guessWork, newRow, opsFor, rowProblem, type RowWork, sidesFor, usedBy, withWork } from "../src/core/fieldRows";
import { draftToManifest } from "../src/core/generate";
import { installPackage } from "../src/core/package";
import { composeApp } from "../src/core/ready/compose";
import { SPECS } from "../src/core/ready/specs";
import { columnReader } from "../src/core/sheet/columns";
import type { Draft } from "../src/core/types";
import { manifestProblems } from "../src/core/validate";
import { examplesIn, workExample } from "../src/core/workExample";
import { unzipStored } from "../src/core/zip";

const tools = recordTools(RECORD_LIMITS);
const FIELDS = {
  item: "text!", price: "number", amount: "number", due: "date", first: "text", last: "text",
  total: "worked: price times amount", withTax: "worked: total times 1.2", each: "worked: total divided by amount", left: "worked: today days until due", who: "worked: first joined with last",
};
const page = (fields: object = FIELDS, more: object = {}, script = 'const orders = mini.table("orders");') =>
  `<!doctype html><html><head><title>Orders</title></head><body><main></main><script type="application/json" data-mini-tables>${JSON.stringify({ orders: { one: "order", title: "item", fields, ...more } })}</script><script>${script}</script></body></html>`;
const problems = (fields: object, more: object = {}) => readTables(page(fields, more)).problems.join(" ");
const table = (fields: object = FIELDS, more: object = {}) => { const { tables, problems: p } = readTables(page(fields, more)); if (p.length) throw new Error(p.join(" ")); return tables[0] as NonNullable<(typeof tables)[0]>; };
/** One sum, over a record of the values given. */
const sum = (work: string, values: Record<string, unknown> = {}, kinds: Record<string, string> = {}) =>
  tools.work(table({ item: "text", a: "number", b: "number", ...kinds, x: work }), { item: "", a: null, b: null, ...values } as Record<string, unknown>).x;

describe("the declaration", () => {
  it("holds two sides and a word, and what comes of it is the field's kind", () => {
    expect(table().fields.filter((f) => f.works).map((f) => [f.name, f.type, f.required])).toEqual([["total", "number", false], ["withTax", "number", false], ["each", "number", false], ["left", "number", false], ["who", "text", false]]);
    for (const t of Object.values(FIELDS).filter((v) => v.startsWith("worked"))) expect(workText(readWork(t) as never)).toBe(t);
  });
  it("is no formula: anything else is refused in words", () => {
    for (const bad of ["worked", "worked: price", "worked: price * amount", "worked: price times amount times 2", "worked: price times alert(1)", "worked: price times 1e999", "worked: price.x times amount", "worked: (price) times amount", "worked: __proto__ times amount", "worked: price power amount"])
      expect(problems({ ...FIELDS, total: bad }), bad).toContain('"orders.total" cannot be worked out like that');
  });
  it("names what is missing, of the wrong kind, or goes in a circle, and leaves that field out", () => {
    expect(problems({ item: "text", x: "worked: price times 2" })).toContain('worked out from "price", which the table does not have');
    expect(problems({ item: "text", a: "number", x: "worked: item times a" })).toContain('cannot be worked out from "item"');
    expect(problems({ item: "text", a: "number", x: "worked: today days until a" })).toContain('cannot be worked out from "a"');
    expect(problems({ item: "text", x: "worked: 2 times 3" })).toContain("needs a field on one side");
    expect(problems({ item: "text", a: "number", x: "worked: a plus today" })).toContain("needs a field on one side");
    expect(problems({ item: "text", x: "worked: x plus 1" })).toContain("worked out from itself");
    const round = readTables(page({ item: "text", a: "number", x: "worked: y plus a", y: "worked: z plus a", z: "worked: x plus a", w: "worked: x plus 1" }));
    expect(round.problems).toHaveLength(4);
    expect(round.problems[0]).toContain("from each other");
    expect(round.tables[0]?.fields.map((f) => f.name)).toEqual(["item", "a"]);
  });
  it("does not name a record, and is never asked of an input", () => {
    expect(problems({ first: "text", last: "text", who: "worked: first joined with last" }, { title: "who" })).toContain("not one that is worked out");
    expect(readTables(page({ first: "text", who: "worked: first joined with first" }, { title: undefined })).tables[0]?.title).toBe("first");
  });
  it("passes the checks an app goes through, and stays cheap however the fields lean on each other", () => {
    expect(checkApp(page(), { icon: "users" }).filter((p) => p.severity === "error")).toEqual([]);
    const many: Record<string, string> = { item: "text", f0: "number" };
    for (let i = 1; i < 28; i++) many[`f${i}`] = `worked: f${i - 1} plus f${i - 1}`;
    expect(tools.work(table(many), { f0: 1 } as Record<string, unknown>).f27).toBe(2 ** 27);
  });
});

describe("the sum", () => {
  it("has no dust", () => {
    expect(sum("worked: a plus b", { a: 0.1, b: 0.2 })).toBe(0.3);
    expect(sum("worked: a minus b", { a: 1000000.1, b: 1000000 })).toBe(0.1);
    expect(sum("worked: a times b", { a: 4.35, b: 100 })).toBe(435);
    expect(sum("worked: a times b", { a: 1.1, b: 1.1 })).toBe(1.21);
    expect(sum("worked: a times b", { a: 4, b: 12.5 })).toBe(50);
    expect(Object.is(sum("worked: a times b", { a: -1, b: 0 }), 0)).toBe(true);
    expect(sum("worked: a times b", { a: 1e-7, b: 3 })).toBe(3e-7);
  });
  it("rounds what never ends only as it is shown", () => {
    expect(sum("worked: a divided by b", { a: 10, b: 3 })).toBe(3.33);
    expect(sum("worked: a divided by b", { a: 1, b: 3 })).toBe(0.3333);
    expect(sum("worked: a divided by b", { a: 1, b: 8 })).toBe(0.125);
    expect(tools.work(table({ item: "text", a: "number", b: "number", x: "worked: a divided by b", y: "worked: x times b" }), { a: 1000, b: 3 } as Record<string, unknown>)).toMatchObject({ x: 333.33, y: 1000 });
  });
  it("is empty when a part is, when it divides by zero, and when it is too large", () => {
    for (const w of ["plus", "minus", "times", "divided by"]) { expect(sum(`worked: a ${w} b`, { a: 5 })).toBeNull(); expect(sum(`worked: a ${w} b`, { b: 5 })).toBeNull(); }
    expect(sum("worked: a divided by b", { a: 5, b: 0 })).toBeNull();
    expect(sum("worked: a times b", { a: 1e300, b: 1e300 })).toBeNull();
    expect(sum("worked: a plus b", { a: "5", b: 1 })).toBeNull();
    expect(sum("worked: d days until e", { d: "2026-01-01" }, { d: "date", e: "date" })).toBeNull();
  });
  it("counts days across a change of the clock, and from today", () => {
    expect(sum("worked: d days until e", { d: "2026-03-01", e: "2026-04-01" }, { d: "date", e: "date" })).toBe(31);
    expect(sum("worked: d days until e", { d: "2026-12-31T23:59", e: "2027-01-01" }, { d: "datetime", e: "date" })).toBe(1);
    expect(sum("worked: d days until e", { d: "2026-01-03", e: "2026-01-01" }, { d: "date", e: "date" })).toBe(-2);
    const d = new Date(); d.setDate(d.getDate() + 9);
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    expect(sum("worked: today days until d", { d: day }, { d: "date" })).toBe(9);
  });
  it("joins what is there with a space", () => {
    const of = (first: string, last: string) => tools.work(table(), { first, last } as Record<string, unknown>).who;
    expect([of("Ada", "Moreau"), of("Ada", ""), of("", "")]).toEqual(["Ada Moreau", "Ada", ""]);
  });
  it("leaves a table without one, and the record it was given, as they are", () => {
    const r = { item: "x", price: 2, amount: 3 };
    expect(tools.work(table({ item: "text" }), r)).toBe(r);
    tools.work(table(), r);
    expect(r).toEqual({ item: "x", price: 2, amount: 3 });
  });
  it("reads a field that was taken away as empty", () => {
    expect(tools.work(table(FIELDS, { hidden: ["price"] }), { price: 2, amount: 3 } as Record<string, unknown>).total).toBeNull();
  });
});

// biome-ignore lint/suspicious/noExplicitAny: what comes back is looked at piece by piece
type Loose = any;
const HTML = page();
const draft = (html = HTML): Draft => ({ ...draftOf("live"), id: "com.acme.shop", name: "Shop", app: { html, header: { name: "Shop", description: "Orders", icon: "users", permissions: [] }, turns: [], head: 0 } }) as unknown as Draft;
function storage(seed: Record<string, unknown> = {}) {
  const kv = new Map<string, unknown>(Object.entries(seed));
  const copy = (v: unknown) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const cap = async (_c: string, op: string, args: Record<string, unknown> = {}) => {
    const starts = [...kv.keys()].filter((k) => k.startsWith(String(args.prefix ?? ""))).sort();
    if (op === "getPrefix") return { entries: starts.slice(0, Number(args.limit)).map((key) => ({ key, value: copy(kv.get(key)) })) };
    if (op === "list") return { keys: starts };
    if (op === "get") return { value: copy(kv.get(String(args.key))) };
    if (op === "set") kv.set(String(args.key), copy(args.value));
    if (op === "setMany") for (const [k, v] of Object.entries(args.entries as object)) kv.set(k, copy(v));
    if (op === "delete") kv.delete(String(args.key));
    return { ok: true };
  };
  return { kv, cap, stored: () => [...kv].filter(([k]) => k.startsWith("tb:orders:")).map(([, v]) => v as Record<string, unknown>) };
}
/** The package's own worker, as Mini runs it. */
function worker(mini: ReturnType<typeof storage>) {
  const text = unzipStored(installPackage(draft()))["worker.js"] ?? "";
  const all = new Function(`return ${text.replace(/^\/\/.*\nexport default /, "").replace(/;\s*$/, "")}`)() as Record<string, (i: unknown, c: unknown) => Promise<Loose>>;
  return (name: string, input: unknown = {}) => (all[`com.acme.shop.${name}`] as (i: unknown, c: unknown) => Promise<Loose>)(input, { cap: mini.cap });
}
const kept = (id: string, more: object) => ({ id, createdAt: 1, updatedAt: 1, item: id, price: null, amount: null, due: null, first: "", last: "", ...more });

describe("other apps and the Agent", () => {
  const seed = () => storage({ "tb:orders:a": kept("a", { price: 12.5, amount: 4, total: 999 }), "tb:orders:b": kept("b", { price: 1, amount: 3 }), "tb:orders:c": kept("c", {}) });
  it("read it, filter by it and sort by it, whatever a record had under its name", async () => {
    const run = worker(seed());
    const { items } = await run("orders.list.v1");
    expect(items.map((r: { total: unknown; withTax: unknown }) => [r.total, r.withTax])).toEqual([[50, 60], [3, 3.6], [null, null]]);
    expect((await run("orders.list.v1", { totalMin: 10 })).items.map((r: { id: string }) => r.id)).toEqual(["a"]);
    expect((await run("orders.list.v1", { sort: "total" })).items.map((r: { id: string }) => r.id)).toEqual(["b", "a", "c"]);
    expect((await run("orders.list.v1", { find: "3.6" })).items.map((r: { id: string }) => r.id)).toEqual(["b"]);
  });
  it("cannot set it, and what they add is kept without it", async () => {
    const mini = storage(), run = worker(mini);
    const { item } = await run("orders.add.v1", { item: "Soap", price: 2, amount: 3 });
    expect(item).toMatchObject({ total: 6 });
    expect(mini.stored()[0]).not.toHaveProperty("total");
    await expect(run("orders.add.v1", { item: "x", total: 5 })).rejects.toThrow("The total of an order is worked out from its other fields, so it cannot be set.");
    await expect(run("orders.update.v1", { id: item.id, total: 5 })).rejects.toThrow("cannot be set");
    expect((await run("orders.update.v1", { id: item.id, amount: 5 })).item.total).toBe(10);
    expect(mini.stored()[0]).not.toHaveProperty("total");
    const got = await run("orders.import.v1", { records: [{ item: "y", total: 5 }, { item: "z", price: 1, amount: 1 }] });
    expect(got).toMatchObject({ added: 1, problems: [{ row: 1, message: expect.stringContaining("cannot be set") }] });
    await expect(run("orders.import.v1", { records: [{ item: "y" }], match: "total" })).rejects.toThrow('"match"');
    expect((await run("orders.remove.v1", { id: item.id })).removed.total).toBe(10);
  });
  it("see it in what the list gives and not in what can be given", () => {
    const m = draftToManifest(draft()) as unknown as { actions: { id: string; input: { properties: Record<string, Loose> }; output: Loose }[] };
    expect(manifestProblems(m as never)).toEqual([]);
    const of = (id: string) => m.actions.find((a) => a.id === `com.acme.shop.orders.${id}.v1`) as (typeof m.actions)[0];
    expect(of("list").output.properties.items.items.properties).toMatchObject({ total: { type: ["number", "null"] }, who: { type: "string" } });
    expect(of("list").input.properties).toHaveProperty("totalMin");
    for (const id of ["add", "update"]) expect(Object.keys(of(id).input.properties), id).not.toContain("total");
    expect(of("import").input.properties.match.enum).not.toContain("total");
    expect(of("import").input.properties.records.items.properties).not.toHaveProperty("total");
  });
  it("find it in Mini's search, with no box for it in the form there", async () => {
    const { items } = await worker(seed())("launcher.records.v1", { query: "50", table: "orders" });
    expect(items[0].detail.facts).toContainEqual({ label: "Total", value: "50" });
    expect(items[0].actions.find((a: { do: string }) => a.do === "form").input).not.toHaveProperty("total");
    const m = draftToManifest(draft()) as unknown as { launcher: { commands: { id: string; arguments?: { name: string }[] }[] } };
    expect(JSON.stringify(m.launcher)).not.toContain('"total"');
  });
});

describe("the app's own page", () => {
  interface T { all(): Record<string, Loose>[]; get(id: string): Loose; add(r: object): Loose; update(id: string, p: object, o?: object): Loose; remove(id: string): Loose; restore(r: object): Loose }
  const open = async (mini: ReturnType<typeof storage>) => {
    const win = new Window();
    Object.defineProperty(win, "parent", { value: { postMessage: () => undefined } });
    new Function("window", "document", appBootSource(surfacesOf(HTML)))(win, win.document);
    const mb = (win as unknown as { __mb: { kv(h: unknown): void; start(fn: unknown): Promise<void>; flush(): Promise<void> } }).__mb;
    mb.kv({ cap: mini.cap });
    let orders: T | null = null;
    await mb.start((_l: unknown, _s: unknown, m: { table(n: string): T }) => { orders = m.table("orders"); });
    return { orders: orders as unknown as T, flush: () => mb.flush() };
  };
  it("has it in every record, follows a change, and never saves it", async () => {
    const mini = storage(), { orders, flush } = await open(mini);
    const r = orders.add({ item: "Soap", price: 0.1, amount: 3, total: 77 });
    expect(r).toMatchObject({ total: 0.3, withTax: 0.36, who: "", left: null });
    expect(orders.update(r.id, { ...r, price: 2 }, r).total).toBe(6);
    expect(orders.all()[0]?.total).toBe(6);
    const gone = orders.remove(r.id);
    expect(gone.total).toBe(6);
    expect(orders.restore(gone).total).toBe(6);
    await flush();
    expect(mini.stored()).toHaveLength(1);
    for (const f of ["total", "withTax", "each", "left", "who"]) expect(mini.stored()[0]).not.toHaveProperty(f);
  });
});

describe("in and out", () => {
  const t = table();
  const rows = [kept("a", { price: 12.5, amount: 4, first: "Ada", last: "Moreau" }), kept("b", {})] as unknown as AppRecord[];
  const writer = recordWriter(tools, "mini-app-records");
  it("is a column of the spreadsheet, and not in a copy of everything", () => {
    const [head, a, b] = sheetWriter(tools, [t], () => rows).csv({ t, fields: t.fields, records: rows }).replace("\ufeff", "").split("\r\n");
    expect(head).toBe("Item,Price,Amount,Due,First,Last,Total,With tax,Each,Left,Who");
    expect(a).toBe("a,12.5,4,,Ada,Moreau,50,60,12.5,,Ada Moreau");
    expect(b).toBe("b,,,,,,,,,,");
    const back = writer.read(writer.copy("Shop", [t], () => rows, {}), [t], 100);
    expect(back.tables[0]?.records[0]).not.toHaveProperty("total");
  });
  it("takes no column of a spreadsheet, though it is called the same", () => {
    const cols = columnReader("en"), cells = cellReader(tools, cols);
    const read = cols.columns(cols.table({ rows: [["Item", "Price", "Total"], ["Soap", "2", "8"]], at: [1, 2] } as never));
    expect(cells.guess(t, read)).toEqual(["item", "price", null]);
    const taker = rowTaker(tools, [t], t, () => [], { limit: 10 });
    taker.take(1, { item: "Soap", total: 8 });
    expect(taker.done().problems[0]?.message).toContain("cannot be set");
  });
  it("is there for a job, which does not keep it either", () => {
    const over = jobTables([t], tools, new Map([["orders", rows]]), 100);
    const orders = over.table("orders") as { all(): Record<string, unknown>[]; update(id: string, p: object): Record<string, unknown> };
    expect(orders.all().map((r) => r.total)).toEqual([50, null]);
    expect(orders.update("b", { price: 2, amount: 2 }).total).toBe(4);
    expect(over.changes()[0]?.record).not.toHaveProperty("total");
  });
});

// ---- by hand -----------------------------------------------------------------------------------------------

const STOCK = composeApp(SPECS.find((s) => s.id === "stock") as (typeof SPECS)[0]).html;
const read = (html: string) => [...(readFields(html)?.tables ?? [])];
const worked = (label: string, work: RowWork): FieldRow => ({ ...newRow(label), type: "worked", work });
const withRows = (html: string, ...more: FieldRow[]): TableRows[] => read(html).map((x, i) => (i ? x : { ...x, rows: [...x.rows, ...more] }));
const done = (html: string, tables: readonly TableRows[]) => { const got = applyFields(html, tables, takenIn([html])); if ("problem" in got) throw new Error(got.problem); return got.html; };
const f = (field: string) => ({ field });

describe("by hand", () => {
  const worth = worked("Worth", { a: f("inStock"), op: "times", b: f("price") });
  const taxed = worked("With tax", { a: f(worth.id), op: "times", b: { typed: "1.2" } });
  it("is written as one line, may use one that was added with it, and reads back the same", () => {
    // The one that uses another may stand above it.
    const out = done(STOCK, withRows(STOCK, taxed, worth));
    expect(out).toContain('"withTax": "worked: worth times 1.2"');
    expect(out).toContain('"worth": "worked: inStock times price"');
    expect(checkApp(out, { icon: "users" }).filter((p) => p.severity === "error")).toEqual([]);
    expect(applyFields(out, read(out))).toEqual({ html: out });
    expect(read(out)[0]?.rows.find((r) => r.id === "worth")).toMatchObject({ type: "worked", kinds: ["worked"], work: { a: f("inStock"), op: "times", b: f("price") } });
    expect(lossesBetween(STOCK, out)).toEqual([]);
    expect(lossesBetween(out, STOCK)).toEqual([]);
  });
  it("follows a new name, and keeps what it uses from being hidden", () => {
    const out = done(STOCK, withRows(STOCK, worth));
    const renamed = done(out, read(out).map((x) => ({ ...x, rows: x.rows.map((r) => (r.id === "price" ? { ...r, label: "Cost" } : r)) })));
    expect(renamed).toContain('"worth": "worked: inStock times price"');
    const rows = read(renamed)[0]?.rows ?? [];
    expect(usedBy(rows.find((r) => r.id === "price") as FieldRow, rows)?.id).toBe("worth");
    expect(usedBy(rows.find((r) => r.id === "lowAt") as FieldRow, rows)).toBeUndefined();
    const cut = read(renamed).map((x) => ({ ...x, rows: x.rows.filter((r) => r.id !== "price") }));
    expect(applyFields(renamed, cut)).toEqual({ problem: "A field it is worked out from is hidden or gone. Choose another." });
  });
  it("comes back after it was hidden together with a field it uses", () => {
    const out = done(STOCK, withRows(STOCK, worth));
    const hidden = done(out, read(out).map((x) => ({ ...x, rows: x.rows.filter((r) => r.id !== "price" && r.id !== "worth") })));
    expect(read(hidden)[0]?.hidden.map((r) => [r.id, r.type])).toEqual([["price", "number"], ["worth", "worked"]]);
  });
  it("says what is wrong before it can be kept", () => {
    const wrong = (work: RowWork, ...more: FieldRow[]) => { const r = worked("X", work); const rows = [...(read(STOCK)[0]?.rows ?? []), ...more, r]; return rowProblem(r, rows); };
    expect(wrong({ a: f("inStock"), op: "plus", b: null })).toBe("Choose what it is worked out from.");
    expect(wrong({ a: f("inStock"), op: "plus", b: { typed: "1.2.3" } })).toBe("Type a number, like 12 or 0.2.");
    expect(wrong({ a: f("inStock"), op: "plus", b: { typed: "9);alert(1" } })).toBe("Type a number, like 12 or 0.2.");
    expect(wrong({ a: { typed: "1" }, op: "plus", b: { typed: "2" } })).toBe("Choose a field on one side at least.");
    const b = worked("B", { a: null, op: "plus", b: { typed: "1" } }), a = worked("A", { a: f(b.id), op: "plus", b: { typed: "1" } });
    const loop = { ...b, work: { ...(b.work as RowWork), a: f(a.id) } };
    expect(rowProblem(a, [a, loop])).toBe("This and “B” are worked out from each other, so neither has an answer. Choose another field in one of them.");
    expect(rowProblem({ ...a, work: { a: f(a.id), op: "plus", b: { typed: "1" } } }, [{ ...a, work: { a: f(a.id), op: "plus", b: { typed: "1" } } }])).toContain("from itself");
    const text = newRow("Note");
    expect(wrong({ a: f(text.id), op: "times", b: { typed: "2" } }, text)).toBe("“Note” does not hold a number. Choose another field.");
  });
  it("offers only what goes together", () => {
    const price = newRow("Price", "number"), due = newRow("Due", "date"), first = newRow("First"), last = newRow("Last"), x = newRow("X");
    const rows = [price, due, first, last, x];
    expect(opsFor(f(price.id), rows)).toEqual(["plus", "minus", "times", "divided by", "days after", "days before", "months after", "joined with"]);
    expect(opsFor(f(due.id), rows)).toEqual(["days until"]);
    expect(opsFor({ today: true }, rows)).toEqual(["days until"]);
    expect(sidesFor(x, rows, "days until").map((r) => r.label)).toEqual(["Due"]);
    expect(sidesFor(x, rows, "joined with").map((r) => r.label)).toEqual(["Price", "First", "Last"]);
    const now = withWork(worked("X", { a: f(price.id), op: "times", b: { typed: "2" } }), rows, { a: f(due.id) });
    expect(now.work).toEqual({ a: f(due.id), op: "days until", b: null });
    expect(guessWork(x, [due, x]).work).toEqual({ a: { today: true }, op: "days until", b: f(due.id) });
    expect(guessWork(x, [first, last, x]).work).toEqual({ a: f(first.id), op: "joined with", b: f(last.id) });
  });
  it("never takes the name of a field that people typed in", () => {
    const out = done(STOCK, withRows(STOCK, newRow("Worth", "number")));
    const back = applyFields(STOCK, withRows(STOCK, worth), takenIn([out, STOCK]));
    expect("html" in back && back.html).toContain('"worth2": "worked: inStock times price"');
  });
  it("is said in the chat, and to a model as a whole sentence", () => {
    const before = read(STOCK), after = withRows(STOCK, worth);
    expect(fieldsAsk(before, after)).toBe("Change what it keeps: add Worth, worked out");
    expect(fieldsModelAsk(before, after)).toBe("Add a field “Worth” to items that is worked out by itself: In stock times Price. Show it wherever the others show, but not in the form.");
  });
  it("shows an example with the numbers of a record that is there", () => {
    const rows = [...(read(STOCK)[0]?.rows ?? []), worth, taxed], records = examplesIn(STOCK, "items");
    expect(records.length).toBeGreaterThan(3);
    const first = records.find((r) => r.inStock && r.price) as { inStock: number; price: number };
    expect(workExample(worth, rows, [first])).toBe(`For example: ${first.inStock} × ${first.price} = ${tools.work(tablesOf(done(STOCK, withRows(STOCK, worth)))[0] as never, first as never)["worth" as never]}`);
    expect(workExample(taxed, rows, [{ inStock: 4, price: 12.5 }])).toBe("For example: 50 × 1.2 = 60");
    const z = worked("Z", { a: f("price"), op: "divided by", b: { typed: "0" } });
    expect(workExample(z, [...rows, z], [{ price: 3 }])).toBe("For example: 3 ÷ 0 = empty. Nothing can be divided by 0.");
    expect(workExample(worked("Z", { a: f("price"), op: "divided by", b: null }), rows, [])).toBeUndefined();
    // Days come in whole numbers.
    const sent = newRow("Sent", "date"), terms = newRow("Terms", "number");
    expect(workExample(worked("Due", { a: f(terms.id), op: "days after", b: f(sent.id) }), [sent, terms], [])).toMatch(/^For example: 14 days after [^=]+ = [^=]+$/);
    const a = newRow("First name"), b = newRow("Last name");
    const full = worked("Full", { a: f(a.id), op: "joined with", b: f(b.id) });
    expect(workExample(full, [a, b, full], [])).toBe("For example: First name Last name");
  });
});

describe("an app that says it changed kind", () => {
  it("is a loss for people who typed it before", () => {
    expect(lossesBetween(page({ item: "text", a: "number", total: "number" }), page({ item: "text", a: "number", total: "worked: a times 2" }))[0]?.what).toContain("it is now worked out");
  });
});
