// A project's own board (projectBoard.ts, projectCards.ts; docs/design/projects.md, "On a board"): the block of frames, what a card says and
// opens, what is offered as new, and where it goes without moving anything.
import { describe, expect, it } from "vitest";
import type { BoardThing } from "@mini/types/projectBoard";
import { transact, validShape, type BoxShape, type Doc, type Rect, type Shape, type ShapeId } from "../src/model";
import { addOps, columnsIn, freePlaces, fresh, GAP, groupsOf, layOut, marksOf, moved, offerWords, pack, readMemo, remember, type Memo } from "../src/projectBoard";
import { CARD, cardFor } from "../src/projectCards";
import { Layout } from "../src/spatial";
import { thingOf, thingShape } from "../src/things";

const thing = (app: string, id: string, x: Partial<BoardThing> = {}): BoardThing => ({ app: `dev.mini.${app}`, appName: app[0]?.toUpperCase() + app.slice(1), kind: "item", id, title: `Thing ${id}`, ...x });
const page = (id: string, url = `https://${id}.test/`): BoardThing => thing("browser", id, { kind: "tab", url });
const ids = (client = "aa") => { let n = 0; return () => `${client}:${++n}` as ShapeId; };
const box = (doc: Doc, id: ShapeId) => doc.get(id) as BoxShape;
const rectOf = (s: BoxShape): Rect => ({ x: s.x, y: s.y, w: s.w, h: s.h });
const hit = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const clashes = (list: Rect[]) => list.flatMap((a, i) => list.slice(i + 1).filter((b) => hit(a, b)));
const roots = (doc: Doc) => [...doc.values()].filter((s): s is BoxShape => s.parent.id === "root");
const frames = (doc: Doc) => [...doc].filter((e): e is [ShapeId, BoxShape] => e[1].kind === "frame");
const inside = (doc: Doc, frame: ShapeId) => [...doc.values()].filter((s): s is BoxShape => s.parent.id === frame);
const many = (counts: Record<string, number>) => Object.entries(counts).flatMap(([app, n]) => Array.from({ length: n }, (_, i) => (app === "browser" ? page(`p${i}`) : thing(app, `${app}${i}`))));
/** Every shape reads, nothing overlaps, and every card is inside its frame. */
function sound(doc: Doc) {
  for (const [id, s] of doc) expect(validShape(id, s)).toBeNull();
  expect(clashes(roots(doc).map(rectOf))).toEqual([]);
  for (const [id, f] of frames(doc)) {
    const kids = inside(doc, id).map(rectOf);
    expect(clashes(kids)).toEqual([]);
    for (const k of kids) expect(k.x >= GAP.pad && k.y >= GAP.pad && k.x + k.w <= f.w - GAP.pad && k.y + k.h <= f.h - GAP.pad).toBe(true);
  }
}
const whole = (doc: Doc) => { const r = roots(doc); return { w: Math.max(...r.map((s) => s.x + s.w)) - Math.min(...r.map((s) => s.x)), h: Math.max(...r.map((s) => s.y + s.h)) - Math.min(...r.map((s) => s.y)) }; };

describe("laying a project out", () => {
  it("puts the name and what it is for on top, then a frame per app, the largest first, with a card each", () => {
    const { doc, memo } = layOut({ name: "Trip", about: "Four days in Lisbon", things: many({ notes: 2, browser: 5, agent: 1 }) }, ids());
    sound(doc);
    const [head] = roots(doc);
    expect(head).toMatchObject({ kind: "rect", x: 0, y: 0, text: "Trip\nFour days in Lisbon" });
    expect(frames(doc).map(([id, f]) => [f.text, inside(doc, id).length])).toEqual([["Browser", 5], ["Notes", 2], ["Agent", 1]]);
    expect(Object.keys(memo.frames)).toEqual(["dev.mini.browser", "dev.mini.notes", "dev.mini.agent"]);
    // The first frame has the most room, and the heading is as wide as the block.
    const [first, ...rest] = frames(doc).map(([, f]) => f.w * f.h);
    expect(Math.max(...rest)).toBeLessThanOrEqual(first as number);
    expect(head?.w).toBe(whole(doc).w);
  });

  it("works for one thing and for three hundred", () => {
    const one = layOut({ name: "Trip", things: [page("a")] }, ids()).doc;
    sound(one);
    expect([...one.values()].map((s) => s.kind)).toEqual(["rect", "frame", "sticky"]);
    const all = layOut({ name: "Trip", things: many({ browser: 180, notes: 60, agent: 31, files: 20, editor: 8, reader: 1 }) }, ids()).doc;
    sound(all);
    expect(all.size).toBe(1 + 6 + 300);
  });

  it("reads as one block of about 16 by 10, whatever is in it", () => {
    const mixed: Record<string, number>[] = [{ browser: 8, notes: 5, agent: 3, reader: 2 }, { browser: 60, notes: 1 }, { browser: 180, notes: 60, agent: 31, files: 20, editor: 8, reader: 1 }, { browser: 300 }, { a: 1, b: 1, c: 1, d: 1, e: 1, f: 1 }];
    for (const counts of mixed) {
      const { doc } = layOut({ name: "Trip", things: many(counts) }, ids()), { w, h } = whole(doc);
      sound(doc);
      expect(w / h, JSON.stringify(counts)).toBeGreaterThan(1.15);
      expect(w / h, JSON.stringify(counts)).toBeLessThan(2.3);
    }
    // With a handful of cards there are few shapes to choose from: it is never a tall column or a strip.
    const few: Record<string, number>[] = [{ browser: 3, notes: 3 }, { browser: 2 }, { browser: 1, notes: 1 }];
    for (const counts of few) {
      const { w, h } = whole(layOut({ name: "Trip", things: many(counts) }, ids()).doc);
      expect(w / h, JSON.stringify(counts)).toBeGreaterThan(1);
      expect(w / h, JSON.stringify(counts)).toBeLessThan(2.8);
    }
  });

  it("leaves no ragged edge, and the same gap between frames", () => {
    const rects = pack([9, 5, 3, 2, 1]);
    const right = Math.max(...rects.map((r) => r.x + r.w)), foot = Math.max(...rects.map((r) => r.y + r.h));
    expect(clashes(rects)).toEqual([]);
    // Grown by the gap, the frames tile the block exactly.
    expect(rects.reduce((a, r) => a + (r.w + GAP.frame) * (r.h + GAP.frame), 0)).toBe((right + GAP.frame) * (foot + GAP.frame));
  });

  it("stays quick with a frame for each of sixty apps", () => {
    const t = Date.now(), rects = pack(Array.from({ length: 60 }, (_, i) => 1 + (i % 7)));
    expect(clashes(rects)).toEqual([]);
    expect(Date.now() - t).toBeLessThan(2000);
  });
});

describe("a card", () => {
  it("says the title and a quiet line, and keeps the way back where a shape can have one", () => {
    expect(cardFor(page("a", "https://www.tram.test/28?q=1"))).toEqual({ text: "Thing a\ntram.test", source: { kind: "page", url: "https://www.tram.test/28?q=1", title: "Thing a" }, thing: null });
    expect(cardFor(thing("agent", "conv_1", { kind: "chat" }))).toMatchObject({ text: "Thing conv_1\nChat", source: { kind: "chat", id: "conv_1" } });
    expect(cardFor(thing("reader", "open:Trip/map.pdf", { title: "Map" }))).toMatchObject({ text: "Map\nPDF", source: { kind: "document", path: "Trip/map.pdf" } });
  });
  it("is the note, task or file itself where Canvas has such cards, with where it is from", () => {
    const place = { workspace: "ws_1" }, as = (t: BoardThing) => cardFor(t, place);
    expect(as(thing("notes", "n1"))).toEqual({ text: "Thing n1", source: null, thing: { kind: "note", id: "n1", title: "Thing n1", place } });
    expect(as(thing("teamboard", "open:t1", { kind: "task" })).thing).toEqual({ kind: "task", id: "t1", title: "Thing open:t1", place });
    expect(as(thing("files", "open:Trip/budget.csv", { title: "budget.csv" })).thing).toEqual({ kind: "file", path: "Trip/budget.csv", title: "budget.csv", place });
    expect(cardFor(thing("editor", "src/plan.md", { title: "plan.md" })).thing).toEqual({ kind: "file", path: "src/plan.md", title: "plan.md" });
    const { doc } = layOut({ name: "Trip", things: [thing("notes", "n1")] }, ids(), place), card = [...doc.values()].find((s) => thingOf(s, false));
    expect(card).toMatchObject({ kind: "rect", w: CARD.w, h: CARD.h, text: "Thing n1" });
    // On a board other people can open it would be a plain box (things.ts), and a project's board is never one.
    expect(thingOf(card, true)).toBeNull();
  });
  it("is plain for everything else, with no path or id on it", () => {
    for (const t of [thing("editor", "/home/me/secret/plan.md", { title: "plan.md" }), thing("builder", "prj_9", { title: "Budget" }), thing("canvas", "canvas.copy.x", { title: "Sketch" }), thing("notes", "all-notes", { title: "All notes" }), thing("files", "open:Trip/", { title: "Trip" }), thing("editor", "../out.md", { title: "out.md" }), thing("editor", "C:\\x\\y.md", { title: "y.md" }), thing("agent", "bot_1", { title: "Helper", kind: "chat" })]) {
      const c = cardFor(t);
      expect([c.source, c.thing]).toEqual([null, null]);
      expect(c.text).not.toContain(t.id);
    }
    expect(cardFor(thing("editor", "/p/plan.md", { title: "plan.md" })).text).toBe("plan.md\nFile");
    expect(cardFor(thing("files", "open:Trip/", { title: "Trip" })).text).toBe("Trip\nFolder");
  });
  it("keeps to its size: a long title is cut", () => {
    for (const title of ["word ".repeat(40), "x".repeat(120), "A short one", `${"y".repeat(60)} and more words that go on for a while`]) {
      const lines = cardFor({ ...page("a"), title }).text.split("\n");
      expect(lines).toHaveLength(2);
      expect((lines[0] as string).length).toBeLessThanOrEqual(50);
    }
    expect(cardFor({ ...page("a"), title: "word ".repeat(40) }).text).toMatch(/…\n/);
  });
});

describe("what is offered", () => {
  const trip = [page("a"), thing("notes", "n1")];
  const word = (things: BoardThing[]) => ({ board: "canvas.copy.b", name: "Trip", things });
  const { doc, memo } = layOut({ name: "Trip", things: trip }, ids());

  it("is what is in the project and was never on the board", () => {
    expect(fresh(word(trip), memo, doc)).toEqual([]);
    const later = [...trip, page("b"), thing("files", "/x", { title: "Tickets" })];
    expect(fresh(word(later), memo, doc).map((t) => t.id)).toEqual(["b", "/x"]);
    expect(offerWords(fresh(word(later), memo, doc), "Trip")).toEqual({ text: "2 new in Trip", names: "Thing b, Tickets" });
    expect(offerWords([1, 2, 3, 4, 5].map((n) => page(`${n}`)), "Trip").names).toBe("Thing 1, Thing 2, Thing 3 and 2 more");
  });
  it("is not what the person deleted from the board, passed over, or put there by hand", () => {
    expect(fresh(word(trip), memo, new Map())).toEqual([]);
    expect(fresh(word([...trip, page("b")]), remember(memo, [page("b")]), doc)).toEqual([]);
    const byHand = new Map(doc).set("zz:1", { ...(roots(doc)[0] as BoxShape), source: { kind: "page", url: "https://b.test/" } } as Shape);
    expect(fresh(word([...trip, page("b")]), memo, byHand)).toEqual([]);
    // From "Add from your apps", or as a shape made from the note.
    const more = [...trip, thing("notes", "n2")], put = new Map(doc).set("zz:1", { ...thingShape({ kind: "note", id: "n2", title: "N", place: { workspace: "w" } }, { x: 0, y: 0 }, "a0") } as Shape);
    expect(fresh(word(more), memo, doc)).toHaveLength(1);
    expect(fresh(word(more), memo, put)).toEqual([]);
    expect(fresh(word(more), memo, new Map(doc).set("zz:1", { ...(roots(doc)[0] as BoxShape), source: { kind: "note", id: "n2" } } as Shape))).toEqual([]);
  });
  it("knows a PDF or a task under both ids its app gives it", () => {
    const open = [thing("reader", "open:map.pdf"), thing("teamboard", "open:t1", { kind: "task" })], pinned = [thing("reader", "map.pdf"), thing("teamboard", "t1", { kind: "task" })];
    expect(fresh(word(pinned), remember(memo, open), new Map())).toEqual([]);
  });
  it("knows a page that was opened again, or that moved on, as the same thing", () => {
    const again = page("a2", "https://a.test/");
    expect(fresh(word([again]), memo, doc)).toEqual([]);
    expect(moved(word([again]), memo)).toEqual([again]);
    // Its new id is known from then on, so the next address is no news.
    const then = remember(memo, [again]);
    expect(moved(word([again]), then)).toEqual([]);
    expect(fresh(word([page("a2", "https://a.test/next")]), then, new Map())).toEqual([]);
  });
});

describe("what this device keeps", () => {
  const good: Memo = { v: 1, seen: marksOf([page("a")]), frames: { "dev.mini.browser": ["aa:2"] } };
  it("names nothing of the project", () => {
    expect(JSON.stringify(remember(good, [thing("editor", "/home/me/plan.md", { title: "Plan" })]))).not.toMatch(/plan|a\.test|Thing|home/i);
  });
  it("reads back what it wrote, and leaves out what does not read", () => {
    expect(readMemo(JSON.parse(JSON.stringify(good)))).toEqual(good);
    expect(readMemo({ v: 1, seen: [...good.seen, 4, "nope", null], frames: { x: ["bad", 3], y: "aa:1", "dev.mini.browser": ["aa:2", {}] } })).toEqual(good);
    for (const bad of [undefined, null, 3, "x", [], { v: 2, seen: [] }, { v: 1 }, { v: 1, seen: "x" }]) expect(readMemo(bad)).toBeNull();
    expect(readMemo({ v: 1, seen: [] })).toEqual({ v: 1, seen: [], frames: {} });
  });
});

describe("adding later", () => {
  const start = () => layOut({ name: "Trip", things: many({ browser: 4, notes: 2, agent: 1 }) }, ids());
  const putOn = (doc: Doc, memo: Memo, things: BoardThing[]) => { const made = addOps(new Layout(doc), memo, things, ids("bb")); return { ...made, doc: transact(doc, made.ops).doc }; };
  /** Every shape that was there is where it was; at most a frame is taller. */
  const still = (was: Doc, now: Doc) => { for (const [id, s] of was) { const n = box(now, id); expect({ ...n, h: 0 }).toEqual({ ...s, h: 0 }); expect(n.h).toBeGreaterThanOrEqual((s as BoxShape).h); if (n.kind !== "frame") expect(n.h).toBe((s as BoxShape).h); } };
  const frameOf = (memo: Memo, app: string) => memo.frames[`dev.mini.${app}`]?.[0] as ShapeId;

  it("goes in the app's frame in free places, or in a new frame, and moves nothing", () => {
    const { doc, memo } = start(), made = putOn(doc, memo, [page("new"), thing("notes", "new"), thing("files", "f1"), thing("files", "f2")]);
    still(doc, made.doc);
    sound(made.doc);
    expect(made.ids.map((id) => box(made.doc, id).parent.id).slice(0, 2)).toContain(made.frames["dev.mini.files"]);
    expect(frames(made.doc).map(([, f]) => f.text)).toEqual(["Browser", "Notes", "Agent", "Files"]);
    expect(made.ids).toHaveLength(4);
  });

  it("finds the frame where the person moved it, and room in one they resized", () => {
    const { doc, memo } = start(), id = frameOf(memo, "browser");
    const bigger = new Map(doc).set(id, { ...box(doc, id), x: 9000, y: -4000, w: 1200, h: 900, text: "Pages I like" });
    const made = putOn(bigger, memo, [page("n1"), page("n2"), page("n3")]);
    still(bigger, made.doc);
    sound(made.doc);
    expect(made.frames).toEqual({});
    expect(inside(made.doc, id)).toHaveLength(7);
    expect(box(made.doc, id).text).toBe("Pages I like");
    // A hole left by a card that was deleted or dragged off is used first.
    const hole = new Map(doc), gone = inside(doc, id)[0] as BoxShape;
    for (const [k, s] of doc) if (s === gone) hole.delete(k);
    const filled = putOn(hole, memo, [page("n1")]);
    expect(rectOf(box(filled.doc, filled.ids[0] as ShapeId))).toEqual(rectOf(gone));
  });

  it("makes a full frame taller when nothing is under it, and starts another when something is", () => {
    const { doc, memo } = layOut({ name: "Trip", things: many({ browser: 4 }) }, ids()), id = frameOf(memo, "browser");
    const things = Array.from({ length: 12 }, (_, i) => page(`n${i}`));
    const grown = putOn(doc, memo, things);
    still(doc, grown.doc); sound(grown.doc);
    expect(box(grown.doc, id).h).toBeGreaterThan(box(doc, id).h);
    expect(frames(grown.doc)).toHaveLength(1);
    const f = box(doc, id), under: BoxShape = { ...f, kind: "rect", x: f.x, y: f.y + f.h + 30, w: 200, h: 100 };
    const blocked = new Map(doc).set("zz:1", under), beside = putOn(blocked, memo, things);
    still(blocked, beside.doc); sound(beside.doc);
    expect(frames(beside.doc).map(([, x]) => x.text)).toEqual(["Browser", "More in Browser"]);
    expect(beside.ids).toHaveLength(12);
  });

  it("starts another frame when its own is gone, too narrow for a card, or turned and full", () => {
    const { doc, memo } = start(), id = frameOf(memo, "agent"), f = box(doc, id);
    const gone = new Map([...doc].filter(([k, s]) => k !== id && s.parent.id !== id));
    for (const board of [gone, new Map(doc).set(id, { ...f, w: 120 }), new Map(doc).set(id, { ...f, rot: 0.4, h: 140 })]) {
      const made = putOn(board, memo, [thing("agent", "conv_9", { kind: "chat" })]);
      still(board, made.doc);
      expect(Object.keys(made.frames)).toEqual(["dev.mini.agent"]);
      expect(clashes(roots(made.doc).filter((s) => !s.rot && s.w > 120).map(rectOf))).toEqual([]);
    }
  });

  it("puts two hundred on at once without an overlap", () => {
    const { doc, memo } = start(), made = putOn(doc, memo, many({ browser: 150, files: 40, reader: 10 }).map((t) => ({ ...t, id: `x${t.id}`, ...(t.url ? { url: t.url.replace("//", "//x") } : {}) })));
    still(doc, made.doc); sound(made.doc);
    expect(made.ids).toHaveLength(200);
  });
});

it("free places are row by row, inside the frame, round what is there", () => {
  expect(columnsIn(2 * GAP.pad + CARD.w - 1)).toBe(0);
  expect(freePlaces(100, 1000, [], 3)).toEqual([]);
  const w = 2 * GAP.pad + 2 * CARD.w + GAP.card, h = 2 * GAP.pad + 2 * CARD.h + GAP.card;
  expect(freePlaces(w, h, [{ x: GAP.pad + 10, y: GAP.pad + 10, w: 20, h: 20 }], 9)).toHaveLength(3);
  expect(groupsOf(many({ notes: 1, browser: 2 })).map((g) => g.name)).toEqual(["Browser", "Notes"]);
});
