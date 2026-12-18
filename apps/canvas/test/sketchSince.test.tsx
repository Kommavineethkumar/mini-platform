// @vitest-environment happy-dom
// The board's sketch since you looked (Trail, Labs): a board keeps, on this device, the parts of each sketch frame this person last
// saw, and on their return says what Builder's updates changed since ("Builder changed 3 parts of “Screen” since you looked"),
// with Show me, which brings the frame into view and haloes the changed parts on the board's picture (never in the board). Only
// Builder's changes count, never the person's own edits; the first look marks nothing; the kept record is read strictly. The rule
// is pure, the hook runs with fake timers, and the app runs on a faked host with real rooms.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";
import type { WorkOutline, WorkScreen } from "@mini/sdk";

const mocks = vi.hoisted(() => ({
  collab: undefined as unknown, kv: undefined as unknown, params: {} as unknown,
  listeners: new Map<string, Set<(data: unknown) => void>>(), settings: {} as Record<string, unknown>, link: undefined as unknown,
}));
/** What the board's picture was last drawn with: the shapes outlined in the accent, and the view. */
const drawn = vi.hoisted(() => ({ lit: null as ReadonlyMap<string, number> | null, view: null as { x: number; y: number; zoom: number } | null }));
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
vi.mock("../src/render", async (actual) => {
  const real = await actual<typeof import("../src/render")>();
  return {
    ...real,
    draw: (...args: Parameters<typeof real.draw>) => {
      drawn.lit = args[1].lit ?? null;
      drawn.view = { x: args[2].x, y: args[2].y, zoom: args[2].zoom };
      return real.draw(...args);
    },
  };
});
import { applyFrameHidden, applyMotion } from "@mini/kit";
import { createCollabRoom, type CollabHost, type Kv, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import { arrivalRecord, INSTEP_KEY, keepInStep, type InStepRecord } from "../src/boardInStep";
import { fitViewport } from "../src/fit";
import { arrivalOps, type BoardArrival } from "../src/handoff";
import { buildTree, transact, validShape, type BoxShape, type Doc, type DocOp, type Shape, type ShapeId } from "../src/model";
import { sketchInStepPlan } from "../src/screenSketch";
import { useSketchSince } from "../src/SketchSinceLine";
import {
  appView, HALO, haloAlpha, heldSketches, keepSeen, readSeen, SEEN_AFTER_MS, SEEN_LIMITS, seenFrom, sinceSeen, sinceSpoken, sinceText, SKETCH_SEEN_KEY,
  sketchName, type SeenSketch,
} from "../src/sketchSince";
import { ZOOM_MIN } from "../src/useViewport";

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
  { k: "heading", t: "Launches" }, { k: "field", t: "Launch name" }, { k: "button", t: "Sign up" }, { k: "button", t: "Log in" }, { k: "button", t: "Delete" },
];
const ARRIVAL: BoardArrival = {
  id: "bld12345abc", from: "builder", title: "Launch tracker", about: "Track our launches",
  groups: [{ title: "Headings", items: ["Launches"] }, { title: "Buttons", items: ["Sign up", "Log in", "Delete"] }, { title: "Fields", items: ["Launch name"] }],
  screen: SCREEN, back: { app: "builder", params: { project: "p1" } },
};
/** Builder later: a field added, "Log in" now "Sign in", "Delete" gone. */
const LATER: WorkScreen = [
  { k: "heading", t: "Launches" }, { k: "field", t: "Launch name" }, { k: "field", t: "Date" }, { k: "button", t: "Sign up" }, { k: "button", t: "Sign in" },
];
const LATER_OUTLINE: WorkOutline = { title: "Launch tracker", groups: [{ title: "Headings", items: ["Launches"] }, { title: "Buttons", items: ["Sign up", "Sign in"] }, { title: "Fields", items: ["Launch name", "Date"] }] };
const BOARD = "b";
const KEY = `${BOARD}#bld12345abc`;

/** A board with one sketch from Builder put down the way Canvas puts it down, and what this device kept of it. */
function arrived() {
  let n = 0;
  const nextId = () => `t:${++n}` as ShapeId;
  const empty: Doc = new Map();
  const placed = arrivalOps(ARRIVAL, { doc: empty, tree: buildTree(empty), beside: null, anchor: { x: 0, y: 0 }, nextId, source: "From Builder · 17 December 2026" });
  const doc = transact(empty, placed.ops).doc;
  const record = arrivalRecord(KEY, placed.ops, ARRIVAL.title);
  return { doc, record, ids: placed.top as string[], nextId };
}
const byText = (d: Doc, text: string) => must([...d].find(([, s]) => (s as BoxShape).text === text && !(s as BoxShape).notInApp)?.[0] ?? [...d].find(([, s]) => (s as BoxShape).text === text)?.[0], text);
/** Builder's Update, as Canvas runs it: the new board and the new record. */
function updated(doc: Doc, a: ReturnType<typeof arrived>, record: InStepRecord, screen: WorkScreen) {
  const plan = must(sketchInStepPlan({
    doc, tree: buildTree(doc), bounds: (id: ShapeId) => { const s = doc.get(id) as BoxShape | undefined; return s && s.parent.id === "root" ? { x: s.x, y: s.y, w: s.w, h: s.h } : undefined; },
    ids: a.ids, key: KEY, record, outline: LATER_OUTLINE, nextId: a.nextId, now: 500, screen,
  }), "plan");
  return { doc: transact(doc, plan.ops).doc, record: plan.record };
}
const edit = (doc: Doc, ops: DocOp[]) => transact(doc, ops).doc;
const since = (seen: SeenSketch | null, doc: Doc, record: InStepRecord) => sinceSeen(seen, appView(must(record.sketch), doc), doc, must(record.sketch));

describe("what Builder changed on a sketch since you looked", () => {
  it("reads added, renamed and taken off parts with the Creative rule, in page order, and haloes each shape involved", () => {
    const a = arrived();
    const sketch = must(a.record.sketch);
    const seen = seenFrom(BOARD, sketch.frame, appView(sketch, a.doc));
    expect(seen.parts.map(([, k, w]) => `${k} ${w}`)).toEqual(SCREEN.map((p) => `${p.k} ${p.t}`));
    expect(since(seen, a.doc, a.record)).toEqual({ changes: [], count: 0, halo: [] });

    const u = updated(a.doc, a, a.record, LATER);
    const s = since(seen, u.doc, u.record);
    const [date, signIn, logIn, del] = ["Date", "Sign in", "Log in", "Delete"].map((t) => byText(u.doc, t));
    expect(s.changes).toEqual([
      { change: "added", id: date, k: "field", t: "Date" },
      { change: "renamed", id: signIn, k: "button", t: "Sign in", was: "Log in", wasId: logIn },
      { change: "gone", id: del, k: "button", t: "Delete" },
    ]);
    expect(s.count).toBe(3);
    expect(s.halo).toEqual([date, signIn, logIn, del]);
    expect(sinceText(s.count, sketchName(u.doc, sketch.frame))).toBe("Builder changed 3 parts of “Screen” since you looked");
    expect(sinceSpoken(s.changes)).toBe("Field “Date”, new. Button “Sign in”, renamed from “Log in”. Button “Delete”, taken off.");
  });

  it("marks nothing on the first look", () => {
    const a = arrived();
    const u = updated(a.doc, a, a.record, LATER);
    expect(since(null, u.doc, u.record)).toEqual({ changes: [], count: 0, halo: [] });
  });

  it("ignores the person's own edits: words written over, shapes drawn in the frame, parts deleted or moved out", () => {
    const a = arrived();
    const sketch = must(a.record.sketch);
    const seen = seenFrom(BOARD, sketch.frame, appView(sketch, a.doc));
    const signUp = byText(a.doc, "Sign up"), del = byText(a.doc, "Delete"), name = byText(a.doc, "Launch name");
    const mine = edit(a.doc, [
      { op: "update", id: signUp, patch: { text: "Join free" } },
      { op: "create", id: "u:1" as ShapeId, shape: { kind: "rect", parent: { id: sketch.frame as ShapeId, pos: "zz" }, x: 24, y: 400, w: 312, h: 44, rot: 0, fill: "none", stroke: "neutral", text: "Search" } },
      { op: "delete", id: del },
      { op: "update", id: name, patch: { parent: { id: "root", pos: "zzz" } } },
    ]);
    expect(since(seen, mine, a.record).count).toBe(0);
    // Builder's update then: only what Builder did is news. "Delete" was deleted by the person, so nothing dims it.
    const kept = edit(mine, [{ op: "update", id: name, patch: { parent: { id: sketch.frame as ShapeId, pos: "a" } } }]);
    const u = updated(kept, a, a.record, LATER);
    const s = since(seen, u.doc, u.record);
    expect(s.changes.map((c) => `${c.change} ${c.t}`)).toEqual(["added Date", "renamed Sign in"]);
    expect(s.changes.map((c) => c.t)).not.toContain("Join free");
  });

  it("a part people had drawn that the app takes up is not news; a part that comes back into the app is", () => {
    const a = arrived();
    const sketch = must(a.record.sketch);
    const drawnBox = edit(a.doc, [{ op: "create", id: "u:1" as ShapeId, shape: { kind: "rect", parent: { id: sketch.frame as ShapeId, pos: "zz" }, x: 24, y: 600, w: 312, h: 44, rot: 0, fill: "none", stroke: "neutral", text: "Search" } }]);
    const seen = seenFrom(BOARD, sketch.frame, appView(sketch, drawnBox));
    expect(seen.here).toEqual(["u:1"]);
    const u = updated(drawnBox, a, a.record, [...SCREEN, { k: "field", t: "Search" }]);
    expect(u.record.sketch?.parts.some(([id]) => id === "u:1")).toBe(true);
    expect(since(seen, u.doc, u.record).count).toBe(0);

    // "Delete" leaves the app while away, and the person looks; then it comes back.
    const off = updated(a.doc, a, a.record, SCREEN.filter((p) => p.t !== "Delete"));
    const seenOff = seenFrom(BOARD, sketch.frame, appView(must(off.record.sketch), off.doc));
    const back = updated(off.doc, a, off.record, SCREEN);
    expect(since(seenOff, back.doc, back.record).changes).toEqual([{ change: "added", id: byText(back.doc, "Delete"), k: "button", t: "Delete" }]);
  });

  it("finds the sketches this device keeps on the board, each frame once and the newest record first", () => {
    const a = arrived();
    const made = { ...a.record, key: `${BOARD}#made.p1` };
    const other = { ...a.record, key: "c#bld12345abc" };
    expect(heldSketches([a.record, made, other], BOARD, a.doc).map((h) => h.key)).toEqual([`${BOARD}#made.p1`]);
    const gone = edit(a.doc, [{ op: "delete", id: must(a.record.sketch).frame as ShapeId }]);
    expect(heldSketches([a.record], BOARD, gone)).toEqual([]);
  });
});

describe("what this device keeps", () => {
  const ok: SeenSketch = { board: "b|", frame: "t:1", parts: [["t:2", "heading", "Launches"], ["t:3", "button", "Go"]], here: ["u:1"] };
  it("reads strictly: version 1, known keys, ids, kinds and words only; a bad entry is dropped whole", () => {
    expect(readSeen(keepSeen([], ok))).toEqual([ok]);
    expect(readSeen(copy(keepSeen([], ok)))).toEqual([ok]);
    for (const bad of [null, "x", [], { v: 2, frames: [ok] }, { frames: [ok] }, { v: 1, frames: "x" }]) expect(readSeen(bad)).toEqual([]);
    for (const entry of [
      { ...ok, by: "Asha" }, { ...ok, frame: "frame one" }, { ...ok, parts: [["t:2", "image", "x"]] }, { ...ok, parts: [["t:2", "heading"]] },
      { ...ok, parts: [["t:2", "heading", "a"], ["t:2", "button", "b"]] }, { ...ok, here: ["not an id"] }, { ...ok, board: "" },
      { ...ok, parts: [["t:2", "heading", "x".repeat(SEEN_LIMITS.words + 1)]] },
    ]) expect(readSeen({ v: 1, frames: [entry, ok] })).toEqual([ok]);
  });

  it("keeps each board and frame once, the newest last, and at most the newest 40 frames", () => {
    let list = readSeen(keepSeen([], ok));
    list = readSeen(keepSeen(list, { ...ok, parts: [["t:2", "heading", "Later"]] }));
    expect(list).toEqual([{ ...ok, parts: [["t:2", "heading", "Later"]] }]);
    for (let i = 0; i < 50; i++) list = readSeen(keepSeen(list, { board: "b|", frame: `t:${100 + i}`, parts: [] }));
    expect(list).toHaveLength(SEEN_LIMITS.frames);
    expect(list.at(-1)?.frame).toBe("t:149");
  });

  it("the halo comes up, holds a few seconds and fades out", () => {
    expect(haloAlpha(-1)).toBe(0);
    expect(haloAlpha(HALO.inMs / 2)).toBeCloseTo(0.5);
    expect(haloAlpha(HALO.inMs + HALO.holdMs)).toBe(1);
    expect(haloAlpha(HALO.inMs + HALO.holdMs + HALO.outMs / 2)).toBeCloseTo(0.75);
    expect(haloAlpha(HALO.inMs + HALO.holdMs + HALO.outMs)).toBe(0);
    expect(sinceText(0, "x")).toBe("");
    expect(sinceText(1, "“Screen”")).toBe("Builder changed 1 part of “Screen” since you looked");
  });
});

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

describe("useSketchSince: when it looks and when the sketch counts as seen", () => {
  const root = document.createElement("div");
  document.body.append(root);
  let kv: ReturnType<typeof fakeKv>;
  let state: { doc: Doc; inView: boolean; watch: number };
  let out: ReturnType<typeof useSketchSince> | null = null;
  function Harness({ on = true, blocked = false }: { on?: boolean; blocked?: boolean }) {
    out = useSketchSince({ on, kv: kv as unknown as Kv, board: BOARD, blocked, doc: () => state.doc, inView: () => state.inView, watch: [state.watch] });
    return null;
  }
  const flush = async () => { await act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); }); };
  const seenNow = () => readSeen(kv.store.get(SKETCH_SEEN_KEY))[0]?.parts.map(([, , w]) => w);

  beforeEach(() => { vi.useFakeTimers(); kv = fakeKv(); out = null; applyFrameHidden(false); });
  afterEach(() => { render(null, root); vi.useRealTimers(); applyFrameHidden(false); });

  it("keeps the first look as seen, says nothing, and after an update while hidden says what changed on return", async () => {
    const a = arrived();
    state = { doc: a.doc, inView: false, watch: 0 };
    kv.store.set(INSTEP_KEY, keepInStep([], a.record));
    await act(async () => { render(<Harness />, root); });
    await flush();
    expect(out?.shown).toBeNull();
    expect(seenNow()).toEqual(SCREEN.map((p) => p.t));

    act(() => { applyFrameHidden(true); });
    const u = updated(a.doc, a, a.record, LATER);
    state = { ...state, doc: u.doc };
    kv.store.set(INSTEP_KEY, keepInStep([], u.record));
    await act(async () => { render(<Harness />, root); });
    await act(async () => { vi.advanceTimersByTime(SEEN_AFTER_MS * 2); });
    await flush();
    expect(out?.shown).toBeNull();
    act(() => { applyFrameHidden(false); });
    await flush();
    expect(out?.shown?.text).toBe("Builder changed 3 parts of “Screen” since you looked");
    expect(seenNow()).toEqual(SCREEN.map((p) => p.t));
  });

  it("counts the sketch as seen after it is on screen for a moment, and keeps the line up until the next return", async () => {
    const a = arrived();
    state = { doc: a.doc, inView: true, watch: 0 };
    kv.store.set(INSTEP_KEY, keepInStep([], a.record));
    kv.store.set(SKETCH_SEEN_KEY, keepSeen([], seenFrom(BOARD, must(a.record.sketch).frame, appView(must(a.record.sketch), a.doc))));
    const u = updated(a.doc, a, a.record, LATER);
    state = { ...state, doc: u.doc };
    kv.store.set(INSTEP_KEY, keepInStep([], u.record));
    await act(async () => { render(<Harness />, root); });
    await flush();
    expect(out?.shown?.since.count).toBe(3);
    await act(async () => { vi.advanceTimersByTime(SEEN_AFTER_MS - 1); });
    await flush();
    expect(seenNow()).toEqual(SCREEN.map((p) => p.t));
    await act(async () => { vi.advanceTimersByTime(1); });
    await flush();
    expect(seenNow()).toEqual(["Launches", "Launch name", "Date", "Sign up", "Sign in"]);
    // The marks stay while someone may be reading them; the next return finds nothing new.
    expect(out?.shown?.since.count).toBe(3);
    act(() => { applyFrameHidden(true); });
    act(() => { applyFrameHidden(false); });
    await flush();
    expect(out?.shown).toBeNull();
  });

  it("retires the exact missing sketch without marking the stale Show me action seen", async () => {
    const a = arrived();
    const frame = must(a.record.sketch).frame as ShapeId;
    const sketch = must(a.record.sketch);
    const seen = seenFrom(BOARD, frame, appView(sketch, a.doc));
    const u = updated(a.doc, a, a.record, LATER);
    state = { doc: u.doc, inView: false, watch: 0 };
    kv.store.set(INSTEP_KEY, keepInStep([], u.record));
    kv.store.set(SKETCH_SEEN_KEY, keepSeen([], seen));
    await act(async () => { render(<Harness />, root); });
    await flush();
    expect(out?.shown?.frame).toBe(frame);
    const stale = must(out).seen;
    const original = copy(kv.store.get(SKETCH_SEEN_KEY));
    state = { ...state, doc: edit(u.doc, [{ op: "delete", id: frame }]), watch: 1 };
    await act(async () => { render(<Harness />, root); });
    await flush();
    expect(out?.shown).toBeNull();
    await act(async () => { stale(); });
    await flush();
    expect(kv.store.get(SKETCH_SEEN_KEY)).toEqual(original);

    // A restored frame needs a fresh look; its retired notice is not reopened by the same id returning.
    state = { ...state, doc: u.doc, watch: 2 };
    await act(async () => { render(<Harness />, root); });
    await flush();
    expect(out?.shown).toBeNull();
    act(() => { applyFrameHidden(true); });
    act(() => { applyFrameHidden(false); });
    await flush();
    expect(out?.shown?.frame).toBe(frame);
  });

  it("off screen, hidden, off or blocked: nothing counts as seen and no line shows", async () => {
    const a = arrived();
    const sketch = must(a.record.sketch);
    kv.store.set(SKETCH_SEEN_KEY, keepSeen([], seenFrom(BOARD, sketch.frame, appView(sketch, a.doc))));
    const u = updated(a.doc, a, a.record, LATER);
    kv.store.set(INSTEP_KEY, keepInStep([], u.record));
    state = { doc: u.doc, inView: false, watch: 0 };
    await act(async () => { render(<Harness />, root); });
    await act(async () => { vi.advanceTimersByTime(SEEN_AFTER_MS * 3); });
    await flush();
    expect(seenNow()).toEqual(SCREEN.map((p) => p.t));
    for (const props of [{ on: false }, { blocked: true }]) {
      await act(async () => { render(<Harness {...props} />, root); });
      state = { ...state, inView: true, watch: state.watch + 1 };
      await act(async () => { render(<Harness {...props} />, root); });
      await act(async () => { vi.advanceTimersByTime(SEEN_AFTER_MS * 3); });
      await flush();
      expect(out?.shown).toBeNull();
      expect(seenNow()).toEqual(SCREEN.map((p) => p.t));
    }
    // Dismissing (the same as finishing Show me) keeps what the board shows as seen.
    await act(async () => { render(<Harness />, root); });
    await flush();
    expect(out?.shown?.since.count).toBe(3);
    await act(async () => { out?.seen(); });
    await flush();
    expect(out?.shown).toBeNull();
    expect(seenNow()).toEqual(["Launches", "Launch name", "Date", "Sign up", "Sign in"]);
  });
});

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

describe("The board's sketch since you looked, in Canvas (Labs, Trail)", { timeout: 20_000 }, () => {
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
  const sent = { handoff: { v: 1, id: "bld12345abc", at: Date.now(), from: "builder", title: "Launch tracker", groups: ARRIVAL.groups, screen: SCREEN, back: { project: "p1" } } };
  /** Put on a board, then the sketch is on screen long enough to count as seen. */
  const putOnBoard = async () => {
    await mount();
    await act(async () => { for (const cb of mocks.listeners.get("command") ?? []) cb({ name: "view.params", args: { handoff: { ...sent.handoff, at: Date.now() } } }); });
    await tick(80);
    await tick(SEEN_AFTER_MS + 200);
    // The arrival's own notice goes first: the line waits behind every other notice.
    const x = root.querySelector<HTMLButtonElement>(".toast-wrap:not([data-leaving]) .handoff-notice button[aria-label='Dismiss']");
    if (x) await act(async () => { x.click(); });
    await tick(400);
  };
  const update = async (screen: WorkScreen) => {
    const served = must(l.served.get("work.feedback.canvas"), "provider");
    await act(async () => { await served.onCall?.("update", { project: "p1", outline: LATER_OUTLINE, screen }, { appId: "dev.mini.builder" }); });
    await tick(60);
  };
  /** Away (Canvas hidden) while Builder updates, then back. */
  const awayWhile = async (then: () => Promise<void>) => {
    act(() => { applyFrameHidden(true); });
    await then();
    act(() => { applyFrameHidden(false); });
    await tick(60);
  };
  const line = () => root.querySelector<HTMLElement>(".toast-wrap:not([data-leaving]) .sketch-since");
  const button = (name: string) => must([...must(line(), "line").querySelectorAll("button")].find((b) => (b.textContent?.trim() || b.getAttribute("aria-label")) === name), name);
  const seenWords = () => readSeen(appKv.store.get(SKETCH_SEEN_KEY)).at(-1)?.parts.map(([, , w]) => w);

  beforeEach(() => {
    mocks.listeners.clear(); mocks.params = {}; mocks.settings = { labsTrail: true };
    f = fakeCollab();
    mocks.collab = f.collab; appKv = fakeKv(); mocks.kv = appKv;
    l = fakeLink(); mocks.link = l.link;
    drawn.lit = null; drawn.view = null;
    applyFrameHidden(false); applyMotion("full");
  });
  afterEach(() => { render(null, root); applyFrameHidden(false); applyMotion("system"); });

  it("says what Builder changed while you were away; Show me brings the frame into view, haloes the parts and marks them seen", async () => {
    await putOnBoard();
    expect(seenWords()).toEqual(SCREEN.map((p) => p.t));
    expect(line()).toBeNull();
    // An update with Canvas on screen is seen there and then: no line afterwards.
    await awayWhile(async () => {});
    expect(line()).toBeNull();

    await awayWhile(() => update(LATER));
    expect(must(line(), "line").textContent).toBe("Builder changed 3 parts of “Screen” since you looked · Show me");
    const shapes = await board();
    const ids = ["Date", "Sign in", "Log in", "Delete"].map((t) => must([...shapes].find(([, s]) => s.text === t)?.[0], t));
    const frame = must(shapes.get(ids[0] as ShapeId)).parent.id as ShapeId;
    const before = await board();

    await act(async () => { button("Show me").click(); });
    await tick(500);
    expect(line()).toBeNull();
    // The halo is drawn over the board's picture, never into the board.
    expect([...must(drawn.lit, "halo").keys()].sort()).toEqual([...ids].sort());
    expect(await board()).toEqual(before);
    const fb = must(before.get(frame));
    const want = fitViewport({ x: fb.x, y: fb.y, w: fb.w, h: fb.h }, { width: 800, height: 600, pad: 64, zoomMin: ZOOM_MIN, zoomMax: 1 });
    expect(must(drawn.view)).toEqual({ x: want.x, y: want.y, zoom: want.zoom });
    expect(root.querySelector("[role=status][aria-live=polite]")?.textContent).toContain("Button “Sign in”, renamed from “Log in”.");
    expect(seenWords()).toEqual(["Launches", "Launch name", "Date", "Sign up", "Sign in"]);
    // A few seconds on, the halo has faded by itself.
    await tick(HALO.inMs + HALO.holdMs + HALO.outMs);
    expect(drawn.lit?.size ?? 0).toBe(0);
    // Seen: the next return says nothing.
    await awayWhile(async () => {});
    expect(line()).toBeNull();
  });

  it("Dismiss marks the parts seen without moving the view; the person's own edits are never news", async () => {
    await putOnBoard();
    const shapes = await board();
    const signUp = must([...shapes].find(([, s]) => s.text === "Sign up")?.[0]);
    // The person writes over a part on this device: not news.
    const c = await f.collab.room<Shape, never>("canvas", { validate: validShape });
    const was = must(c.get(signUp));
    await c.batch([{ op: "set", id: signUp, value: { ...(was.value as BoxShape), text: "Join free" }, ifSeq: was.seq }]);
    c.close();
    render(null, root);
    await mount();
    await awayWhile(async () => {});
    expect(line()).toBeNull();

    await awayWhile(() => update(LATER));
    expect(must(line(), "line").textContent).toContain("Builder changed 3 parts of “Screen”");
    const view = drawn.view;
    await act(async () => { button("Dismiss").click(); });
    await tick(60);
    expect(line()).toBeNull();
    expect(drawn.view).toEqual(view);
    expect(drawn.lit?.size ?? 0).toBe(0);
    expect(seenWords()).toEqual(["Launches", "Launch name", "Date", "Sign up", "Sign in"]);
  });

  it("with reduced motion the view jumps and the outline stays still until the next touch", async () => {
    applyMotion("reduced");
    await putOnBoard();
    await awayWhile(() => update(LATER));
    await act(async () => { button("Show me").click(); });
    await tick(HALO.inMs + HALO.holdMs + HALO.outMs + 200);
    expect(must(drawn.lit, "still outline").size).toBe(4);
    expect([...must(drawn.lit).values()]).toEqual([1, 1, 1, 1]);
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift" })); });
    await tick(60);
    expect(drawn.lit?.size ?? 0).toBe(0);
  });

  it("with the lab off: nothing is kept and no line shows", async () => {
    mocks.settings = {};
    await putOnBoard();
    await awayWhile(async () => {});
    expect(l.served.has("work.feedback.canvas")).toBe(false);
    expect(line()).toBeNull();
    expect(appKv.store.has(SKETCH_SEEN_KEY)).toBe(false);
  });
});
