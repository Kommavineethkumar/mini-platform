// Since you last looked, the rule (boardSince.ts): what counts as news, who it is laid to, what is never said, and the places.
import { describe, expect, it } from "vitest";
import { goneWords, people, placesOf, placeWords, readVisit, sinceLine, sinceVisit, sinceWhen, visitOf, type Row, type Stand, type Visit } from "../src/boardSince";
import { newReply, newThread, resolution, type Note, type ThreadId } from "../src/feedback";
import { HISTORY_LIMITS, momentId, readTimeline, recordEntries, type Moment } from "../src/history";
import type { BoxShape, Doc, Shape, ShapeId } from "../src/model";
import { Layout } from "../src/spatial";

const ME = { id: "u_me", name: "Me" }, NAMES: Record<string, string> = { u_ben: "Ben", u_asha: "Asha", u_me: "Me" }, nameOf = (id: string) => NAMES[id];
const NOW = new Date(2026, 11, 24, 15, 0).getTime(), TUESDAY = new Date(2026, 11, 22, 9, 0).getTime();
const box = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "sticky", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", text: "Note", ...o });
const row = <T,>(id: string, value: T, seq: number, by = "u_ben"): Row<T> => ({ id, value, seq, by });
const doc = (rows: readonly Row<Shape>[]): Doc => new Map(rows.map((r) => [r.id as ShapeId, r.value]));

/** A history room: each moment is the board as it was, who was seen at it, and when. */
function history(...moments: { at: number; by: string[]; doc: Doc }[]) {
  const held: { id: string; value: Moment; seq: number }[] = [];
  let n = 0;
  for (const m of moments) for (const e of recordEntries(readTimeline([...held]), m.doc, { at: m.at, by: m.by, id: () => momentId(m.at, "t", n++), limits: HISTORY_LIMITS })) held.push({ ...e, seq: held.length + 1 });
  return readTimeline([...held]);
}
const stand = (shapes: Row<Shape>[], o: Partial<Stand> = {}): Stand => ({ at: NOW, shapes, notes: [], timeline: null, ...o });
const line = (v: Visit, s: Stand) => { const got = sinceVisit(v, s, ME); return got && sinceLine(got, nameOf, NOW, "en-US"); };

const A = row("a:1", box(), 1), B = row("a:2", box({ x: 200 }), 2), C = row("a:3", box({ x: 400, text: "Old plan" }), 3);
const past = history({ at: TUESDAY - 1000, by: ["Ben"], doc: doc([A, B, C]) });
const visit = visitOf({ at: TUESDAY, shapes: [A, B, C], notes: [], timeline: past });

describe("what is news", () => {
  it("counts what others made, changed and took away, and says who", () => {
    const now = [A, row("a:2", box({ x: 260 }), 9, "u_asha"), row("a:9", box({ y: 300 }), 10)];
    const t = history({ at: TUESDAY - 1000, by: ["Ben"], doc: doc([A, B, C]) }, { at: TUESDAY + 5000, by: ["Ben"], doc: doc(now) });
    const got = sinceVisit(visit, stand(now, { timeline: t }), ME);
    expect(got).toMatchObject({ added: ["a:9"], changed: ["a:2"], gone: [{ id: "a:3" }], known: true });
    expect(line(visit, stand(now, { timeline: t }))).toBe("Since Tuesday: Asha and Ben changed 3 things");
    expect(goneWords(got?.gone ?? [])).toContain("Old plan");
  });
  it("says nothing when nothing changed, and nothing of my own changes, from this device or another", () => {
    expect(line(visit, stand([A, B, C], { timeline: past }))).toBeNull();
    const mine = [A, row("a:2", box({ x: 999 }), 9, "u_me"), row("a:9", box(), 10, "u_me")];
    const t = history({ at: TUESDAY - 1000, by: ["Ben"], doc: doc([A, B, C]) }, { at: TUESDAY + 5000, by: ["Me"], doc: doc(mine) });
    expect(line(visit, stand(mine, { timeline: t }))).toBeNull();
    // Both of us were seen in the moment it went: it may have been me.
    const both = history({ at: TUESDAY - 1000, by: ["Ben"], doc: doc([A, B, C]) }, { at: TUESDAY + 5000, by: ["Me", "Ben"], doc: doc([A, B]) });
    expect(line(visit, stand([A, B], { timeline: both }))).toBeNull();
  });
  it("leaves out what was put back as it was, and what was still on its way to the room", () => {
    expect(line(visit, stand([A, row("a:2", box({ x: 200 }), 9), C], { timeline: past }))).toBeNull();
    expect(line(visit, stand([A, B, C, { ...row("a:9", box(), 3.5), pending: true }], { timeline: past }))).toBeNull();
  });
  it("counts without a name when a writer is not known, and apart when only the history does not say who took something away", () => {
    const t = past, now = [A, row("a:2", box({ x: 260 }), 9)];
    expect(line(visit, stand(now, { timeline: t }))).toBe("Since Tuesday: Ben changed 1 thing, 1 thing went away");
    expect(line(visit, stand([A, row("a:2", box({ x: 260 }), 9, "u_gone"), C], { timeline: t }))).toBe("Since Tuesday: 1 thing changed");
    expect(line(visit, stand([A, B], { timeline: t }))).toBe("Since Tuesday: 1 thing changed");
  });
  it("without the history says nothing of what went away and does not call anything new", () => {
    const got = sinceVisit(visit, stand([A, row("a:9", box(), 9)]), ME);
    expect(got).toMatchObject({ added: [], changed: ["a:9"], gone: [], known: false });
  });
  it("a moment older than the visit does not bring back what had already gone, nor call new what I had seen", () => {
    // Before I left, Ben had taken C away and added D; neither was in a moment yet.
    const D = row("a:4", box({ x: 600 }), 5), left = visitOf({ at: TUESDAY, shapes: [A, B, D], notes: [], timeline: past });
    expect(line(left, stand([A, B, D], { timeline: past }))).toBeNull();
    expect(sinceVisit(left, stand([A, B, row("a:4", box({ x: 640 }), 9)], { timeline: past }), ME)).toMatchObject({ added: [], changed: ["a:4"], gone: [] });
  });
  it("a visit later than now, from a clock that was wrong, says nothing", () => {
    expect(sinceVisit({ ...visit, at: NOW + 1 }, stand([row("a:9", box(), 99)]), ME)).toBeNull();
  });
});

describe("comments", () => {
  const F = "f:1" as ShapeId, T = "t:aaaaaaaaaaaa" as ThreadId, ben = { id: "u_ben", name: "Ben" };
  const old = row<Note>(T, newThread(F, { id: "u_me", name: "Me" }, "Mine", TUESDAY - 500), 1, "u_me");
  const v = visitOf({ at: TUESDAY, shapes: [A], notes: [old], timeline: null });
  it("counts new threads and replies of others, and not a thread that was only resolved or asked since", () => {
    const notes = [{ ...old, seq: 7, by: "u_ben", value: { ...old.value, ...resolution(ben, NOW) } as Note }, row<Note>("r:aaaaaaaaaa", newReply(T, ben, "Yes", NOW), 8), row<Note>("t:bbbbbbbbbbbb", newThread(F, ben, "New", NOW - 5), 9), row<Note>("r:cccccccccc", newReply(T, { id: "u_me", name: "Me" }, "Mine", NOW), 10, "u_me")];
    expect(line(v, stand([A], { notes }))).toBe("Since Tuesday: 2 new comments from Ben");
    expect(line(v, stand([A, row("a:9", box(), 9, "u_asha")], { notes }))).toBe("Since Tuesday: Asha changed 1 thing, 2 new comments");
  });
});

describe("words", () => {
  it("names the time as a person would", () => {
    const at = (days: number, h = 9) => new Date(2026, 11, 24 - days, h, 40).getTime();
    expect([at(0), at(1, 23), at(2), at(6), at(7)].map((t) => sinceWhen(t, NOW, "en-US").replace("\u202f", " "))).toEqual(["9:40 AM", "yesterday", "Tuesday", "Friday", "Dec 17"]);
    expect(sinceWhen(new Date(2025, 5, 1).getTime(), NOW, "en-US")).toContain("2025");
  });
  it("names at most two", () => {
    expect([[], ["Ben"], ["Ben", "Asha"], ["Ben", "Asha", "C"], ["Ben", "Asha", "C", "D"]].map(people)).toEqual(["", "Ben", "Ben and Asha", "Ben, Asha and 1 other", "Ben, Asha and 2 others"]);
  });
  it("cuts a long list of what went away", () => {
    expect(goneWords(["a", "b", "c", "d", "e"].map((words, i) => ({ id: `a:${i}` as ShapeId, words })))).toBe("a, b, c and 2 more");
  });
});

describe("what is kept", () => {
  it("reads back only what is well formed", () => {
    expect(readVisit(JSON.parse(JSON.stringify(visit)))).toEqual(visit);
    for (const bad of [null, 1, {}, { ...visit, v: 2 }, { ...visit, seq: -1 }, { ...visit, at: "now" }]) expect(readVisit(bad)).toBeNull();
    expect(readVisit({ ...visit, past: { moment: 1 } })).toEqual({ v: 1, at: visit.at, seq: visit.seq, notes: 0 });
  });
  it("stays small when the board has gone far from its newest moment", () => {
    const many = Array.from({ length: 400 }, (_, i) => row(`b:${i}`, box({ x: i }), i + 5));
    expect(visitOf({ at: 1, shapes: many, notes: [], timeline: past }).past).toBeUndefined();
  });
  it("a full board is looked at in little time", () => {
    const rows = Array.from({ length: 2000 }, (_, i) => row(`b:${i}`, box({ x: (i % 50) * 300, y: Math.floor(i / 50) * 300 }), i + 1)), t = history({ at: TUESDAY - 1, by: ["Ben"], doc: doc(rows) });
    const v = visitOf({ at: TUESDAY, shapes: rows, notes: [], timeline: t }), now = rows.map((r) => ({ ...r, seq: r.seq + 5000, value: { ...(r.value as BoxShape), y: (r.value as BoxShape).y + 1 } }));
    const from = performance.now(), got = sinceVisit(v, stand(now, { timeline: t }), ME);
    const layout = new Layout(doc(now)), places = got ? placesOf(got, { doc: layout.doc, tree: layout.tree, bounds: (id) => layout.bounds(id), frameName: () => "" }) : [];
    expect(got?.changed).toHaveLength(2000);
    expect(places.flatMap((p) => p.changed)).toHaveLength(2000);
    expect(performance.now() - from).toBeLessThan(1500);
  });
});

describe("the places", () => {
  it("gathers a frame with what is in it, and loose shapes that lie together, from the top down", () => {
    const rows = [
      row("f:1", { ...box({ x: 0, y: 1000, w: 600, h: 400, text: "Pricing" }), kind: "frame" } as Shape, 1),
      row("a:1", box({ parent: { id: "f:1" as ShapeId, pos: "V" }, x: 10, y: 10 }), 2), row("a:2", box({ parent: { id: "f:1" as ShapeId, pos: "W" }, x: 200, y: 10 }), 3),
      row("a:3", box({ text: "Near" }), 4), row("a:4", box({ x: 150 }), 5), row("a:5", box({ x: 5000, text: "Far" }), 6),
    ];
    const layout = new Layout(doc(rows)), T = "t:aaaaaaaaaaaa" as ThreadId;
    const got = placesOf({ at: 0, added: ["a:1", "a:3", "a:4", "a:9"] as ShapeId[], changed: ["a:2", "a:5"] as ShapeId[], gone: [], known: true, who: [], took: [], comments: [{ thread: T, frame: "f:1" as ShapeId, by: "u_ben", reply: false }, { thread: T, frame: "f:9" as ShapeId, by: "u_ben", reply: false }] },
      { doc: layout.doc, tree: layout.tree, bounds: (id) => layout.bounds(id), frameName: () => "Pricing" });
    expect(got.map((p) => [p.title, placeWords(p)])).toEqual([["Sticky note: Near and 1 more", "2 new"], ["Sticky note: Far", "1 changed"], ["Pricing", "1 new, 1 changed, 1 new comment"]]);
  });
});
