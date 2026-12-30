import { describe, expect, it } from "vitest";
import { badRemoved, badRow, badTable, between, betweenMany, CAP, copyOf, inOrder, mayTakeOff, type Placed, makeRoom, removedWords, spread, toKeep, toShare, withCell, type Ready } from "../src/teamTables";

const by = { id: "asha", name: "Asha" };
const made = (rows: string[][], columns = ["Dish", "Who"]) => toShare({ name: "Lunch", columns, rows }, by, 5);
const ok = (r: ReturnType<typeof made>): Ready => { if ("no" in r) throw new Error(r.no); return r; };

it("finds a place between any two rows, however often", () => {
  expect(between("", "") > "").toBe(true);
  for (const [a, b] of [["", "1"], ["1", "2"], ["i", "i1"], ["a", "az"], ["zz", ""], ["", "01"], ["1z", "2"], ["i", "ii"]] as const) {
    let hi: string = b;
    for (let i = 0; i < 25; i++) { const m = between(a, hi); expect(m > a, `${m} after ${a}`).toBe(true); if (hi) expect(m < hi, `${m} before ${hi}`).toBe(true); hi = m; }
    let lo: string = a;
    for (let i = 0; i < 25; i++) { const m = between(lo, b); expect(m > lo, `${m} after ${lo}`).toBe(true); if (b) expect(m < b, `${m} before ${b}`).toBe(true); lo = m; }
  }
});
it("finds a place for many rows at once, and for one after another at the end, without long keys", () => {
  for (const [a, b] of [["a", "b"], ["1z", "2"], ["5", "51"], ["", "01"], ["zzzz", ""], ["", ""]] as const) {
    const keys = betweenMany(a, b, 700);
    expect([...new Set(keys)].sort()).toEqual(keys);
    expect((keys[0] ?? "") > a && (!b || (keys.at(-1) ?? "z") < b), `${a} ${b}`).toBe(true);
  }
  let last = spread(1_500).at(-1) ?? "";
  for (let i = 0; i < 2_000; i++) { const next = betweenMany(last, "", 1)[0] ?? ""; expect(next > last && next.length <= 5).toBe(true); last = next; }
});
it("no place ends where nothing can stand before it", () => {
  for (const o of [...spread(40), ...spread(1_500), ...betweenMany("a", "b", 200)]) expect(o.endsWith("0")).toBe(false);
});
it("spreads the rows of a new table out in their order", () => {
  for (const n of [1, 35, 36, 1_500]) { const keys = spread(n); expect(new Set(keys).size).toBe(n); expect([...keys].sort()).toEqual(keys); }
});
it("puts rows of one place in the same order for everyone", () => {
  const a = { id: "aaaa", row: { o: "5" } }, b = { id: "bbbb", row: { o: "5" } }, c = { id: "cccc", row: { o: "3" } };
  expect([b, a, c].sort(inOrder)).toEqual([c, a, b]);
});
it("makes a table for the team out of one of the person's, and back", () => {
  const r = ok(made([["Dal", "Asha"], ["", ""], ["Rice", ""]]));
  expect(r.table).toEqual({ name: "Lunch", columns: [{ id: "c0", name: "Dish" }, { id: "c1", name: "Who" }], by, at: 5, rows: 2 });
  expect(r.rows.map((x) => { const { o: _, ...cells } = x.row; return cells; })).toEqual([{ c0: "Dal", c1: "Asha" }, { c0: "Rice" }]);
  expect(badTable(`t:${r.id}`, r.table)).toBeNull();
  for (const x of r.rows) expect(badRow(`r:${x.id}`, x.row)).toBeNull();
  expect(copyOf(r.table, r.rows)).toEqual({ name: "Lunch", columns: ["Dish", "Who"], rows: [["Dal", "Asha"], ["Rice", ""]] });
});
it("says no in words to a table that does not fit", () => {
  expect(made([["", " "]])).toEqual({ no: "There is nothing in this table yet." });
  expect(made(Array.from({ length: 1_501 }, () => ["a", "b"]))).toMatchObject({ no: expect.stringContaining("at most 1,500 rows, and this one has 1,501") });
  expect(made([["a"]], Array.from({ length: 51 }, () => "x"))).toMatchObject({ no: expect.stringContaining("at most 50 columns") });
  expect(made([["a", "b"], ["x".repeat(CAP.cell + 1), ""]])).toMatchObject({ no: expect.stringContaining("A cell in row 2 is too long") });
  expect(made([Array.from({ length: 4 }, () => "x".repeat(7_900))], ["a", "b", "c", "d"])).toMatchObject({ no: "Row 1 holds too much for a team’s table." });
  expect(made(Array.from({ length: 400 }, () => ["x".repeat(7_900), ""]))).toMatchObject({ no: expect.stringContaining("holds too much") });
});
it("reads nothing that is not a table or a row", () => {
  const good = { name: "Lunch", columns: [{ id: "c0", name: "Dish" }], by, at: 1, rows: 0 };
  expect(badTable("t:abcd", good)).toBeNull();
  for (const bad of [null, [], { ...good, name: " " }, { ...good, columns: [] }, { ...good, columns: [{ id: "__proto__", name: "x" }] }, { ...good, columns: [good.columns[0], good.columns[0]] }, { ...good, by: { id: "" } }, { ...good, at: "now" }, { ...good, rows: -1 }]) expect(badTable("t:abcd", bad)).not.toBeNull();
  expect(badTable("x:abcd", good)).not.toBeNull();
  expect(badRow("r:abcd", { o: "5", c0: "Dal" })).toBeNull();
  for (const bad of [null, {}, { o: "" }, { o: "A" }, { o: "5", c0: 4 }, { o: "5", name: "x" }, { o: "5", c0: "x".repeat(CAP.cell + 1) }]) expect(badRow("r:abcd", bad)).not.toBeNull();
});
it("keeps no field for an empty cell", () => {
  expect(withCell({ o: "5", c0: "Dal" }, "c0", "")).toEqual({ o: "5" });
  expect(withCell({ o: "5" }, "c1", "Ben")).toEqual({ o: "5", c1: "Ben" });
});
it("lets who shared it and who runs the place take it off", () => {
  const t = ok(made([["a", "b"]])).table;
  expect([mayTakeOff(t, "asha", "member"), mayTakeOff(t, "ben", "member"), mayTakeOff(t, "ben", "admin"), mayTakeOff(t, undefined, "viewer")]).toEqual([true, false, true, false]);
});
it("keeps removed rows in few entries that each fit, and no row that says nothing", () => {
  const row = (id: string, c0: string) => ({ id, row: { o: "5", ...(c0 ? { c0 } : {}) } });
  expect(toKeep([row("aaaa", "Dal"), row("bbbb", ""), row("cccc", "Rice")])).toEqual([[row("aaaa", "Dal"), row("cccc", "Rice")]]);
  expect(toKeep([row("bbbb", "")])).toEqual([]);
  const long = Array.from({ length: 30 }, (_, i) => row(`r${100 + i}`, "ü".repeat(4_000))), kept = toKeep(long);
  expect(kept.flat()).toEqual(long);
  expect(kept.length).toBeLessThan(6);
  for (const some of kept) { expect(new TextEncoder().encode(JSON.stringify(some)).length).toBeLessThan(60_000); expect(badRemoved("x", some)).toBeNull(); }
  for (const bad of [null, [], [null], [{ id: "aaaa" }], [{ id: "NO", row: { o: "5" } }], [{ id: "aaaa", row: { o: "5", c0: 4 } }]]) expect(badRemoved("x", bad)).not.toBeNull();
});
it("names removed rows by what the first one says", () => {
  const cols = [{ id: "c0", name: "Dish" }, { id: "c1", name: "Who" }], row = { id: "aaaa", row: { o: "5", c0: "Dal", c1: "Asha" } };
  expect([removedWords([row], cols), removedWords([row, row], cols), removedWords([row, row, row], cols)]).toEqual([{ title: "Dal, Asha" }, { title: "Dal, Asha", line: "with 1 more row" }, { title: "Dal, Asha", line: "with 2 more rows" }]);
  expect(removedWords([{ id: "aaaa", row: { o: "5", c0: "x".repeat(200) } }], cols).title).toBe(`${"x".repeat(80)}…`);
});

describe("room for a row", () => {
  const rows = (keys: string[]): Placed[] => keys.map((o, i) => ({ id: `row${i.toString(36).padStart(4, "0")}`, row: { o, c0: String(i) } }));
  /** The table once a row was put in before the one at `i`; the rows that made room for it are there one by one, and none is ever out of its place. */
  const put = (table: Placed[], i: number, id: string): Placed[] => {
    const { places, moved } = makeRoom(table, i, 1), said = table.map((p) => p.id), now = new Map(table.map((p) => [p.id, p]));
    for (const p of moved) { now.set(p.id, p); expect([...now.values()].sort(inOrder).map((x) => x.id)).toEqual(said); expect(badRow(`r:${p.id}`, p.row)).toBeNull(); }
    const one: Placed = { id, row: { o: places[0] } };
    expect(badRow(`r:${id}`, one.row)).toBeNull();
    return [...now.values(), one].sort(inOrder);
  };

  it("never runs out at one spot, and moves few rows for it", () => {
    for (const at of [(_: number) => 3, (n: number) => 3 + n, (n: number) => 3 + (n >> 1)]) {
      let table = rows(spread(20)), moved = 0;
      for (let n = 0; n < 1_500; n++) {
        const i = at(n), want = table.map((p) => p.id), id = `new${n.toString(36).padStart(4, "0")}`;
        const had = makeRoom(table, i, 1).moved.length;
        moved += had;
        if (had || n % 50 === 0) table = put(table, i, id); else table = [...table.slice(0, i), { id, row: { o: makeRoom(table, i, 1).places[0] } }, ...table.slice(i)];
        want.splice(i, 0, id);
        expect(table[i].id).toBe(id);
        if (had) expect(table.map((p) => p.id)).toEqual(want);
      }
      expect([...table].sort(inOrder).map((p) => p.id)).toEqual(table.map((p) => p.id));
      expect(moved).toBeLessThan(3_000);
    }
  });

  it("puts a row between two that got the same key", () => {
    for (const keys of [["b", "b"], ["a", "b", "b", "b", "c"], ["b", "b", "b", "b", "b", "b", "b", "b", "b"]]) for (let i = 1; i < keys.length; i++) {
      const table = rows(keys), want = table.map((p) => p.id);
      want.splice(i, 0, "fresh");
      expect(put(table, i, "fresh").map((p) => p.id)).toEqual(want);
    }
  });

  it("leaves the others alone where there is room", () => {
    const table = rows(spread(30));
    for (let i = 0; i <= 30; i++) { const { places, moved } = makeRoom(table, i, 3); expect([moved.length, places.length]).toEqual([0, 3]); }
  });
});
