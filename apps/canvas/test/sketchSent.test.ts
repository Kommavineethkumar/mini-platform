// Every step has its moment (Trail, Labs; src/sketchSent.ts, docs/design/trail.md "The story so far"): this device keeps when it sent a
// frame drawn as a screen to Builder, times only, against the board's key and the frame's id, so a made frame's story can say when
// the sketch left. Read strictly, capped (the newest 40 frames, 3 times each), and the send shown is the one before the app was made.
import { describe, expect, it } from "vitest";
import {
  keepSketchSent, keepSketchSentIn, onSketchSentKept, readSketchSent, readSketchSentIn, sentBefore, SKETCH_SENT_KEY, SKETCH_SENT_LIMITS, sketchSentEntry, storedSketchSent,
} from "../src/sketchSent";

const memKv = () => {
  const store = new Map<string, unknown>();
  return {
    store, get: async <T,>(k: string) => store.get(k) as T | undefined,
    set: async (k: string, v: unknown) => { store.set(k, JSON.parse(JSON.stringify(v))); },
  };
};
const broken = { get: async <T,>(): Promise<T | undefined> => { throw new Error("gone"); }, set: async () => {} };

describe("the device's record of sketches sent to Builder", () => {
  it("keeps one entry per board and frame, the newest 3 times oldest first, and finds it again", () => {
    let list = keepSketchSent([], "b1", "f:1", 1000);
    list = keepSketchSent(list, "b1", "f:2", 1500);
    for (const t of [2000, 3000, 4000]) list = keepSketchSent(list, "b1", "f:1", t);
    expect(list).toEqual([{ board: "b1", frame: "f:2", at: [1500] }, { board: "b1", frame: "f:1", at: [2000, 3000, 4000] }]);
    expect(SKETCH_SENT_LIMITS.times).toBe(3);
    expect(readSketchSent(storedSketchSent(list))).toEqual(list);
    expect(sketchSentEntry(list, "b1", "f:1")?.at).toEqual([2000, 3000, 4000]);
    expect(sketchSentEntry(list, "b2", "f:1")).toBeNull();
    expect(sketchSentEntry(list, null, "f:1")).toBeNull();
    // Words-free: the board's key, the frame's id and times, nothing else.
    expect(Object.keys(list[0] ?? {}).sort()).toEqual(["at", "board", "frame"]);
  });

  it("keeps the newest 40 frames", () => {
    let list = keepSketchSent([], "b", "f:0", 1);
    for (let i = 1; i < SKETCH_SENT_LIMITS.entries + 5; i++) list = keepSketchSent(list, "b", `f:${i}`, i);
    expect(list).toHaveLength(SKETCH_SENT_LIMITS.entries);
    expect(list[0]?.frame).toBe("f:5");
  });

  it("reads strictly: another version, an unknown key or a value off the rules drops the entry, never the record", () => {
    const ok = { board: "b1", frame: "f:1", at: [2000, 1000] };
    expect(readSketchSent({ v: 1, frames: [ok] })).toEqual([{ board: "b1", frame: "f:1", at: [1000, 2000] }]);
    expect(readSketchSent({ v: 2, frames: [ok] })).toEqual([]);
    expect(readSketchSent({ v: 1, frames: "x" })).toEqual([]);
    expect(readSketchSent(null)).toEqual([]);
    expect(readSketchSent({ v: 1, frames: [
      { ...ok, title: "Sign-up idea" }, { ...ok, frame: "../x" }, { ...ok, board: "" }, { ...ok, at: [] }, { ...ok, at: [-1] }, { ...ok, at: ["1"] },
      { ...ok, at: 1000 }, { board: "b1", frame: "f:9" }, "junk", { ...ok, frame: "f:2" },
    ] })).toEqual([{ board: "b1", frame: "f:2", at: [1000, 2000] }]);
    // A bad send is not kept.
    expect(keepSketchSent([], "b1", "nope", 1)).toEqual([]);
    expect(keepSketchSent([], "b1", "f:1", Number.NaN)).toEqual([]);
  });

  it("the send shown is the latest at or before the app was made; with no made time the latest; none when every send came after", () => {
    const e = { board: "b", frame: "f:1", at: [1000, 3000, 5000] };
    expect(sentBefore(e, 4000)).toBe(3000);
    expect(sentBefore(e, 3000)).toBe(3000);
    expect(sentBefore(e)).toBe(5000);
    expect(sentBefore(e, 500)).toBeUndefined();
    expect(sentBefore(null, 4000)).toBeUndefined();
  });

  it("keeps through the device's kv, tells who listens, and reads nothing from no kv or a broken one", async () => {
    const kv = memKv();
    let heard = 0;
    const off = onSketchSentKept(() => { heard++; });
    await keepSketchSentIn(kv, { board: "b1", frame: "f:1", at: 1000 });
    await keepSketchSentIn(kv, { board: "b1", frame: "f:1", at: 2000 });
    off();
    expect(heard).toBe(2);
    expect(kv.store.get(SKETCH_SENT_KEY)).toEqual({ v: 1, frames: [{ board: "b1", frame: "f:1", at: [1000, 2000] }] });
    expect(await readSketchSentIn(kv)).toEqual([{ board: "b1", frame: "f:1", at: [1000, 2000] }]);
    expect(await readSketchSentIn(undefined)).toEqual([]);
    expect(await readSketchSentIn(broken)).toEqual([]);
    await keepSketchSentIn(broken, { board: "b1", frame: "f:1", at: 1 });
  });
});
