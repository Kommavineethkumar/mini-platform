// @vitest-environment happy-dom
// Dragging with Alt held on the board itself: the copy lands selected, one Undo takes it off, and Escape leaves none.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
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
import { validShape, type BoxShape as Shape } from "../src/model";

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
  await shared.batch([{ op: "set", id: "me1:1", value: rect() }, { op: "set", id: "me1:2", value: rect({ x: 200, text: "Second" }) }]);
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

/** The view starts at -40, -40 at 100%, and the canvas sits at the page origin: client = board + 40. */
const pointer = async (type: string, x: number, y: number, o: MouseEventInit = {}) => {
  await act(async () => { stage().dispatchEvent(new PointerEvent(type, { clientX: x + 40, clientY: y + 40, button: 0, pointerId: 1, pointerType: "mouse", bubbles: true, cancelable: true, ...o })); });
  await tick();
};
const label = () => stage().getAttribute("aria-label");
const boxes = async () => [...(await shapes()).values()].map((s) => [s.x, s.y, s.text ?? ""]);

it("shows the move cursor while a shape is dragged, and the plain one before and after", async () => {
  await mount();
  await pointer("pointerdown", 250, 50);
  await pointer("pointermove", 251, 50);
  expect(stage().style.cursor).toBe("");
  await pointer("pointermove", 250, 150);
  expect(stage().style.cursor).toBe("move");
  await pointer("pointerup", 250, 150);
  expect(stage().style.cursor).toBe("");
});

it("leaves a copy where the drag ends, as one undo step", async () => {
  await mount();
  await pointer("pointerdown", 250, 50);
  await pointer("pointermove", 250, 150, { altKey: true });
  await pointer("pointermove", 250, 350, { altKey: true });
  expect(stage().style.cursor).toBe("copy");
  // Nothing is on the board before it is let go.
  expect(await boxes()).toHaveLength(2);
  await pointer("pointerup", 250, 350, { altKey: true });
  expect(await boxes()).toEqual(expect.arrayContaining([[200, 0, "Second"], [200, 304, "Second"]]));
  expect(label()).toContain("1 selected");
  await key("z", { metaKey: true });
  expect(await boxes()).toEqual([[0, 0, ""], [200, 0, "Second"]]);
});

it("is one undo step too when Alt went down part way, after the drag had been written", async () => {
  await mount();
  await pointer("pointerdown", 250, 50);
  await pointer("pointermove", 250, 100);
  await tick(260);
  await pointer("pointermove", 250, 200);
  expect(await boxes()).not.toContainEqual([200, 0, "Second"]);
  await key("Alt", { altKey: true }, window);
  expect(await boxes()).toEqual([[0, 0, ""], [200, 0, "Second"]]);
  await pointer("pointermove", 250, 350, { altKey: true });
  await pointer("pointerup", 250, 350, { altKey: true });
  expect(await boxes()).toHaveLength(3);
  await key("z", { metaKey: true });
  expect(await boxes()).toEqual([[0, 0, ""], [200, 0, "Second"]]);
});

it("Duplicate goes on from an Alt-drag copy by the same step, until something else is selected", async () => {
  await mount();
  await pointer("pointerdown", 250, 50);
  await pointer("pointermove", 250, 150, { altKey: true, shiftKey: true });
  await pointer("pointerup", 250, 150, { altKey: true, shiftKey: true });
  const second = async () => (await boxes()).filter((b) => b[2] === "Second").map((b) => b[1]).sort((a, b) => Number(a) - Number(b));
  const [, first] = await second(), step = Number(first);
  expect(step).toBeGreaterThan(90);
  await key("d", { metaKey: true });
  await key("d", { metaKey: true });
  expect(await second()).toEqual([0, step, step * 2, step * 3]);
  // One press, one undo step.
  await key("z", { metaKey: true });
  expect(await second()).toEqual([0, step, step * 2]);
  await pointer("pointerdown", 50, 50);
  await pointer("pointerup", 50, 50);
  await key("d", { metaKey: true });
  expect(await boxes()).toContainEqual([24, 24, ""]);
});

it("Duplicate goes on from a duplicate that was moved", async () => {
  await mount();
  await pointer("pointerdown", 250, 50);
  await pointer("pointerup", 250, 50);
  await key("d", { metaKey: true });
  expect(await boxes()).toContainEqual([224, 24, "Second"]);
  await key("ArrowRight", { shiftKey: true });
  await key("d", { metaKey: true });
  expect(await boxes()).toContainEqual([268, 48, "Second"]);
});

it("leaves nothing on Escape", async () => {
  await mount();
  await pointer("pointerdown", 250, 50);
  await pointer("pointermove", 250, 350, { altKey: true });
  await key("Escape");
  await pointer("pointerup", 250, 350);
  expect(await boxes()).toEqual([[0, 0, ""], [200, 0, "Second"]]);
});
