// @vitest-environment happy-dom
// Where this frame went (Trail, Labs; src/FrameWhereMark.tsx, MadeMark.tsx). Once this device knows a frame made into an app went
// somewhere besides the app (its sketch reviewed in Creative, or its differences talked over there), the "Made in Builder · Tally"
// mark is the frame's one way in: it opens one panel, the kit's Popover as a dialog, with a row per place in one order (the app, the
// review, the talk, the saved sketch), each with one action. Otherwise the mark is exactly as before. First the layer of marks on
// its own, then on a board with a faked host: Open the review sends the frame's sketch again with the key it went with before.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { createRef } from "preact";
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
import { createCollabRoom, type CollabHost, type MiniCollab, type WorkTalk } from "@mini/sdk";
import { App } from "../src/App";
import { madeInOps } from "../src/madeIn";
import { madeLabel, MadeMarks, type ShownMark } from "../src/MadeMark";
import { transact, validShape, type BoxShape as Shape, type ShapeId } from "../src/model";
import type { KeptCompare } from "../src/sketchKept";
import { madePlan } from "../src/sketchMade";
import { readSketchReviews, SKETCH_REVIEWS_KEY, storedSketchReviews } from "../src/sketchReview";
import { SKETCH_SENT_KEY, storedSketchSent } from "../src/sketchSent";
import { TRAIL_BOOK_KEY } from "../src/trail";
import type { TalkRecord } from "../src/talkAgain";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}
const KEY = "abcdefgh12345678";
const kept: KeptCompare = {
  line: "Keeps 1 of 2 sketched parts", summary: "This frame keeps 1 of 2 sketched parts.", counts: { sketched: 2, same: 1, renamed: 0, missing: 1, added: 0 },
  sketch: [{ state: "same", words: "Tally", meta: "Heading · In this frame" }, { state: "missing", words: "Name", meta: "Field · Not in the current sketch" }], added: [],
  talk: [{ text: "Not in this frame now: the field “Name”", part: { k: "field", t: "Name" } }],
};
const talked: TalkRecord = { board: "b", frame: "f:1", key: KEY, sent: ["Not in this frame now: the field “Name”"], at: 5 };
const mark = (o: Partial<ShownMark> = {}): ShownMark => ({ frame: "f:1" as ShapeId, app: "Tally", at: 1, project: "p1", ...o });

describe("the made mark as the frame's way in", () => {
  const root = document.createElement("div");
  document.body.append(root);
  afterEach(() => { render(null, root); for (const n of document.querySelectorAll('[role="dialog"]')) n.remove(); });
  const tick = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  type Live = (key: string) => Promise<number | null>;
  const show = async (marks: ShownMark[], o: { ask?: (key: string) => Promise<WorkTalk>; withWhere?: boolean; live?: Live; reviewLive?: Live } = {}) => {
    const s = {
      open: vi.fn(), talk: vi.fn(), openReview: vi.fn(), openTalk: vi.fn(), ask: vi.fn(o.ask ?? (async (): Promise<WorkTalk> => ({ state: "absent" }))),
      live: o.live ? vi.fn(o.live) : undefined, reviewLive: o.reviewLive ? vi.fn(o.reviewLive) : undefined,
    };
    const where = o.withWhere === false ? {} : { openReview: s.openReview, openTalk: s.openTalk };
    await act(async () => {
      render(<MadeMarks marks={marks} layer={createRef()} place={() => {}} open={s.open} talk={s.talk} askTalk={s.ask} askLive={s.live} askReviewLive={s.reviewLive} {...where} />, root);
    });
    return s;
  };
  const button = () => must(root.querySelector<HTMLButtonElement>("button.made-mark"), "mark");
  const panel = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Where this frame went"]');
  const rows = () => [...must(panel(), "panel").querySelectorAll<HTMLElement>(".mini-trail-where-row")].map((r) => ({
    place: r.dataset.place, name: r.querySelector(".mini-trail-where-name")?.textContent, state: r.querySelector(".mini-trail-where-state")?.textContent,
    action: r.querySelector("button")?.textContent ?? null,
  }));
  const actionOf = (place: string) => must(panel()?.querySelector<HTMLButtonElement>(`.mini-trail-where-row[data-place="${place}"] button`), place);
  const pressEscape = async () => {
    await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await tick(20);
  };

  it("with only the app to go to, the mark opens the app as before, also beside the kept line", async () => {
    const s = await show([mark({ kept })]);
    expect(button().getAttribute("aria-label")).toBe(madeLabel("Tally"));
    expect(button().getAttribute("aria-haspopup")).toBeNull();
    expect(root.querySelectorAll(".made-pins button")).toHaveLength(2);
    await act(async () => { button().click(); });
    expect(s.open).toHaveBeenCalledWith("p1");
    expect(panel()).toBeNull();
  });

  it("where this device was not told, and knows nothing more, the mark is still words", async () => {
    await show([mark({ project: undefined, kept })]);
    expect(root.querySelector("button.made-mark")).toBeNull();
    expect(root.querySelector("span.made-mark-words")?.textContent).toBe("Made in Builder · Tally");
  });

  it("with the lab's ways to Creative left out, a review or a talk changes nothing", async () => {
    await show([mark({ review: { title: "Sign-up idea" }, talked })], { withWhere: false });
    expect(button().getAttribute("aria-label")).toBe(madeLabel("Tally"));
  });

  it("once the frame went somewhere besides the app, the same mark opens one panel listing every place, in order", async () => {
    let answer: (g: WorkTalk) => void = () => {};
    const s = await show([mark({ kept, talked, review: { title: "Sign-up idea" } })], { ask: () => new Promise((r) => { answer = r; }) });
    // Nothing new under the frame: the same mark and the same kept line.
    expect(root.querySelectorAll(".made-pins button")).toHaveLength(2);
    expect(button().textContent).toBe("Made in Builder · Tally");
    expect(button().getAttribute("aria-label")).toBe("Made in Builder · Tally, see where this frame went");
    expect(button().getAttribute("aria-haspopup")).toBe("dialog");
    expect(button().getAttribute("aria-expanded")).toBe("false");
    button().focus();
    await act(async () => { button().click(); });
    await tick();
    expect(button().getAttribute("aria-expanded")).toBe("true");
    expect(rows()).toEqual([
      { place: "app", name: "Tally", state: "Made from this frame", action: "Open" },
      { place: "review", name: "Sign-up idea", state: "Sketch sent for review", action: "Open" },
      { place: "talk", name: "Talk about the differences", state: "Creative review not confirmed", action: "Open" },
      { place: "kept", name: "The saved sketch", state: "Keeps 1 of 2 sketched parts", action: "Compare" },
    ]);
    // Real buttons, named for what each does; the focus starts on the first, and the keyboard goes in the order they are seen.
    const actions = [...must(panel(), "panel").querySelectorAll<HTMLButtonElement>(".mini-trail-where-row button")];
    expect(actions.map((b) => b.getAttribute("type"))).toEqual(["button", "button", "button", "button"]);
    expect(actions.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Open Tally in Builder", "Open the review in Creative", "Open the talk about the differences in Creative", "Compare the saved sketch with this frame",
    ]);
    expect(document.activeElement).toBe(actions[0]);
    // How the talk is going: asked once, by the talk's key alone, and said in its row.
    expect(s.ask).toHaveBeenCalledTimes(1);
    expect(s.ask).toHaveBeenCalledWith(KEY);
    await act(async () => { answer({ state: "started", cards: 5, done: 3 }); });
    expect(rows()[2]?.state).toBe("3 of 5 cards done");
    // Escape closes it and the focus goes back to the mark.
    await pressEscape();
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(button());
    expect(button().getAttribute("aria-expanded")).toBe("false");
  });

  it("live across apps: with people in the talk now, the mark shows a dot and the count, and its name and the talk's row say it", async () => {
    const s = await show([mark({ kept, talked })], { live: async () => 3 });
    await tick();
    expect(s.live).toHaveBeenCalledWith(KEY);
    const pill = must(button().querySelector<HTMLElement>(".mini-trail-live"), "live pill");
    expect(pill.textContent).toBe("3 here");
    expect(pill.dataset.app).toBe("creative");
    expect(pill.querySelector(".mini-trail-live-dot")?.getAttribute("aria-hidden")).toBe("true");
    // The words carry it, not the colour; and nothing announces each answer.
    expect(button().getAttribute("aria-label")).toBe("Made in Builder · Tally, Live in Creative · 3 here, see where this frame went");
    expect(root.querySelector("[aria-live]")).toBeNull();
    await act(async () => { button().click(); });
    await tick();
    // Opening the panel asks again, and the talk's row says it under how the talk is going.
    expect(s.live).toHaveBeenCalledTimes(2);
    const talkRow = must(panel()?.querySelector<HTMLElement>('.mini-trail-where-row[data-place="talk"]'), "talk row");
    expect(talkRow.querySelector(".mini-trail-live")?.textContent).toBe("Live in Creative · 3 here");
    expect(panel()?.querySelectorAll(".mini-trail-live")).toHaveLength(1);
    await pressEscape();
  });

  it("live across apps: with no one there, no answer or no talk, the mark says nothing more and never that nobody is there", async () => {
    for (const live of [async () => 0, async () => null, () => Promise.reject(new Error("gone"))]) {
      await show([mark({ kept, talked })], { live });
      await tick();
      expect(root.querySelector(".mini-trail-live")).toBeNull();
      expect(button().getAttribute("aria-label")).toBe("Made in Builder · Tally, see where this frame went");
      expect(root.textContent).not.toMatch(/no one|nobody|0 here/i);
      render(null, root);
    }
    // A frame with a review only has no talk to ask about.
    const s = await show([mark({ review: { title: "Sign-up idea" } })], { live: async () => 3 });
    await tick();
    expect(s.live).not.toHaveBeenCalled();
    expect(root.querySelector(".mini-trail-live")).toBeNull();
  });

  it("live in the review too: the review's row says who is in it now, by the sketch's key, and the mark says it when the talk has no one", async () => {
    const SKETCH = "sk3tchK3yABCDEFG";
    const s = await show([mark({ review: { title: "Sign-up idea", key: SKETCH } })], { reviewLive: async () => 2 });
    await tick();
    expect(s.reviewLive).toHaveBeenCalledWith(SKETCH);
    expect(must(button().querySelector<HTMLElement>(".mini-trail-live"), "live pill").textContent).toBe("2 here");
    expect(button().getAttribute("aria-label")).toBe("Made in Builder · Tally, Live in Creative · 2 here, see where this frame went");
    await act(async () => { button().click(); });
    await tick();
    expect(s.reviewLive).toHaveBeenCalledTimes(2);
    const reviewRow = must(panel()?.querySelector<HTMLElement>('.mini-trail-where-row[data-place="review"]'), "review row");
    expect(reviewRow.querySelector(".mini-trail-live")?.textContent).toBe("Live in Creative · 2 here");
    // The key is asked by, never shown.
    expect(document.body.innerHTML).not.toContain(SKETCH);
    await pressEscape();
  });

  it("live in the review too: with both live, the mark keeps one dot (the talk's) and each row says its own", async () => {
    const s = await show([mark({ kept, talked, review: { key: "sk3tchK3yABCDEFG" } })], { live: async () => 3, reviewLive: async () => 2 });
    await tick();
    expect(button().querySelectorAll(".mini-trail-live")).toHaveLength(1);
    expect(button().querySelectorAll(".mini-trail-live-dot")).toHaveLength(1);
    expect(button().querySelector(".mini-trail-live")?.textContent).toBe("3 here");
    await act(async () => { button().click(); });
    await tick();
    const said = (place: string) => panel()?.querySelector(`.mini-trail-where-row[data-place="${place}"] .mini-trail-live`)?.textContent ?? null;
    expect([said("app"), said("review"), said("talk"), said("kept")]).toEqual([null, "Live in Creative · 2 here", "Live in Creative · 3 here", null]);
    await pressEscape();
    // No one in the talk now: the mark falls back to the review's count, never "0 here".
    render(null, root);
    await show([mark({ kept, talked, review: { key: "sk3tchK3yABCDEFG" } })], { live: async () => 0, reviewLive: async () => 2 });
    await tick();
    expect(button().querySelector(".mini-trail-live")?.textContent).toBe("2 here");
    // No one in either, or no answer: nothing more, and never that nobody is there.
    render(null, root);
    await show([mark({ kept, talked, review: { key: "sk3tchK3yABCDEFG" } })], { live: async () => null, reviewLive: async () => 0 });
    await tick();
    expect(root.querySelector(".mini-trail-live")).toBeNull();
    expect(root.textContent).not.toMatch(/no one|nobody|0 here/i);
    expect(s.live).toHaveBeenCalled();
  });

  it("live in the review too: a review kept without its key, or without the way to ask, asks nothing", async () => {
    const s = await show([mark({ review: { title: "Sign-up idea" } })], { reviewLive: async () => 2 });
    await tick();
    expect(s.reviewLive).not.toHaveBeenCalled();
    render(null, root);
    const t = await show([mark({ review: { key: "sk3tchK3yABCDEFG" } })], { withWhere: false, reviewLive: async () => 2 });
    await tick();
    expect(t.reviewLive).not.toHaveBeenCalled();
    expect(root.querySelector(".mini-trail-live")).toBeNull();
  });

  it("Tab stays inside the frame's places so keyboard users can reach more than the first action", async () => {
    const s = await show([mark({ review: { title: "Sign-up idea" } })]);
    button().focus();
    await act(async () => { button().click(); });
    await tick();
    const first = actionOf("app");
    expect(document.activeElement).toBe(first);
    await act(async () => { first.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true })); });
    await tick(20);
    expect(panel()?.contains(document.activeElement)).toBe(true);
    expect(actionOf("review")).toBeTruthy();
    expect(s.open).not.toHaveBeenCalled();
    expect(s.openReview).not.toHaveBeenCalled();
    await pressEscape();
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(button());
  });

  it("each action closes the panel and does that place's one thing", async () => {
    const s = await show([mark({ kept, talked, review: {} })]);
    const press = async (place: string) => {
      await act(async () => { button().click(); });
      await tick();
      await act(async () => { actionOf(place).click(); });
      await tick(20);
      expect(panel()).toBeNull();
    };
    await press("app");
    expect(s.open).toHaveBeenCalledWith("p1");
    await press("review");
    expect(s.openReview).toHaveBeenCalledWith("f:1");
    await press("talk");
    expect(s.openTalk).toHaveBeenCalledWith("f:1");
    // Open the talk only opens it: it is not Talk it over, which may add differences.
    expect(s.talk).not.toHaveBeenCalled();
  });

  it("Compare opens the kept list in the panel's place, and closing it gives the focus back to the mark", async () => {
    await show([mark({ kept, talked, review: {} })]);
    button().focus();
    await act(async () => { button().click(); });
    await tick();
    await act(async () => { actionOf("kept").click(); });
    await tick(20);
    expect(panel()).toBeNull();
    const list = must(document.querySelector<HTMLElement>('[role="dialog"][aria-label="Saved sketch and current frame"]'), "kept list");
    expect(list.querySelector(".sketch-kept-sum")?.textContent).toBe("This frame keeps 1 of 2 sketched parts.");
    // Drawn once: the panel does not hold a copy of the list.
    expect(document.querySelectorAll(".sketch-kept-pop")).toHaveLength(1);
    expect(list.contains(document.activeElement)).toBe(true);
    await pressEscape();
    expect(document.querySelector('[aria-label="Saved sketch and current frame"]')).toBeNull();
    expect(document.activeElement).toBe(button());
  });

  it("a talk Creative says was never started is no place: its row leaves, and the focus stays in the panel", async () => {
    await show([mark({ project: undefined, talked, review: { title: "Sign-up idea" } })], { ask: async () => ({ state: "none" }) });
    await act(async () => { button().click(); });
    await tick(10);
    expect(rows().map((r) => r.place)).toEqual(["app", "review"]);
    // Where this device does not know the app, its row is words with no action, as the mark was; the focus starts on the review's Open.
    expect(rows()[0]).toEqual({ place: "app", name: "Tally", state: "Made from this frame", action: null });
    expect(document.activeElement).toBe(actionOf("review"));
  });

  it("only a review known here is enough: the panel opens with the app and the review, and asks nothing", async () => {
    const s = await show([mark({ review: {} })]);
    await act(async () => { button().click(); });
    await tick();
    expect(rows().map((r) => [r.name, r.action])).toEqual([["Tally", "Open"], ["Review of the sketch", "Open"]]);
    expect(s.ask).not.toHaveBeenCalled();
    // Pressed again, the mark closes it.
    await act(async () => { button().click(); });
    await tick(20);
    expect(panel()).toBeNull();
  });
});

// ------------------------------------------------------------------ on a board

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
function fakeCollab() {
  const kv = fakeKv();
  const scope: CollabScope = personalCollabScope("local:ws_1", { workspace: "My space" });
  const host: CollabHost = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = { scope: () => host.scope(), onScope: host.onScope, setMode: vi.fn(), room: ((name: string, opts = {}) => createCollabRoom(host, name, opts)) as MiniCollab["room"] };
  return { collab, kv };
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? (s: string) => ({ width: s.length * 7 }) : () => {}) })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const shape = (o: Partial<Shape>): Shape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 40, rot: 0, fill: "accent", stroke: "accent", ...o });
const inF = (pos: string) => ({ id: "f:1" as ShapeId, pos });
const drawn = (): Map<ShapeId, Shape> => new Map<ShapeId, Shape>([
  ["f:1" as ShapeId, shape({ kind: "frame", x: 0, y: 0, w: 360, h: 480, fill: "none", stroke: "neutral", text: "Sign-up idea" })],
  ["t:1" as ShapeId, shape({ kind: "text", parent: inF("V"), x: 20, y: 20, w: 300, fill: "none", stroke: "none", text: "Tally" })],
  ["r:1" as ShapeId, shape({ parent: inF("X"), x: 20, y: 100, fill: "none", stroke: "neutral", text: "Name" })],
  ["b:1" as ShapeId, shape({ parent: inF("W"), x: 220, y: 90, text: "Add" })],
]);
const BOARD = "p:local:ws_1|";

describe("Where this frame went, on a board (Labs, Trail)", () => {
  const root = document.createElement("div");
  document.body.append(root);
  const tick = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  let kv: ReturnType<typeof fakeKv>;
  const mount = async () => {
    const f = fakeCollab();
    const doc = transact(drawn(), madeInOps(drawn(), "f:1" as ShapeId, "Tally", 4000)).doc as Map<ShapeId, Shape>;
    const room = await f.collab.room<Shape, never>("canvas", { validate: validShape });
    await room.batch([...doc].map(([id, value]) => ({ op: "set" as const, id, value, ifSeq: 0 })));
    room.close();
    mocks.collab = f.collab;
    await act(async () => { render(<App />, root); });
    await tick(60);
  };
  const markButton = () => must(root.querySelector<HTMLButtonElement>("button.made-mark"), "mark");

  beforeEach(() => {
    mocks.listeners.clear(); mocks.params = {}; mocks.settings = { labsTrail: true }; mocks.openView.mockReset();
    kv = fakeKv(); mocks.kv = kv;
    const plan = madePlan({ doc: drawn(), board: BOARD, book: [], records: [], made: { frame: "f:1", project: "p1", name: "Tally" }, now: 4000 });
    if (!plan.ok) throw new Error(plan.reason);
    kv.store.set(TRAIL_BOOK_KEY, keepTrail([], plan.entry));
  });
  afterEach(() => { render(null, root); });

  it("a frame never sent anywhere else keeps today's mark, which opens the app", async () => {
    await mount();
    expect(markButton().getAttribute("aria-label")).toBe(madeLabel("Tally"));
  });

  it("Open on the review sends the frame's sketch again with the key it went with, so Creative opens that review", async () => {
    kv.store.set(SKETCH_REVIEWS_KEY, storedSketchReviews([{ board: BOARD, frame: "f:1", sketchKey: KEY, at: 3000, title: "Sign-up idea" }]));
    await mount();
    expect(markButton().getAttribute("aria-label")).toBe("Made in Builder · Tally, see where this frame went");
    await act(async () => { markButton().click(); });
    await tick();
    const review = must(document.querySelector<HTMLButtonElement>('.mini-trail-where-row[data-place="review"] button'), "Open");
    expect(document.querySelector('.mini-trail-where-row[data-place="review"] .mini-trail-where-name')?.textContent).toBe("Sign-up idea");
    await act(async () => { review.click(); });
    await tick(80);
    const sent = mocks.openView.mock.calls.at(-1)?.[0] as { app: string; params: { handoff: Record<string, unknown> } };
    expect(sent.app).toBe("dev.mini.creative");
    expect(sent.params.handoff).toMatchObject({ from: "canvas", kind: "review", cards: [], sketchKey: KEY });
    // The same key stays with the frame, so the app made later still carries this review.
    expect(readSketchReviews(kv.store.get(SKETCH_REVIEWS_KEY))).toEqual([expect.objectContaining({ frame: "f:1", sketchKey: KEY, title: "Sign-up idea" })]);
  });

  it("Open on the app opens it in Builder, as the mark did", async () => {
    kv.store.set(SKETCH_REVIEWS_KEY, storedSketchReviews([{ board: BOARD, frame: "f:1", sketchKey: KEY, at: 3000 }]));
    await mount();
    await act(async () => { markButton().click(); });
    await tick();
    await act(async () => { must(document.querySelector<HTMLButtonElement>('.mini-trail-where-row[data-place="app"] button'), "Open").click(); });
    await tick(60);
    // Leave as one motion: the way back also names the board it came from, in words.
    expect(mocks.openView).toHaveBeenCalledWith(expect.objectContaining({ app: "dev.mini.builder", params: { project: "p1", from: { app: "canvas", place: expect.any(String) } } }));
  });

  it("every step has its moment: the story dates the sketch's send to Builder from this device's record, the one before the app was made", async () => {
    kv.store.set(SKETCH_REVIEWS_KEY, storedSketchReviews([{ board: BOARD, frame: "f:1", sketchKey: KEY, at: 3000 }]));
    // Sent at 2000 and again at 5000, after the app was made at 4000: the story shows the send that led to the app.
    kv.store.set(SKETCH_SENT_KEY, storedSketchSent([{ board: BOARD, frame: "f:1", at: [2000, 5000] }, { board: BOARD, frame: "f:9", at: [3500] }]));
    await mount();
    await act(async () => { markButton().click(); });
    await tick();
    await act(async () => { must(document.querySelector<HTMLButtonElement>(".mini-trail-story-toggle"), "toggle").click(); });
    const steps = [...document.querySelectorAll<HTMLElement>(".mini-trail-story-step")];
    expect(steps.map((s) => s.querySelector(".mini-trail-story-text")?.textContent)).toEqual([
      "App made in Builder · Tally", "Sketch sent to Creative for review", "Sketch sent to Builder",
    ]);
    expect(steps[2]?.querySelector("time")?.getAttribute("dateTime")).toBe(new Date(2000).toISOString());
    act(() => { (document.activeElement as HTMLElement | null)?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  });

  it("with the lab off, there is no mark and no panel", async () => {
    mocks.settings = {};
    kv.store.set(SKETCH_REVIEWS_KEY, storedSketchReviews([{ board: BOARD, frame: "f:1", sketchKey: KEY, at: 3000 }]));
    await mount();
    expect(root.querySelector(".made-mark")).toBeNull();
  });
});
