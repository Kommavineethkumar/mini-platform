// @vitest-environment happy-dom
// Words still open for typing on a shape when Mini quits, or when a new version of Canvas comes in, are on the board next time.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, params: {} as Record<string, unknown>, lifecycle: new Set<(v: { state: string }) => void>(), setTitle: (() => {}) as (...a: unknown[]) => void }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "local:ws_1" }; }, settings: {},
      view: { get params() { return mocks.params; } }, on: (name: string, cb: (v: { state: string }) => void) => { if (name === "lifecycle") mocks.lifecycle.add(cb); return () => { mocks.lifecycle.delete(cb); }; }, handle: () => () => {},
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
const note = (o: Partial<Shape> = {}): Shape => ({ ...rect({ kind: "sticky", w: 160, h: 160, fill: "progress", stroke: "none" }), ...o });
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
  await shared.batch([{ op: "set", id: "me1:1", value: note({ fill: "ok" }) }, { op: "set", id: "me1:2", value: rect({ x: 900 }) }]);
  shared.close();
});
afterEach(() => { render(null, el); });

it("keeps the words of a note that is still being typed in", async () => {
  await mount();
  const stage = el.querySelector("canvas") as HTMLCanvasElement;
  const press = async (key: string) => { await act(async () => { stage.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); }); await tick(); };
  await act(async () => { for (const t of ["pointerdown", "pointerup"]) stage.dispatchEvent(new PointerEvent(t, { clientX: 100, clientY: 100, button: 0, pointerId: 1, pointerType: "mouse", bubbles: true, cancelable: true })); });
  await tick();
  await press("Enter");
  const field = el.querySelector<HTMLTextAreaElement>("textarea.text-edit");
  if (!field) throw new Error("no note is open for typing");
  await act(async () => { field.value = "Book the hall before Friday"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { for (const tell of [...mocks.lifecycle]) tell({ state: "discarding" }); });
  await tick(100);
  // The frame is gone now; the next start reads the board from storage.
  const again = await room("canvas");
  expect(again.entries().map((e) => (e.value as { text?: string }).text)).toContain("Book the hall before Friday");
  again.close();
});
