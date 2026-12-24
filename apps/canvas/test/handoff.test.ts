// Hand-offs between Canvas, Creative and Builder (docs/design/cross-app-flow.md, "Canvas, Creative and Builder"), by
// themselves: what Canvas reads when another app puts something on a board, and exactly what it sends when a person picks
// Make an app from this or Start a session about this. Nothing else of the board leaves.
import { describe, expect, it, vi } from "vitest";
import { Layout } from "../src/spatial";
import { buildTree, type BoxShape as Shape, type Doc, type ShapeId } from "../src/model";
import { slideOrder } from "../src/slides";
import {
  addSeen, APPS_PATH, ARRIVAL_SPACE, arrivalCount, arrivalOps, arrivalRefusal, arrivalSentence, arrivalSize, BOARD_LIMITS, builderPrefill, HANDOFF_MAX_AGE_MS, HANDOFF_SEEN_MAX,
  handoffId, readBoardArrival, readSeen, selectionOutline, sendTo, sourceLine, toBuilder, toCreative, type BoardArrival, withoutVotes,
} from "../src/handoff";

const NOW = Date.UTC(2026, 11, 16, 10);
const shape = (o: Partial<Shape>): Shape => ({ kind: "sticky", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 200, h: 140, rot: 0, fill: "accent", stroke: "accent", ...o });
const sent = (h: Record<string, unknown>) => ({ handoff: { v: 1, id: "abc12345def", at: NOW - 1000, from: "creative", title: "Offsite ideas", groups: [{ title: "Ideas", items: ["Idea: Walk", "Idea: Lunch"] }], ...h } });

const arrived = (r: ReturnType<typeof readBoardArrival>): BoardArrival => { if (!r?.ok) throw new Error("refused"); return r.value; };

describe("Put on a board, as Canvas reads it", () => {
  it("leaves view params with no hand-off to the rest of Canvas", () => {
    expect(readBoardArrival({}, NOW)).toBeNull();
    expect(readBoardArrival({ go: "abc:1" }, NOW)).toBeNull();
    expect(readBoardArrival(null, NOW)).toBeNull();
  });

  it("reads the title, the groups, what it is about and the way back to the session", () => {
    const got = readBoardArrival(sent({ about: "Brainstorm · 2 cards", back: { session: "s1", title: "Offsite ideas", kind: "brainstorm" } }), NOW);
    expect(got).toEqual({ ok: true, value: {
      id: "abc12345def", from: "creative", title: "Offsite ideas", about: "Brainstorm · 2 cards",
      groups: [{ title: "Ideas", items: ["Idea: Walk", "Idea: Lunch"] }],
      back: { app: "creative", params: { session: "s1", title: "Offsite ideas", kind: "brainstorm" } },
    } });
  });

  it("takes a way back only as the sending app opens it, and drops one it cannot use", () => {
    const back = (from: string, b: unknown) => { const r = readBoardArrival(sent({ from, back: b }), NOW); return r?.ok ? r.value.back : "refused"; };
    expect(back("builder", { project: "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed" })).toEqual({ app: "builder", params: { project: "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed" } });
    expect(back("creative", { project: "p1" })).toBeUndefined();
    expect(back("creative", { session: "../x", title: "t", kind: "brainstorm" })).toBeUndefined();
    expect(back("creative", { session: "s1", title: "t", kind: "party" })).toBeUndefined();
    expect(back("builder", { project: "a b" })).toBeUndefined();
  });

  it("refuses, in words that name the sender, what it cannot read, an old send, too many groups or notes", () => {
    const why = (p: unknown) => { const r = readBoardArrival(p, NOW); return r && !r.ok ? r.reason : r; };
    expect(why({ handoff: "x" })).toBe("Canvas could not read what was sent. Try again from the other app.");
    expect(why(sent({ from: "canvas" }))).toBe("Canvas could not read what was sent. Try again from the other app.");
    expect(why(sent({ v: 2 }))).toBe("Canvas could not read what was sent. Try again from Creative.");
    expect(why(sent({ id: "X!" }))).toBe("Canvas could not read what was sent. Try again from Creative.");
    expect(why(sent({ title: "   " }))).toBe("Canvas could not read what was sent. Try again from Creative.");
    expect(why(sent({ groups: [{ title: "A", items: [1] }] }))).toBe("Canvas could not read what was sent. Try again from Creative.");
    expect(why(sent({ at: NOW - HANDOFF_MAX_AGE_MS - 1 }))).toBe("That was sent a while ago, so Canvas left the board as it is. Try again from Creative.");
    expect(why(sent({ groups: [] }))).toBe(`Canvas takes 1 to ${BOARD_LIMITS.groups} groups at a time. Try again from Creative.`);
    expect(why(sent({ groups: Array.from({ length: 9 }, () => ({ title: "A", items: [] })) }))).toBe(`Canvas takes 1 to ${BOARD_LIMITS.groups} groups at a time. Try again from Creative.`);
    expect(why(sent({ groups: [{ title: "A", items: Array(41).fill("x") }] }))).toBe("Canvas could not read what was sent. Try again from Creative.");
    const big = Array.from({ length: 4 }, () => ({ title: "A", items: Array(40).fill("x") }));
    expect(why(sent({ groups: big }))).toBe(`Canvas takes at most ${BOARD_LIMITS.total} notes at a time. Try again from Creative.`);
  });

  it("cuts long words to its limits and keeps one line for titles", () => {
    const r = readBoardArrival(sent({ title: `A\n${"t".repeat(300)}`, groups: [{ title: "Lane\tone", items: ["x".repeat(900), "  "] }] }), NOW);
    if (!r?.ok) throw new Error("refused");
    expect(r.value.title.length).toBe(BOARD_LIMITS.title);
    expect(r.value.title.startsWith("A t")).toBe(true);
    expect(r.value.groups[0]).toEqual({ title: "Lane one", items: [`${"x".repeat(BOARD_LIMITS.item - 1)}…`] });
  });

  it("remembers the hand-offs it has put down, the newest last, up to its limit", () => {
    expect(readSeen(["abc12345", "bad!", 4])).toEqual(["abc12345"]);
    let seen: string[] = [];
    for (let i = 0; i < HANDOFF_SEEN_MAX + 3; i++) seen = addSeen(seen, `id${String(i).padStart(6, "0")}`);
    expect(seen.length).toBe(HANDOFF_SEEN_MAX);
    expect(seen.at(-1)).toBe(`id${String(HANDOFF_SEEN_MAX + 2).padStart(6, "0")}`);
    expect(handoffId(() => 0.5)).toMatch(/^[a-z0-9]{16}$/);
  });

  it("is refused, in words, on a board that is not open, view only, in its history, presented or full", () => {
    const ok = { status: "live", readOnly: false, past: false, presenting: false, fits: true };
    expect(arrivalRefusal(ok, "creative")).toBeNull();
    expect(arrivalRefusal({ ...ok, status: "loading" }, "creative")).toBe("What Creative sent could not go on the board: the board is not open. Open Canvas, then try again.");
    expect(arrivalRefusal({ ...ok, readOnly: true }, "creative")).toBe("This board is view only, so what Creative sent was not added. Ask for edit access, or put it on a board of your own.");
    expect(arrivalRefusal({ ...ok, past: true }, "builder")).toBe("Canvas is showing an earlier version of this board. Close Board history, then try again from Builder.");
    expect(arrivalRefusal({ ...ok, presenting: true }, "creative")).toBe("Canvas is presenting this board. Stop presenting, then try again from Creative.");
    expect(arrivalRefusal({ ...ok, fits: false }, "creative")).toBe("This board does not have room for what Creative sent. Delete some shapes, or start another board.");
  });

  it("says what landed in plain words", () => {
    expect(arrivalCount(1, 1)).toBe("1 frame and 1 sticky note");
    expect(arrivalCount(3, 12)).toBe("3 frames and 12 sticky notes");
    expect(arrivalCount(2, 0)).toBe("2 frames");
    expect(arrivalCount(0, 0)).toBe("");
    expect(arrivalSentence(2, 3)).toBe("2 frames and 3 sticky notes are on the board.");
    expect(arrivalSentence(1, 0)).toBe("1 frame is on the board.");
    expect(arrivalSentence(0, 0)).toBe("Its title is on the board. Nothing else was sent.");
    expect(sourceLine("creative", NOW, "en-GB")).toBe("From Creative · 16 December 2026");
  });
});

describe("Put on a board, as it lands", () => {
  const value = (r: ReturnType<typeof readBoardArrival>): BoardArrival => { if (!r?.ok) throw new Error("refused"); return r.value; };
  const h = value(readBoardArrival(sent({ about: "Brainstorm", groups: [{ title: "Ideas", items: ["Idea: Walk", "Idea: Lunch"] }, { title: "Decided", items: [] }] }), NOW));
  const run = (doc: Doc, beside: { x: number; y: number; w: number; h: number } | null) => {
    let n = 0;
    return arrivalOps(h, { doc, tree: new Layout(doc).tree, beside, anchor: { x: 0, y: 0 }, nextId: () => `zz:${++n}` as ShapeId, source: "From Creative · 16 December 2026" });
  };

  it("adds a title, a line with where it came from and what it is, a frame per group with items, and a sticky per item inside", () => {
    const out = run(new Map(), null);
    expect(arrivalSize(h)).toBe(out.ops.length);
    const made = out.ops.map((o) => (o.op === "create" ? o.shape : null)) as Shape[];
    // The "Decided" lane had no cards: it is left out rather than drawn as an empty frame.
    expect(made.map((s) => [s.kind, s.text])).toEqual([
      ["frame", "Ideas"], ["text", "Offsite ideas"], ["text", "From Creative · 16 December 2026\nBrainstorm"],
      ["sticky", "Idea: Walk"], ["sticky", "Idea: Lunch"],
    ]);
    const head = out.ops[0];
    const frame = head?.op === "create" ? head.id : "";
    expect(made.filter((s) => s.kind === "sticky").every((s) => s.parent.id === frame)).toBe(true);
    expect(out.top.length).toBe(3);
    expect([out.frames, out.notes]).toEqual([1, 2]);
  });

  it("lays the heading out as a heading: the title alone on top, the line under it, then room before the frames' names", () => {
    const out = run(new Map(), null);
    const made = out.ops.map((o) => (o.op === "create" ? o.shape : null)) as Shape[];
    const [title, meta] = made.filter((s) => s.kind === "text");
    const frame = made.find((s) => s.kind === "frame");
    if (!title || !meta || !frame) throw new Error("missing shapes");
    // No two boxes overlap, and each text box is as tall as its lines (16 units at 1.3, and 8 under the last).
    expect(meta.y).toBeGreaterThanOrEqual(title.y + title.h);
    expect(title.h).toBe(Math.ceil(16 * 1.3) + 8);
    expect(meta.h).toBe(Math.ceil(2 * 16 * 1.3) + 8);
    // A frame's name is drawn 16 units above it (FRAME_LABEL): the heading ends well clear of that.
    expect(frame.y - (meta.y + meta.h)).toBeGreaterThanOrEqual(32);
    expect(out.bounds.h).toBe(frame.y + frame.h - title.y);
  });

  it("puts down only the heading when no group has an item, and says so", () => {
    const empty = value(readBoardArrival(sent({ groups: [{ title: "Ideas", items: [] }] }), NOW));
    const out = arrivalOps(empty, { doc: new Map(), tree: new Layout(new Map()).tree, beside: null, anchor: { x: 0, y: 0 }, nextId: (() => { let n = 0; return () => `zz:${++n}` as ShapeId; })(), source: "From Creative · 16 December 2026" });
    expect(out.ops.map((o) => (o.op === "create" ? o.shape.kind : ""))).toEqual(["text", "text"]);
    expect(arrivalSize(empty)).toBe(2);
    expect(arrivalSentence(out.frames, out.notes)).toBe("Its title is on the board. Nothing else was sent.");
  });

  it("goes to the right of everything on the board, top-aligned, never on top of it", () => {
    const doc: Doc = new Map([["a:1" as ShapeId, shape({ x: 100, y: 50, w: 300, h: 200 })]]);
    const out = run(doc, { x: 100, y: 50, w: 300, h: 200 });
    expect(out.bounds.x).toBe(100 + 300 + ARRIVAL_SPACE);
    expect(out.bounds.y).toBe(50);
    const tops = out.ops.flatMap((o) => (o.op === "create" && o.shape.parent.id === "root" ? [o.shape as Shape] : []));
    expect(tops.every((s) => s.x >= 100 + 300 + ARRIVAL_SPACE)).toBe(true);
  });

  it("is centred on the view on an empty board", () => {
    const out = run(new Map(), null);
    expect(Math.abs(out.bounds.x + out.bounds.w / 2)).toBeLessThanOrEqual(1);
    expect(Math.abs(out.bounds.y + out.bounds.h / 2)).toBeLessThanOrEqual(1);
  });
});

describe("Make an app from this and Start a session about this, as Canvas sends them", () => {
  const doc: Doc = new Map<ShapeId, Shape>([
    ["f:1" as ShapeId, shape({ kind: "frame", x: 0, y: 0, w: 600, h: 400, text: "Trip planner" })],
    ["s:2" as ShapeId, shape({ parent: { id: "f:1", pos: "V" }, x: 300, y: 20, text: "Share the plan" })],
    ["s:1" as ShapeId, shape({ parent: { id: "f:1", pos: "W" }, x: 20, y: 20, text: "Pick dates\nand places" })],
    ["s:3" as ShapeId, shape({ parent: { id: "f:1", pos: "X" }, x: 20, y: 200, text: "Budget" })],
    ["s:4" as ShapeId, shape({ parent: { id: "f:1", pos: "Y" }, x: 300, y: 200, text: "   " })],
    ["s:9" as ShapeId, shape({ x: 900, y: 0, text: "Not selected" })],
  ]);
  const layout = new Layout(doc);
  const src = { doc, tree: layout.tree, bounds: (id: ShapeId) => layout.bounds(id) };

  it("reads a frame's words in reading order, named for the frame, and leaves empty words out", () => {
    expect(selectionOutline(src, ["f:1" as ShapeId], () => "Frame 1")).toEqual({ title: "Trip planner", items: ["Pick dates and places", "Share the plan", "Budget"] });
    expect(selectionOutline(src, ["s:9" as ShapeId], () => "Frame 1")).toEqual({ title: "Ideas from the board", items: ["Not selected"] });
    expect(selectionOutline(src, ["s:4" as ShapeId], () => "Frame 1")).toBeNull();
    // A frame with no label is named as the board names it.
    const bare = new Map(doc); bare.set("f:1" as ShapeId, { ...(doc.get("f:1" as ShapeId) as Shape), text: "" });
    const bareLayout = new Layout(bare);
    expect(selectionOutline({ doc: bare, tree: bareLayout.tree, bounds: (id) => bareLayout.bounds(id) }, ["f:1" as ShapeId], () => "Frame 1")?.title).toBe("Frame 1");
  });

  it("takes a heading written above, as on a board put down from another app, as the name of a wider selection", () => {
    const more: Doc = new Map([...doc, ["t:1" as ShapeId, shape({ kind: "text", x: 0, y: -100, w: 400, h: 48, text: "Team trip" })]]);
    const l = new Layout(more);
    expect(selectionOutline({ doc: more, tree: l.tree, bounds: (id) => l.bounds(id) }, ["t:1" as ShapeId, "f:1" as ShapeId, "s:9" as ShapeId], () => "Frame 1"))
      .toEqual({ title: "Team trip", items: ["Pick dates and places", "Share the plan", "Not selected", "Budget"] });
  });

  it("leaves out the line that says where an arrived board came from", () => {
    const more: Doc = new Map([...doc,
      ["t:1" as ShapeId, shape({ kind: "text", x: 0, y: -160, w: 400, h: 48, text: "Team trip" })],
      ["t:2" as ShapeId, shape({ kind: "text", x: 0, y: -100, w: 400, h: 30, text: sourceLine("creative", NOW, "en-GB") })],
      ["t:3" as ShapeId, shape({ kind: "text", x: 0, y: -60, w: 400, h: 30, text: "From Creative, said Sam" })]]);
    const l = new Layout(more);
    expect(selectionOutline({ doc: more, tree: l.tree, bounds: (id) => l.bounds(id) }, ["t:1", "t:2", "t:3", "f:1"] as ShapeId[], () => "Frame 1"))
      .toEqual({ title: "Team trip", items: ["From Creative, said Sam", "Pick dates and places", "Share the plan", "Budget"] });
  });

  it("carries the ideas only from a board that arrived from Creative: no heading, origin or about lines, no vote counts", () => {
    // As Creative's "Put on a board" lays it down, then selected whole (Select all): the heading block and the lanes.
    const h2 = arrived(readBoardArrival(sent({ about: "Brainstorm · 3 cards · 1 vote", groups: [{ title: "Ideas", items: ["Lunch at the market\n\n1 vote", "Walk and talk on Friday", "Idea: A quiz night\n\n12 votes"] }] }), NOW));
    let n = 0;
    const out = arrivalOps(h2, { doc: new Map(), tree: new Layout(new Map()).tree, beside: null, anchor: { x: 0, y: 0 }, nextId: () => `zz:${++n}` as ShapeId, source: sourceLine("creative", NOW, "en-GB") });
    const doc: Doc = new Map(out.ops.flatMap((o) => (o.op === "create" ? [[o.id, o.shape as Shape] as const] : [])));
    const l = new Layout(doc);
    const o = selectionOutline({ doc, tree: l.tree, bounds: (id) => l.bounds(id) }, out.top, () => "Frame 1");
    expect(o).toEqual({ title: "Offsite ideas", items: ["Lunch at the market", "Walk and talk on Friday", "Idea: A quiz night"] });
    if (!o) throw new Error("no outline");
    expect(builderPrefill(o)).toBe('Make an app for "Offsite ideas". It should cover:\n- Lunch at the market\n- Walk and talk on Friday\n- Idea: A quiz night');
    expect(toCreative(o, "abc12345def", NOW, null).handoff.cards).toEqual(["Lunch at the market", "Walk and talk on Friday", "Idea: A quiz night"]);
  });

  it("also leaves out the about line of a board that arrived before it shared the origin line's box", () => {
    const more: Doc = new Map([...doc,
      ["t:1" as ShapeId, shape({ kind: "text", x: 0, y: -160, w: 480, h: 48, text: "Team trip" })],
      ["t:2" as ShapeId, shape({ kind: "text", x: 0, y: -112, w: 480, h: 28, text: sourceLine("creative", NOW, "en-GB") })],
      ["t:3" as ShapeId, shape({ kind: "text", x: 0, y: -76, w: 480, h: 32, text: "Brainstorm · 3 cards · 1 vote" })]]);
    const l = new Layout(more);
    expect(selectionOutline({ doc: more, tree: l.tree, bounds: (id) => l.bounds(id) }, ["t:1", "t:2", "t:3", "f:1"] as ShapeId[], () => "Frame 1"))
      .toEqual({ title: "Team trip", items: ["Pick dates and places", "Share the plan", "Budget"] });
  });

  it("takes a vote count off a note's last line only, and only when there are words besides it", () => {
    expect(withoutVotes("Lunch at the market\n\n1 vote")).toBe("Lunch at the market");
    expect(withoutVotes("Walk\n12 votes")).toBe("Walk");
    expect(withoutVotes("3 votes")).toBe("3 votes");
    expect(withoutVotes("We need 2 votes to pass")).toBe("We need 2 votes to pass");
  });

  it("sends Builder exactly a title, the prompt and a link back, and nothing else of the board", () => {
    const o = { title: "Trip planner", items: ["Pick dates", "Budget"] };
    const p = toBuilder(o, "abc12345def", NOW, { go: "f:1" });
    expect(Object.keys(p)).toEqual(["handoff"]);
    expect(Object.keys(p.handoff)).toEqual(["v", "id", "at", "from", "title", "prefill", "back"]);
    expect(p.handoff).toEqual({ v: 1, id: "abc12345def", at: NOW, from: "canvas", title: "Trip planner", prefill: 'Make an app for "Trip planner". It should cover:\n- Pick dates\n- Budget', back: { go: "f:1" } });
    expect(Object.keys(toBuilder(o, "abc12345def", NOW, null).handoff)).toEqual(["v", "id", "at", "from", "title", "prefill"]);
    expect(builderPrefill({ title: "T", items: Array(60).fill("x".repeat(100)) }).length).toBeLessThanOrEqual(2000);
    expect(builderPrefill({ title: "T", items: [] })).toBe('Make an app for "T".');
  });

  it("sends Creative exactly a title, a kind, the starting cards and a link back", () => {
    const p = toCreative({ title: "Trip planner", items: Array.from({ length: 35 }, (_, i) => `Card ${i}`) }, "abc12345def", NOW, { go: "f:1", board: "b1" });
    expect(Object.keys(p.handoff)).toEqual(["v", "id", "at", "from", "title", "kind", "cards", "back"]);
    expect(p.handoff.kind).toBe("brainstorm");
    expect(p.handoff.cards.length).toBe(30);
    expect(p.handoff.back).toEqual({ go: "f:1", board: "b1" });
  });
});

describe("opening the other app", () => {
  const host = (apps: unknown) => ({ request: vi.fn(async () => apps), openView: vi.fn() });
  it("opens it with the params when it is installed and on", async () => {
    const h = host([{ id: "dev.mini.builder", enabled: true }]);
    expect(await sendTo("builder", { handoff: 1 }, h)).toEqual({ ok: true });
    expect(h.request).toHaveBeenCalledWith("GET", APPS_PATH);
    expect(h.openView).toHaveBeenCalledWith({ app: "dev.mini.builder", view: "main", params: { handoff: 1 } });
  });
  it("says so, and opens nothing, when it is not installed or turned off", async () => {
    const none = host([]);
    expect(await sendTo("creative", {}, none)).toEqual({ ok: false, message: "Creative is not installed here. Install it from the Library, then try again." });
    expect(none.openView).not.toHaveBeenCalled();
    expect(await sendTo("builder", {}, host([{ id: "dev.mini.builder", enabled: false }]))).toEqual({ ok: false, message: "Builder is turned off. Turn it on in the Library, then try again." });
  });
  it("opens it anyway when the list cannot be read, and says so when the open throws", async () => {
    const h = { request: vi.fn(async () => { throw new Error("no"); }), openView: vi.fn() };
    expect(await sendTo("creative", {}, h)).toEqual({ ok: true });
    const bad = { request: vi.fn(async () => null), openView: vi.fn(() => { throw new Error("Not granted"); }) };
    expect(await sendTo("creative", {}, bad)).toEqual({ ok: false, message: "Creative could not be opened: Not granted" });
  });
});

describe("Creative's selected cards as slides", () => {
  const groups = [{ title: "Ideas", items: ["Boat trip\nif it is dry", "Photo book\n\n2 votes"] }, { title: "Decided", items: [`Garden, 2 pm. ${"Long words about it. ".repeat(20)}`] }];
  const put = (h: Record<string, unknown>) => {
    const a = arrived(readBoardArrival(sent({ title: "Mum's 60th", about: "Brainstorm · 3 cards", groups, ...h }), NOW)), layout = new Layout(new Map() as Doc);
    let n = 0;
    const r = arrivalOps(a, { doc: layout.doc, tree: layout.tree, beside: null, anchor: { x: 0, y: 0 }, nextId: () => `t:${++n}` as ShapeId, source: "From Creative" });
    return { a, r, doc: new Map(r.ops.flatMap((o) => (o.op === "create" ? [[o.id, o.shape as Shape] as const] : []))) };
  };
  it("are a frame for the title and one for each card, in order, each with its words inside it", () => {
    const { a, r, doc } = put({ slides: true });
    expect(r.frames).toBe(4);
    expect(r.ops).toHaveLength(arrivalSize(a));
    const deck = slideOrder(doc, buildTree(doc)).map((id) => doc.get(id)?.text);
    expect(deck.map((t) => t?.slice(0, 12))).toEqual(["Mum's 60th", "Boat trip if", "Photo book", "Garden, 2 pm"]);
    for (const s of doc.values()) {
      const frame = s.parent.id === "root" ? null : doc.get(s.parent.id as ShapeId);
      if (frame) { expect(s.y).toBeGreaterThanOrEqual(0); expect(s.y + s.h).toBeLessThanOrEqual(frame.h); expect(s.x + s.w).toBeLessThanOrEqual(frame.w); }
    }
    // A vote count is no part of what is presented.
    expect([...doc.values()].some((s) => /votes/.test(s.text ?? ""))).toBe(false);
    expect(arrivalSentence(r.frames, r.notes, r.parts, a.slides)).toBe("4 slides are on the board, ready to present.");
  });
  it("are notes as before without the mark, from another app, or with nothing to show", () => {
    expect(put({}).r).toMatchObject({ frames: 2, notes: 3 });
    expect(arrived(readBoardArrival(sent({ from: "builder", slides: true }), NOW)).slides).toBeUndefined();
    expect(arrived(readBoardArrival(sent({ slides: "yes" }), NOW)).slides).toBeUndefined();
    expect(arrived(readBoardArrival(sent({ slides: true, groups: [{ title: "Ideas", items: [] }] }), NOW)).slides).toBeUndefined();
  });
});
