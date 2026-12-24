// Back and forward (../src/trail): the places kept, how they follow edits, and the keys.
import { Text } from "@codemirror/state";
import { expect, it } from "vitest";
import { MAX_SPOTS, movedSpot, Trail } from "../src/trail/model";
import { trailKey } from "../src/trail/useTrail";

const at = (path: string, line: number, column = 1) => ({ path, line, column });
const to = (t: Trail, dir: -1 | 1, here: ReturnType<typeof at>) => { const s = t.next(dir, here); if (s) t.went(dir, s, here); return s; };

it("goes back the way the person came, and forward again; a new jump ends the way forward", () => {
  const t = new Trail();
  t.leave(at("a", 10), at("b", 5));
  t.leave(at("b", 40), at("c", 1));
  expect(to(t, -1, at("c", 7))).toEqual(at("b", 40));
  expect(to(t, -1, at("b", 40))).toEqual(at("a", 10));
  expect(t.next(-1, at("a", 10))).toBeNull();
  expect(to(t, 1, at("a", 10))).toEqual(at("b", 40));
  expect(to(t, 1, at("b", 40))).toEqual(at("c", 7));
  expect(to(t, -1, at("c", 7))).toEqual(at("b", 40));
  t.leave(at("b", 40), at("d", 1));
  expect(t.next(1, at("d", 1))).toBeNull();
});
it("merges places next to each other, keeps nothing for the same line, and at most fifty", () => {
  const t = new Trail();
  expect(t.leave(at("a", 3), at("a", 3, 9))).toBe(false);
  t.leave(at("a", 10)); t.leave(at("a", 12)); t.leave(at("b", 12));
  expect(to(t, -1, at("c", 1))).toEqual(at("b", 12));
  expect(to(t, -1, at("b", 12))).toEqual(at("a", 12));
  expect(t.next(-1, at("a", 12))).toBeNull();
  for (let i = 0; i < 80; i++) t.leave(at("a", i * 10 + 1));
  let n = 0, here = at("z", 1);
  for (let s = to(t, -1, here); s; s = to(t, -1, here)) { here = s; n++; }
  expect(n).toBe(MAX_SPOTS);
  expect(here.line).toBe(301);
});
it("passes over a place that can't be opened, and forgets one that is gone", () => {
  const t = new Trail(), gone = at("draft:1", 1);
  t.leave(at("a", 1)); t.leave(gone); t.leave(at("b", 9));
  expect(t.next(-1, at("b", 9), (s) => !s.path.startsWith("draft:"))).toEqual(at("a", 1));
  t.drop(gone);
  expect(t.next(-1, at("b", 9))).toEqual(at("a", 1));
});
it("follows edits above it, a file loaded again, and a file that got another name", () => {
  const from = Text.of(["one", "two", "three", "four"]);
  const more = from.replace(0, 0, Text.of(["new", "new", ""]));
  expect(movedSpot(at("a", 3, 2), [{ at: 0, removed: 0, inserted: 8 }], from, more)).toEqual(at("a", 5, 2));
  expect(movedSpot(at("a", 1), [{ at: 4, removed: 0, inserted: 3 }], from, from)).toEqual(at("a", 1));
  const again = Text.of(["ONE", "2", "THREE", "FOUR", "FIVE"]);
  expect(movedSpot(at("a", 3, 2), [{ at: 0, removed: from.length, inserted: again.length }], from, again)).toEqual(at("a", 3, 2));
  expect(movedSpot(at("a", 4), [{ at: 0, removed: from.length, inserted: 1 }], from, Text.of(["x"]))).toEqual(at("a", 1));
  const t = new Trail();
  t.leave(at("src/a", 3)); t.edited("src/a", [{ at: 0, removed: 0, inserted: 8 }], from, more); t.renamed((p) => p.replace("src/", "lib/"));
  expect(t.next(-1, null)).toEqual(at("lib/a", 5));
});
it("Control and - on a Mac, Alt and the arrows elsewhere, and never the keys that move by words", () => {
  const key = (o: Partial<KeyboardEvent>) => ({ key: "", code: "", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...o });
  expect(trailKey(key({ code: "Minus", key: "-", ctrlKey: true }), true)).toBe(-1);
  expect(trailKey(key({ code: "Minus", key: "_", ctrlKey: true, shiftKey: true }), true)).toBe(1);
  expect(trailKey(key({ code: "Minus", key: "-", metaKey: true }), true)).toBe(0);
  expect(trailKey(key({ key: "ArrowLeft", altKey: true }), true)).toBe(0);
  expect(trailKey(key({ key: "ArrowLeft", altKey: true }), false)).toBe(-1);
  expect(trailKey(key({ key: "ArrowRight", altKey: true }), false)).toBe(1);
  expect(trailKey(key({ key: "ArrowRight", ctrlKey: true }), false)).toBe(0);
  expect(trailKey(key({ key: "ArrowRight", altKey: true, shiftKey: true }), false)).toBe(0);
  expect(trailKey(key({ code: "Minus", key: "-", ctrlKey: true }), false)).toBe(0);
});
