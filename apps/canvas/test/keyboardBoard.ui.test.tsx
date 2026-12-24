// @vitest-environment happy-dom
// The board worked by keyboard alone (keyMoves.ts, keymap.ts): the arrows pan, Enter places or joins, Mod+Shift+arrows resize.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, params: {} as Record<string, unknown>, setTitle: (() => {}) as (...a: unknown[]) => void }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "local:ws_1" }; }, settings: {},
      view: { get params() { return mocks.params; } }, on: () => () => {}, handle: () => () => {},
      ui: { setTitle: (...a: unknown[]) => mocks.setTitle(...a), toast: vi.fn() },
      activeInterval: () => () => {},
    },
  };
});
import { createCollabRoom, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import type { CanvasRoom } from "../src/collab";
import { PAN_FAR, PAN_STEP, panned, resizeStepOps } from "../src/keyMoves";
import { validShape, type BoxShape as Shape, type Doc, type ShapeId } from "../src/model";
import { localMatrix } from "../src/transform";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not on the board"); return v; };

const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
function fakeKv() {
  const store = new Map<string, unknown>();
  return {
    store,
    async get(key: string) { const v = store.get(key); return v === undefined ? undefined : copy(v); },
    async set(key: string, value: unknown) { store.set(key, copy(value)); },
    async delete(key: string) { store.delete(key); },
    async compareExchange(key: string, expected: unknown, replacement: unknown) {
      if (JSON.stringify(store.get(key)) !== JSON.stringify(expected)) return false;
      if (replacement === undefined) store.delete(key); else store.set(key, copy(replacement));
      return true;
    },
    async list(prefix = "") { return [...store.keys()].filter((k) => k.startsWith(prefix)); },
  };
}
const rect = (o: Partial<Shape> = {}): Shape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });

for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? () => ({ width: 7 }) : () => {}), set: () => true })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const scope: CollabScope = personalCollabScope("local:ws_1", { workspace: "My space" });
let kv: ReturnType<typeof fakeKv>;
let host: CollabHost;
const room = (name: string) => createCollabRoom<Shape, never>(host, name, { validate: validShape, scope: "personal" }) as unknown as Promise<CanvasRoom>;
const el = document.createElement("div");
document.body.append(el);
const tick = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const mount = async (params: Record<string, unknown> = {}) => { mocks.params = params; await act(async () => { render(<App />, el); }); await tick(40); };

beforeEach(async () => {
  kv = fakeKv();
  host = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = { scope: () => scope, onScope: host.onScope, room: ((name: string, opts: CollabRoomOptions<unknown> = {}) => createCollabRoom(host, name, opts)) as MiniCollab["room"], setMode: vi.fn() };
  mocks.collab = collab;
  mocks.setTitle = vi.fn();
  const shared = await room("canvas");
  await shared.batch([{ op: "set", id: "me1:1", value: rect() }, { op: "set", id: "me1:2", value: rect({ x: 200 }) }]);
  shared.close();
});
afterEach(() => { render(null, el); });

const stage = () => el.querySelector("canvas") as HTMLCanvasElement;
const key = async (k: string, o: KeyboardEventInit = {}, on: EventTarget = stage()) => {
  const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o });
  await act(async () => { on.dispatchEvent(e); });
  await tick(130);
  return e.defaultPrevented;
};
/** The board as it is kept: every shape by id. */
const shapes = async (): Promise<Map<string, Shape & { from?: unknown; to?: unknown }>> => {
  const r = await room("canvas");
  const all = new Map(r.entries().map((e) => [e.id, e.value as Shape] as const));
  r.close();
  return all;
};

describe("the board without a pointer", () => {
  it("Enter puts the picked tool's shape in the middle of the view, and the next one beside it", async () => {
    await mount();
    stage().focus();
    await key("r");
    expect(await key("Enter")).toBe(true);
    const first = [...(await shapes()).entries()].filter(([id]) => !id.startsWith("me1:"));
    expect(first).toHaveLength(1);
    // The stage is 800 by 600 and starts at -40, -40: its middle is 360, 260.
    expect(first[0]?.[1]).toMatchObject({ kind: "rect", x: 300, y: 215, w: 120, h: 90 });
    await key("r");
    await key("Enter");
    const both = [...(await shapes()).entries()].filter(([id]) => !id.startsWith("me1:")).map(([, s]) => [s.x, s.y]);
    expect(both).toContainEqual([324, 239]);
  });

  it("Enter with Select picked places nothing", async () => {
    await mount();
    await key("Enter");
    expect((await shapes()).size).toBe(2);
  });

  it("Enter with the Connector tool joins the two selected shapes, and says what is missing otherwise", async () => {
    await mount();
    await key("l");
    await key("Enter");
    expect((await shapes()).size).toBe(2);
    expect(el.textContent).toContain("Select two shapes to join them.");
    await key("a", { metaKey: true });
    await key("Enter");
    const line = [...(await shapes()).values()].find((s) => (s.kind as string) === "connector");
    expect(line).toMatchObject({ from: { shape: "me1:1" }, to: { shape: "me1:2" } });
  });

  it("Mod+Shift+arrows resize the one selected shape, and nothing else", async () => {
    await mount();
    await key("s");
    await key("Enter");
    const size = async () => { const s = must([...(await shapes()).entries()].find(([id]) => !id.startsWith("me1:")))[1]; return [s.x, s.y, s.w, s.h]; };
    const [x, y] = await size();
    await key("ArrowRight", { ctrlKey: true, shiftKey: true });
    await key("ArrowRight", { ctrlKey: true, shiftKey: true });
    await key("ArrowUp", { ctrlKey: true, shiftKey: true });
    expect(await size()).toEqual([x, y, 176, 152]);
    await key("a", { ctrlKey: true });
    await key("ArrowRight", { ctrlKey: true, shiftKey: true });
    expect(await size()).toEqual([x, y, 176, 152]);
  });
});

describe("panned", () => {
  it("moves the view by the same distance on screen at any zoom, further with Shift", () => {
    expect(panned({ x: 0, y: 0, zoom: 1 }, "right", false)).toEqual({ x: PAN_STEP, y: 0, zoom: 1 });
    expect(panned({ x: 0, y: 0, zoom: 2 }, "up", false)).toEqual({ x: 0, y: -PAN_STEP / 2, zoom: 2 });
    expect(panned({ x: 5, y: 5, zoom: 1 }, "left", true)).toEqual({ x: 5 - PAN_FAR, y: 5, zoom: 1 });
  });
});

describe("the arrows on the board", () => {
  it("move the view while nothing is selected, and the selection while something is", async () => {
    await mount();
    await key("ArrowRight");
    await key("ArrowDown", { shiftKey: true });
    // Placed in the middle of the view, the shape says where the view is now.
    await key("r");
    await key("Enter");
    const mine = async () => must([...(await shapes()).entries()].find(([id]) => !id.startsWith("me1:")))[1];
    expect(await mine()).toMatchObject({ x: 300 + PAN_STEP, y: 215 + PAN_FAR });
    await key("ArrowRight");
    expect(await mine()).toMatchObject({ x: 301 + PAN_STEP, y: 215 + PAN_FAR });
  });

  it("are left alone on another control", async () => {
    await mount();
    const button = document.createElement("button");
    document.body.append(button);
    expect(await key("ArrowRight", {}, button)).toBe(false);
    button.remove();
  });
});

describe("resizeStepOps", () => {
  const doc = (o: Partial<Shape>) => new Map([["s", rect(o)]]) as unknown as Doc;
  it("stops at the smallest size, and leaves a smaller shape as it is", () => {
    expect(resizeStepOps(doc({ w: 10 }), "s" as ShapeId, "left")).toEqual([{ op: "update", id: "s", patch: { w: 8, h: 100 } }]);
    expect(resizeStepOps(doc({ w: 6 }), "s" as ShapeId, "left")).toEqual([]);
  });
  it("keeps a turned shape's corner where it is", () => {
    const d = doc({ rot: Math.PI / 2 }), [op] = resizeStepOps(d, "s" as ShapeId, "right");
    const s = d.get("s" as ShapeId) as Shape, next = { ...s, ...(op as { patch: Partial<Shape> }).patch };
    const corner = (b: Shape) => localMatrix(b).slice(4).map((n) => Math.round(n));
    expect(next.w).toBe(108);
    expect(corner(next)).toEqual(corner(s));
  });
});
