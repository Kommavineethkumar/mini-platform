import { describe, expect, it } from "vitest";
import { boxes, merge, place, route } from "../src/index";
import type { BoardDoc, Link, Part, Rect } from "../src/types";
import { fixtures, orders } from "./boards";

/** About how tall a card is, from its words. Canvas measures; a test has no letters to measure. */
const tall = (p: Part): number => 108 + Math.ceil(p.title.length / 15) * 24 + (p.value ? 32 * Math.ceil(p.value.length / 18) : 0) + (p.note ? Math.ceil(p.note.length / 21) * 21 + 5 : 0);
const lay = (parts: Part[], links: Link[]) => { const cells = place(parts, links), at = boxes(parts, cells, tall); return { cells, at, paths: route(links, at) }; };
/** Every point of a cable, two units apart. Counts nothing the way the router does. */
const walk = (pts: readonly (readonly [number, number])[]): [number, number][] => pts.slice(1).flatMap((b, i) => {
  const a = pts[i], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2));
  return Array.from({ length: n }, (_, k): [number, number] => [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
});
const behind = (links: Link[], at: ReadonlyMap<string, Rect>, paths: ReturnType<typeof route>): string[] => paths.flatMap((p) => {
  const pts = walk(p.pts), [from, to] = links[p.i];
  return [...at].filter(([id, b]) => id !== from && id !== to && pts.some(([x, y]) => x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.h)).map(([id]) => `${from} to ${to} runs behind ${id}`);
});

/** A board of up to 14 parts and 24 links, some in a row, some with a hub, some at random. */
function busy(random: (n: number) => number): { parts: Part[]; links: Link[] } {
  const n = 6 + random(9), many = Math.min(24, n - 1 + random(n)), shape = random(3), seen = new Set<string>(), links: Link[] = [];
  const parts = Array.from({ length: n }, (_, i): Part => ({ id: `p${i}`, kind: random(8) ? "part" : "outside", title: `Part number ${i}`, note: "x".repeat(random(105)), value: random(2) ? "12 rows a second" : "" }));
  for (let tries = 0; tries < 400 && links.length < many; tries++) {
    let a = random(n), b = random(n);
    if (shape === 0) { a = random(n - 1); b = a + 1 + random(Math.min(3, n - a - 1)); } else if (shape === 1 && random(2)) a = random(2);
    if (a === b || seen.has(`${a} ${b}`) || seen.has(`${b} ${a}`)) continue;
    seen.add(`${a} ${b}`);
    links.push(random(4) ? [`p${a}`, `p${b}`] : [`p${a}`, `p${b}`, "side"]);
  }
  return { parts, links };
}
const seeded = (seed: number) => (n: number): number => { seed = (seed * 16807) % 2147483647; return seed % n; };

describe("layout", () => {
  it.each([1, 5, 77, 901])("runs no cable behind a card and loses none, on busy boards from seed %i", (seed) => {
    const random = seeded(seed);
    for (let k = 0; k < 12; k++) {
      const { parts, links } = busy(random), { cells, at, paths } = lay(parts, links);
      expect(new Set([...cells.values()].map(String)).size, `board ${k}: a cell each`).toBe(parts.length);
      expect(paths.map((p) => p.i), `board ${k}: every link`).toEqual(links.map((_, i) => i));
      expect(behind(links, at, paths), `board ${k}`).toEqual([]);
    }
  }, 60_000);
  it.each(fixtures)("keeps the cards a person knows in their cells when $name changes", (f) => {
    const board = f.board as unknown as BoardDoc, change = f.change;
    const links = (b: BoardDoc) => b.picture.links ?? [], next = merge(board, change);
    const before = place(board.picture.parts, links(board)), after = place(next.picture.parts, links(next), before);
    for (const p of next.picture.parts) if (before.has(p.id)) expect(after.get(p.id), p.id).toEqual(before.get(p.id));
    const at = boxes(next.picture.parts, after, tall);
    expect(behind(links(next), at, route(links(next), at))).toEqual([]);
  });
  it("draws the same picture for the same board", () => { const board: BoardDoc = orders(); expect(lay(board.picture.parts, board.picture.links ?? [])).toEqual(lay(board.picture.parts, board.picture.links ?? [])); });
  it("places a full board in under a second and a half", () => {
    const parts = Array.from({ length: 14 }, (_, i): Part => ({ id: `p${i}`, kind: "part", title: `Part ${i}`, note: "x".repeat(80) })), links: Link[] = [], random = seeded(3);
    while (links.length < 24) { const a = random(14), b = random(14); if (a !== b && !links.some((l) => l[0] === `p${a}` && l[1] === `p${b}`)) links.push([`p${a}`, `p${b}`]); }
    const from = performance.now(); lay(parts, links);
    expect(performance.now() - from).toBeLessThan(1500);
  });
  it("lives with links to nothing, to itself, and with no parts", () => {
    const parts: Part[] = [{ id: "a", kind: "part", title: "A" }, { id: "b", kind: "part", title: "B" }], links: Link[] = [["a", "a"], ["a", "gone"], ["a", "b"]];
    expect(lay(parts, links).paths.map((p) => p.i)).toEqual([2]);
    expect(lay([], []).paths).toEqual([]);
  });
});

describe("more than a board holds", () => {
  it("still draws every cable, quickly, when copies are pasted together or a frame is made to be slow", () => {
    for (const n of [28, 60, 400]) {
      const at = new Map(Array.from({ length: n }, (_, i): [string, Rect] => [`c${i}`, { x: (i % 20) * 240, y: Math.floor(i / 20) * 230, w: 180, h: 170 }]));
      const links = Array.from({ length: n }, (_, i): Link => [`c${i}`, `c${(i * 7 + 3) % n}`, "flow"]).filter(([a, b]) => a !== b);
      const t = performance.now(), out = route(links, at);
      expect(out).toHaveLength(links.length);
      expect(performance.now() - t, `${n} cards`).toBeLessThan(1500);
    }
  });
});
