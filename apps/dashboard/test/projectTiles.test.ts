// Widgets kept for one project: what is read back, which tiles are its own, another's or nobody's, and the two bands of the grid.
import { expect, it } from "vitest";
import { exportDoc } from "../src/core/doc";
import { withPart } from "../src/core/dayparts";
import { packBand } from "../src/core/grid";
import { elsewhereOf, generalOf, keptOf, onlyIn, ownOf, parseKept, renamed, withOnly, type KeptRecord } from "../src/core/projectTiles";
import type { Instance } from "../src/core/types";

const clock = (id: string): Instance => ({ id, ref: { t: "builtin", id: "clock" }, size: "s" });
const needs: Instance = { id: "n", ref: { t: "builtin", id: "needs-you" }, size: "m" };
const A = { key: "pj_a", name: "Spring launch" }, B = { key: "team:b", name: "Press" };

it("reads back only whole entries under tile ids", () => {
  expect(parseKept({ a: { ...A, more: 1 }, b: { ...B, only: true }, "c d": A, e: { key: "pj_a" }, f: { key: "no key", name: "x" }, g: null, h: "pj_a", i: { ...A, only: "yes" } })).toEqual({ a: A, b: { ...B, only: true }, i: A });
  for (const v of [null, undefined, "x", 4, [A]]) expect(parseKept(v)).toEqual({});
});

it("tells a project's own, another's and the rest apart; Needs you is never kept nor set aside", () => {
  const r: KeptRecord = { a: A, b: B, n: B }, items = [clock("a"), clock("b"), clock("c"), needs];
  expect([...ownOf(r, items, "pj_a")]).toEqual(["a"]);
  expect([...elsewhereOf(r, items, "pj_a")]).toEqual(["b"]);
  expect([...elsewhereOf(r, items, undefined)]).toEqual(["a", "b"]);
  expect([...generalOf(r, items)]).toEqual(["c"]);
  expect(keptOf(r, needs)).toBeNull();
  expect(keptOf({}, clock("toString"))).toBeNull();
});

it("a new name and Only these reach every tile of that project and no other", () => {
  const r: KeptRecord = { a: A, b: B, c: A };
  expect(renamed(r, "pj_a", "Summer")).toEqual({ a: { ...A, name: "Summer" }, b: B, c: { ...A, name: "Summer" } });
  const on = withOnly(r, "pj_a", true);
  expect([onlyIn(on, "pj_a"), onlyIn(on, "team:b")]).toEqual([true, false]);
  expect(withOnly(on, "pj_a", false)).toEqual(r);
  expect(withOnly(r, "pj_none", true)).toBe(r);
  expect(withPart(r, "a", null)).toEqual({ b: B, c: A });
});

it("is not in what is exported", () => {
  expect(exportDoc({ v: 1, items: [clock("a")], customs: {}, edited: true, seeded: [] })).not.toMatch(/pj_|Spring/);
});

it("packs the band by itself, so nothing of the rest fills a gap in it", () => {
  const s = (id: string) => ({ id, size: "s" as const });
  const r = packBand([s("a"), s("b"), s("c")], 4, 1);
  const top = r.placed[0];
  expect(top.row).toBe(0);
  expect(r.from).toBe(top.h);
  expect(r.placed.slice(1).every((p) => p.row === r.from)).toBe(true);
  expect(packBand([s("a")], 4, 1).from).toBe(0);
  expect(packBand([s("a"), s("b")], 4, 0)).toMatchObject({ from: 0, rows: top.h });
});
