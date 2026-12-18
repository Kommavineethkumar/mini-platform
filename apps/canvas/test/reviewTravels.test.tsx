// @vitest-environment happy-dom
// The review travels with the board (Trail, Labs; src/sketchReview.ts, docs/design/trail.md "The review travels with the board"): a
// frame whose sketch was sent to Creative for review carries the sketch's key on the board (`review: { sketch }`), so a person on
// another device sees the review under the frame, opens the same one, and "Make an app from this" there carries it to Builder. A
// fresh send puts its key over the old one (the newest review follows); opening the review again never changes it. The name the review
// was offered under stays on the device that sent it. Pure first, then two devices on one board.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";
import { keepTrail } from "@mini/kit";

const mocks = vi.hoisted(() => ({
  collab: undefined as unknown, kv: undefined as unknown, params: {} as unknown, openView: vi.fn(),
  listeners: new Map<string, Set<(data: unknown) => void>>(), settings: {} as Record<string, unknown>,
}));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    get collab() { return mocks.collab; }, get kv() { return mocks.kv; }, get messages() { return undefined; }, get context() { return { workspace: "local:ws_1" }; },
    get seam() { return undefined; }, get view() { return { params: mocks.params }; }, get settings() { return mocks.settings; }, get link() { return undefined; },
    on: (event: string, cb: (data: unknown) => void) => {
      const set = mocks.listeners.get(event) ?? new Set();
      set.add(cb); mocks.listeners.set(event, set);
      return () => { set.delete(cb); };
    },
    handle: () => () => {},
    request: async () => [{ id: "dev.mini.builder", enabled: true }, { id: "dev.mini.creative", enabled: true }],
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: (o: unknown) => mocks.openView(o) },
    activeInterval: () => () => {},
  },
}));
import { createCollabRoom, WORK_SKETCH_KEY, type CollabHost, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import { madeInOps, withoutMadeIn } from "../src/madeIn";
import { transact, validShape, type BoxShape as Shape, type Connector, type Doc, type ShapeId } from "../src/model";
import { madePlan } from "../src/sketchMade";
import {
  frameReviewKey, markReviewInRoom, readSketchReviews, reviewHere, reviewOps, sketchReviewIn, storedSketchReviews, SKETCH_REVIEWS_KEY, type SketchReview,
} from "../src/sketchReview";
import { TRAIL_BOOK_KEY } from "../src/trail";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

const A = "aaaaaaaa11111111", B = "bbbbbbbb22222222";
const BOARD = "p:local:ws_1|";
const shape = (o: Partial<Shape>): Shape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 40, rot: 0, fill: "accent", stroke: "accent", ...o });
const frame = (o: Partial<Shape> = {}): Shape => shape({ kind: "frame", w: 360, h: 480, fill: "none", stroke: "neutral", text: "Sign-up idea", ...o });
const record = (o: Partial<SketchReview> = {}): SketchReview => ({ board: BOARD, frame: "f:1", sketchKey: A, at: 5, title: "Sign-up idea", ...o });

function memKv() {
  const store = new Map<string, unknown>();
  const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
  return {
    store,
    async get<T>(key: string): Promise<T | undefined> { const v = store.get(key); return v === undefined ? undefined : (copy(v) as T); },
    async set(key: string, value: unknown) { store.set(key, copy(value)); },
    async delete(key: string) { store.delete(key); },
    async list(prefix = "") { return [...store.keys()].filter((k) => k.startsWith(prefix)); },
  };
}

describe("the sketch's key on the frame", () => {
  it("is read strictly: only a frame's, exactly { sketch }, 16 letters and digits as the sketch key's own rule", () => {
    expect(frameReviewKey(frame({ review: { sketch: A } }))).toBe(A);
    expect(frameReviewKey(frame())).toBeNull();
    expect(frameReviewKey(shape({ review: { sketch: A } }))).toBeNull();
    expect(frameReviewKey(undefined)).toBeNull();
    for (const review of [
      { sketch: "short" }, { sketch: `${A}x` }, { sketch: "aaaaaaaa1111111!" }, { sketch: A, session: "c1" }, { sketch: A, title: "Sign-up idea" },
      { sketch: A, by: "u_1" }, { key: A }, A, [A], { sketch: 7 }, null, {},
    ]) {
      expect(frameReviewKey(frame({ review } as never)), JSON.stringify(review)).toBeNull();
    }
    // The same rule as the key that goes with the hand-off.
    expect(WORK_SKETCH_KEY.test(A)).toBe(true);
  });

  it("never makes the board refuse a frame, and a connector cannot carry one", () => {
    expect(validShape("f:1", frame({ review: { sketch: A } }))).toBeNull();
    // A later build's review this one cannot read is kept, and read as none.
    expect(validShape("f:1", frame({ review: { sketch: A, v: 2 } } as never))).toBeNull();
    const line: Connector = { kind: "connector", parent: { id: "root", pos: "V" }, from: { x: 0, y: 0 }, to: { x: 9, y: 9 }, route: "straight", fromHead: "none", toHead: "arrow", stroke: "neutral" };
    expect(validShape("c:1", { ...line, review: { sketch: A } })).toBe("a connector has no review");
  });

  it("is left off a copy of the frame, made into an app or not", () => {
    const made = withoutMadeIn(frame({ madeIn: { app: "builder", name: "Tally", at: 1 }, talk: { key: B }, review: { sketch: A } }));
    expect(["madeIn", "talk", "review"].some((k) => k in made)).toBe(false);
    const sketchOnly = withoutMadeIn(frame({ review: { sketch: A } }));
    expect("review" in sketchOnly).toBe(false);
    expect(sketchOnly.text).toBe("Sign-up idea");
  });

  it("a fresh send puts its key over another; opening again only puts one on a frame that carries none", () => {
    const doc: Doc = new Map<ShapeId, Shape>([["f:1" as ShapeId, frame()], ["r:1" as ShapeId, shape({})], ["f:2" as ShapeId, frame({ review: { sketch: B } })]]);
    expect(reviewOps(doc, "f:1" as ShapeId, A)).toEqual([{ op: "update", id: "f:1", patch: { review: { sketch: A } } }]);
    expect(reviewOps(doc, "f:2" as ShapeId, A)).toEqual([]);
    expect(reviewOps(doc, "f:2" as ShapeId, A, { replace: true })).toEqual([{ op: "update", id: "f:2", patch: { review: { sketch: A } } }]);
    expect(reviewOps(doc, "f:2" as ShapeId, B, { replace: true })).toEqual([]);
    expect(reviewOps(doc, "r:1" as ShapeId, A, { replace: true })).toEqual([]);
    expect(reviewOps(doc, "f:1" as ShapeId, "not a key", { replace: true })).toEqual([]);
  });

  it("goes straight into the room, merged, and never on a board this person can only view", async () => {
    const stored = new Map<string, Shape>([["f:1", frame()], ["f:2", frame({ review: { sketch: B } })], ["r:1", shape({})]]);
    const writes: unknown[] = [];
    const room = (readOnly = false, status = "live") => ({
      status, readOnly,
      get: (id: string) => { const v = stored.get(id); return v ? { id, value: v, seq: 1, at: 0 } : undefined; },
      batch: async (ops: unknown[]) => { writes.push(...ops); },
    });
    expect(await markReviewInRoom(room(true) as never, "f:1", A, { replace: true })).toBe(false);
    expect(await markReviewInRoom(room(false, "loading") as never, "f:1", A, { replace: true })).toBe(false);
    expect(await markReviewInRoom(room() as never, "r:1", A, { replace: true })).toBe(false);
    // Opening again over another key changes nothing; the same key is already there.
    expect(await markReviewInRoom(room() as never, "f:2", A)).toBe(false);
    expect(await markReviewInRoom(room() as never, "f:2", B)).toBe(true);
    expect(writes).toEqual([]);
    expect(await markReviewInRoom(room() as never, "f:1", A)).toBe(true);
    expect(await markReviewInRoom(room() as never, "f:2", A, { replace: true })).toBe(true);
    expect(writes).toEqual([
      { op: "set", id: "f:1", value: { ...frame(), review: { sketch: A } }, base: frame() },
      { op: "set", id: "f:2", value: frame({ review: { sketch: A } }), base: frame({ review: { sketch: B } }) },
    ]);
    expect(await markReviewInRoom(null, "f:1", A)).toBe(false);
  });
});

describe("which review a frame has", () => {
  it("is the board's key first, this device's record when the board names none", () => {
    expect(reviewHere(record(), null)).toEqual({ key: A, title: "Sign-up idea" });
    expect(reviewHere(record(), A)).toEqual({ key: A, title: "Sign-up idea" });
    // Known only from the board, or the board holds another key: the board's wins, and the name it was offered under is not known.
    expect(reviewHere(null, B)).toEqual({ key: B });
    expect(reviewHere(record(), B)).toEqual({ key: B });
    expect(reviewHere(null, null)).toBeNull();
    expect(reviewHere(record({ title: undefined }), null)).toEqual({ key: A });
    // A key on the board that does not read is no key.
    expect(reviewHere(record(), "nope")).toEqual({ key: A, title: "Sign-up idea" });
    expect(reviewHere(null, "nope")).toBeNull();
  });

  it("is the key Open and Make an app from this send: the board's, else this device's", async () => {
    const kv = memKv();
    expect(await sketchReviewIn(kv, BOARD, "f:1", B)).toBe(B);
    expect(await sketchReviewIn(kv, BOARD, "f:1")).toBeNull();
    await kv.set(SKETCH_REVIEWS_KEY, storedSketchReviews([record()]));
    expect(await sketchReviewIn(kv, BOARD, "f:1")).toBe(A);
    expect(await sketchReviewIn(kv, BOARD, "f:1", B)).toBe(B);
    expect(await sketchReviewIn(kv, BOARD, "f:1", "nope")).toBe(A);
    // No kv here at all: the board still answers.
    expect(await sketchReviewIn(undefined, null, "f:1", B)).toBe(B);
  });
});

// ------------------------------------------------------------------ two devices, one board

function sharedCollab() {
  const kv = memKv();
  const scope: CollabScope = personalCollabScope("local:ws_1", { workspace: "My space" });
  const host: CollabHost = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = { scope: () => host.scope(), onScope: host.onScope, setMode: vi.fn(), room: ((name: string, opts = {}) => createCollabRoom(host, name, opts)) as MiniCollab["room"] };
  return collab;
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? (s: string) => ({ width: s.length * 7 }) : () => {}) })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const inF = (pos: string) => ({ id: "f:1" as ShapeId, pos });
/** A screen drawn on the board, already made into Tally (its mark is the board's). */
const drawn = (): Map<ShapeId, Shape> => {
  const doc = new Map<ShapeId, Shape>([
    ["f:1" as ShapeId, frame({ x: 0, y: 0 })],
    ["t:1" as ShapeId, shape({ kind: "text", parent: inF("V"), x: 20, y: 20, w: 300, fill: "none", stroke: "none", text: "Tally" })],
    ["r:1" as ShapeId, shape({ parent: inF("X"), x: 20, y: 100, fill: "none", stroke: "neutral", text: "Name" })],
    ["b:1" as ShapeId, shape({ parent: inF("W"), x: 220, y: 90, text: "Add" })],
  ]);
  return transact(doc, madeInOps(doc, "f:1" as ShapeId, "Tally", 4000)).doc as Map<ShapeId, Shape>;
};

describe("two devices on one board (Labs, Trail)", () => {
  const root = document.createElement("div");
  document.body.append(root);
  const tick = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const open = async (kv: ReturnType<typeof memKv>) => {
    render(null, root);
    mocks.kv = kv;
    await act(async () => { render(<App />, root); });
    await tick(60);
    await act(async () => { for (const cb of mocks.listeners.get("command") ?? []) cb({ name: "view.params", args: { go: "f:1" } }); });
    await tick(60);
  };
  const send = async (label: string) => {
    mocks.openView.mockReset();
    await act(async () => { must(root.querySelector<HTMLButtonElement>('.bar button[aria-label="More"]'), "More").click(); });
    await tick(20);
    const row = must([...document.querySelectorAll<HTMLElement>("[role=menuitem], [role=menuitemcheckbox]")].find((b) => b.textContent?.includes(label)), label);
    await act(async () => { row.click(); });
    await tick(80);
    return mocks.openView.mock.calls.at(-1)?.[0] as { app: string; params: { handoff: Record<string, unknown> } };
  };
  const boardFrame = async (): Promise<Shape> => {
    const r = await (mocks.collab as MiniCollab).room<Shape, never>("canvas", { validate: validShape });
    await new Promise((res) => setTimeout(res, 10));
    const v = r.get("f:1")?.value as Shape;
    r.close();
    return v;
  };
  const markButton = () => must(root.querySelector<HTMLButtonElement>("button.made-mark"), "mark");
  const panelRows = () => [...document.querySelectorAll<HTMLElement>(".mini-trail-where-row")].map((r) => [
    r.dataset.place, r.querySelector(".mini-trail-where-name")?.textContent ?? null, r.querySelector(".mini-trail-where-state")?.textContent ?? null, r.querySelector("button")?.textContent ?? null,
  ]);

  beforeEach(async () => {
    mocks.listeners.clear(); mocks.params = {}; mocks.settings = { labsTrail: true }; mocks.openView.mockReset();
    mocks.collab = sharedCollab();
    const r = await (mocks.collab as MiniCollab).room<Shape, never>("canvas", { validate: validShape });
    await r.batch([...drawn()].map(([id, value]) => ({ op: "set" as const, id, value, ifSeq: 0 })));
    r.close();
  });
  afterEach(() => { render(null, root); });

  it("device B sees the review, opens the same one, and its app carries it; a fresh send on A moves the board to the newest", async () => {
    // Device A sends the sketch for review: a fresh key, kept on A with the review's name, and the key alone on the frame.
    const kvA = memKv();
    await open(kvA);
    const sentA = await send("Start a session about this");
    expect(sentA.app).toBe("dev.mini.creative");
    const key = sentA.params.handoff.sketchKey as string;
    expect(key).toMatch(WORK_SKETCH_KEY);
    const f = await boardFrame();
    expect(f.review).toEqual({ sketch: key });
    expect(JSON.stringify(f.review)).not.toMatch(/Sign-up|Tally|Name|Add/);
    expect(readSketchReviews(kvA.store.get(SKETCH_REVIEWS_KEY))).toEqual([expect.objectContaining({ frame: "f:1", sketchKey: key, title: "Sign-up idea" })]);

    // Device B: the same board, kv of its own with nothing in it. The made mark opens Where this frame went, with the review in it,
    // named as a review kept without its name, and the state the board says.
    const kvB = memKv();
    await open(kvB);
    expect(kvB.store.has(SKETCH_REVIEWS_KEY)).toBe(false);
    expect(markButton().getAttribute("aria-label")).toBe("Made in Builder · Tally, see where this frame went");
    await act(async () => { markButton().click(); });
    await tick();
    expect(panelRows()).toEqual([["app", "Tally", "Made from this frame", null], ["review", "Review of the sketch", "Sketch sent for review", "Open"]]);
    // Open sends the sketch again with the board's key, so Creative opens that same review.
    await act(async () => { must(document.querySelector<HTMLButtonElement>('.mini-trail-where-row[data-place="review"] button'), "Open").click(); });
    await tick(80);
    const openedB = mocks.openView.mock.calls.at(-1)?.[0] as { app: string; params: { handoff: Record<string, unknown> } };
    expect(openedB.app).toBe("dev.mini.creative");
    expect(openedB.params.handoff).toMatchObject({ from: "canvas", kind: "review", cards: [], sketchKey: key });
    expect((await boardFrame()).review).toEqual({ sketch: key });
    // Make an app from this on B carries the review A sent, so Creative's review follows the app made here.
    expect((await send("Make an app from this")).params.handoff.review).toEqual({ sketchKey: key });

    // Device A sends the sketch for review again: the newest review is the one that follows, on every device.
    await open(kvA);
    const freshA = await send("Start a session about this");
    const key2 = freshA.params.handoff.sketchKey as string;
    expect(key2).not.toBe(key);
    expect((await boardFrame()).review).toEqual({ sketch: key2 });
    await open(kvB);
    // B's own record still names the first key: the board's wins.
    expect(readSketchReviews(kvB.store.get(SKETCH_REVIEWS_KEY)).map((r) => r.sketchKey)).toEqual([key]);
    expect((await send("Make an app from this")).params.handoff.review).toEqual({ sketchKey: key2 });
    await act(async () => { markButton().click(); });
    await tick();
    await act(async () => { must(document.querySelector<HTMLButtonElement>('.mini-trail-where-row[data-place="review"] button'), "Open").click(); });
    await tick(80);
    expect((must(mocks.openView.mock.calls.at(-1), "an open")[0] as { params: { handoff: Record<string, unknown> } }).params.handoff.sketchKey).toBe(key2);
    // Opening again never moves the board's key.
    expect((await boardFrame()).review).toEqual({ sketch: key2 });
  });

  it("a review this device sent before the board kept keys goes on the frame when it is opened again here", async () => {
    const kv = memKv();
    const plan = madePlan({ doc: drawn(), board: BOARD, book: [], records: [], made: { frame: "f:1", project: "p1", name: "Tally" }, now: 4000 });
    if (!plan.ok) throw new Error(plan.reason);
    kv.store.set(TRAIL_BOOK_KEY, keepTrail([], plan.entry));
    kv.store.set(SKETCH_REVIEWS_KEY, storedSketchReviews([record()]));
    await open(kv);
    expect((await boardFrame()).review).toBeUndefined();
    await act(async () => { markButton().click(); });
    await tick();
    // This device sent it, so the review keeps the name it was offered under.
    expect(panelRows()[1]).toEqual(["review", "Sign-up idea", "Sketch sent for review", "Open"]);
    await act(async () => { must(document.querySelector<HTMLButtonElement>('.mini-trail-where-row[data-place="review"] button'), "Open").click(); });
    await tick(80);
    expect((await boardFrame()).review).toEqual({ sketch: A });
  });

  it("with the lab off, nothing goes on the frame and no key goes anywhere", async () => {
    mocks.settings = {};
    const kv = memKv();
    await open(kv);
    const sent = await send("Start a session about this");
    expect("sketchKey" in sent.params.handoff).toBe(false);
    expect((await boardFrame()).review).toBeUndefined();
    expect(kv.store.has(SKETCH_REVIEWS_KEY)).toBe(false);
  });
});
