// @vitest-environment happy-dom
// A sketch of the screen (Trail, Labs): with Trail on in Builder and Canvas, a Builder app put on a board arrives as one frame,
// "Screen", that looks like the app (headings as text, buttons as accent boxes, fields as outlined boxes, in page order) in
// place of the Headings / Buttons / Fields frames of stickies. Lab off, or from another app: the stickies as before. Builder's
// Update keeps the sketch in step (new parts at their place, gone parts dimmed, never deleted), comments on its parts come home
// with the part's words, and Ask the board still pins to the heading. The plan is pure; the app runs on a faked host.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";
import type { WorkOutline, WorkScreen } from "@mini/sdk";

const mocks = vi.hoisted(() => ({
  collab: undefined as unknown, kv: undefined as unknown, params: {} as unknown,
  listeners: new Map<string, Set<(data: unknown) => void>>(), settings: {} as Record<string, unknown>, link: undefined as unknown,
}));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    get collab() { return mocks.collab; }, get kv() { return mocks.kv; }, get messages() { return undefined; }, get context() { return { workspace: "local:ws_1" }; },
    get seam() { return undefined; }, get view() { return { params: mocks.params }; }, get settings() { return mocks.settings; }, get link() { return mocks.link; },
    on: (event: string, cb: (data: unknown) => void) => {
      const set = mocks.listeners.get(event) ?? new Set();
      set.add(cb); mocks.listeners.set(event, set);
      return () => { set.delete(cb); };
    },
    handle: () => () => {},
    request: async () => [{ id: "dev.mini.builder", enabled: true }],
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
    activeInterval: () => () => {},
  },
}));
import { createCollabRoom, type CollabHost, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import { askAnchor } from "../src/askLink";
import { arrivalRecord, INSTEP_KEY, inStepPlan, readInStep, type InStepRecord } from "../src/boardInStep";
import { FEEDBACK_ROOM, newThread, validNote, type Note } from "../src/feedback";
import { boardFeedback } from "../src/feedbackLink";
import { arrivalOps, arrivalSentence, arrivalSize, readBoardArrival, type BoardArrival } from "../src/handoff";
import { buildTree, isBox, transact, validShape, type BoxShape, type Doc, type DocOp, type Shape, type ShapeId } from "../src/model";
import { quoteStickyHeight } from "../src/seams";
import { partBox, screenSketch, SKETCH, SKETCH_NAME, sketchInStepPlan } from "../src/screenSketch";
import { LINE, TEXT_SIZE, wrapLines } from "../src/textLayout";
import { TRAIL_BOOK_KEY } from "../src/trail";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}
const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? (s: string) => ({ width: s.length * 7 }) : () => {}) })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const SCREEN: WorkScreen = [
  { k: "heading", t: "Launches" }, { k: "field", t: "Launch name" }, { k: "button", t: "Sign up" }, { k: "button", t: "Log in" },
];
const ARRIVAL: BoardArrival = {
  id: "bld12345abc", from: "builder", title: "Launch tracker", about: "Track our launches",
  groups: [{ title: "Headings", items: ["Launches"] }, { title: "Buttons", items: ["Sign up", "Log in"] }, { title: "Fields", items: ["Launch name"] }],
  screen: SCREEN, back: { app: "builder", params: { project: "p1" } },
};
const NOW_SCREEN: WorkScreen = [
  { k: "heading", t: "Launches" }, { k: "field", t: "Launch name" }, { k: "field", t: "Date" }, { k: "button", t: "Sign up" }, { k: "button", t: "Export" },
];
const NOW: WorkOutline = { title: "Launch tracker", groups: [{ title: "Headings", items: ["Launches"] }, { title: "Buttons", items: ["Sign up", "Export"] }, { title: "Fields", items: ["Launch name", "Date"] }] };
const sent = (h: Record<string, unknown> = {}) => ({
  handoff: { v: 1, id: "bld12345abc", at: 1000, from: "builder", title: "Launch tracker", groups: ARRIVAL.groups, screen: SCREEN, back: { project: "p1" }, ...h },
});

/** A board with one sketch from Builder put down the way Canvas puts it down, and what this device kept of it. */
function arrived(a: BoardArrival = ARRIVAL) {
  let n = 0;
  const nextId = () => `t:${++n}` as ShapeId;
  const empty: Doc = new Map();
  const placed = arrivalOps(a, { doc: empty, tree: buildTree(empty), beside: null, anchor: { x: 0, y: 0 }, nextId, source: "From Builder · 17 December 2026" });
  const doc = transact(empty, placed.ops).doc;
  const record = arrivalRecord("b|#bld12345abc", placed.ops, a.title);
  const byText = (d: Doc, text: string) => must([...d].find(([, s]) => (s as BoxShape).text === text)?.[0], text);
  return { doc, record, placed, ids: placed.top as string[], nextId, byText };
}
const input = (doc: Doc, o: { ids: string[]; record: InStepRecord | null; nextId: () => ShapeId }, outline: WorkOutline = NOW) => ({
  doc, tree: buildTree(doc), bounds: (id: ShapeId) => { const s = doc.get(id) as BoxShape | undefined; return s && s.parent.id === "root" ? { x: s.x, y: s.y, w: s.w, h: s.h } : undefined; },
  ids: o.ids, key: "b|#bld12345abc", record: o.record, outline, nextId: o.nextId, now: 500,
});
const kidsOf = (doc: Doc, frame: string) => [...doc].filter(([, s]) => (s as BoxShape).parent.id === frame).map(([id, s]) => ({ id, s: s as BoxShape })).sort((a, b) => a.s.y - b.s.y);

describe("Put on a board with a sketch of the screen, as Canvas reads it", () => {
  it("reads the screen only with the lab on and only from Builder; a bad one is no screen, never a refusal", () => {
    const on = readBoardArrival(sent(), 1000, { screen: true });
    expect(on?.ok && on.value.screen).toEqual(SCREEN);
    const off = readBoardArrival(sent(), 1000);
    expect(off?.ok && "screen" in off.value).toBe(false);
    // From Creative: never a screen.
    const creative = readBoardArrival(sent({ from: "creative", back: undefined }), 1000, { screen: true });
    expect(creative?.ok && "screen" in creative.value).toBe(false);
    // Unknown kinds and bad parts are left out, words cut; nothing left is no screen.
    const mixed = readBoardArrival(sent({ screen: [{ k: "image", t: "Logo" }, { k: "button", t: "Go", secret: 1 }, { k: "field", t: `  ${"x".repeat(90)} ` }] }), 1000, { screen: true });
    expect(mixed?.ok && mixed.value.screen).toEqual([{ k: "field", t: `${"x".repeat(59)}…` }]);
    for (const bad of [[], "x", [{ k: "image", t: "x" }], null]) {
      const r = readBoardArrival(sent({ screen: bad }), 1000, { screen: true });
      expect(r?.ok).toBe(true);
      expect(r?.ok && "screen" in r.value).toBe(false);
    }
  });

  it("draws one frame named Screen in place of the frames per kind, with the parts in page order and even gaps", () => {
    const a = arrived();
    const frames = [...a.doc.values()].filter((s) => (s as BoxShape).kind === "frame") as BoxShape[];
    expect(frames.map((f) => f.text)).toEqual([SKETCH_NAME]);
    expect([...a.doc.values()].some((s) => (s as BoxShape).kind === "sticky")).toBe(false);
    const frame = must(frames[0]);
    expect(frame.w).toBe(SKETCH.w);
    const frameId = must([...a.doc].find(([, s]) => s === frame)?.[0]);
    const kids = kidsOf(a.doc, frameId);
    expect(kids.map((k) => k.s.text)).toEqual(SCREEN.map((p) => p.t));
    expect(kids.map((k) => [k.s.kind, k.s.fill, k.s.stroke])).toEqual([["text", "none", "none"], ["rect", "none", "neutral"], ["rect", "accent", "accent"], ["rect", "accent", "accent"]]);
    // Stacked top to bottom with even gaps and comfortable padding, all inside the frame.
    const gaps = kids.slice(1).map((k, i) => k.s.y - (must(kids[i]).s.y + must(kids[i]).s.h));
    expect(new Set(gaps)).toEqual(new Set([SKETCH.gap]));
    expect(must(kids[0]).s.y).toBe(SKETCH.top);
    for (const k of kids) {
      expect(k.s.x).toBe(SKETCH.padX);
      expect(k.s.x + k.s.w).toBeLessThanOrEqual(frame.w - SKETCH.padX);
      expect(k.s.y + k.s.h).toBeLessThanOrEqual(frame.h - SKETCH.bottom);
    }
    // A field takes the whole width; a button is as wide as its label needs.
    const inner = SKETCH.w - 2 * SKETCH.padX;
    expect(must(kids[1]).s.w).toBe(inner);
    expect(must(kids[2]).s.w).toBeLessThan(inner);
    // The title and the "From Builder" line stay above it, as before.
    const texts = [...a.doc.values()].filter((s) => (s as BoxShape).parent.id === "root" && (s as BoxShape).kind === "text") as BoxShape[];
    expect(texts.map((t) => t.text)).toEqual(["Launch tracker", "From Builder · 17 December 2026\nTrack our launches"]);
    expect(Math.max(...texts.map((t) => t.y + t.h))).toBeLessThan(frame.y);
    // One list of ops, the frame and the heading at the top, as the board's limit counts them.
    expect(a.placed.ops).toHaveLength(arrivalSize(ARRIVAL));
    expect(a.placed.frames).toBe(1);
    expect(a.placed.parts).toBe(4);
    expect(a.placed.top).toHaveLength(3);
  });

  it("sizes every box to its words, so no label overflows, even long ones", () => {
    const long = "Send me the weekly summary of every launch that is coming up soon";
    const sk = screenSketch([{ k: "heading", t: long }, { k: "button", t: long.slice(0, 60) }, { k: "field", t: long.slice(0, 60) }, { k: "button", t: "OK" }]);
    for (const p of sk.parts) {
      if (p.kind === "text") {
        const rows = wrapLines(p.text, p.w, (s) => s.length * TEXT_SIZE * 0.55).length;
        expect(p.h).toBeGreaterThanOrEqual(rows * TEXT_SIZE * LINE);
      } else {
        expect(p.h).toBeGreaterThanOrEqual(quoteStickyHeight(p.text, p.w, SKETCH.boxMinH, TEXT_SIZE));
        expect(p.h).toBeGreaterThanOrEqual(SKETCH.boxMinH);
      }
      expect(p.w).toBeLessThanOrEqual(SKETCH.w - 2 * SKETCH.padX);
    }
    expect(must(sk.parts[0]).h).toBeGreaterThan(TEXT_SIZE * LINE + 8);
    expect(must(sk.parts[3]).w).toBe(SKETCH.buttonMinW);
    expect(partBox("button", "x".repeat(60), 312).w).toBe(312);
    // A short sketch still reads as a screen.
    expect(screenSketch([{ k: "button", t: "Go" }]).h).toBe(SKETCH.minH);
  });

  it("says what landed in plain words", () => {
    expect(arrivalSentence(1, 0, 7)).toBe("1 frame with 7 parts is on the board.");
    expect(arrivalSentence(1, 0, 1)).toBe("1 frame with 1 part is on the board.");
    expect(arrivalSentence(2, 3)).toBe("2 frames and 3 sticky notes are on the board.");
  });

  it("keeps on this device what the sketch holds; older records, with no sketch, still read", () => {
    const a = arrived();
    const sketch = must(a.record.sketch, "sketch");
    expect(sketch.parts.map(([, k, w]) => [k, w])).toEqual(SCREEN.map((p) => [p.k, p.t]));
    expect(a.record.frames.map(([, g]) => g)).toEqual([SKETCH_NAME]);
    expect(a.record.notes).toEqual([]);
    expect(a.record.head?.words).toEqual(["Launch tracker"]);
    expect(readInStep(copy({ v: 1, arrivals: [a.record] }))[0]).toEqual(a.record);
    // A record from before (no sketch) reads exactly as it did; a malformed sketch is left out, never the record.
    const old = { key: "x", frames: [["f:1", "Buttons"]], notes: [["s:1", "Sign up"]] };
    expect(readInStep({ v: 1, arrivals: [old] })).toEqual([old]);
    expect(readInStep({ v: 1, arrivals: [{ ...old, sketch: { frame: "bad id", parts: [] } }] })).toEqual([old]);
    expect(readInStep({ v: 1, arrivals: [{ ...old, sketch: { frame: "f:1", parts: [["s:2", "image", "x"], ["s:3", "button", "Go", "Asha"]] } }] })).toEqual([old]);
    expect(readInStep({ v: 1, arrivals: [{ ...old, sketch: { frame: "f:1", parts: [["s:2", "button", "Go"]], by: "Asha" } }] })[0]?.sketch).toEqual({ frame: "f:1", parts: [["s:2", "button", "Go"]] });
  });
});

describe("keeping the sketch in step", () => {
  it("adds new parts at their place in page order, keeps what is still in the app, dims what is gone, and the frame grows", () => {
    const a = arrived();
    const p = must(sketchInStepPlan({ ...input(a.doc, a), screen: NOW_SCREEN }));
    const logIn = a.byText(a.doc, "Log in");
    expect(p.gone).toEqual([logIn]);
    expect(p.ops).toContainEqual({ op: "update", id: logIn, patch: { notInApp: { at: 500 } } });
    expect(p.ops.some((op) => op.op === "delete")).toBe(false);
    expect(p.added).toHaveLength(2);
    const after = transact(a.doc, p.ops).doc;
    const frameId = must(a.record.sketch).frame;
    const kids = kidsOf(after, frameId);
    // Page order for what is in the app; a new part goes right after the one before it, the dimmed part just below.
    expect(kids.map((k) => k.s.text)).toEqual(["Launches", "Launch name", "Date", "Sign up", "Export", "Log in"]);
    expect(kids.map((k) => k.s.kind)).toEqual(["text", "rect", "rect", "rect", "rect", "rect"]);
    expect(after.get(a.byText(after, "Date"))).toMatchObject({ fill: "none", stroke: "neutral" });
    expect(after.get(a.byText(after, "Export"))).toMatchObject({ fill: "accent", stroke: "accent" });
    const gaps = kids.slice(1).map((k, i) => k.s.y - (must(kids[i]).s.y + must(kids[i]).s.h));
    expect(new Set(gaps)).toEqual(new Set([SKETCH.gap]));
    const frame = after.get(frameId as ShapeId) as BoxShape;
    expect(Math.max(...kids.map((k) => k.s.y + k.s.h))).toBeLessThanOrEqual(frame.h);
    // The parts still in the app keep their words, colour and size; only where they sit in the column may move.
    for (const t of ["Launches", "Launch name", "Sign up"]) {
      const id = a.byText(a.doc, t);
      const { y: _b, ...was } = a.doc.get(id) as BoxShape;
      const { y: _a, ...now } = after.get(id) as BoxShape;
      expect(now).toEqual(was);
    }
    // The new baseline is the app's page order, then the part dimmed as not in the app now.
    expect(p.record.sketch?.parts.map(([, , w]) => w)).toEqual(["Launches", "Launch name", "Date", "Sign up", "Export", "Log in"]);
    expect(p.record.sketch?.gone).toEqual([logIn]);
    // One change: its inverse puts the board back exactly.
    const t = transact(a.doc, p.ops);
    expect(transact(t.doc, t.inverse).doc).toEqual(a.doc);
  });

  it("clears the mark when the part comes back, and asks nothing more of a sketch already in step", () => {
    const a = arrived();
    const first = must(sketchInStepPlan({ ...input(a.doc, a), screen: NOW_SCREEN }));
    const doc = transact(a.doc, first.ops).doc;
    const logIn = a.byText(doc, "Log in");
    const again = must(sketchInStepPlan({ ...input(doc, { ...a, record: first.record }), screen: [...NOW_SCREEN, { k: "button", t: "Log in" }] }));
    expect(again.back).toEqual([logIn]);
    expect(again.added).toEqual([]);
    expect(again.ops).toEqual([{ op: "update", id: logIn, patch: { notInApp: undefined } }]);
    expect(must(sketchInStepPlan({ ...input(doc, { ...a, record: first.record }), screen: NOW_SCREEN })).ops).toEqual([]);
  });

  it("with people's own shapes in the frame, leaves them alone and adds new parts at the bottom", () => {
    const a = arrived();
    const frameId = must(a.record.sketch).frame as ShapeId;
    const theirs: BoxShape = { kind: "sticky", parent: { id: frameId, pos: "z" }, x: 200, y: 600, w: 100, h: 100, rot: 0, fill: "ok", stroke: "none", text: "Needs a cancel button" };
    const doc = transact(a.doc, [{ op: "create", id: "u:1" as ShapeId, shape: theirs }]).doc;
    const p = must(sketchInStepPlan({ ...input(doc, a), screen: NOW_SCREEN }));
    expect(p.ops.some((op) => op.id === "u:1")).toBe(false);
    // Nothing of the sketch moves.
    expect(p.ops.filter((op): op is Extract<DocOp, { op: "update" }> => op.op === "update" && "y" in op.patch)).toEqual([]);
    const after = transact(doc, p.ops).doc;
    const date = after.get(a.byText(after, "Date")) as BoxShape, exp = after.get(a.byText(after, "Export")) as BoxShape;
    expect(date.y).toBeGreaterThanOrEqual(theirs.y + theirs.h);
    expect(exp.y).toBeGreaterThan(date.y);
    expect(exp.y + exp.h).toBeLessThanOrEqual((after.get(frameId) as BoxShape).h);
  });

  it("uses exact recorded roles for same-label parts and never adopts the editor's similar box", () => {
    const screen: WorkScreen = [{ k: "heading", t: "Launches" }, { k: "button", t: "Same label" }, { k: "field", t: "Same label" }];
    const a = arrived({ ...ARRIVAL, screen });
    const sketch = must(a.record.sketch);
    const button = must(sketch.parts.find(([, k]) => k === "button")?.[0]) as ShapeId;
    const field = must(sketch.parts.find(([, k]) => k === "field")?.[0]) as ShapeId;
    const own = "u:1" as ShapeId;
    const doc = transact(a.doc, [
      { op: "update", id: button, patch: { fill: "ok" } },
      { op: "update", id: field, patch: { fill: "accent" } },
      { op: "create", id: own, shape: { ...must(a.doc.get(field)), fill: "accent", x: 40, y: 640, parent: { id: sketch.frame, pos: "z" } } as BoxShape },
    ]).doc;
    const p = must(sketchInStepPlan({ ...input(doc, a), screen }));
    expect(p.ops).toEqual([]);
    expect(p.record.sketch?.parts).toEqual(sketch.parts);
    expect(p.record.sketch?.parts.some(([id]) => id === own)).toBe(false);
  });

  it("marks and restores the same recolored part when Builder removes it and later brings it back", () => {
    const a = arrived();
    const id = a.byText(a.doc, "Sign up");
    const doc = transact(a.doc, [{ op: "update", id, patch: { fill: "ok" } }]).doc;
    const removed = must(sketchInStepPlan({ ...input(doc, a), screen: SCREEN.filter(part => part.t !== "Sign up") }));
    expect(removed.gone).toEqual([id]);
    expect(removed.added).toEqual([]);
    const marked = transact(doc, removed.ops).doc;
    expect(marked.get(id)).toMatchObject({ fill: "ok", notInApp: { at: 500 } });
    const restored = must(sketchInStepPlan({ ...input(marked, { ...a, record: removed.record }), screen: SCREEN }));
    expect(restored.back).toEqual([id]);
    expect(restored.added).toEqual([]);
    expect(transact(marked, restored.ops).doc).toEqual(doc);
  });

  it.each(["removed", "incompatible"] as const)("does not adopt an imported part that was %s in Canvas", mode => {
    const a = arrived();
    const id = a.byText(a.doc, "Sign up");
    const doc = new Map(a.doc);
    if (mode === "removed") doc.delete(id);
    else doc.set(id, { ...must(doc.get(id)) as BoxShape, kind: "text", fill: "none", stroke: "none" });
    const p = must(sketchInStepPlan({ ...input(doc, a), screen: SCREEN }));
    expect(p.added).toHaveLength(1);
    expect(p.added).not.toContain(id);
    expect(p.ops.some(op => op.id === id)).toBe(false);
    expect(p.ops).toContainEqual({ op: "create", id: p.added[0], shape: expect.objectContaining({ kind: "rect", fill: "accent", text: "Sign up" }) });
    expect(transact(doc, p.ops).doc.get(id)).toEqual(doc.get(id));
  });

  it("an update without a screen matches the outline's words whatever their kind, and adds new ones at the bottom", () => {
    const a = arrived();
    const p = must(sketchInStepPlan(input(a.doc, a)));
    expect(p.gone).toEqual([a.byText(a.doc, "Log in")]);
    expect(p.ops.filter((op) => op.op === "update" && "y" in op.patch)).toEqual([]);
    const after = transact(a.doc, p.ops).doc;
    const kids = kidsOf(after, must(a.record.sketch).frame);
    expect(kids.map((k) => k.s.text)).toEqual(["Launches", "Launch name", "Sign up", "Log in", "Export", "Date"]);
    // The group says what each new part is.
    expect(after.get(a.byText(after, "Export"))).toMatchObject({ fill: "accent" });
    expect(after.get(a.byText(after, "Date"))).toMatchObject({ fill: "none", stroke: "neutral" });
  });

  it("changes the name at the top as the sticky arrival does, and works from the frame alone without a record", () => {
    const a = arrived();
    const head = a.byText(a.doc, "Launch tracker");
    const p = must(sketchInStepPlan({ ...input(a.doc, a, { ...NOW, title: "Launch board" }), screen: NOW_SCREEN }));
    expect(p.titled).toBe(true);
    expect(p.ops).toContainEqual({ op: "update", id: head, patch: { text: "Launch board" } });
    const bare = must(sketchInStepPlan({ ...input(a.doc, { ...a, record: null }), screen: NOW_SCREEN }));
    expect(bare.gone).toEqual([a.byText(a.doc, "Log in")]);
    expect(bare.added).toHaveLength(2);
  });

  it("is not the sketch's to plan for an arrival of stickies, which the sticky plan keeps as before", () => {
    const { screen: _s, ...plain } = ARRIVAL;
    const a = arrived(plain);
    expect(a.record.sketch).toBeUndefined();
    expect(sketchInStepPlan({ ...input(a.doc, a), screen: NOW_SCREEN })).toBeNull();
    expect(must(inStepPlan(input(a.doc, a))).gone).toEqual([a.byText(a.doc, "Log in")]);
    // And nothing when the sketch is gone from the board.
    const s = arrived();
    const gone = transact(s.doc, [...s.doc.keys()].map((id) => ({ op: "delete" as const, id }))).doc;
    expect(sketchInStepPlan({ ...input(gone, s), screen: NOW_SCREEN })).toBeNull();
  });
});

describe("comments and questions on the sketch", () => {
  const ASHA = { id: "u_asha", name: "Asha Rao" };
  it("a comment on a part comes home with the part's words; one on the frame with the frame's", () => {
    const a = arrived();
    const BOARD = "b|";
    const frameId = must(a.record.sketch).frame as ShapeId;
    const signUp = a.byText(a.doc, "Sign up"), field = a.byText(a.doc, "Launch name");
    const entries = [
      { id: "t:aaaaaaaa", value: newThread(frameId, ASHA, "Make it say Join free", 30, signUp) as Note },
      { id: "t:bbbbbbbb", value: newThread(frameId, ASHA, "What goes here?", 20, field) as Note },
      { id: "t:cccccccc", value: newThread(frameId, ASHA, "Feels long", 10) as Note },
    ];
    const book = [{ key: `${BOARD}#bld12345abc`, ids: a.ids, trail: [{ from: "builder" as const, title: "Launch tracker", at: 1, back: { project: "p1" } }] }];
    const out = must(boardFeedback("p1", { book, board: BOARD, entries, doc: a.doc }));
    expect(out.notes.map((n) => [n.text, n.part])).toEqual([["Make it say Join free", "Sign up"], ["What goes here?", "Launch name"], ["Feels long", SKETCH_NAME]]);
    expect(JSON.stringify(out)).not.toMatch(/Asha|u_asha/);
  });

  it("Ask the board pins a question to the app's name above the sketch, else the sketch's frame", () => {
    const a = arrived();
    const frameId = must(a.record.sketch).frame;
    expect(askAnchor(a.doc, a.ids, "Launch tracker")).toEqual({ frame: frameId, shape: a.byText(a.doc, "Launch tracker") });
    expect(askAnchor(a.doc, a.ids.filter((id) => (a.doc.get(id as ShapeId) as BoxShape).kind === "frame"), "Launch tracker")).toEqual({ frame: frameId });
  });
});

// ------------------------------------------------------------------ in the app, over the link

function fakeKv() {
  const store = new Map<string, unknown>();
  return {
    store,
    async get(key: string) { const v = store.get(key); return v === undefined ? undefined : copy(v); },
    async set(key: string, value: unknown) { store.set(key, copy(value)); },
    async delete(key: string) { store.delete(key); },
    async list(prefix = "") { return [...store.keys()].filter((k) => k.startsWith(prefix)); },
  };
}
function fakeCollab() {
  const kv = fakeKv();
  const scope: CollabScope = personalCollabScope("local:ws_1", { workspace: "My space" });
  const host: CollabHost = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = { scope: () => host.scope(), onScope: host.onScope, setMode: vi.fn(), room: ((name: string, opts = {}) => createCollabRoom(host, name, opts)) as MiniCollab["room"] };
  return { collab, kv };
}
type OnCall = (name: string, args: unknown, from: { appId: string }) => unknown;
function fakeLink() {
  const served = new Map<string, { onCall?: OnCall; features?: string[] }>();
  return {
    served,
    link: {
      provide: (id: string, opts: { onCall?: OnCall; features?: string[] }) => { served.set(id, opts); return { publish() {}, signal() {}, close: () => { served.delete(id); } }; },
      consume: (id: string) => ({ status: { link: id, state: "down", reason: "no_provider" }, on: () => () => {}, call: async () => null, close: () => {} }),
    },
  };
}

describe("A sketch of the screen, in Canvas (Labs, Trail)", () => {
  const root = document.createElement("div");
  document.body.append(root);
  const tick = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  let f: ReturnType<typeof fakeCollab>;
  let appKv: ReturnType<typeof fakeKv>;
  let l: ReturnType<typeof fakeLink>;
  const mount = async () => { await act(async () => { render(<App />, root); }); await tick(60); };
  const board = async () => {
    const c = await f.collab.room<Shape, never>("canvas", { validate: validShape });
    try { return new Map(c.entries().map((e) => [e.id as ShapeId, e.value as BoxShape])); } finally { c.close(); }
  };
  const putOnBoard = async () => {
    await mount();
    await act(async () => { for (const cb of mocks.listeners.get("command") ?? []) cb({ name: "view.params", args: sent({ at: Date.now() }) }); });
    await tick(80);
  };
  const update = async (args: Record<string, unknown>) => {
    const served = must(l.served.get("work.feedback.canvas"), "provider");
    let out: unknown;
    await act(async () => { out = await served.onCall?.("update", { project: "p1", outline: NOW, ...args }, { appId: "dev.mini.builder" }); });
    await tick(60);
    return out;
  };
  const notice = () => root.querySelector(".toast-wrap:not([data-leaving]) .handoff-notice");

  beforeEach(() => {
    mocks.listeners.clear(); mocks.params = {}; mocks.settings = { labsTrail: true };
    f = fakeCollab();
    mocks.collab = f.collab; appKv = fakeKv(); mocks.kv = appKv;
    l = fakeLink(); mocks.link = l.link;
  });
  afterEach(() => { render(null, root); });

  it("lands as one Screen frame, says so, and Builder's update keeps it in step as one Undo step", async () => {
    await putOnBoard();
    expect(l.served.get("work.feedback.canvas")?.features).toContain("screen");
    const before = await board();
    const frames = [...before.values()].filter((s) => s.kind === "frame");
    expect(frames.map((s) => s.text)).toEqual([SKETCH_NAME]);
    expect([...before.values()].some((s) => s.kind === "sticky")).toBe(false);
    expect(must(notice(), "notice").textContent).toContain("1 frame with 4 parts is on the board.");
    const kept = must((appKv.store.get(INSTEP_KEY) as { arrivals: InStepRecord[] } | undefined)?.arrivals[0], "record");
    expect(kept.sketch?.parts.map(([, k, w]) => `${k} ${w}`)).toEqual(SCREEN.map((p) => `${p.k} ${p.t}`));
    expect(must(appKv.store.get(TRAIL_BOOK_KEY) as unknown[] | undefined, "book")).toHaveLength(1);

    expect(await update({ screen: NOW_SCREEN })).toEqual({ ok: true, added: 2, gone: 1 });
    const after = await board();
    const byText = (m: Map<ShapeId, BoxShape>, t: string) => must([...m].find(([, s]) => s.text === t)?.[0], t);
    expect(after.get(byText(after, "Log in"))?.notInApp).toEqual({ at: expect.any(Number) });
    expect(after.get(byText(after, "Date"))?.parent.id).toBe(after.get(byText(after, "Launch name"))?.parent.id);
    expect(after.size).toBe(before.size + 2);
    expect(must(notice(), "notice").textContent).toContain("Updated from Builder: 2 new, 1 not in the app now");
    const undo = must([...must(notice()).querySelectorAll("button")].find((b) => b.textContent?.trim() === "Undo"), "Undo");
    await act(async () => { undo.click(); });
    await tick(80);
    expect(await board()).toEqual(before);
    // An update that carries something besides the app's words is refused, and changes nothing.
    expect(await update({ screen: [{ k: "button", t: "Go", by: "Asha" }] })).toEqual({ ok: false, added: 0, gone: 0 });
    expect(await board()).toEqual(before);
  });

  it("keeps the exact button and field when a Canvas editor recolors them before an unchanged Builder update", async () => {
    await putOnBoard();
    const first = await board();
    const signUp = must([...first].find(([, shape]) => shape.text === "Sign up")?.[0]);
    const name = must([...first].find(([, shape]) => shape.text === "Launch name")?.[0]);
    const sameRoom = await f.collab.room<Shape, never>("canvas", { validate: validShape });
    try {
      const originalButton = must(sameRoom.get(signUp), "recorded button");
      const originalField = must(sameRoom.get(name), "recorded field");
      const button = originalButton.value, field = originalField.value;
      if (!isBox(button) || !isBox(field) || button.kind !== "rect" || field.kind !== "rect") throw new Error("expected the imported button and field rectangles");
      await sameRoom.batch([
        { op: "set", id: signUp, value: { ...button, fill: "ok" }, ifSeq: originalButton.seq },
        { op: "set", id: name, value: { ...field, fill: "accent" }, ifSeq: originalField.seq },
      ]);
    } finally { sameRoom.close(); }
    const preUpdate = await board();
    expect(preUpdate.size).toBe(first.size);
    expect(preUpdate.get(signUp)).toMatchObject({ kind: "rect", fill: "ok", text: "Sign up" });
    expect(preUpdate.get(name)).toMatchObject({ kind: "rect", fill: "accent", text: "Launch name" });
    // Reopen the view so its personal room reads the two ordinary recolors.
    await act(() => { render(null, root); });
    await mount();
    const result = await update({ outline: { title: ARRIVAL.title, groups: ARRIVAL.groups }, screen: SCREEN });
    const after = await board();
    expect(after.get(signUp)).toMatchObject({ kind: "rect", fill: "ok", text: "Sign up" });
    expect(after.get(name)).toMatchObject({ kind: "rect", fill: "accent", text: "Launch name" });
    expect({
      receipt: result,
      buttons: [...after.values()].filter(shape => shape.text === "Sign up").length,
      fields: [...after.values()].filter(shape => shape.text === "Launch name").length,
      count: after.size,
    }).toEqual({ receipt: { ok: true, added: 0, gone: 0 }, buttons: 1, fields: 1, count: preUpdate.size });
    expect(after).toEqual(preUpdate);
    expect(notice()).toBeNull();

    expect(await update({ screen: NOW_SCREEN })).toEqual({ ok: true, added: 2, gone: 1 });
    const changed = await board();
    expect(changed.get(signUp)).toMatchObject({ fill: "ok", text: "Sign up" });
    expect(changed.get(name)).toMatchObject({ fill: "accent", text: "Launch name" });
    const undo = must([...must(notice(), "notice after real Builder changes").querySelectorAll("button")].find(b => b.textContent?.trim() === "Undo"), "Undo");
    await act(async () => { undo.click(); });
    await tick(80);
    expect(await board()).toEqual(preUpdate);
  });

  it("with the lab off, a screen is not read: the stickies land as before", async () => {
    mocks.settings = {};
    await putOnBoard();
    const shapes = [...(await board()).values()];
    expect(shapes.filter((s) => s.kind === "frame").map((s) => s.text)).toEqual(["Headings", "Buttons", "Fields"]);
    expect(shapes.filter((s) => s.kind === "sticky")).toHaveLength(4);
    expect(shapes.some((s) => s.kind === "rect")).toBe(false);
  });

  it("comments on a part of the sketch come home to Builder with the part's words", async () => {
    await putOnBoard();
    const shapes = await board();
    const signUp = must([...shapes].find(([, s]) => s.text === "Sign up")?.[0]);
    const frame = must(shapes.get(signUp)).parent.id as ShapeId;
    const comments = await f.collab.room<Note, never>(FEEDBACK_ROOM, { validate: validNote, presenceMs: 0 });
    await comments.batch([{ op: "set", id: "t:aaaaaaaa", value: newThread(frame, { id: "u_asha", name: "Asha Rao" }, "Make it say Join free", 5, signUp), ifSeq: 0 }]);
    comments.close();
    // Open Canvas again, so its own comments room holds what was written.
    render(null, root);
    await mount();
    let out: { notes: { text: string; part?: string }[] } | undefined;
    await act(async () => { out = (await l.served.get("work.feedback.canvas")?.onCall?.("notes", { project: "p1" }, { appId: "dev.mini.builder" })) as typeof out; });
    expect(out?.notes.map((n) => [n.text, n.part])).toEqual([["Make it say Join free", "Sign up"]]);
    expect(JSON.stringify(out)).not.toMatch(/Asha|u_asha/);
  });
});

