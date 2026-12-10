// Pins as places in the Editor, more places in one file (design hub sidebar.html#places: "Two pins on one page are two
// different places"), and giving a place back: a pinned file keeps up to three more spots, each its own way back, forgotten
// with Undo; unpinning keeps what it gave up for a minute so Mini's Undo can pin the file again with its spots.
import { describe, expect, it } from "vitest";
import {
  MAX_MORE_PLACES, PLACE_UNDO_MS, addMorePlace, canUndoPin, forgetMorePlace, morePlaceStates, placeActions, readPlaces,
  restoreMorePlace, sidebarEntries, spotAt, undoPin, withPin, withoutPin, withoutSpot, type Places,
} from "../src/place";

const CODE = [
  "import { a } from './a';",
  "",
  "export function total(items: number[]) {",
  "  let sum = 0;",
  "  for (const n of items) sum += n;",
  "  return sum;",
  "}",
  "",
  "export function mean(items: number[]) {",
  "  return total(items) / items.length;",
  "}",
  "",
].join("\n");
const at = (needle: string) => CODE.indexOf(needle);
const first = spotAt(CODE, at("sum += n"), undefined, 1);
const ret = spotAt(CODE, at("return sum"), undefined, 2);
const mean = spotAt(CODE, at("return total"), undefined, 3);
const pinned = (): Places => withPin({ v: 1, pins: [] }, "src/sum.ts", first, 10);

describe("more places in one file", () => {
  it("keeps another place only once the first spot is kept, never twice in one spot, at most three", () => {
    expect(addMorePlace(withPin({ v: 1, pins: [] }, "src/sum.ts", null, 10), "src/sum.ts", "a1", ret)).toBeNull();
    expect(addMorePlace(pinned(), "other.ts", "a1", ret)).toBeNull();
    expect(addMorePlace(pinned(), "src/sum.ts", "a1", first)).toBeNull(); // the first spot is already a place
    expect(addMorePlace(pinned(), "src/sum.ts", "bad id", ret)).toBeNull();
    let p = must(addMorePlace(pinned(), "src/sum.ts", "a1", ret));
    expect(addMorePlace(p, "src/sum.ts", "a2", ret)).toBeNull(); // already kept there
    expect(addMorePlace(p, "src/sum.ts", "a1", mean)).toBeNull(); // id taken
    p = must(addMorePlace(p, "src/sum.ts", "a2", mean));
    p = must(addMorePlace(p, "src/sum.ts", "a3", spotAt(CODE, at("export function mean"))));
    expect(p.pins[0]?.more?.map((m) => m.id)).toEqual(["a1", "a2", "a3"]);
    expect(MAX_MORE_PLACES).toBe(3);
    expect(addMorePlace(p, "src/sum.ts", "a4", spotAt(CODE, at("items.length")))).toBeNull();
  });

  it("names each by its line now, follows edits above it, and says when the file lost one", () => {
    const p = must(addMorePlace(must(addMorePlace(pinned(), "src/sum.ts", "a1", ret)), "src/sum.ts", "a2", mean));
    const pin = must(p.pins[0]);
    expect(morePlaceStates(pin, CODE)).toEqual([{ id: "a1", name: "sum.ts, line 6", moved: false }, { id: "a2", name: "sum.ts, line 10", moved: false }]);
    expect(morePlaceStates(pin, `// one\n// two\n${CODE}`).map((m) => m.name)).toEqual(["sum.ts, line 8", "sum.ts, line 12"]);
    const lost = CODE.replace("  return total(items) / items.length;\n", "").replace("export function mean(items: number[]) {\n", "");
    expect(morePlaceStates(pin, lost).map((m) => [m.name, m.moved])).toEqual([["sum.ts, line 6", false], ["sum.ts, line 10", true]]);
    expect(morePlaceStates(pin, null).map((m) => m.name)).toEqual(["sum.ts, line 6", "sum.ts, line 10"]); // not read: the kept line
  });

  it("tells two places that would read the same apart", () => {
    const a = spotAt(CODE, at("sum += n"));
    const b = spotAt(CODE, at("sum += n") + 4);
    const p = must(addMorePlace(must(addMorePlace(withPin({ v: 1, pins: [] }, "s.ts", ret, 1), "s.ts", "a1", a)), "s.ts", "a2", b));
    expect(morePlaceStates(must(p.pins[0]), CODE).map((m) => m.name)).toEqual(["s.ts, line 5", "s.ts, line 5 2"]);
  });

  it("offers each in the row's menu with Notes' ids, and Keep another place while there is room", () => {
    const more = [{ id: "a1", name: "sum.ts, line 6", moved: false }, { id: "a2", name: "sum.ts, line 10", moved: true }];
    expect(placeActions("kept", more)).toEqual([
      { id: "place", label: "Back to where you were" },
      { id: "unpin", label: "Unpin" },
      { id: "spot", label: "Remember this spot" },
      { id: "addPlace", label: "Keep another place in this file" },
      { id: "place:a1", label: "Back to sum.ts, line 6" },
      { id: "movedPlace:a2", label: "Forget the moved place sum.ts, line 10" },
    ]);
    const full = [1, 2, 3].map((i) => ({ id: `a${i}`, name: `x, line ${i}`, moved: false }));
    expect(placeActions("kept", full).some((a) => a.id === "addPlace")).toBe(false);
    expect(placeActions(null, more).some((a) => a.id === "addPlace")).toBe(false);
    const p = must(addMorePlace(pinned(), "src/sum.ts", "a1", ret));
    const rows = sidebarEntries(p, () => "kept", undefined, (x) => morePlaceStates(x, CODE));
    expect(rows[0]?.actions.map((a) => a.id)).toEqual(["place", "unpin", "spot", "addPlace", "place:a1"]);
    expect(sidebarEntries(p, () => "missing")[0]?.actions.map((a) => a.id)).toEqual(["unpin", "spot"]);
    expect(JSON.stringify(rows)).not.toContain("return sum"); // the words stay in the Editor
  });

  it("forgets one with Undo for a minute, only that one, while there is room", () => {
    const p = must(addMorePlace(must(addMorePlace(pinned(), "src/sum.ts", "a1", ret)), "src/sum.ts", "a2", mean));
    expect(forgetMorePlace(p, "src/sum.ts", "zz", 100)).toBeNull();
    const f = must(forgetMorePlace(p, "src/sum.ts", "a1", 100));
    expect(f.pins[0]?.more?.map((m) => m.id)).toEqual(["a2"]);
    expect(restoreMorePlace(f, "src/sum.ts", "a2", 101)).toBeNull();
    expect(restoreMorePlace(f, "src/sum.ts", "a1", 100 + PLACE_UNDO_MS + 1)).toBeNull();
    const back = must(restoreMorePlace(f, "src/sum.ts", "a1", 100 + PLACE_UNDO_MS));
    expect(back.pins[0]?.more?.map((m) => m.id)).toEqual(["a2", "a1"]);
    expect(back.pins[0]?.gone).toBeUndefined();
    expect(restoreMorePlace(back, "src/sum.ts", "a1", 200)).toBeNull(); // only once
  });

  it("keeps the more places through a new first spot and forgetting it, and reads back only what this version wrote", () => {
    let p = must(addMorePlace(pinned(), "src/sum.ts", "a1", ret));
    p = withPin(p, "src/sum.ts", mean, 50);
    expect(p.pins[0]?.more?.map((m) => m.id)).toEqual(["a1"]);
    p = withoutSpot(p, "src/sum.ts");
    expect(p.pins[0]).toMatchObject({ path: "src/sum.ts", more: [{ id: "a1" }] });
    expect(p.pins[0]?.spot).toBeUndefined();
    expect(readPlaces(JSON.parse(JSON.stringify(p)))).toEqual(p);
    const bad = readPlaces({ v: 1, pins: [{ path: "a.ts", at: 1, spot: first, more: [{ id: "a1", spot: ret }, { id: "a1", spot: mean }, { id: "no!", spot: ret }, { id: "a2", spot: { bad: 1 } }, { id: "a3", spot: mean }, { id: "a4", spot: mean }, { id: "a5", spot: mean }] }] });
    expect(bad.pins[0]?.more?.map((m) => m.id)).toEqual(["a1", "a3", "a4"]);
  });
});

describe("giving a place back", () => {
  it("unpinning keeps the pin with its spots a minute, and Undo pins it again only while nothing pinned it since", () => {
    const p = must(addMorePlace(withPin(pinned(), "b.ts", null, 20), "src/sum.ts", "a1", ret));
    const gone = withoutPin(p, "src/sum.ts", 1000);
    expect(gone.pins.map((x) => x.path)).toEqual(["b.ts"]);
    expect(canUndoPin(gone, "src/sum.ts", 1000 + PLACE_UNDO_MS)).toBe(true);
    expect(undoPin(gone, "src/sum.ts", 1000 + PLACE_UNDO_MS + 1)).toBeNull();
    expect(undoPin(gone, "b.ts", 1001)).toBeNull();
    const back = must(undoPin(gone, "src/sum.ts", 1001));
    expect(back.pins.find((x) => x.path === "src/sum.ts")).toEqual(p.pins.find((x) => x.path === "src/sum.ts"));
    expect(back.given).toBeUndefined();
    // Pinned again by hand since: that pin is the place now, so Undo has nothing to bring back.
    expect(undoPin(withPin(gone, "src/sum.ts", null, 1002), "src/sum.ts", 1003)).toBeNull();
    // Pinning another file meanwhile keeps the Undo.
    expect(undoPin(withPin(gone, "c.ts", null, 1002), "src/sum.ts", 1003)?.pins.map((x) => x.path)).toEqual(["b.ts", "c.ts", "src/sum.ts"]);
    expect(readPlaces(JSON.parse(JSON.stringify(gone))).given).toEqual(gone.given);
  });

  it("unpinning a file that is not pinned gives nothing up", () => {
    expect(withoutPin(pinned(), "nope.ts", 5).given).toBeUndefined();
  });
});

function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}
