// What a record says of the spreadsheet it came from, and what taking that back comes to (core/app/broughtIn.ts). No page.
import { describe, expect, it } from "vitest";
import { BROUGHT_IN, importBook } from "../src/core/app/broughtIn";
import { type AppRecord, type Move, RECORD_LIMITS, recordTools, type TableSpec } from "../src/core/app/records";

const TABLES = [
  { name: "firms", one: "firm", many: "firms", title: "name", fields: [{ name: "name", type: "text", required: true }] },
  { name: "deals", one: "deal", many: "deals", title: "name", fields: [{ name: "name", type: "text", required: true }, { name: "value", type: "number" }, { name: "firm", type: "link", table: "firms" }] },
] as unknown as TableSpec[];
const tools = recordTools(RECORD_LIMITS);
const book = importBook(tools, TABLES, BROUGHT_IN);
const rec = (id: string, o: object = {}) => ({ id, name: id, createdAt: 1, updatedAt: 1, ...o }) as unknown as AppRecord;
/** The records of an app, and what is done to them. */
function world() {
  const rows: Record<string, AppRecord[]> = { firms: [], deals: [] };
  const of = (t: string) => rows[t] ?? [];
  const apply = (moves: Move[]) => { for (const m of moves) { const id = (m.from ?? m.to)?.id; rows[m.table] = [...of(m.table).filter((r) => r.id !== id), ...(m.to ? [m.to] : [])]; } };
  const change = (table: string, id: string, o: object) => { const from = of(table).find((r) => r.id === id) as AppRecord; return { table, from, to: { ...from, ...o } as AppRecord }; };
  const add = (table: string, r: AppRecord): Move => ({ table, from: null, to: r });
  return { of, apply, change, add, yes: () => true };
}
const plain = (r: AppRecord | undefined) => { const { [BROUGHT_IN]: _b, updatedAt: _u, ...rest } = (r ?? {}) as Record<string, unknown>; return rest; };

describe("an import that is kept with its records", () => {
  it("takes back the last one, and then the one before it", () => {
    const w = world();
    w.apply(book.stamp([w.add("deals", rec("a", { value: 1 })), w.add("deals", rec("b", { value: 1 }))]));
    const first = book.list(w.of)[0]?.id ?? "";
    w.apply(book.stamp([w.change("deals", "a", { value: 2 })], { id: "u1", name: "Asha" }));
    const list = book.list(w.of), second = list.find((x) => x.id !== first);
    expect(list).toHaveLength(2);
    expect(second).toMatchObject({ by: { name: "Asha" }, tables: [{ added: [], changed: [{ id: "a" }] }] });
    // The older one first: what the newer one changed was changed since.
    expect(book.back(first, w.of, w.yes)).toMatchObject({ removed: 1, restored: 0, later: [{ r: { id: "a" } }] });
    w.apply(book.back(second?.id ?? "", w.of, w.yes).moves);
    expect(plain(w.of("deals").find((r) => r.id === "a"))).toEqual({ id: "a", name: "a", value: 1, createdAt: 1 });
    expect(book.back(first, w.of, w.yes)).toMatchObject({ removed: 2, later: [] });
    w.apply(book.back(first, w.of, w.yes).moves);
    expect(w.of("deals")).toEqual([]);
    expect(book.list(w.of)).toEqual([]);
  });
  it("puts back only the fields that are still what the spreadsheet made them", () => {
    const w = world();
    w.apply([w.add("deals", rec("a", { value: 1 }))]);
    w.apply(book.stamp([w.change("deals", "a", { value: 2, name: "A" })]));
    w.apply([w.change("deals", "a", { value: 9 })]);
    const back = book.back(book.list(w.of)[0]?.id ?? "", w.of, w.yes);
    expect(back).toMatchObject({ restored: 1, later: [{ r: { id: "a" } }] });
    expect(plain(back.moves[0]?.to ?? undefined)).toMatchObject({ name: "a", value: 9 });
  });
  it("puts back a field that has another name by now, for the versions before that too", () => {
    const w = world();
    w.apply([w.add("deals", rec("a", { value: 1 }))]);
    w.apply(book.stamp([w.change("deals", "a", { value: 2 })]));
    const now = TABLES.map((t) => (t.name === "deals" ? { ...t, fields: t.fields.map((f) => (f.name === "value" ? { ...f, name: "worth", moved: [f] } : f)) } : t));
    const deals = now[1] as TableSpec, later = importBook(tools, now, BROUGHT_IN), of = (t: string) => w.of(t).map((r) => tools.read(now.find((x) => x.name === t) as TableSpec, r) as AppRecord);
    const back = later.back(later.list(of)[0]?.id ?? "", of, w.yes);
    expect(back).toMatchObject({ restored: 1, later: [] });
    expect(tools.read(deals, back.moves[0]?.to)).toMatchObject({ worth: 1 });
    expect(back.moves[0]?.to).toMatchObject({ value: 1 });
  });
  it("keeps what a record that stays points to, and leaves what this person may not change", () => {
    const w = world();
    w.apply(book.stamp([w.add("firms", rec("f")), w.add("firms", rec("g")), w.add("deals", rec("a", { firm: "g" }))]));
    w.apply([w.add("deals", rec("own", { firm: "f" }))]);
    const id = book.list(w.of)[0]?.id ?? "";
    expect(book.back(id, w.of, w.yes)).toMatchObject({ removed: 2, needed: [{ r: { id: "f" } }] });
    expect(book.back(id, w.of, (_w, _t, r) => r !== "a")).toMatchObject({ removed: 0, theirs: 1, needed: [{ r: { id: "g" } }, { r: { id: "f" } }] });
  });
  it("leaves an app its own field of that name, and reads nothing into what is not its own", () => {
    const own = [{ ...TABLES[1], fields: [...(TABLES[1]?.fields ?? []), { name: BROUGHT_IN, type: "text" }] }] as unknown as TableSpec[];
    const other = importBook(tools, own, BROUGHT_IN), move: Move = { table: "deals", from: null, to: rec("a", { [BROUGHT_IN]: "by post" }) };
    expect(other.stamp([move])).toEqual([move]);
    for (const x of ["x", 1, null, {}, { i: 1, t: 1 }, { i: "a", t: 1, w: null }]) expect(book.list((t) => (t === "deals" ? [rec("a", { [BROUGHT_IN]: x })] : []))).toEqual([]);
  });
});
