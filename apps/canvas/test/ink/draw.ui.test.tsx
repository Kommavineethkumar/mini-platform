// @vitest-environment happy-dom
// Drawing by hand on the canvas itself: the keys, the tray and the pointer, with the SDK's real personal room over a fake kv.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, params: {} as Record<string, unknown>, setTitle: (() => {}) as (...a: unknown[]) => void }));
const handlers = vi.hoisted(() => new Map<string, (input: unknown) => unknown>());
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = (name: string, fn: (input: unknown) => unknown) => { handlers.set(name, fn); return () => { if (handlers.get(name) === fn) handlers.delete(name); }; };
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "local:ws_1" }; }, settings: {},
      view: { get params() { return mocks.params; } }, on: () => () => {}, handle, duplicate: real.makeDuplicate(handle),
      ui: { setTitle: (...a: unknown[]) => mocks.setTitle(...a), toast: vi.fn() },
      activeInterval: () => () => {},
    },
  };
});
import { createCollabRoom, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../../src/App";
import type { CanvasRoom } from "../../src/collab";
import { validShape, type BoxShape, type Shape } from "../../src/model";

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
const rect = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });

for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? () => ({ width: 7 }) : () => {}), set: () => true })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const scope: CollabScope = personalCollabScope("local:ws_1", { workspace: "My space" });
let kv: ReturnType<typeof fakeKv>;
let host: CollabHost;
const room = () => createCollabRoom<Shape, never>(host, "canvas", { validate: validShape, scope: "personal" }) as unknown as Promise<CanvasRoom>;
const el = document.createElement("div");
document.body.append(el);
const tick = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const mount = async () => { mocks.params = {}; await act(async () => { render(<App />, el); }); await tick(40); };
const canvas = () => { const c = el.querySelector("canvas"); if (!c) throw new Error("The canvas is not mounted."); return c; };
/** The view starts at world (-40, -40), zoom 1, and the canvas sits at the page origin: client = world + 40. */
const pointer = async (type: string, wx: number, wy: number) => {
  await act(async () => { canvas().dispatchEvent(new PointerEvent(type, { clientX: wx + 40, clientY: wy + 40, bubbles: true, button: 0, pointerId: 1 })); });
};
const drag = async (from: [number, number], to: [number, number]) => {
  await pointer("pointerdown", ...from);
  await pointer("pointermove", (from[0] + to[0]) / 2, (from[1] + to[1]) / 2);
  await pointer("pointermove", ...to);
  await pointer("pointerup", ...to);
  await tick(120);
};
const click = async (x: number, y: number) => { await pointer("pointerdown", x, y); await pointer("pointerup", x, y); await tick(); };
const key = async (k: string, o: KeyboardEventInit = {}) => { await act(async () => { canvas().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, ...o })); }); await tick(120); };
/** What the board holds now, as anyone else opening it would read it. */
const stored = async () => { const r = await room(); const out = new Map(r.entries().map((e) => [e.id as string, e.value])); r.close(); return out; };

beforeEach(async () => {
  kv = fakeKv();
  host = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = { scope: () => scope, onScope: host.onScope, room: ((name: string, opts: CollabRoomOptions<unknown> = {}) => createCollabRoom(host, name, opts)) as MiniCollab["room"], setMode: vi.fn() };
  mocks.collab = collab;
  const shared = await room();
  await shared.batch([{ op: "set", id: "me1:1", value: rect() }, { op: "set", id: "me1:2", value: rect({ x: 200, parent: { id: "root", pos: "b" } }) }]);
  shared.close();
});
afterEach(() => { render(null, el); handlers.clear(); });

const drawn = async () => [...(await stored()).values()].filter((s): s is BoxShape => s.kind === "drawing");
const tray = (name: string) => { const b = el.querySelector<HTMLButtonElement>(`.ink-tray button[aria-label="${name}"]`); if (!b) throw new Error(`The tray has no ${name}.`); return b; };
const press = async (b: HTMLElement) => { await act(async () => { b.click(); }); await tick(); };

describe("drawing by hand", () => {
  it("draws with the pen, again and again, without selecting what it drew; the tray is there only meanwhile", async () => {
    await mount();
    expect(el.querySelector(".ink-tray")).toBeNull();
    await click(50, 50);
    await key("b");
    expect(tray("Pen").getAttribute("aria-pressed")).toBe("true");
    await drag([50, 50], [260, 160]);
    await drag([50, 250], [260, 260]);
    expect(await drawn()).toHaveLength(2);
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 4 shapes");
    await key("Escape");
    expect(el.querySelector(".ink-tray")).toBeNull();
    // Picked by its line, moved like any shape, and with no words to type.
    await click(155, 105);
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 4 shapes, 1 selected");
    await key("Enter");
    expect(el.querySelector("textarea.text-edit")).toBeNull();
    await key("Delete");
    expect(await drawn()).toHaveLength(1);
  });
  it("remembers the colour and the width of each tool, and draws with them", async () => {
    await mount();
    await key("m");
    await press(tray("Purple"));
    await press(tray("Thick"));
    await key("b");
    expect(tray("Black or white").getAttribute("aria-pressed")).toBe("true");
    await key("m");
    expect(tray("Purple").getAttribute("aria-pressed")).toBe("true");
    await drag([50, 200], [260, 200]);
    expect(await drawn()).toEqual([expect.objectContaining({ stroke: "private", ink: expect.objectContaining({ nib: 32, marker: true }) })]);
  });
  it("gives up a stroke with Escape and keeps the pen; one undo takes back one stroke", async () => {
    await mount();
    await key("b");
    await pointer("pointerdown", 50, 200);
    await pointer("pointermove", 90, 220);
    await key("Escape");
    await pointer("pointerup", 90, 220);
    expect(await drawn()).toHaveLength(0);
    expect(el.querySelector(".ink-tray")).not.toBeNull();
    await drag([50, 200], [260, 200]);
    await drag([50, 300], [260, 300]);
    await key("z", { ctrlKey: true });
    expect(await drawn()).toHaveLength(1);
  });
  it("erases a drawing and leaves the shape under it", async () => {
    await mount();
    await key("b");
    await drag([20, 20], [90, 90]);
    await key("x");
    await drag([90, 20], [20, 90]);
    expect(await drawn()).toHaveLength(0);
    expect((await stored()).size).toBe(2);
  });
});
