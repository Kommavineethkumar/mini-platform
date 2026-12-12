// @vitest-environment happy-dom
// The app over a board that holds a kind this build has never heard of: the unknown element is a box that can be
// selected, moved and deleted, and nothing else. The room refuses nothing, as it will once the model keeps such shapes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = () => () => {};
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "local:ws_1" }; }, settings: {},
      view: { params: {} }, on: () => () => {}, handle, duplicate: real.makeDuplicate(handle),
      ui: { setTitle: () => {}, toast: vi.fn() },
      activeInterval: () => () => {},
    },
  };
});
import { createCollabRoom, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import type { CanvasRoom } from "../src/collab";
import type { BoxShape, Shape } from "../src/model";

const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
function fakeKv() {
  const store = new Map<string, unknown>();
  return {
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
const rect = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });

for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, {
  get: (_t, k) => (k === "measureText" ? () => ({ width: 7 }) : () => {}),
  set: () => true,
})) as unknown as typeof HTMLCanvasElement.prototype.getContext;
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const scope: CollabScope = personalCollabScope("local:ws_1", { workspace: "My space" });
let host: CollabHost;
const el = document.createElement("div");
document.body.append(el);
const tick = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const canvas = () => { const c = el.querySelector("canvas"); if (!c) throw new Error("no canvas"); return c; };
/** The view starts at world (-40, -40), zoom 1, and the canvas sits at the page origin: client = world + 40. */
const pointer = async (type: string, wx: number, wy: number, o: PointerEventInit = {}) => {
  await act(async () => { canvas().dispatchEvent(new PointerEvent(type, { clientX: wx + 40, clientY: wy + 40, bubbles: true, button: 0, pointerId: 1, ...o })); });
};
const keyboard = async (type: "keydown" | "keyup", o: KeyboardEventInit) => { await act(async () => { canvas().dispatchEvent(new KeyboardEvent(type, { bubbles: true, ...o })); }); await tick(); };
const press = async (from: [number, number], o: PointerEventInit = {}) => { await pointer("pointerdown", ...from, o); await pointer("pointerup", ...from, o); await tick(); };

// The room a build after the tolerant model opens: nothing is refused, so an unknown kind reaches the app.
const open = (name: string, opts: CollabRoomOptions<unknown> = {}) => createCollabRoom(host, name, { ...opts, validate: () => null });
// It carries a fill, a stroke and a turn this build knows: until the painter stops assuming them, one without would throw.
const PLACEHOLDER = { kind: "sparkle", parent: { id: "root", pos: "X" }, x: 200, y: 0, w: 80, h: 40, rot: 0, fill: "neutral", stroke: "neutral", future: { k: [1] } };
/** What the room holds now, read through a second handle on the same store. */
const saved = async (id: string) => {
  const room = (await open("canvas", { scope: "personal" })) as unknown as CanvasRoom;
  const v = room.get(id)?.value as Record<string, unknown> | undefined;
  room.close();
  return v;
};

beforeEach(async () => {
  const kv = fakeKv();
  host = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = { scope: () => scope, onScope: host.onScope, room: open as MiniCollab["room"], setMode: vi.fn() };
  mocks.collab = collab;
  const room = (await open("canvas", { scope: "personal" })) as unknown as CanvasRoom;
  await room.batch([
    { op: "set", id: "a:1", value: rect() },
    { op: "set", id: "p:1", value: PLACEHOLDER as unknown as Shape },
  ]);
  room.close();
  await act(async () => { render(<App />, el); });
  await tick(40);
});
afterEach(() => { render(null, el); });

describe("a board holding a kind this build does not know", () => {
  it("double-click on a placeholder opens no text editor", async () => {
    await act(async () => { canvas().dispatchEvent(new MouseEvent("dblclick", { clientX: 280, clientY: 60, bubbles: true })); });
    await tick();
    expect(el.querySelector("textarea, input[type=text]")).toBeNull();
  });

  it("double-click on a rect still opens its text editor", async () => {
    await act(async () => { canvas().dispatchEvent(new MouseEvent("dblclick", { clientX: 90, clientY: 90, bubbles: true })); });
    await tick();
    expect(el.querySelector("textarea")).not.toBeNull();
  });

  it("a selected placeholder has no resize handle: dragging its corner leaves w and h alone", async () => {
    await press([240, 20]);
    await pointer("pointerdown", 280, 40);
    await pointer("pointermove", 330, 90);
    await pointer("pointerup", 330, 90);
    await tick(400);
    const p = await saved("p:1");
    expect(p).toMatchObject({ kind: "sparkle", w: 80, h: 40 });
    expect(p?.future).toEqual({ k: [1] });
  });

  it("Ctrl+A then Delete removes the rect and the placeholder", async () => {
    await keyboard("keydown", { key: "a", ctrlKey: true });
    await keyboard("keydown", { key: "Delete" });
    await tick(400);
    expect(await saved("a:1")).toBeUndefined();
    expect(await saved("p:1")).toBeUndefined();
  });
});
