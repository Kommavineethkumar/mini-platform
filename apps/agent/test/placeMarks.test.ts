// Pins as places, the spot marked on a small page, for pinned Agent chats (core/placeMarks.ts, ui/sidebar.ts; Labs
// `labs.gravity`): while the shell says Gravity is on, the Agent tells it how far through each pinned chat with a row its kept
// spots are, as a share in twentieths. Never a message's words or ids; nothing while the lab is off; once, with nothing, when it
// goes off. Moved spots, unpinned chats and chats whose items are not read yet get no mark.
import { afterEach, describe, expect, it } from "vitest";
import { emptyPlaces, type ChatPlaces, type ChatSpot } from "../src/core/place";
import { chatMarks, marksTeller, shareOfSpot, type GravityWord, type PlaceMark } from "../src/core/placeMarks";
import { gravityLab, watchGravity } from "../src/ui/gravity";
import { placesFor } from "../src/ui/chatPlace";
import { publishSidebar } from "../src/ui/sidebar";

const spot = (item: string, frac = 0): ChatSpot => ({ v: 1, item, frac, px: 0, at: 1 });
const items = (n: number) => Array.from({ length: n }, (_, i) => `m${i}`);

function lab(on = false): GravityWord & { flip(v: boolean): void } {
  let v = on;
  const subs = new Set<(on: boolean) => void>();
  return {
    get on() { return v; },
    subscribe(fn) { subs.add(fn); return () => { subs.delete(fn); }; },
    flip(next) { v = next; for (const f of [...subs]) f(v); },
  };
}

describe("how far through a chat a kept spot is", () => {
  it("its place among the messages plus how far down it, in twentieths", () => {
    expect(shareOfSpot(items(10), spot("m0"))).toBe(0);
    expect(shareOfSpot(items(10), spot("m5"))).toBe(0.5);
    expect(shareOfSpot(items(10), spot("m5", 0.5))).toBe(0.55);
    expect(shareOfSpot(items(3), spot("m2", 1))).toBe(1);
    expect(shareOfSpot(items(7), spot("m3"))).toBe(Math.round((3 / 7) * 20) / 20);
  });

  it("none when the message is gone or the chat is empty", () => {
    expect(shareOfSpot(items(4), spot("gone"))).toBeNull();
    expect(shareOfSpot([], spot("m0"))).toBeNull();
  });
});

describe("the marks for the pinned chats", () => {
  const places: ChatPlaces = {
    v: 1,
    spots: [
      { conv: "a", spot: spot("m2"), more: [{ id: "p1", spot: spot("m8") }, { id: "p2", spot: spot("lost") }] },
      { conv: "b", spot: spot("lost") },
      { conv: "c", spot: spot("m1") },
      { conv: "d", more: [{ id: "p9", spot: spot("m3") }] },
    ],
  };
  const read: Record<string, string[] | null> = { a: items(10), b: items(4), c: items(2), d: null };

  it("a chat's first spot, then each other place it still holds, in the sidebar's order, only for pinned chats", () => {
    const asked: string[] = [];
    const marks = chatMarks(
      [{ id: "a", pinned: true }, { id: "b", pinned: true }, { id: "c" }, { id: "d", pinned: true }, { id: "e", pinned: true }],
      places,
      (id) => { asked.push(id); return read[id] ?? null; },
    );
    expect(marks).toEqual([{ row: "a", place: null, at: 0.2 }, { row: "a", place: "p1", at: 0.8 }]);
    // Items are asked for only for pinned chats that keep a place; a chat not read yet gets no mark rather than a guess.
    expect(asked).toEqual(["a", "b", "d"]);
  });

  it("holds no words, item ids or counts: only the row, which place, and a share", () => {
    const marks = chatMarks([{ id: "a", pinned: true }], places, (id) => read[id] ?? null);
    for (const m of marks) expect(Object.keys(m).sort()).toEqual(["at", "place", "row"]);
    expect(JSON.stringify(marks)).not.toMatch(/m\d/);
  });
});

describe("telling the shell", () => {
  it("nothing while the lab is off; the marks when it goes on; only changes; once with nothing when it goes off", () => {
    const g = lab(false);
    const said: { type: string; marks: PlaceMark[] }[] = [];
    const t = marksTeller(g, (m) => { said.push(m); });
    const one = [{ row: "a", place: null, at: 0.5 }];
    t.set(one);
    expect(said).toEqual([]);
    g.flip(true);
    expect(said).toEqual([{ type: "gravity.spots", marks: one }]);
    t.set([...one]);
    expect(said).toHaveLength(1);
    t.set([]);
    expect(said.at(-1)).toEqual({ type: "gravity.spots", marks: [] });
    t.set(one);
    g.flip(false);
    expect(said.at(-1)).toEqual({ type: "gravity.spots", marks: [] });
    expect(said).toHaveLength(4);
    t.stop();
    g.flip(true);
    expect(said).toHaveLength(4);
  });

  it("follows only the shell's labs.gravity command", () => {
    let fn: ((cmd: { name: string; args?: unknown }) => void) | undefined;
    const stop = watchGravity({ on: (_ev, f) => { fn = f; return () => { fn = undefined; }; } });
    fn?.({ name: "labs.copycall", args: { on: true } });
    expect(gravityLab.on).toBe(false);
    fn?.({ name: "labs.gravity", args: { on: true } });
    expect(gravityLab.on).toBe(true);
    fn?.({ name: "labs.gravity", args: { on: "yes" } });
    expect(gravityLab.on).toBe(false);
    stop();
  });
});

describe("the sidebar publisher tells the shell where pinned chats' spots are", () => {
  afterEach(() => { gravityLab.set(false); });

  const setup = (convs: { id: string; title: string; updatedAt: number; pinned?: boolean; archived?: boolean }[], kept: ChatPlaces) => {
    const mini = { sidebar: { set: async () => {}, on: () => () => {} } };
    const conv = { id: "a", items: items(10).map((id) => ({ id, kind: "message" })) };
    const c = { state: { convs, conv }, runningConversations: () => new Set(), subscribe: () => () => {} };
    const st = placesFor(c as never);
    st.places = kept;
    st.loaded = true;
    return { mini, c };
  };

  it("with the lab on, the open pinned chat's spot; nothing off; nothing for an archived chat", async () => {
    const g = lab(false);
    const said: { type: string; marks: PlaceMark[] }[] = [];
    const kept: ChatPlaces = { ...emptyPlaces(), spots: [{ conv: "a", spot: spot("m5") }, { conv: "z", spot: spot("m1") }] };
    const { mini, c } = setup([{ id: "a", title: "Ring buffers", updatedAt: 2, pinned: true }, { id: "z", title: "Old", updatedAt: 1, pinned: true, archived: true }], kept);
    const stop = publishSidebar(mini as never, c as never, { lab: g, post: (m) => { said.push(m); } });
    expect(said).toEqual([]);
    g.flip(true);
    expect(said).toEqual([{ type: "gravity.spots", marks: [{ row: "a", place: null, at: 0.5 }] }]);
    g.flip(false);
    expect(said.at(-1)).toEqual({ type: "gravity.spots", marks: [] });
    stop();
  });
});
