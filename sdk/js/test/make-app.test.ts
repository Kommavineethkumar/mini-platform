// What an app hands Builder for "Make an app from this" (src/makeApp.ts): exact keys, cut to the limits, read as strictly as it is written.
import { describe, expect, it } from "vitest";
import { makeAppRequest, readAppSeed, SEED_LIMITS, SEED_MAX_AGE_MS } from "../src/index";

const NOW = 1_800_000_000_000;
const seq = () => 0.5;

describe("makeAppRequest", () => {
  it("sends exactly what it was given, with an id and a time, and reads back the same", () => {
    const back = { view: "main", params: { noteId: "n1" } };
    const r = makeAppRequest({ kind: "note", title: " Launch\n checklist ", text: "One\r\n\r\n\r\n\r\ntwo", list: [{ text: "Book", done: true }, { text: " " }], back }, NOW, seq);
    expect(r).toEqual({ intent: "make.app", data: { v: 1, id: "i".repeat(16), at: NOW, kind: "note", title: "Launch checklist", text: "One\n\ntwo", list: [{ text: "Book", done: true }], back } });
    expect(readAppSeed(JSON.parse(JSON.stringify(r.data)), NOW + 5)).toEqual(r.data);
  });

  it("cuts to the limits and says when text was left out", () => {
    const many = Array.from({ length: 200 }, (_, i) => ({ text: `${i} ${"x".repeat(400)}` }));
    const { data } = makeAppRequest({
      kind: "table", title: "t".repeat(500), text: "w".repeat(SEED_LIMITS.text + 1), list: many,
      table: { columns: Array.from({ length: 40 }, (_, i) => ({ name: `c${i}` })), rows: Array.from({ length: 30 }, () => Array.from({ length: 40 }, () => "v".repeat(300))), count: 3000 },
    }, NOW);
    expect([data.title.length, data.text?.length, data.cut, data.list?.length, data.list?.[0]?.text.length]).toEqual([SEED_LIMITS.title, SEED_LIMITS.text, true, SEED_LIMITS.items, SEED_LIMITS.item]);
    expect([data.table?.columns.length, data.table?.rows.length, data.table?.rows[0]?.length, data.table?.rows[0]?.[0]?.length, data.table?.count]).toEqual([SEED_LIMITS.columns, SEED_LIMITS.rows, SEED_LIMITS.columns, SEED_LIMITS.cell, 3000]);
  });

  it("drops a column without a name with its cells, and keeps choices only for a choice", () => {
    const { data } = makeAppRequest({ kind: "table", title: "T", table: { columns: [{ name: "A" }, { name: " " }, { name: "S", type: "choice", choices: ["x", "x", "y"] }, { name: "N", type: "number", choices: ["1"] }], rows: [["1", "2", "3", "4"]], count: 1 } }, NOW);
    expect(data.table).toEqual({ columns: [{ name: "A" }, { name: "S", type: "choice", choices: ["x", "y"] }, { name: "N", type: "number" }], rows: [["1", "3", "4"]], count: 1 });
  });

  it("a thing without a name goes by its kind", () => { expect(makeAppRequest({ kind: "note", title: " " }, NOW).data.title).toBe("Untitled note"); });
});

describe("readAppSeed", () => {
  const good = makeAppRequest({ kind: "note", title: "A" }, NOW).data;
  it("is null for anything that is not one, and keeps no other field", () => {
    for (const bad of [null, [], "x", {}, { ...good, v: 2 }, { ...good, id: "../x" }, { ...good, at: "now" }, { ...good, kind: "secret" }, { ...good, title: 3 }]) expect(readAppSeed(bad, NOW)).toBeNull();
    expect(readAppSeed({ ...good, from: "dev.mini.notes", token: "t", back: { view: "main" } }, NOW)).toEqual(good);
  });
  it("says a press long ago is old", () => { expect(readAppSeed(good, NOW + SEED_MAX_AGE_MS + 1)).toBe("old"); });
});

describe("a whole table", () => {
  const columns = [{ name: "A", type: "choice" as const, choices: ["x", "y"], known: true as const }, { name: "" }], rows = Array.from({ length: 9 }, (_, i) => [`a${i}`, `b${i}\nc`]);
  it("goes beside the first rows of it, with its unnamed columns and what the sender knows of each", () => {
    const { data } = makeAppRequest({ kind: "table", title: "T", table: { columns, rows, count: 9 } }, NOW);
    expect(data.table).toEqual({ columns: [{ name: "A", type: "choice", choices: ["x", "y"] }], rows: rows.slice(0, 5).map((r) => [r[0]]), count: 9 });
    expect(data.sheet).toEqual({ columns, rows, count: 9 });
    expect(readAppSeed(JSON.parse(JSON.stringify(data)), NOW)).toEqual(data);
  });
  it("is not there when only the first rows were given to look at, or when it is malformed", () => {
    expect(makeAppRequest({ kind: "table", title: "T", table: { columns, rows: rows.slice(0, 5), count: 90 } }, NOW).data.sheet).toBeUndefined();
    const good = makeAppRequest({ kind: "table", title: "T", table: { columns, rows, count: 9 } }, NOW).data;
    for (const sheet of [null, [], { columns: [], rows }, { columns, rows: "x" }, { columns: "x", rows }]) expect((readAppSeed({ ...good, sheet }, NOW) as { sheet?: unknown }).sheet).toBeUndefined();
    expect((readAppSeed({ ...good, sheet: { columns: [3, {}], rows: [3, [{ a: 1 }, "\u202eok"]], count: "many", more: 1 } }, NOW) as { sheet?: unknown }).sheet).toEqual({ columns: [{ name: "" }, { name: "" }], rows: [["", ""], ["", "ok"]], count: 2 });
  });
});
