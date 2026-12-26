// @vitest-environment happy-dom
// K on the board itself (useLaser.ts): a tap turns the laser on and off, and holding it draws until it is let go.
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
      get collab() { return mocks.collab; }, get context() { return { workspace: "local:ws_1" }; }, settings: { labsLaser: true },
      view: { get params() { return mocks.params; } }, on: () => () => {}, handle, duplicate: real.makeDuplicate(handle),
      ui: { setTitle: (...a: unknown[]) => mocks.setTitle(...a), toast: vi.fn() },
      activeInterval: () => () => {},
    },
  };
});
import { createCollabRoom, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import type { CanvasRoom } from "../src/collab";
import { validShape, type BoxShape, type Shape } from "../src/model";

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

const kDown = async (repeat = false) => { await act(async () => { canvas().dispatchEvent(new KeyboardEvent("keydown", { key: "k", code: "KeyK", bubbles: true, repeat })); }); };
const kUp = async () => { await act(async () => { window.dispatchEvent(new KeyboardEvent("keyup", { key: "k", code: "KeyK" })); }); };
const pill = () => el.querySelector(".laser-pill")?.textContent ?? null;
const kept = () => [...el.querySelectorAll("path.laser-line")];

describe("K on the board", () => {
  it("tapped, turns the laser on, and off again", async () => {
    await mount();
    await kDown(); await kUp();
    expect(pill()).toContain("Laser on");
    await kDown(); await kUp();
    expect(pill()).toBeNull();
  });
  it("held, draws wherever the pointer goes, stays while the key repeats, and fades once let go", async () => {
    await mount();
    await pointer("pointermove", 20, 20);
    await kDown();
    for (let i = 1; i <= 6; i++) { await kDown(true); await pointer("pointermove", 20 + i * 20, 20); }
    await tick(1200);
    await kDown(true);
    expect(pill()).toContain("until you let go of K");
    expect(kept()).toHaveLength(1);
    expect(kept()[0]?.getAttribute("d")?.match(/L/g)).toHaveLength(6);
    expect(kept()[0]?.getAttribute("opacity")).toBe("1");
    // Off the board and back is a line of its own, and a press while K is held neither selects nor ends it.
    await act(async () => { canvas().dispatchEvent(new PointerEvent("pointerleave", { pointerId: 1 })); });
    await pointer("pointermove", 20, 200);
    await pointer("pointerdown", 60, 60); await pointer("pointerup", 60, 60);
    await pointer("pointermove", 80, 200);
    await tick();
    expect(kept()).toHaveLength(2);
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 2 shapes");
    await kUp();
    expect(pill()).toBeNull();
    await tick(1200);
    expect(kept()).toHaveLength(0);
    expect((await stored()).size).toBe(2);
    await pointer("pointermove", 120, 200);
    await tick();
    expect(el.querySelector(".laser-line")).toBeNull();
  });
  it("lets go when the window loses the keyboard, and at Escape", async () => {
    await mount();
    for (const end of [() => window.dispatchEvent(new Event("blur")), () => canvas().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))]) {
      await kDown();
      await pointer("pointermove", 20, 20); await pointer("pointermove", 60, 20);
      await tick(300);
      expect(pill()).toContain("until you let go of K");
      await act(async () => { end(); });
      expect(pill()).toBeNull();
      await kDown(true); await kUp();
      expect(pill()).toBeNull();
    }
  });
});
