// Pins as places, more places in one note (design hub sidebar.html#places: "Two pins on one page are two different places."):
// a pinned note keeps up to three more places beside its first spot, each named by where it is and offered as its own way back.
import { describe, expect, it } from "vitest";
import { type Note, placeActions, sidebarEntries } from "../src/core";
import {
  MAX_MORE_PLACES, PLACE_UNDO_MS, addMorePlace, forgetMorePlace, isMorePlaces, morePlaceStates, morePlacesIn, placesKey,
  restoreMorePlace, sameSpot, spotAt, spotKey,
} from "../src/place";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const NOTE = [
  "# Queue notes",
  "Intro line.",
  "",
  "## Ring buffers",
  "A ring buffer drops the oldest entry when full.",
  "",
  "## Durable queues",
  "Fsync every batch of 64 entries.",
].join("\n");
const at = (words: string) => NOTE.indexOf(words);
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}

describe("keeping more places in one note (place.ts)", () => {
  it("adds up to three, each once, and keeps nothing malformed", () => {
    let rec = addMorePlace(null, "p1", spotAt(NOTE, at("drops the oldest"), at("drops the oldest"), 1));
    rec = addMorePlace(rec, "p1", spotAt(NOTE, at("Fsync")));
    expect(morePlacesIn(rec).map((p) => p.id)).toEqual(["p1"]);
    rec = addMorePlace(rec, "p2", spotAt(NOTE, at("Fsync")));
    rec = addMorePlace(rec, "p3", spotAt(NOTE, at("Intro")));
    rec = addMorePlace(rec, "p4", spotAt(NOTE, 0));
    expect(morePlacesIn(rec).map((p) => p.id)).toEqual(["p1", "p2", "p3"]);
    expect(addMorePlace(rec, "bad id!", spotAt(NOTE, 0))).toBe(rec);
    expect(isMorePlaces(rec)).toBe(true);
    expect(MAX_MORE_PLACES).toBe(3);
    for (const v of [null, [], { v: 2, more: [] }, { v: 1, more: [{ id: "a", spot: {} }] }, { v: 1, more: [{ id: "a", spot: spotAt(NOTE, 0) }, { id: "a", spot: spotAt(NOTE, 0) }] }]) {
      expect(isMorePlaces(v)).toBe(false);
      expect(morePlacesIn(v)).toEqual([]);
    }
  });

  it("forgets one, and brings it back only within the minute and while there is room", () => {
    let rec = addMorePlace(null, "p1", spotAt(NOTE, at("Fsync")));
    rec = addMorePlace(rec, "p2", spotAt(NOTE, at("Intro")));
    const gone = must(forgetMorePlace(rec, "p1", 1_000));
    expect(morePlacesIn(gone).map((p) => p.id)).toEqual(["p2"]);
    expect(forgetMorePlace(gone, "nope", 1_000)).toBeNull();
    expect(restoreMorePlace(gone, "p2", 1_000)).toBeNull();
    expect(restoreMorePlace(gone, "p1", 1_000 + PLACE_UNDO_MS + 1)).toBeNull();
    const back = must(restoreMorePlace(gone, "p1", 1_000 + PLACE_UNDO_MS));
    expect(morePlacesIn(back).map((p) => p.id)).toEqual(["p2", "p1"]);
    expect(back.gone).toBeUndefined();
    // An id still held as just forgotten is not reused.
    expect(morePlacesIn(addMorePlace(gone, "p1", spotAt(NOTE, 0))).map((p) => p.id)).toEqual(["p2"]);
  });

  it("names each by its heading, else how far down, numbers two that read the same, and says when the note lost one", () => {
    let rec = addMorePlace(null, "p1", spotAt(NOTE, at("Fsync")));
    rec = addMorePlace(rec, "p2", spotAt(NOTE, at("64 entries")));
    rec = addMorePlace(rec, "p3", spotAt(NOTE, at("Intro")));
    expect(morePlaceStates("Queue notes", NOTE, rec)).toEqual([
      { id: "p1", name: "Queue notes, under Durable queues", moved: false },
      { id: "p2", name: "Queue notes, under Durable queues 2", moved: false },
      { id: "p3", name: "Queue notes, near the top", moved: false },
    ]);
    const flat = "No headings here, just a long line of words that goes on and on.";
    expect(morePlaceStates("Flat", flat, addMorePlace(null, "p1", spotAt(flat, flat.indexOf("on and on"))))[0]?.name).toBe("Flat, near the end");
    // The heading and its words gone: named by the heading it had, and moved.
    const edited = NOTE.replace("## Durable queues\nFsync every batch of 64 entries.", "");
    expect(morePlaceStates("Queue notes", edited, addMorePlace(null, "p1", spotAt(NOTE, at("Fsync"))))).toEqual([{ id: "p1", name: "Queue notes, under Durable queues", moved: true }]);
  });

  it("tells the same spot from another", () => {
    expect(sameSpot(spotAt(NOTE, at("Fsync"), at("Fsync"), 1), spotAt(NOTE, at("Fsync"), at("Fsync"), 2))).toBe(true);
    expect(sameSpot(spotAt(NOTE, at("Fsync")), spotAt(NOTE, at("64 entries")))).toBe(false);
  });
});

const n = (id: string, text: string, over: Partial<Note> = {}): Note => ({ id, text, pinned: true, createdAt: 1, updatedAt: 1, ...over });

describe("more places in the sidebar row", () => {
  it("offers Keep another place once the first spot is kept, then each place's own way back", () => {
    const more = [{ id: "p1", name: "Queue notes, under Ring buffers", moved: false }, { id: "p2", name: "Queue notes, under Durable queues", moved: true }];
    expect(placeActions("kept", more).map((a) => [a.id, a.label])).toEqual([
      ["place", "Back to where you were"], ["unpin", "Unpin"], ["rename", "Rename…"], ["spot", "Remember this spot"], ["addPlace", "Keep another place in this note"],
      ["place:p1", "Back to Queue notes, under Ring buffers"], ["movedPlace:p2", "Forget the moved place Queue notes, under Durable queues"],
    ]);
    expect(placeActions(null).map((a) => a.id)).not.toContain("addPlace");
    const full = [1, 2, 3].map((i) => ({ id: `p${i}`, name: `Q ${i}`, moved: false }));
    expect(placeActions("kept", full).map((a) => a.id)).not.toContain("addPlace");
    const [row] = sidebarEntries([n("n_1", NOTE)], () => "kept", () => more.slice(0, 1));
    expect(row?.actions.map((a) => a.id)).toContain("place:p1");
  });

  it("the worker publishes each kept place by name, never its words, and drops them with the pin", async () => {
    const f = fakeCtx();
    type Entry = { actions: { id: string; label: string }[] };
    const published: Entry[][] = [];
    const base = f.ctx.cap.bind(f.ctx);
    f.ctx.cap = async <T>(capability: string, op: string, args?: unknown) => {
      if (capability === "shell.sidebar") { const { entries } = args as { entries: Entry[] }; published.push(entries); return { count: entries.length } as T; }
      return base<T>(capability, op, args);
    };
    const w = worker;
    const { id } = await w["notes.create.v1"]({ text: NOTE }, f.ctx);
    f.store.set(spotKey(id), spotAt(NOTE, at("Intro")));
    f.store.set(placesKey(id), addMorePlace(null, "p1", spotAt(NOTE, at("Fsync"))));
    await w["notes.update.v1"]({ id, pinned: true }, f.ctx);
    const row = published.at(-1)?.[0];
    expect(row?.actions.find((a) => a.id === "place:p1")).toEqual({ id: "place:p1", label: "Back to Queue notes, under Durable queues" });
    expect(JSON.stringify(row)).not.toContain("Fsync");
    await w["notes.update.v1"]({ id, pinned: false }, f.ctx);
    expect(f.store.has(placesKey(id))).toBe(false);
    expect(f.store.has(spotKey(id))).toBe(false);
  });
});
