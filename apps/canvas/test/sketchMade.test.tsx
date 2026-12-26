// @vitest-environment happy-dom
// The sketch knows its app (Trail, Labs): a frame a person drew went to Builder with "Make an app from this"; Builder says which app
// it became (`made` on `work.feedback.canvas`, 1.5), and Canvas keeps that frame as the app's sketch, exactly as it keeps a "Screen"
// Builder drew: its changes come home, Update keeps it in step, a quiet mark below it opens the app, and Put on a board from that
// app brings the same frame in step instead of drawing a second. Pure first, then on a board with a faked host.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";
import { keepTrail } from "@mini/kit";
import type { WorkScreen } from "@mini/sdk";

const mocks = vi.hoisted(() => ({
  collab: undefined as unknown, kv: undefined as unknown, params: {} as unknown, openView: vi.fn(),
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
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: (o: unknown) => mocks.openView(o) },
    activeInterval: () => () => {},
  },
}));
import { createCollabRoom, type CollabHost, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import { INSTEP_KEY, readInStep } from "../src/boardInStep";
import { madeInOps } from "../src/madeIn";
import { madeLabel, madeWords } from "../src/MadeMark";
import { transact, validShape, type BoxShape as Shape, type Doc, type ShapeId } from "../src/model";
import { sketchInStepPlan } from "../src/screenSketch";
import { sketchChanges } from "../src/sketchChanges";
import { Layout } from "../src/spatial";
import { heldSketch, madeKey, madeMarks, madePlan, type MadeInput } from "../src/sketchMade";
import { readBook, TRAIL_BOOK_KEY } from "../src/trail";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}
const shape = (o: Partial<Shape>): Shape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 40, rot: 0, fill: "accent", stroke: "accent", ...o });
const inF = (pos: string) => ({ id: "f:1" as ShapeId, pos });

/** A screen drawn by hand: a title, a field and a button side by side, a second field under them; and a sticky beside it. */
const drawn = (): Map<ShapeId, Shape> => new Map<ShapeId, Shape>([
  ["f:1" as ShapeId, shape({ kind: "frame", x: 0, y: 0, w: 360, h: 480, fill: "none", stroke: "neutral", text: "Tally" })],
  ["b:1" as ShapeId, shape({ parent: inF("W"), x: 220, y: 90, text: "Add" })],
  ["r:1" as ShapeId, shape({ parent: inF("X"), x: 20, y: 100, fill: "none", stroke: "neutral", text: "Name" })],
  ["t:1" as ShapeId, shape({ kind: "text", parent: inF("V"), x: 20, y: 20, w: 300, fill: "none", stroke: "none", text: "  Tally\n" })],
  ["r:2" as ShapeId, shape({ parent: inF("Y"), x: 20, y: 200, fill: "none", stroke: "neutral", text: "Due date" })],
  ["s:1" as ShapeId, shape({ kind: "sticky", x: 500, y: 0, w: 160, h: 160, fill: "progress", stroke: "none", text: "An idea" })],
]);
const BOARD = "p:local:ws_1|";
/** The same screen, its frame marked on the board as made into Tally (as another person's device would see it). */
const madeBoard = (): Map<ShapeId, Shape> => transact(drawn(), madeInOps(drawn(), "f:1" as ShapeId, "Tally", 4000)).doc as Map<ShapeId, Shape>;
const input = (o: Partial<MadeInput> = {}): MadeInput => ({
  doc: drawn(), board: BOARD, book: [], records: [], made: { frame: "f:1", project: "p1", name: "Tally" }, now: 5000, ...o,
});

describe("The sketch knows its app, as Canvas plans it", () => {
  it("keeps the frame as the app's sketch: parts by kind and words in page order, the same record a Builder sketch has", () => {
    const plan = madePlan(input());
    if (!plan.ok) throw new Error(plan.reason);
    expect(plan.record).toEqual({
      key: madeKey(BOARD, "p1"), frames: [["f:1", "Tally"]], notes: [],
      sketch: { frame: "f:1", parts: [["t:1", "heading", "Tally"], ["b:1", "button", "Add"], ["r:1", "field", "Name"], ["r:2", "field", "Due date"]] },
    });
    expect(plan.entry).toEqual({ key: `${BOARD}#made.p1`, ids: ["f:1"], trail: [{ from: "builder", title: "Tally", at: 5000, back: { project: "p1" } }] });
    // What it keeps reads back whole.
    expect(readInStep({ v: 1, arrivals: [plan.record] })).toEqual([plan.record]);
  });

  it("refuses politely: no such shape, a shape that is not a frame, more than one, or a frame with nothing to keep", () => {
    expect(madePlan(input({ made: { frame: "f:9", project: "p1", name: "Tally" } }))).toEqual({ ok: false, reason: "missing" });
    expect(madePlan(input({ made: { frame: "s:1", project: "p1", name: "Tally" } }))).toEqual({ ok: false, reason: "not-frame" });
    expect(madePlan(input({ made: { frame: "f:1,s:1", project: "p1", name: "Tally" } }))).toEqual({ ok: false, reason: "missing" });
    const bare = new Map<ShapeId, Shape>([["f:1" as ShapeId, shape({ kind: "frame", w: 300, h: 300, fill: "none", stroke: "neutral", text: "Empty" })]]);
    expect(madePlan(input({ doc: bare }))).toEqual({ ok: false, reason: "empty" });
  });

  it("told twice, keeps the record it has (changes drawn since are still measured from it), and the name follows the app's", () => {
    const first = madePlan(input());
    if (!first.ok) throw new Error(first.reason);
    const moved = transact(drawn(), [{ op: "create", id: "r:9" as ShapeId, shape: shape({ parent: inF("Z"), x: 20, y: 300, fill: "none", stroke: "neutral", text: "Notes" }) }]).doc;
    const again = madePlan(input({ doc: moved, book: [first.entry], records: [first.record], made: { frame: "f:1", project: "p1", name: "Tally 2" }, now: 6000 }));
    if (!again.ok) throw new Error(again.reason);
    expect(again.record).toEqual(first.record);
    expect(again.entry.trail.at(-1)).toEqual({ from: "builder", title: "Tally 2", at: 6000, back: { project: "p1" } });
  });

  it("right after, nothing reads as changed; Update keeps that same frame in step, adding no second frame", () => {
    const plan = madePlan(input());
    if (!plan.ok) throw new Error(plan.reason);
    const doc: Doc = drawn();
    expect(sketchChanges({ doc, record: plan.record, board: BOARD, at: 5000 })).toEqual([]);
    const screen: WorkScreen = [{ k: "heading", t: "Tally" }, { k: "field", t: "Name" }, { k: "button", t: "Add" }, { k: "field", t: "Due date" }, { k: "button", t: "Export" }];
    let n = 0;
    const l = new Layout(doc);
    const step = must(sketchInStepPlan({
      doc, tree: l.tree, bounds: (id) => l.bounds(id), ids: plan.entry.ids ?? [], key: plan.record.key, record: plan.record,
      outline: { title: "Tally", groups: [] }, screen, nextId: () => `n:${++n}` as ShapeId, now: 7000,
    }));
    const after = transact(doc, step.ops).doc;
    expect([...after.values()].filter((s) => s.kind === "frame")).toHaveLength(1);
    expect(step.added).toHaveLength(1);
    expect(step.gone).toHaveLength(0);
    expect(step.frames).toHaveLength(0);
    const added = must([...after.values()].find((s) => s.text === "Export"), "Export");
    expect(added.parent.id).toBe("f:1");
  });

  it("shows one mark per frame that says so; a way to the app only from this board's book; none for a frame that is gone", () => {
    const plan = madePlan(input());
    if (!plan.ok) throw new Error(plan.reason);
    const doc = transact(drawn(), madeInOps(drawn(), "f:1" as ShapeId, "Tally", 5000)).doc;
    expect(madeMarks([plan.entry], BOARD, doc)).toEqual([{ frame: "f:1", app: "Tally", project: "p1", at: 5000 }]);
    expect(madeMarks([plan.entry], "p:local:ws_1|copy-1", doc)).toEqual([{ frame: "f:1", app: "Tally", at: 5000 }]);
    // The device's book alone shows nothing: the frame itself has to say so.
    expect(madeMarks([plan.entry], BOARD, drawn())).toEqual([]);
    const gone = new Map(doc);
    gone.delete("f:1" as ShapeId);
    expect(madeMarks([plan.entry], BOARD, gone)).toEqual([]);
    expect(heldSketch([plan.entry], [plan.record], doc, BOARD, "p1")?.frame).toBe("f:1");
    expect(heldSketch([plan.entry], [plan.record], doc, BOARD, "p2")).toBeNull();
    expect(heldSketch([plan.entry], [plan.record], gone, BOARD, "p1")).toBeNull();
    expect(madeLabel("Tally")).toBe("Made in Builder · Tally, open it in Builder");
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
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? (s: string) => ({ width: s.length * 7 }) : () => {}) })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const SCREEN: WorkScreen = [{ k: "heading", t: "Tally" }, { k: "field", t: "Name" }, { k: "button", t: "Add" }, { k: "field", t: "Due date" }, { k: "button", t: "Export" }];
const GROUPS = [{ title: "Headings", items: ["Tally"] }, { title: "Buttons", items: ["Add", "Export"] }, { title: "Fields", items: ["Name", "Due date"] }];

describe("The sketch knows its app, on a board (Labs, Trail)", () => {
  const root = document.createElement("div");
  document.body.append(root);
  const tick = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  let f: ReturnType<typeof fakeCollab>;
  let appKv: ReturnType<typeof fakeKv>;
  let l: ReturnType<typeof fakeLink>;
  const mount = async (shapes: Map<ShapeId, Shape> = drawn()) => {
    const r = await f.collab.room<Shape, never>("canvas", { validate: validShape });
    await r.batch([...shapes].map(([id, value]) => ({ op: "set" as const, id, value, ifSeq: 0 })));
    r.close();
    await act(async () => { render(<App />, root); });
    await tick(60);
  };
  const board = async () => {
    const c = await f.collab.room<Shape, never>("canvas", { validate: validShape });
    try { return new Map(c.entries().map((e) => [e.id as ShapeId, e.value as Shape])); } finally { c.close(); }
  };
  const call = async (name: string, args: unknown) => {
    const served = must(l.served.get("work.feedback.canvas"), "provider");
    let out: unknown;
    await act(async () => { out = await served.onCall?.(name, args, { appId: "dev.mini.builder" }); });
    await tick(60);
    return out;
  };
  const made = (o: Record<string, unknown> = {}) => call("made", { frame: "f:1", project: "p1", name: "Tally", ...o });
  const mark = () => root.querySelector<HTMLButtonElement>("button.made-mark");

  beforeEach(() => {
    mocks.listeners.clear(); mocks.params = {}; mocks.settings = { labsTrail: true }; mocks.openView.mockReset();
    f = fakeCollab();
    mocks.collab = f.collab; appKv = fakeKv(); mocks.kv = appKv;
    l = fakeLink(); mocks.link = l.link;
  });
  afterEach(() => { render(null, root); });

  it("keeps the frame Builder names, then shows a quiet mark that is a real button and opens the app", async () => {
    await mount();
    expect(l.served.get("work.feedback.canvas")?.features).toContain("made");
    expect(mark()).toBeNull();
    expect(await made()).toEqual({ ok: true });
    const records = readInStep(appKv.store.get(INSTEP_KEY));
    const record = must(records.find((r) => r.key === madeKey(BOARD, "p1")), "record");
    expect(record.sketch?.parts.map(([, k, w]) => `${k} ${w}`)).toEqual(["heading Tally", "button Add", "field Name", "field Due date"]);
    expect(readBook(appKv.store.get(TRAIL_BOOK_KEY)).at(-1)?.trail.at(-1)).toMatchObject({ from: "builder", title: "Tally", back: { project: "p1" } });
    // On the board only the frame changed: it now says which app it became (the app's name and when; no project, no person).
    const after = await board();
    const { madeIn, sketched, ...frame } = must(after.get("f:1" as ShapeId), "frame");
    expect(madeIn).toEqual({ app: "builder", name: "Tally", at: expect.any(Number) });
    // With the first mark the frame keeps its parts as drawn (The board remembers the sketch, sketchKept.ts).
    expect(sketched).toEqual([{ k: "heading", t: "Tally" }, { k: "button", t: "Add" }, { k: "field", t: "Name" }, { k: "field", t: "Due date" }]);
    expect(new Map([...after, ["f:1" as ShapeId, frame]])).toEqual(drawn());

    const button = must(mark(), "mark");
    expect(button.getAttribute("type")).toBe("button");
    expect(button.getAttribute("aria-label")).toBe("Made in Builder · Tally, open it in Builder");
    expect(button.textContent).toBe(madeWords("Tally"));
    expect(button.closest(".pin-at")?.getAttribute("data-frame")).toBe("f:1");
    await act(async () => { button.click(); });
    await tick(40);
    // Leave as one motion: the way back also names the board it came from, in words.
    expect(mocks.openView).toHaveBeenCalledWith(expect.objectContaining({ app: "dev.mini.builder", params: { project: "p1", from: { app: "canvas", place: expect.any(String) } } }));
  });

  it("refuses politely a frame that is not there, a shape that is not a frame, and a board that is not open here; keeps nothing", async () => {
    await mount();
    expect(await made({ frame: "f:9" })).toEqual({ ok: false });
    expect(await made({ frame: "s:1" })).toEqual({ ok: false });
    expect(await made({ board: "copy-1" })).toEqual({ ok: false });
    // Args beyond the app's words are not read at all.
    expect(await made({ by: "Asha" })).toEqual({ ok: false });
    expect(appKv.store.get(INSTEP_KEY)).toBeUndefined();
    expect(appKv.store.get(TRAIL_BOOK_KEY)).toBeUndefined();
    expect(mark()).toBeNull();
  });

  it("Put on a board from that app brings the same frame in step: no second Screen, the person's frame keeps its place", async () => {
    await mount();
    expect(await made()).toEqual({ ok: true });
    const before = await board();
    await act(async () => {
      for (const cb of mocks.listeners.get("command") ?? []) {
        cb({ name: "view.params", args: { handoff: { v: 1, id: "bld12345abc", at: Date.now(), from: "builder", title: "Tally", groups: GROUPS, screen: SCREEN, back: { project: "p1" } } } });
      }
    });
    await tick(120);
    const after = await board();
    expect([...after.values()].filter((s) => s.kind === "frame")).toHaveLength(1);
    expect(after.get("f:1" as ShapeId)?.x).toBe(before.get("f:1" as ShapeId)?.x);
    expect(after.get("f:1" as ShapeId)?.y).toBe(before.get("f:1" as ShapeId)?.y);
    const added = must([...after.values()].find((s) => s.text === "Export"), "Export");
    expect(added.parent.id).toBe("f:1");
    expect(after.size).toBe(before.size + 1);
    // And Builder's Update works on it as on a sketch it drew.
    expect(await call("update", { project: "p1", outline: { title: "Tally", groups: GROUPS }, screen: SCREEN.slice(0, 4) })).toEqual({ ok: true, added: 0, gone: 1 });
    expect([...(await board()).values()].find((s) => s.text === "Export")?.notInApp).toEqual({ at: expect.any(Number) });
  });

  it("with the lab off, `made` is not offered and nothing shows, even on a frame that says it was made", async () => {
    mocks.settings = { labsTrail: false };
    await mount(madeBoard());
    expect(l.served.get("work.feedback.canvas")?.features ?? []).not.toContain("made");
    expect(mark()).toBeNull();
    expect(root.querySelector(".made-mark")).toBeNull();
  });

  it("everyone on the board sees the mark: as plain words where this device was not told", async () => {
    // Another person's device: the frame says so on the board, and this device's book knows nothing of it.
    await mount(madeBoard());
    expect(mark()).toBeNull();
    const words = must(root.querySelector<HTMLElement>(".made-mark-words"), "words");
    expect(words.tagName).toBe("SPAN");
    expect(words.textContent).toBe("Made in Builder · Tally");
    expect(words.getAttribute("role")).toBeNull();
    expect(words.closest(".pin-at")?.getAttribute("data-frame")).toBe("f:1");
    expect(root.querySelector(".made-pins button")).toBeNull();
  });

  it("on the device Builder told, its book knows the app's project, so the same mark opens the app", async () => {
    const plan = madePlan(input({ now: 4000 }));
    if (!plan.ok) throw new Error(plan.reason);
    appKv.store.set(TRAIL_BOOK_KEY, keepTrail([], plan.entry));
    await mount(madeBoard());
    const button = must(mark(), "mark");
    expect(button.getAttribute("aria-label")).toBe(madeLabel("Tally"));
    expect(root.querySelector(".made-mark-words")).toBeNull();
    await act(async () => { button.click(); });
    await tick(40);
    // Leave as one motion: the way back also names the board it came from, in words.
    expect(mocks.openView).toHaveBeenCalledWith(expect.objectContaining({ app: "dev.mini.builder", params: { project: "p1", from: { app: "canvas", place: expect.any(String) } } }));
  });

  it("the board remembers the sketch: after an Update the mark gains one line that opens the saved sketch and current frame", async () => {
    await mount();
    expect(await made()).toEqual({ ok: true });
    const kept = (await board()).get("f:1" as ShapeId)?.sketched;
    expect(kept).toHaveLength(4);
    // Right after, the frame shows exactly the sketch: nothing to say.
    expect(root.querySelector(".sketch-kept")).toBeNull();
    // The app dropped "Due date" and added "Export".
    const drop = [{ k: "heading", t: "Tally" }, { k: "button", t: "Add" }, { k: "field", t: "Name" }, { k: "button", t: "Export" }];
    expect(await call("update", { project: "p1", outline: { title: "Tally", groups: GROUPS }, screen: drop })).toEqual({ ok: true, added: 1, gone: 1 });
    const line = must(root.querySelector<HTMLButtonElement>("button.sketch-kept"), "line");
    expect(line.textContent).toBe("Keeps 3 of 4 sketched parts, adds 1");
    expect(line.getAttribute("aria-label")).toBe("Keeps 3 of 4 sketched parts, adds 1, compare the saved sketch with this frame");
    expect(line.getAttribute("aria-expanded")).toBe("false");
    expect(line.closest(".pin-at")?.getAttribute("data-frame")).toBe("f:1");
    // Opened: the sketch part for part, states in words, then what the app added.
    line.focus();
    await act(async () => { line.click(); });
    await tick(40);
    const pop = must(document.querySelector<HTMLElement>('[role="dialog"][aria-label="Saved sketch and current frame"]'), "panel");
    expect(line.getAttribute("aria-expanded")).toBe("true");
    expect(pop.querySelector(".sketch-kept-source")?.textContent).toContain("It doesn’t check the live Builder app.");
    expect(pop.querySelector(".sketch-kept-sum")?.textContent).toBe("This frame keeps 3 of 4 sketched parts, and adds 1 part that isn't in the sketch.");
    const rows = [...pop.querySelectorAll(".sketch-kept-row")].map((r) => `${r.querySelector(".sketch-kept-words")?.textContent} / ${r.querySelector(".sketch-kept-meta")?.textContent}`);
    expect(rows).toEqual([
      "Tally / Heading · In this frame", "Add / Button · In this frame", "Name / Field · In this frame", "Due date / Field · Not in the current sketch",
      "Export / Button · Only in this frame",
    ]);
    // Its one action is Talk it over (talkOver.ts); the list itself only reads.
    expect([...pop.querySelectorAll("button")].map((b) => b.textContent?.trim())).toEqual(["Talk it over"]);
    // Escape closes it, and the focus goes back to the line.
    await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await tick(40);
    expect(document.querySelector('[aria-label="Saved sketch and current frame"]')).toBeNull();
    expect(document.activeElement).toBe(root.querySelector("button.sketch-kept"));
    // A later Update never rewrites what was first drawn.
    expect(await call("update", { project: "p1", outline: { title: "Tally", groups: GROUPS }, screen: SCREEN })).toMatchObject({ ok: true });
    expect((await board()).get("f:1" as ShapeId)?.sketched).toEqual(kept);
    expect(root.querySelector(".sketch-kept")?.textContent).toBe("Keeps all 4 sketched parts, adds 1");
  });

  it("everyone on the board sees the line, also where the mark is words only; with the lab off, nothing new", async () => {
    // Another person's device: the frame keeps its sketch, and the app no longer has "Due date".
    const doc = transact(drawn(), [
      ...madeInOps(drawn(), "f:1" as ShapeId, "Tally", 4000, [{ k: "heading", t: "Tally" }, { k: "button", t: "Add" }, { k: "field", t: "Name" }, { k: "field", t: "Due date" }]),
      { op: "update", id: "r:2" as ShapeId, patch: { notInApp: { at: 4500 } } },
    ]).doc as Map<ShapeId, Shape>;
    await mount(doc);
    expect(root.querySelector(".made-mark-words")).not.toBeNull();
    expect(must(root.querySelector<HTMLButtonElement>("button.sketch-kept"), "line").textContent).toBe("Keeps 3 of 4 sketched parts");
    render(null, root);
    mocks.settings = { labsTrail: false };
    await act(async () => { render(<App />, root); });
    await tick(60);
    expect(root.querySelector(".sketch-kept")).toBeNull();
    expect(root.querySelector(".made-mark")).toBeNull();
  });

  it("told again with the app's new name, the frame's mark follows it for everyone", async () => {
    await mount();
    expect(await made()).toEqual({ ok: true });
    expect(await made({ name: "Tally Pro" })).toEqual({ ok: true });
    expect((await board()).get("f:1" as ShapeId)?.madeIn).toEqual({ app: "builder", name: "Tally Pro", at: expect.any(Number) });
    expect(must(mark(), "mark").textContent).toBe(madeWords("Tally Pro"));
  });
});
