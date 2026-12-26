// @vitest-environment happy-dom
// Review a sketch before it's built (Trail, Labs; docs/design/trail.md): "Start a session about this" on one frame drawn as a
// screen offers Creative a review session with the frame's parts in page order and no starting cards, since the sketch already
// shows every part. A frame of ideas, any other selection, or Canvas with the lab off sends a brainstorm with the words as cards,
// exactly as before. Pure first, then on a real board with a faked host.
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
import { toCreative } from "../src/handoff";
import { validShape, type BoxShape as Shape, type Doc, type ShapeId } from "../src/model";
import { selectionScreen } from "../src/sketchToApp";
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

const SCREEN: WorkScreen = [{ k: "heading", t: "Tally" }, { k: "field", t: "Name" }, { k: "button", t: "Add" }, { k: "field", t: "Due date" }];

describe("Start a session about a sketch, as Canvas sends it", () => {
  it("with a screen: a review, the parts in page order, no starting cards, and the way back", () => {
    const p = toCreative({ title: "Tally", items: ["Tally", "Name", "Add", "Due date"] }, "abc12345def", 1, { go: "f:1", board: "b1" }, SCREEN);
    expect(Object.keys(p.handoff)).toEqual(["v", "id", "at", "from", "title", "kind", "cards", "screen", "back"]);
    expect(p.handoff.kind).toBe("review");
    expect(p.handoff.cards).toEqual([]);
    expect(p.handoff.screen).toEqual(SCREEN);
    expect(p.handoff.title).toBe("Tally");
    expect(p.handoff.back).toEqual({ go: "f:1", board: "b1" });
  });

  it("with no screen, or an empty one: a brainstorm with the words as cards, exactly as before", () => {
    for (const screen of [undefined, null, [] as WorkScreen]) {
      const p = toCreative({ title: "Ideas", items: ["Lunch", "Walk"] }, "abc12345def", 1, null, screen);
      expect(Object.keys(p.handoff)).toEqual(["v", "id", "at", "from", "title", "kind", "cards"]);
      expect(p.handoff.kind).toBe("brainstorm");
      expect(p.handoff.cards).toEqual(["Lunch", "Walk"]);
    }
  });

  it("sends the same parts Make an app from this would, within the same limits", () => {
    const screen = must(selectionScreen(src(drawn()), ["f:1" as ShapeId]));
    expect(screen).toEqual(SCREEN);
    expect(toCreative({ title: "Tally", items: [] }, "abc12345def", 1, null, screen).handoff.screen).toBe(screen);
  });
});

describe("Start a session about a sketch, on a board (Labs, Trail)", () => {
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
  const startSession = async () => {
    await act(async () => { must(host.querySelector<HTMLButtonElement>('.bar button[aria-label="More"]'), "More").click(); });
    await tick(20);
    const row = must([...document.querySelectorAll<HTMLElement>("[role=menuitem], [role=menuitemcheckbox]")].find((b) => b.textContent?.includes("Start a session about this")), "row");
    await act(async () => { row.click(); });
    await tick(60);
    return mocks.openView.mock.calls.at(-1)?.[0] as { app: string; params: { handoff: Record<string, unknown> } };
  };

  beforeEach(() => { mocks.toast.mockReset(); mocks.openView.mockReset(); mocks.listeners.clear(); mocks.params = {}; mocks.settings = { labsTrail: true }; mocks.apps = [{ id: "dev.mini.creative", enabled: true }]; });
  afterEach(() => { render(null, host); });

  it("a frame drawn as a screen offers a review of the sketch, with no starting cards", async () => {
    await mount();
    await viewParams({ go: "f:1" });
    const sent = await startSession();
    expect(sent.app).toBe("dev.mini.creative");
    // The review follows the sketch into the app (sketchReview.test.tsx): a fresh key goes along too.
    expect(Object.keys(sent.params.handoff)).toEqual(["v", "id", "at", "from", "title", "kind", "cards", "screen", "sketchKey", "back"]);
    expect(sent.params.handoff.kind).toBe("review");
    expect(sent.params.handoff.cards).toEqual([]);
    expect(sent.params.handoff.screen).toEqual(SCREEN);
    expect(sent.params.handoff.title).toBe("Tally");
  });

  it("a frame holding a sticky starts a brainstorm with its words, as it always did", async () => {
    await mount(new Map(drawn()).set("s:1" as ShapeId, shape({ kind: "sticky", parent: inF("a"), x: 20, y: 320, w: 200, h: 120, text: "Make it calm" })));
    await viewParams({ go: "f:1" });
    const sent = await startSession();
    expect(Object.keys(sent.params.handoff)).toEqual(["v", "id", "at", "from", "title", "kind", "cards", "back"]);
    expect(sent.params.handoff.kind).toBe("brainstorm");
    expect(sent.params.handoff.cards).toContain("Make it calm");
  });

  it("with the lab off, nothing changes: a brainstorm with the words as cards, no screen", async () => {
    mocks.settings = {};
    await mount();
    await viewParams({ go: "f:1" });
    const sent = await startSession();
    expect(Object.keys(sent.params.handoff)).toEqual(["v", "id", "at", "from", "title", "kind", "cards", "back"]);
    expect(sent.params.handoff.kind).toBe("brainstorm");
    expect(sent.params.handoff.cards).toEqual(["Tally", "Name", "Add", "Due date"]);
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
