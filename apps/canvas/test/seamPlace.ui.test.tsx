// @vitest-environment happy-dom
// Living seams, round sixteen: a copy or drag from the Canvas names the shape it came from (and a copy board), ids only, and
// "Go to where it came from" hands that place back as view params: the real Canvas selects the shape and brings it into
// view, never writing to the board. A personal canvas (its room in the collab host's own kv) is real; the host is faked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";
import { parseSeamPlace } from "@mini/types/seam";
import { makeSeam } from "@mini/sdk/seam";

const mocks = vi.hoisted(() => ({
  collab: undefined as unknown, kv: undefined as unknown, toast: vi.fn(), seam: undefined as unknown,
  listeners: new Map<string, (data: unknown) => void>(), params: {} as Record<string, unknown>,
}));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    get collab() { return mocks.collab; }, get kv() { return mocks.kv; }, get messages() { return undefined; }, get context() { return { workspace: "local:ws_1" }; },
    get seam() { return mocks.seam; }, get view() { return { params: mocks.params }; }, settings: {},
    on: (event: string, cb: (data: unknown) => void) => { mocks.listeners.set(event, cb); return () => { mocks.listeners.delete(event); }; },
    ui: { setTitle: vi.fn(), toast: (t: string) => mocks.toast(t), openView: vi.fn() },
    activeInterval: () => () => {},
  },
}));
import { createCollabRoom, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import { validShape, type BoxShape as Shape } from "../src/model";
import { canvasPlace, placeSeams, seamShape, shapeOfToken, shapeToken } from "../src/seams";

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

describe("the Canvas's seam place, by itself", () => {
  it("writes a shape id with a dot for its colon, both ways, and nothing else", () => {
    expect(shapeToken("abc:12")).toBe("abc.12");
    expect(shapeOfToken("abc.12")).toBe("abc:12");
    expect(shapeToken("words here")).toBeNull();
    expect(shapeOfToken("abc:12")).toBeNull();
    expect(shapeOfToken("../etc.1")).toBeNull();
  });

  it("names the shape and a copy board, ids only, or nothing without a shape", () => {
    expect(canvasPlace({ board: null, shape: "abc:12" })).toEqual({ shape: "abc.12" });
    const onCopy = canvasPlace({ board: "canvas.copy.3f2a-9b", shape: "abc:12" });
    expect(onCopy).toEqual({ board: "canvas.copy.3f2a-9b", shape: "abc.12" });
    expect(parseSeamPlace(onCopy)).toEqual(onCopy); // the bridge keeps it as it is
    expect(canvasPlace({ board: "canvas.copy.3f2a-9b", shape: null })).toBeNull();
    expect(canvasPlace(null)).toBeNull();
  });

  it("reads a handed-back place against the board open here, and leaves other params alone", () => {
    expect(seamShape({ shape: "abc.12" }, null)).toBe("abc:12");
    expect(seamShape({ board: "canvas.copy.x", shape: "abc.12" }, "canvas.copy.x")).toBe("abc:12");
    expect(seamShape({ board: "canvas.copy.x", shape: "abc.12" }, null)).toBe("elsewhere");
    expect(seamShape({ shape: "abc.12" }, "canvas.copy.x")).toBe("elsewhere");
    expect(seamShape({ chat: true }, null)).toBeNull();
    expect(seamShape({ board: "canvas.copy.x" }, "canvas.copy.x")).toBeNull();
  });

  it("is said through mini.seam.place and stops; nothing on an SDK without seams", () => {
    const seam = makeSeam(() => {}, () => 0, () => document);
    const stop = placeSeams(() => ({ board: null, shape: "abc:1" }), seam);
    expect(seam.placeNow()).toEqual({ shape: "abc.1" });
    stop();
    expect(seam.placeNow()).toBeUndefined();
    expect(() => placeSeams(() => null, undefined)()).not.toThrow();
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
function fakeCollab(scope: CollabScope) {
  const kv = fakeKv();
  const host: CollabHost = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = { scope: () => scope, onScope: host.onScope, room: ((name: string, opts: CollabRoomOptions<unknown> = {}) => createCollabRoom(host, name, opts)) as MiniCollab["room"], setMode: vi.fn() };
  return { collab, kv };
}

const SCOPE = personalCollabScope("local:ws_1", { workspace: "My space" });
const shape = (o: Partial<Shape>): Shape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });
const LEFT = "abc:1", RIGHT = "abc:2";

describe("Go to where it came from, in the Canvas", () => {
  const host = document.createElement("div");
  document.body.append(host);
  let roomKv: ReturnType<typeof fakeKv>;
  const tick = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const canvas = () => must(host.querySelector("canvas"), "canvas");
  const pointer = async (type: string, wx: number, wy: number) => {
    await act(async () => { canvas().dispatchEvent(new PointerEvent(type, { clientX: wx + 40, clientY: wy + 40, bubbles: true, button: 0, pointerId: 1 })); });
  };
  const clickAt = async (wx: number, wy: number) => { await pointer("pointerdown", wx, wy); await pointer("pointerup", wx, wy); await tick(); };
  const seam = () => mocks.seam as ReturnType<typeof makeSeam>;
  const handBack = async (place: unknown) => { await act(async () => { mocks.listeners.get("command")?.({ name: "view.params", args: { ...(place as object), params: place } }); }); await tick(60); };

  beforeEach(async () => {
    mocks.toast.mockReset(); mocks.listeners.clear(); mocks.params = {};
    mocks.seam = makeSeam(() => {}, () => 0, () => document);
    const f = fakeCollab(SCOPE);
    roomKv = f.kv;
    const r = await f.collab.room<Shape, never>("canvas", { validate: validShape });
    await r.batch([
      { op: "set", id: LEFT, value: shape({ x: 100, y: 100, parent: { id: "root", pos: "V" } }), ifSeq: 0 },
      { op: "set", id: RIGHT, value: shape({ x: 1400, y: 900, parent: { id: "root", pos: "W" } }), ifSeq: 0 },
    ]);
    r.close();
    mocks.collab = f.collab; mocks.kv = fakeKv();
    await act(async () => { render(<App />, host); });
    await tick(40);
  });
  afterEach(() => { render(null, host); });

  it("names the selected shape while the board has the focus, and nothing from elsewhere", async () => {
    await clickAt(150, 150);
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 2 shapes, 1 selected");
    (document.activeElement as HTMLElement | null)?.blur?.();
    expect(seam().placeNow()).toBeUndefined(); // a copy from outside the board (the chat, a comment) names no shape
    canvas().focus();
    expect(seam().placeNow()).toEqual({ shape: "abc.1" });
  });

  it("selects the shape handed back and brings it into view, without touching the board", async () => {
    const before = JSON.stringify([...roomKv.store.entries()]);
    await handBack({ shape: "abc.2" });
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 2 shapes, 1 selected");
    expect(document.activeElement).toBe(canvas());
    canvas().focus();
    expect(seam().placeNow()).toEqual({ shape: "abc.2" });
    expect(JSON.stringify([...roomKv.store.entries()])).toBe(before);
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it("says so for a shape deleted since or a place on another board, and changes nothing", async () => {
    await handBack({ shape: "abc.9" });
    expect(mocks.toast).toHaveBeenLastCalledWith("That shape is no longer on the board.");
    await handBack({ board: "canvas.copy.elsewhere", shape: "abc.1" });
    expect(mocks.toast).toHaveBeenLastCalledWith("That came from another board, not the one open here.");
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 2 shapes");
  });
});
