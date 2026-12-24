// Words on a cable, a named group of parts, and a check that holds up a step.
import { describe, expect, it } from "vitest";
import { boxes, cardSvg, cardWords, CARD_WIDTH, check, guide, labels, type Link, merge, outlines, type Part, place, type Rect, route, schema, tidy } from "../src/index";
import type { BoardDoc, CardFace } from "../src/index";
import { cableSvg } from "../src/paint";
import { fixtures, orders } from "./boards";

const measure = (t: string, size: number): number => [...t].reduce((n, c) => n + ((c.codePointAt(0) ?? 0) > 0x1100 ? 1 : 0.56), 0) * size;
const tall = (p: Part): number => 150 + (p.note?.length ?? 0) / 2;
const over = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const seeded = (seed: number) => (n: number): number => { seed = (seed * 16807) % 2147483647; return seed % n; };
const small = (more: Partial<BoardDoc["picture"]> = {}): BoardDoc => ({ title: "t", goal: "g", picture: { parts: [{ id: "a", kind: "store", title: "A" }, { id: "b", kind: "part", title: "B" }, { id: "c", kind: "part", title: "C" }], links: [["a", "b", "flow", "every hour"], ["b", "c"]], ...more } });

describe("words on a cable", () => {
  it("are taken as a fourth item, or from an object, and held to their length", () => {
    expect(check(small())).toEqual([]);
    expect(check(small({ links: [["a", "b", "flow", "x".repeat(25)]] })).join()).toContain("25 characters. Keep it to 24");
    const as = (l: unknown) => (tidy({ ...small(), picture: { ...small().picture, links: [l] } }).board as BoardDoc).picture.links;
    expect(as({ from: "a", to: "b", label: "every hour" })).toEqual([["a", "b", "flow", "every hour"]]);
    expect(as({ from: "a", to: "b", kind: "stop", words: "on error" })).toEqual([["a", "b", "stop", "on error"]]);
    expect(as(["a", "b", null, "every hour"])).toEqual([["a", "b", "flow", "every hour"]]);
    expect(as(["a", "b", "every hour"])).toEqual([["a", "b", "flow", "every hour"]]);
    expect(as(["a", "b"])).toEqual([["a", "b"]]);
  });
  it("stay when the link is sent again without them, and go when they are sent empty", () => {
    expect(merge(small(), { picture: { links: [["a", "b", "stop"]] } }).picture.links?.[0]).toEqual(["a", "b", "stop", "every hour"]);
    expect(merge(small({ links: [["a", "b", "new", "every hour"]] }), {}).picture.links?.[0]).toEqual(["a", "b", "flow", "every hour"]);
    const cleared = merge(small(), { picture: { links: [["a", "b", "flow", ""]] } });
    expect(cleared.picture.links?.[0]).toEqual(["a", "b", "flow", ""]);
    expect(check(cleared)).toEqual([]);
  });
  it("are drawn as text, never as markup, and a cable without them is what it was", () => {
    const pts: [number, number][] = [[0, 0], [100, 0]], bare = cableSvg("M0 0L100 0", pts, "flow");
    const s = cableSvg("M0 0L100 0", pts, "flow", { x: 20, y: -12, w: 60, h: 24, lines: ["<b>"] }, { font: "Inter" });
    expect(s.startsWith(bare)).toBe(true);
    expect(s).toContain("&lt;b&gt;"); expect(s).not.toContain("<b>");
  });
  it("leave the arrow of another cable in sight", () => {
    const cards: Rect[] = [{ x: 0, y: 0, w: 180, h: 100 }, { x: 300, y: 0, w: 180, h: 100 }, { x: 0, y: 200, w: 180, h: 100 }], pts = (y: number): [number, number][] => [[180, y], [300, y]];
    const cables = [{ i: 0, d: "", pts: [[180, 40], [240, 40], [240, 160], [400, 160]] as [number, number][] }, { i: 1, d: "", pts: pts(48) }];
    const l = labels(cables as never, (i) => (i ? undefined : "read only"), cards, measure).get(0);
    expect(l && l.x + l.w > 281 && l.y < 54 && l.y + l.h > 42).toBe(false);
  });
  it.each([3, 41, 600])("cover no card and no other words on busy boards from seed %i, and nearly always find a place", (seed) => {
    const random = seeded(seed), say = ["every hour", "on failure", "50,000 rows at a time", "注文データ", "OK"];
    let asked = 0, found = 0;
    for (let k = 0; k < 12; k++) {
      const n = 5 + random(8), parts = Array.from({ length: n }, (_, i): Part => ({ id: `p${i}`, kind: "part", title: `Part ${i}`, note: "x".repeat(random(100)) })), links: Link[] = [];
      for (let i = 1; i < n; i++) links.push(random(2) ? [`p${random(i)}`, `p${i}`, "flow", say[random(say.length)]] : [`p${i - 1}`, `p${i}`]);
      const at = boxes(parts, place(parts, links), tall, undefined, links, measure), cables = route(links, at), pills = labels(cables, (i) => links[i][3], [...at.values()], measure);
      const all = [...pills.values()];
      for (const p of all) { for (const b of at.values()) expect(over(p, b)).toBe(false); for (const q of all) if (q !== p) expect(over(p, q)).toBe(false); expect(Math.max(...p.lines.map((l) => measure(l, 12.5)))).toBeLessThanOrEqual(p.w - 8); }
      asked += links.filter((l) => l[3]).length; found += all.length;
    }
    expect(found / asked).toBeGreaterThan(0.95);
  });
});

describe("a named group", () => {
  const parts = (groups: (string | undefined)[]): Part[] => groups.map((group, i) => ({ id: `p${i}`, kind: "part", title: `Part ${i}`, ...(group ? { group } : {}) }));
  const ring = (p: Part[], links: Link[], keep?: ReadonlyMap<string, readonly [number, number]>) => { const at = boxes(p, place(p, links, keep), tall); return { at, rings: outlines(p.map((x) => ({ group: x.group, box: at.get(x.id) as Rect })), [], measure) }; };
  it("stands together, with a line round it and no other card inside", () => {
    const p = parts(["Shop", undefined, "Shop", undefined, "Warehouse", "Shop", "Warehouse"]), links: Link[] = [["p0", "p1"], ["p1", "p2"], ["p2", "p3"], ["p3", "p4"], ["p4", "p5"], ["p5", "p6"]];
    const { at, rings } = ring(p, links);
    expect(rings.map((r) => r.name).sort()).toEqual(["Shop", "Warehouse"]);
    for (const r of rings) for (const x of p) { const b = at.get(x.id) as Rect; expect(over(r, b), `${r.name} and ${x.id}`).toBe(x.group === r.name); }
    expect(over(rings[0], rings[1])).toBe(false);
  });
  it.each([2, 19, 333])("is never drawn wrong on busy boards from seed %i, and is nearly always drawn", (seed) => {
    const random = seeded(seed);
    let asked = 0, drawn = 0;
    for (let k = 0; k < 15; k++) {
      const n = 6 + random(8), p = parts(Array.from({ length: n }, () => [undefined, "Shop", undefined, "Warehouse"][random(4)])), links: Link[] = [];
      for (let i = 1; i < n; i++) links.push([`p${random(i)}`, `p${i}`]);
      const { at, rings } = ring(p, links);
      for (const r of rings) for (const x of p) expect(over(r, at.get(x.id) as Rect)).toBe(x.group === r.name);
      asked += new Set(p.map((x) => x.group).filter(Boolean)).size; drawn += rings.length;
    }
    expect(drawn / asked).toBeGreaterThan(0.9);
  });
  it("gets no line when the cards were known already and stand apart", () => {
    const p = parts([undefined, undefined, undefined]), links: Link[] = [["p0", "p1"], ["p1", "p2"]], keep = place(p, links), later = parts(["Shop", undefined, "Shop"]);
    expect(ring(later, links, keep).rings).toEqual([]);
  });
  it("changes nothing on a board without one", () => {
    for (const f of fixtures) { const b = f.board as unknown as BoardDoc, l = b.picture.links ?? [], cells = place(b.picture.parts, l); expect(boxes(b.picture.parts, cells, tall, undefined, l, measure)).toEqual(boxes(b.picture.parts, cells, tall)); expect([...boxes(b.picture.parts, cells, tall).values()].every((r) => r.w === CARD_WIDTH)).toBe(true); }
  });
  it("is checked, kept in the words, and read from the names people give it", () => {
    const b = orders(); b.picture.parts[0].group = "x".repeat(30);
    expect(check(b).join()).toContain("group is 30 characters. Keep it to 24");
    expect(cardWords({ as: "part", id: "a", title: "A", group: "Shop" })).toBe("A\nGroup: Shop");
    expect((tidy({ picture: { parts: [{ id: "a", section: "Shop" }] } }).board as BoardDoc).picture.parts[0].group).toBe("Shop");
  });
});

describe("a check that holds up a step", () => {
  const face = (more: Partial<CardFace>): CardFace => ({ as: "check", id: "c", title: "Rows match", state: "todo", ...more }) as CardFace;
  it("names a step of the board, and is not refused where the steps are kept elsewhere", () => {
    const b = orders(); b.checks.items[0].blocks = b.steps[0].id; expect(check(b)).toEqual([]);
    b.checks.items[0].blocks = "nope"; expect(check(b).join()).toContain('blocks "nope", and no step has that id');
    delete b.steps; expect(check(b)).toEqual([]);
  });
  it("says so on the card and in its words, and no longer once it has passed", () => {
    expect(cardWords(face({ holds: 3 }))).toContain("Holds step 3");
    expect(cardSvg(face({ holds: 3 }), { w: 250 }, measure, { font: "Inter" }).svg).toContain(">Holds step 3<");
    expect(cardWords(face({ holds: 3, state: "pass" }))).toContain("For step 3");
  });
  it("lets go of a step that is taken away", () => {
    const b = orders(); b.checks.items[0].blocks = b.steps[0].id;
    const next = merge(b, { steps: [{ id: b.steps[0].id, remove: true }] });
    expect(next.checks?.items[0].blocks).toBeUndefined(); expect(check(next)).toEqual([]);
  });
});

it("the guide and the schema say all three", () => {
  expect(guide()).toMatch(/"group"/); expect(guide()).toMatch(/"blocks"/); expect(guide()).toContain('"every hour"');
  expect(JSON.stringify(schema())).toMatch(/"group".*"blocks"/);
});
