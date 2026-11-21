// Widget themes in the dashboard document: a tile's `style`, `setTileStyle`, `placeFromCatalog`, import and export.
import { describe, expect, it } from "vitest";
import { MAX_ITEMS, defaultDoc, exportDoc, parseImport, placeFromCatalog, sanitizeDoc, setTileStyle } from "../src/core/doc";
import { insertIndexForCell, pack } from "../src/core/grid";
import type { Doc, Instance } from "../src/core/types";

const tile = (id: string, size: Instance["size"] = "s", extra: Partial<Instance> = {}): Instance => ({ id, ref: { t: "builtin", id: "clock" }, size, ...extra });
const docOf = (items: Instance[]): Doc => ({ v: 1, items, customs: {}, edited: false, seeded: [] });

describe("setTileStyle", () => {
  it("sets, merges and normalizes", () => {
    let d = docOf([tile("a"), tile("b")]);
    d = setTileStyle(d, "a", { mode: "dark" });
    expect(d.items[0]!.style).toEqual({ preset: "glass", mode: "dark", split: true });
    expect(d.edited).toBe(true);
    d = setTileStyle(d, "a", { tint: "warn", split: false });
    expect(d.items[0]!.style).toEqual({ preset: "glass", mode: "dark", tint: "warn", split: false });
    d = setTileStyle(d, "a", { tint: null });
    expect(d.items[0]!.style).toEqual({ preset: "glass", mode: "dark", split: false });
    expect(d.items[1]!.style).toBeUndefined();
  });
  it("repairs a bad patch instead of throwing", () => {
    const d = setTileStyle(docOf([tile("a")]), "a", { mode: "sepia", preset: "neon", tint: "pink", split: "x" });
    expect(d.items[0]!.style).toBeUndefined(); // everything fell back to the default, which is not stored
    const d2 = setTileStyle(docOf([tile("a")]), "a", { mode: "light", preset: 3, tint: 9 });
    expect(d2.items[0]!.style).toEqual({ preset: "glass", mode: "light", split: true });
  });
  it("null (or a non-object) clears the style", () => {
    const d = docOf([tile("a", "s", { style: { preset: "glass", mode: "dark", split: true } })]);
    expect(setTileStyle(d, "a", null).items[0]!.style).toBeUndefined();
    expect("style" in setTileStyle(d, "a", null).items[0]!).toBe(false);
    expect(setTileStyle(d, "a", "dark" as never).items[0]!.style).toBeUndefined();
  });
  it("an unknown tile or a patch that changes nothing returns the same doc", () => {
    const d = docOf([tile("a", "s", { style: { preset: "glass", mode: "dark", split: true } })]);
    expect(setTileStyle(d, "nope", { mode: "light" })).toBe(d);
    expect(setTileStyle(d, "a", { mode: "dark" })).toBe(d);
    const plain = docOf([tile("a")]);
    expect(setTileStyle(plain, "a", {})).toBe(plain);
    expect(setTileStyle(plain, "a", { mode: "auto" })).toBe(plain);
    expect(setTileStyle(plain, "a", null)).toBe(plain);
  });
  it("does not touch the other tiles (identity kept)", () => {
    const d = docOf([tile("a"), tile("b")]);
    const n = setTileStyle(d, "a", { mode: "light" });
    expect(n.items[1]).toBe(d.items[1]);
  });
});

describe("a stored dashboard with and without styles", () => {
  it("an old document (no style anywhere) loads unchanged", () => {
    const old = { v: 1, items: [{ id: "a", ref: { t: "builtin", id: "clock" }, size: "s" }, { id: "b", ref: { t: "app", app: "x", widget: "y" }, size: "m", title: "T" }], customs: {}, edited: true, seeded: [] };
    const d = sanitizeDoc(old)!;
    expect(d.items).toEqual(old.items);
    expect(d.items.every((i) => !("style" in i))).toBe(true);
  });
  it("keeps a valid style, repairs a bad one and drops the garbage", () => {
    const raw = {
      v: 1, edited: true, seeded: [], customs: {},
      items: [
        { id: "a", ref: { t: "builtin", id: "clock" }, size: "s", style: { preset: "glass", mode: "light", tint: "ok", split: false, junk: 1 } },
        { id: "b", ref: { t: "builtin", id: "clock" }, size: "s", style: { preset: "evil", mode: "x", tint: "pink" } },
        { id: "c", ref: { t: "builtin", id: "clock" }, size: "s", style: "dark" },
        { id: "d", ref: { t: "builtin", id: "clock" }, size: "s", style: null },
        { id: "e", ref: { t: "builtin", id: "clock" }, size: "s", style: [1] },
        { id: "f", ref: { t: "builtin", id: "clock" }, size: "s", style: JSON.parse('{"mode":"dark","__proto__":{"mode":"light"}}') },
      ],
    };
    const d = sanitizeDoc(raw)!;
    expect(d.items[0]!.style).toEqual({ preset: "glass", mode: "light", tint: "ok", split: false });
    for (const i of [1, 2, 3, 4]) expect("style" in d.items[i]!).toBe(false);
    expect(d.items[5]!.style).toEqual({ preset: "glass", mode: "dark", split: true });
  });
  it("round-trips through export and import, normalized", () => {
    const d = setTileStyle(setTileStyle(docOf([tile("a"), tile("b")]), "a", { mode: "dark", tint: "agent" }), "b", { split: false });
    const out = JSON.parse(exportDoc(d));
    expect(out.format).toBe("mini.dashboard/v1");
    expect(out.dashboard.items[0].style).toEqual({ preset: "glass", mode: "dark", tint: "agent", split: true });
    const back = parseImport(exportDoc(d));
    expect(back.ok).toBe(true);
    if (back.ok) expect(back.doc.items.map((i) => i.style)).toEqual([d.items[0]!.style, d.items[1]!.style]);
  });
  it("imports hostile JSON without throwing and keeps the size limits", () => {
    const hostile = `{"format":"mini.dashboard/v1","dashboard":{"customs":{},"items":[${Array.from({ length: MAX_ITEMS + 40 }, (_, i) => `{"id":"t${i}","ref":{"t":"builtin","id":"clock"},"size":"s","style":${i % 2 ? '{"mode":"<img onerror=x>","preset":{"a":1},"tint":["warn"],"split":{}}' : '{"__proto__":{"mode":"dark"},"mode":"light","evil":1}'}}`).join(",")}]}}`;
    const r = parseImport(hostile);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.doc.items).toHaveLength(MAX_ITEMS);
    for (const i of r.doc.items) {
      const st = i.style;
      if (st) expect(["auto", "light", "dark"]).toContain(st.mode);
      if (st) expect(Object.keys(st).every((k) => ["preset", "mode", "tint", "split"].includes(k))).toBe(true);
    }
    expect(({} as { mode?: string }).mode).toBeUndefined();
    expect(parseImport(JSON.stringify({ dashboard: { items: [{ id: "a", ref: { t: "builtin", id: "clock" }, size: "s", style: 5 }] } })).ok).toBe(true);
  });
});

describe("insertIndexForCell", () => {
  type L = { id: string; size: Instance["size"] }[];
  const items = (sizes: Instance["size"][]): L => sizes.map((size, i) => ({ id: `i${i}`, size }));
  const posOf = (list: L, size: Instance["size"], idx: number, cols: 1 | 2 | 4) => {
    const all: L = [...list.slice(0, idx), { id: "new", size }, ...list.slice(idx)];
    return pack(all, cols).placed.find((p) => p.id === "new")!;
  };
  it("puts a widget exactly on an occupied cell and lets the occupant flow after it", () => {
    const list = items(["s", "s", "s", "s", "s", "s"]);
    for (let row = 0; row < 2; row++) for (let col = 0; col < 4; col++) {
      if (row === 1 && col > 1) continue;
      const i = insertIndexForCell(list, "s", { col, row }, 4);
      const p = posOf(list, "s", i, 4);
      expect([p.col, p.row]).toEqual([col, row]);
    }
  });
  it("goes to the end for a cell past the last widget and to 0 for an empty list", () => {
    const list = items(["s", "s"]);
    expect(insertIndexForCell(list, "s", { col: 3, row: 9 }, 4)).toBe(2);
    expect(insertIndexForCell([], "xl", { col: 2, row: 2 }, 4)).toBe(0);
  });
  it("clamps a cell outside the grid and survives nonsense numbers", () => {
    const list = items(["s", "s", "s"]);
    expect(insertIndexForCell(list, "m", { col: -5, row: -5 }, 4)).toBe(0);
    expect(() => insertIndexForCell(list, "m", { col: NaN, row: Infinity }, 2)).not.toThrow();
    expect(insertIndexForCell(list, "xl", { col: 3, row: 0 }, 1)).toBeGreaterThanOrEqual(0);
  });
  it("collides with a tall widget: the result never overlaps it", () => {
    const list = items(["l", "s", "s"]);
    const i = insertIndexForCell(list, "s", { col: 0, row: 1 }, 4);
    const all: L = [...list.slice(0, i), { id: "new", size: "s" }, ...list.slice(i)];
    const placed = pack(all, 4).placed;
    for (const a of placed) for (const b of placed) if (a.id < b.id) expect(a.col + a.w <= b.col || b.col + b.w <= a.col || a.row + a.h <= b.row || b.row + b.h <= a.row).toBe(true);
  });
});

describe("placeFromCatalog", () => {
  it("places at a cell with the others reflowing, marks the doc edited and gives the new id", () => {
    const d = docOf([tile("a"), tile("b"), tile("c"), tile("d"), tile("e")]);
    const r = placeFromCatalog(d, { app: "dev.mini.notes", widget: "recent", size: "s", cell: { col: 1, row: 0 } });
    expect(r.placed).toBe(true);
    if (!r.placed) return;
    expect(r.index).toBe(1);
    expect(r.doc.items.map((i) => i.id)).toEqual(["a", r.id, "b", "c", "d", "e"]);
    expect(r.doc.items[1]!.ref).toEqual({ t: "app", app: "dev.mini.notes", widget: "recent" });
    expect(r.doc.edited).toBe(true);
    const p = pack(r.doc.items, 4).placed.find((x) => x.id === r.id)!;
    expect([p.col, p.row]).toEqual([1, 0]);
  });
  it("appends without a cell, with an optional style and input", () => {
    const r = placeFromCatalog(docOf([tile("a")]), { app: "x", widget: "y", size: "l", style: { mode: "dark", tint: "warn", evil: 1 }, input: { n: 1 } });
    expect(r.placed && r.index).toBe(1);
    if (r.placed) expect(r.doc.items[1]).toMatchObject({ size: "l", input: { n: 1 }, style: { preset: "glass", mode: "dark", tint: "warn", split: true } });
  });
  it("uses the grid width it is given", () => {
    const d = docOf([tile("a", "m"), tile("b", "m")]);
    const r = placeFromCatalog(d, { app: "x", widget: "y", size: "m", cell: { col: 0, row: 1 }, cols: 2 });
    expect(r.placed && r.index).toBe(1);
  });
  it("refuses when the grid is full and leaves the doc alone", () => {
    const d = docOf(Array.from({ length: MAX_ITEMS }, (_, i) => tile(`t${i}`)));
    const r = placeFromCatalog(d, { app: "x", widget: "y", size: "s", cell: { col: 0, row: 0 } });
    expect(r).toEqual({ doc: d, placed: false, reason: "full" });
    expect(r.doc).toBe(d);
    const one = placeFromCatalog(docOf(Array.from({ length: MAX_ITEMS - 1 }, (_, i) => tile(`t${i}`))), { app: "x", widget: "y", size: "s" });
    expect(one.placed).toBe(true);
    if (one.placed) expect(one.doc.items).toHaveLength(MAX_ITEMS);
  });
  it("refuses an empty app or widget id and treats an unknown size as m", () => {
    const d = defaultDoc([]);
    expect(placeFromCatalog(d, { app: "", widget: "y", size: "s" })).toMatchObject({ placed: false, reason: "invalid" });
    expect(placeFromCatalog(d, { app: "x", widget: "", size: "s" })).toMatchObject({ placed: false, reason: "invalid" });
    const r = placeFromCatalog(d, { app: "x", widget: "y", size: "huge" as never });
    expect(r.placed && r.doc.items.at(-1)!.size).toBe("m");
  });
});
