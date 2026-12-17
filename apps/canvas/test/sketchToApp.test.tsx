// @vitest-environment happy-dom
// Make an app from a sketch (Trail, Labs): a frame drawn as a screen (texts and boxes only) goes to Builder with its parts in page
// order beside the prompt, and the prompt lists them in that order. A frame of ideas, or Canvas with the lab off, sends exactly
// what it always did. Pure first, then on a real board with a faked host.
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
import { createCollabRoom, readWorkScreen, type CollabHost, type CollabRoomOptions, type MiniCollab, type WorkScreen } from "@mini/sdk";
import { App } from "../src/App";
import { SEND_LIMITS, sketchPrefill, toBuilder } from "../src/handoff";
import { validShape, type BoxShape as Shape, type Doc, type ShapeId } from "../src/model";
import { SKETCH_SEND_LIMITS, selectionScreen } from "../src/sketchToApp";
import { Layout } from "../src/spatial";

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
const src = (doc: Doc) => { const l = new Layout(doc); return { doc, tree: l.tree, bounds: (id: ShapeId) => l.bounds(id) }; };

describe("A sketch of a screen, as Canvas reads a selection", () => {
  it("reads one frame of texts and boxes as parts in page order: rows top to bottom, a row left to right, empty words left out", () => {
    expect(selectionScreen(src(drawn()), ["f:1" as ShapeId])).toEqual([
      { k: "heading", t: "Tally" }, { k: "field", t: "Name" }, { k: "button", t: "Add" }, { k: "field", t: "Due date" },
    ]);
  });

  it("is no sketch for anything else: a frame with a sticky or another shape, more than one shape, an empty frame, no words", () => {
    const sticky = new Map(drawn()).set("s:1" as ShapeId, shape({ kind: "sticky", parent: inF("a"), x: 20, y: 300, fill: "accent", text: "Idea" }));
    expect(selectionScreen(src(sticky), ["f:1" as ShapeId])).toBeNull();
    const ellipse = new Map(drawn()).set("e:1" as ShapeId, shape({ kind: "ellipse", parent: inF("a"), text: "Dot" }));
    expect(selectionScreen(src(ellipse), ["f:1" as ShapeId])).toBeNull();
    expect(selectionScreen(src(drawn()), ["f:1", "b:1"] as ShapeId[])).toBeNull();
    expect(selectionScreen(src(drawn()), ["b:1" as ShapeId])).toBeNull();
    const empty = new Map<ShapeId, Shape>([["f:1" as ShapeId, shape({ kind: "frame", text: "Empty" })]]);
    expect(selectionScreen(src(empty), ["f:1" as ShapeId])).toBeNull();
    const blank = new Map<ShapeId, Shape>([["f:1" as ShapeId, shape({ kind: "frame", text: "Blank" })], ["r:1" as ShapeId, shape({ parent: inF("V"), text: " " })]]);
    expect(selectionScreen(src(blank), ["f:1" as ShapeId])).toBeNull();
  });

  it("leaves out a part dimmed as not in the app now, and keeps to 40 parts of 60 characters", () => {
    const dimmed = new Map(drawn()).set("b:1" as ShapeId, shape({ parent: inF("W"), x: 220, y: 90, text: "Add", notInApp: { at: 5 } }));
    expect(selectionScreen(src(dimmed), ["f:1" as ShapeId])?.map((p) => p.t)).toEqual(["Tally", "Name", "Due date"]);
    const many = new Map<ShapeId, Shape>([["f:1" as ShapeId, shape({ kind: "frame", w: 360, h: 5000, text: "Long" })]]);
    for (let i = 0; i < 50; i++) many.set(`r:${i + 1}` as ShapeId, shape({ parent: inF(`a${String(i).padStart(2, "0")}`), x: 20, y: 20 + i * 60, text: `${i} ${"word ".repeat(20)}` }));
    const out = must(selectionScreen(src(many), ["f:1" as ShapeId]));
    expect(out).toHaveLength(SKETCH_SEND_LIMITS.parts);
    expect(out[0]?.t.startsWith("0 ")).toBe(true);
    expect(out.every((p) => p.t.length <= SKETCH_SEND_LIMITS.words)).toBe(true);
    // What Canvas sends, Builder reads whole: every part is one it takes.
    expect(readWorkScreen(out)).toEqual(out);
  });
});

describe("Make an app from a sketch, as Canvas sends it", () => {
  const screen: WorkScreen = [{ k: "heading", t: "Tally" }, { k: "field", t: "Name" }, { k: "button", t: "Add" }];
  it("lists the parts in order in the prompt, in place of what it should cover, and sends them beside it", () => {
    expect(sketchPrefill("Tally", screen)).toBe('Make an app for "Tally". In this order, top to bottom:\n- Heading “Tally”\n- Field “Name”\n- Button “Add”');
    const p = toBuilder({ title: "Tally", items: ["Tally", "Name", "Add"] }, "abc12345def", 1, { go: "f:1" }, screen);
    expect(Object.keys(p.handoff)).toEqual(["v", "id", "at", "from", "title", "prefill", "screen", "back"]);
    expect(p.handoff.screen).toEqual(screen);
    expect(p.handoff.prefill).not.toContain("It should cover");
    // No screen, or an empty one: exactly as before.
    expect(Object.keys(toBuilder({ title: "T", items: ["a"] }, "abc12345def", 1, null, null).handoff)).toEqual(["v", "id", "at", "from", "title", "prefill"]);
    expect(Object.keys(toBuilder({ title: "T", items: ["a"] }, "abc12345def", 1, null, []).handoff)).toEqual(["v", "id", "at", "from", "title", "prefill"]);
  });

  it("keeps the prompt within Builder's 2000 characters with whole lines, and counts what did not fit", () => {
    const long: WorkScreen = Array.from({ length: 40 }, (_, i) => ({ k: "field", t: `${String(i).padStart(2, "0")} ${"x".repeat(56)}` }));
    const text = sketchPrefill("T".repeat(120), long);
    expect(text.length).toBeLessThanOrEqual(SEND_LIMITS.prefill);
    const lines = text.split("\n");
    expect(lines.at(-1)).toMatch(/^- and \d+ more parts$/);
    expect(lines.slice(1, -1).every((l) => /^- Field “\d\d x{56}”$/.test(l))).toBe(true);
    expect(lines.length - 2 + Number(lines.at(-1)?.match(/\d+/)?.[0])).toBe(40);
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

const FROM_BUILDER: WorkScreen = [{ k: "heading", t: "Launch tracker" }, { k: "field", t: "Launch name" }, { k: "button", t: "Sign up" }];
const builderSent = () => ({
  handoff: {
    v: 1, id: "bld12345abc", at: Date.now(), from: "builder", title: "Launch tracker", about: "Track launches",
    groups: [{ title: "Headings", items: ["Launch tracker"] }, { title: "Buttons", items: ["Sign up"] }, { title: "Fields", items: ["Launch name"] }],
    screen: FROM_BUILDER, back: { project: "p1" },
  },
});

describe("Make an app from a sketch, on a board (Labs, Trail)", () => {
  const host = document.createElement("div");
  document.body.append(host);
  let f: ReturnType<typeof fakeCollab>;
  const tick = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const viewParams = async (args: unknown) => {
    await act(async () => { for (const cb of mocks.listeners.get("command") ?? []) cb({ name: "view.params", args }); });
    await tick(60);
  };
  const mount = async (doc: ReadonlyMap<ShapeId, Shape> = drawn()) => {
    f = fakeCollab(SCOPE);
    const r = await f.collab.room<Shape, never>("canvas", { validate: validShape });
    await r.batch([...doc].map(([id, value]) => ({ op: "set" as const, id, value, ifSeq: 0 })));
    r.close();
    mocks.collab = f.collab; mocks.kv = fakeKv();
    await act(async () => { render(<App />, host); });
    await tick(60);
  };
  const board = async () => {
    const c = await f.collab.room<Shape, never>("canvas", { validate: validShape });
    try { return new Map(c.entries().map((e) => [e.id as ShapeId, e.value as Shape])); } finally { c.close(); }
  };
  const makeApp = async () => {
    await act(async () => { must(host.querySelector<HTMLButtonElement>('.bar button[aria-label="More"]'), "More").click(); });
    await tick(20);
    const row = must([...document.querySelectorAll<HTMLElement>("[role=menuitem], [role=menuitemcheckbox]")].find((b) => b.textContent?.includes("Make an app from this")), "row");
    await act(async () => { row.click(); });
    await tick(60);
    return mocks.openView.mock.calls.at(-1)?.[0] as { app: string; params: { handoff: Record<string, unknown> } };
  };
  const selected = () => host.querySelector("canvas")?.getAttribute("aria-label");

  beforeEach(() => { mocks.toast.mockReset(); mocks.openView.mockReset(); mocks.listeners.clear(); mocks.params = {}; mocks.settings = { labsTrail: true }; mocks.apps = [{ id: "dev.mini.builder", enabled: true }]; });
  afterEach(() => { render(null, host); });

  it("sends a frame drawn as a screen with its parts in page order, and the prompt lists them", async () => {
    await mount();
    await viewParams({ go: "f:1" });
    expect(selected()).toMatch(/1 selected$/);
    const sent = await makeApp();
    expect(sent.app).toBe("dev.mini.builder");
    expect(Object.keys(sent.params.handoff)).toEqual(["v", "id", "at", "from", "title", "prefill", "screen", "back"]);
    expect(sent.params.handoff.screen).toEqual([{ k: "heading", t: "Tally" }, { k: "field", t: "Name" }, { k: "button", t: "Add" }, { k: "field", t: "Due date" }]);
    expect(sent.params.handoff.prefill).toBe('Make an app for "Tally". In this order, top to bottom:\n- Heading “Tally”\n- Field “Name”\n- Button “Add”\n- Field “Due date”');
  });

  it("a frame holding a sticky sends what it always did", async () => {
    await mount(new Map(drawn()).set("s:1" as ShapeId, shape({ kind: "sticky", parent: inF("a"), x: 20, y: 320, w: 200, h: 120, text: "Make it calm" })));
    await viewParams({ go: "f:1" });
    const sent = await makeApp();
    expect(Object.keys(sent.params.handoff)).toEqual(["v", "id", "at", "from", "title", "prefill", "back"]);
    expect(String(sent.params.handoff.prefill)).toMatch(/^Make an app for "Tally"\. It should cover:\n- /);
  });

  it("with the lab off, nothing changes: no screen, the usual prompt", async () => {
    mocks.settings = {};
    await mount();
    await viewParams({ go: "f:1" });
    const sent = await makeApp();
    expect(Object.keys(sent.params.handoff)).toEqual(["v", "id", "at", "from", "title", "prefill", "back"]);
    expect(String(sent.params.handoff.prefill)).toMatch(/It should cover:/);
  });

  it("a Screen frame Builder put on the board goes back as the same parts, in the same order", async () => {
    await mount(new Map());
    await viewParams(builderSent());
    const shapes = await board();
    const frame = must([...shapes].find(([, s]) => s.kind === "frame")?.[0], "Screen frame");
    await viewParams({ go: frame });
    expect(selected()).toMatch(/1 selected$/);
    const sent = await makeApp();
    expect(sent.params.handoff.screen).toEqual(FROM_BUILDER);
    expect(sent.params.handoff.title).toBe("Screen");
  });
});
