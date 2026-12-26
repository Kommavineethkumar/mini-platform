// The map of all notes: where they stand, what a tag leaves, which names have room, and where the arrow keys go.
import { describe, expect, it } from "vitest";
import { mainTags, namesFor, placing, shapeOfMap, towards, under, type MapShape } from "../src/connections/mapModel";
import { buildLibrary, readNote } from "../src/connections/model";

const lib = (texts: string[]) => buildLibrary(texts.map((text, i) => readNote({ id: `n_${String(i).padStart(3, "0")}`, text, updatedAt: 1000 - i, kind: "note" })));
const done = (map: MapShape, was?: ReadonlyMap<string, { x: number; y: number }>) => { const p = placing(map, was); let n = 0; while (p.step()) n++; return n; };
const FEW = ["Hub\n#home [[One]] [[Two]] [[Three]]", "One\nback to [[Hub]]", "Two\n#home [[Three]]", "Three", "Alone\n#home", "Also alone"];

describe("the map of all notes", () => {
  it("shows each note once and each pair that links once, whichever way", () => {
    const map = shapeOfMap(lib(FEW));
    expect(map.spots).toHaveLength(6);
    expect(map.lines).toHaveLength(4);
    expect(map.spots[0]?.ties).toHaveLength(3);
    expect(under(map, "home")).toEqual([true, false, true, false, true, false]);
  });
  it("gives a note the colour of its tag that most notes carry", () => {
    const l = lib(["A\n#trip #home", "B\n#home", "C\n#trip #zoo", "D\n#home", "E"]);
    expect(mainTags(shapeOfMap(l), l.tagged)).toEqual(["home", "home", "trip", "home", ""]);
  });
  it("keeps linked notes near and none on top of another, with the rest in rows below, and is the same every time", () => {
    const map = shapeOfMap(lib(FEW)), again = shapeOfMap(lib(FEW));
    done(map); done(again);
    expect(map.spots.map((s) => [s.x, s.y])).toEqual(again.spots.map((s) => [s.x, s.y]));
    for (const [i, a] of map.spots.entries()) for (const b of map.spots.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(a.r + b.r + 8);
    const low = Math.max(...map.spots.slice(0, 4).map((s) => s.y));
    expect(map.spots.slice(4).every((s) => s.y > low)).toBe(true);
  });
  it("stays as it was after an edit, and puts a new note beside the one it links to", () => {
    const first = shapeOfMap(lib(FEW));
    done(first);
    const was = new Map(first.spots.map((s) => [s.id, { x: s.x, y: s.y }]));
    const same = shapeOfMap(lib(FEW));
    expect(done(same, was)).toBe(0);
    expect(same.spots[0]).toMatchObject(was.get("n_000") ?? {});
    const more = shapeOfMap(lib([...FEW, "New\n[[One]]"]));
    done(more, was);
    const near = more.spots[6], one = more.spots[1];
    expect(Math.hypot((near?.x ?? 0) - (one?.x ?? 0), (near?.y ?? 0) - (one?.y ?? 0))).toBeLessThan(220);
  });
  it("places 500 notes in good time", () => {
    const map = shapeOfMap(lib(Array.from({ length: 500 }, (_, i) => `Note ${i}\n[[Note ${(i * 7) % 500}]] [[Note ${Math.floor(i / 9)}]]`)));
    const from = performance.now();
    done(map);
    expect(performance.now() - from).toBeLessThan(3000);
    expect(map.spots.every((s) => Number.isFinite(s.x) && Number.isFinite(s.y))).toBe(true);
  });
  it("the arrows go to the nearest note that way, only among those shown; names never lie over each other", () => {
    const spots = [[0, 0], [100, 10], [60, 200], [-80, 0]].map(([x, y], i) => ({ id: `${i}`, title: `Note ${i}`, x: x as number, y: y as number, r: 5, ties: [], tags: [] }));
    expect(towards(spots, [true, true, true, true], 0, 1, 0)).toBe(1);
    expect(towards(spots, [true, false, true, true], 0, 1, 0)).toBeUndefined();
    expect(towards(spots, [true, true, true, true], 0, 0, 1)).toBe(2);
    const names = namesFor([0, 1, 2], (i) => ({ x: 100 + i * 30, y: 100, r: 5 }), (i) => (i === 0 ? "A title much longer than there is any room for" : "Short"), (w) => w.length * 7, { w: 500, h: 500 });
    expect(names.map((n) => n.i)).toEqual([0]);
    expect(names[0]?.words.length).toBeLessThanOrEqual(28);
  });
});
