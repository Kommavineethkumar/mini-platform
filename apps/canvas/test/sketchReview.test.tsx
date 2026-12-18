// @vitest-environment happy-dom
// The review follows the sketch into the app (Trail, Labs; docs/design/trail.md): "Start a session about this" on a frame drawn as
// a screen sends Creative a fresh random key and keeps, on this device, which frame got it; "Make an app from this" on the same
// frame later carries that key to Builder as `review`. Another frame, a frame never reviewed, or the lab off sends no key and keeps
// nothing. Pure first, then on a real board with a faked host.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({
  collab: undefined as unknown, kv: undefined as unknown, toast: vi.fn(), params: {} as unknown,
  listeners: new Map<string, Set<(data: unknown) => void>>(), openView: vi.fn(), apps: [] as unknown, settings: {} as Record<string, unknown>,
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
    request: async () => mocks.apps,
    ui: { setTitle: vi.fn(), toast: (t: string) => mocks.toast(t), openView: (o: unknown) => mocks.openView(o) },
    activeInterval: () => () => {},
  },
}));
import { createCollabRoom, type CollabHost, type CollabRoomOptions, type MiniCollab, type WorkScreen } from "@mini/sdk";
import { App } from "../src/App";
import { toBuilder, toCreative } from "../src/handoff";
import {
  keepSketchReview, newSketchKey, readSketchReviews, sketchReviewFor, storedSketchReviews, SKETCH_REVIEWS_KEY, SKETCH_REVIEWS_LIMITS, type SketchReview,
} from "../src/sketchReview";
import { validShape, type BoxShape as Shape, type ShapeId } from "../src/model";
import { readSketchSent, SKETCH_SENT_KEY } from "../src/sketchSent";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}
const shape = (o: Partial<Shape>): Shape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 40, rot: 0, fill: "accent", stroke: "accent", ...o });
const inF = (pos: string) => ({ id: "f:1" as ShapeId, pos });

/** A screen drawn by hand: a title, a field and a button side by side, a second field under them. */
const drawn = (): Map<ShapeId, Shape> => new Map<ShapeId, Shape>([
  ["f:1" as ShapeId, shape({ kind: "frame", x: 0, y: 0, w: 360, h: 480, fill: "none", stroke: "neutral", text: "Tally" })],
  ["b:1" as ShapeId, shape({ parent: inF("W"), x: 220, y: 90, text: "Add" })],
  ["r:1" as ShapeId, shape({ parent: inF("X"), x: 20, y: 100, fill: "none", stroke: "neutral", text: "Name" })],
  ["t:1" as ShapeId, shape({ kind: "text", parent: inF("V"), x: 20, y: 20, w: 300, fill: "none", stroke: "none", text: "  Tally\n" })],
  ["r:2" as ShapeId, shape({ parent: inF("Y"), x: 20, y: 200, fill: "none", stroke: "neutral", text: "Due date" })],
  ["r:3" as ShapeId, shape({ parent: inF("Z"), x: 20, y: 260, fill: "none", stroke: "neutral", text: "   " })],
]);

const KEY = /^[a-z0-9]{16}$/;
const r = (o: Partial<SketchReview> = {}): SketchReview => ({ board: "b1", frame: "f:1", sketchKey: "a1b2c3d4e5f6g7h8", at: 1, ...o });

describe("the device's record of sketches sent for review", () => {
  it("a fresh key is 16 letters and digits, and two are not the same", () => {
    const a = newSketchKey(), b = newSketchKey();
    expect(a).toMatch(KEY);
    expect(b).toMatch(KEY);
    expect(a).not.toBe(b);
    expect(newSketchKey(() => 0.5)).toMatch(KEY);
  });

  it("keeps one key per board and frame, the newest, and finds it again", () => {
    let list = keepSketchReview([], r());
    list = keepSketchReview(list, r({ frame: "f:2", sketchKey: "bbbbbbbbbbbbbbbb", at: 2 }));
    list = keepSketchReview(list, r({ sketchKey: "cccccccccccccccc", at: 3 }));
    expect(list.map((e) => e.sketchKey)).toEqual(["bbbbbbbbbbbbbbbb", "cccccccccccccccc"]);
    expect(sketchReviewFor(list, "b1", "f:1")).toBe("cccccccccccccccc");
    expect(sketchReviewFor(list, "b2", "f:1")).toBeNull();
    expect(sketchReviewFor(list, "b1", "f:9")).toBeNull();
    expect(readSketchReviews(storedSketchReviews(list))).toEqual(list);
  });

  it("keeps the newest 40", () => {
    let list: SketchReview[] = [];
    for (let i = 0; i < 50; i++) list = keepSketchReview(list, r({ frame: `f:${i}`, at: i }));
    expect(list).toHaveLength(SKETCH_REVIEWS_LIMITS.entries);
    expect(list[0]?.frame).toBe("f:10");
  });

  it("reads strictly: another version, an unknown key or a value off the rules drops the entry, never the record", () => {
    expect(readSketchReviews({ v: 2, reviews: [r()] })).toEqual([]);
    expect(readSketchReviews(null)).toEqual([]);
    expect(readSketchReviews({ v: 1, reviews: "no" })).toEqual([]);
    const bad = [
      { ...r(), by: "Asha" }, r({ sketchKey: "short" }), r({ sketchKey: "a1b2c3d4e5f6g7h!" }), r({ frame: "frame one" }), r({ board: "" }),
      r({ board: "x".repeat(201) }), r({ at: -1 }), r({ at: Number.NaN }), { board: "b1", frame: "f:1", at: 1 },
    ];
    expect(readSketchReviews({ v: 1, reviews: [...bad, r()] })).toEqual([r()]);
    expect(keepSketchReview([], { ...r(), sketchKey: "nope" })).toEqual([]);
  });
});

describe("the hand-offs, as Canvas sends them", () => {
  const SCREEN: WorkScreen = [{ k: "heading", t: "Tally" }, { k: "button", t: "Add" }];
  it("to Creative, a review carries the key; a brainstorm never does", () => {
    expect(toCreative({ title: "Tally", items: [] }, "abc12345def", 1, null, SCREEN, "a1b2c3d4e5f6g7h8").handoff.sketchKey).toBe("a1b2c3d4e5f6g7h8");
    expect("sketchKey" in toCreative({ title: "Ideas", items: ["Lunch"] }, "abc12345def", 1, null, null, "a1b2c3d4e5f6g7h8").handoff).toBe(false);
  });
  it("to Builder, a sketch carries `review` only with a key; words alone never do", () => {
    const p = toBuilder({ title: "Tally", items: [] }, "abc12345def", 1, { go: "f:1" }, SCREEN, "a1b2c3d4e5f6g7h8");
    expect(Object.keys(p.handoff)).toEqual(["v", "id", "at", "from", "title", "prefill", "screen", "review", "back"]);
    expect(p.handoff.review).toEqual({ sketchKey: "a1b2c3d4e5f6g7h8" });
    expect("review" in toBuilder({ title: "Tally", items: [] }, "abc12345def", 1, null, SCREEN, null).handoff).toBe(false);
    expect("review" in toBuilder({ title: "Ideas", items: ["Lunch"] }, "abc12345def", 1, null, null, "a1b2c3d4e5f6g7h8").handoff).toBe(false);
  });
});

describe("on a board: review the sketch, then make the app (Labs, Trail)", () => {
  const host = document.createElement("div");
  document.body.append(host);
  let f: ReturnType<typeof fakeCollab>;
  let kv: ReturnType<typeof fakeKv>;
  const tick = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const viewParams = async (args: unknown) => {
    await act(async () => { for (const cb of mocks.listeners.get("command") ?? []) cb({ name: "view.params", args }); });
    await tick(60);
  };
  const mount = async (doc: ReadonlyMap<ShapeId, Shape> = drawn()) => {
    f = fakeCollab(SCOPE);
    const room = await f.collab.room<Shape, never>("canvas", { validate: validShape });
    await room.batch([...doc].map(([id, value]) => ({ op: "set" as const, id, value, ifSeq: 0 })));
    room.close();
    kv = fakeKv();
    mocks.collab = f.collab; mocks.kv = kv;
    await act(async () => { render(<App />, host); });
    await tick(60);
  };
  const send = async (label: string) => {
    mocks.openView.mockReset();
    await act(async () => { must(host.querySelector<HTMLButtonElement>('.bar button[aria-label="More"]'), "More").click(); });
    await tick(20);
    const row = must([...document.querySelectorAll<HTMLElement>("[role=menuitem], [role=menuitemcheckbox]")].find((b) => b.textContent?.includes(label)), label);
    await act(async () => { row.click(); });
    await tick(80);
    return mocks.openView.mock.calls.at(-1)?.[0] as { app: string; params: { handoff: Record<string, unknown> } };
  };
  const kept = () => readSketchReviews(kv.store.get(SKETCH_REVIEWS_KEY));

  beforeEach(() => {
    mocks.toast.mockReset(); mocks.openView.mockReset(); mocks.listeners.clear(); mocks.params = {}; mocks.settings = { labsTrail: true };
    mocks.apps = [{ id: "dev.mini.creative", enabled: true }, { id: "dev.mini.builder", enabled: true }];
  });
  afterEach(() => { render(null, host); });

  it("the frame goes for review with a fresh key, kept on this device; made into an app, it carries the same key to Builder", async () => {
    await mount();
    await viewParams({ go: "f:1" });
    const review = await send("Start a session about this");
    expect(review.app).toBe("dev.mini.creative");
    const key = review.params.handoff.sketchKey as string;
    expect(key).toMatch(KEY);
    expect(kept()).toEqual([expect.objectContaining({ frame: "f:1", sketchKey: key })]);
    // Nothing about the board, the frame or anyone rides with the key.
    expect(JSON.stringify(kept())).not.toContain("Asha");
    const made = await send("Make an app from this");
    expect(made.app).toBe("dev.mini.builder");
    expect(made.params.handoff.review).toEqual({ sketchKey: key });
    // A second review of the same frame gets a new key, and the app made after it follows that one.
    const again = await send("Start a session about this");
    expect(again.params.handoff.sketchKey).not.toBe(key);
    expect(kept()).toHaveLength(1);
    expect((await send("Make an app from this")).params.handoff.review).toEqual({ sketchKey: again.params.handoff.sketchKey });
  });

  it("a frame never sent for review goes to Builder with no `review`", async () => {
    await mount();
    await viewParams({ go: "f:1" });
    const made = await send("Make an app from this");
    expect(made.app).toBe("dev.mini.builder");
    expect(made.params.handoff.screen).toBeDefined();
    expect("review" in made.params.handoff).toBe(false);
  });

  it("every step has its moment: a frame drawn as a screen that went to Builder keeps when, on this device, times only", async () => {
    await mount();
    await viewParams({ go: "f:1" });
    // A review of the sketch is not a send to Builder: nothing is kept for it.
    await send("Start a session about this");
    expect(kv.store.has(SKETCH_SENT_KEY)).toBe(false);
    const before = Date.now();
    expect((await send("Make an app from this")).app).toBe("dev.mini.builder");
    const sent = readSketchSent(kv.store.get(SKETCH_SENT_KEY));
    expect(sent).toEqual([{ board: expect.any(String), frame: "f:1", at: [expect.any(Number)] }]);
    expect(sent[0]?.at[0]).toBeGreaterThanOrEqual(before);
    expect(JSON.stringify(kv.store.get(SKETCH_SENT_KEY))).not.toMatch(/Tally|Name|Add/);
    // A send that did not go (Builder is not there) keeps nothing more.
    mocks.apps = [{ id: "dev.mini.creative", enabled: true }];
    await send("Make an app from this");
    expect(readSketchSent(kv.store.get(SKETCH_SENT_KEY))[0]?.at).toHaveLength(1);
  });

  it("with the lab off: no key goes to Creative, nothing is kept, and Builder gets no `review`", async () => {
    mocks.settings = {};
    await mount();
    await viewParams({ go: "f:1" });
    const review = await send("Start a session about this");
    expect("sketchKey" in review.params.handoff).toBe(false);
    expect(kv.store.has(SKETCH_REVIEWS_KEY)).toBe(false);
    const made = await send("Make an app from this");
    expect("review" in made.params.handoff).toBe(false);
    expect(kv.store.has(SKETCH_SENT_KEY)).toBe(false);
  });
});

function fakeKv() {
  const store = new Map<string, unknown>();
  const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
  return {
    store,
    async get(key: string) { const v = store.get(key); return v === undefined ? undefined : copy(v); },
    async set(key: string, value: unknown) { store.set(key, copy(value)); },
    async delete(key: string) { store.delete(key); },
    async list(prefix = "") { return [...store.keys()].filter((k) => k.startsWith(prefix)); },
  };
}
function fakeCollab(scope: CollabScope) {
  const kv = fakeKv();
  const host: CollabHost = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = { scope: () => host.scope(), onScope: host.onScope, setMode: vi.fn(), room: ((name: string, opts: CollabRoomOptions<unknown> = {}) => createCollabRoom(host, name, opts)) as MiniCollab["room"] };
  return { collab, kv, host };
}
const SCOPE = personalCollabScope("local:ws_1", { workspace: "My space" });
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? (s: string) => ({ width: s.length * 7 }) : () => {}) })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
