// @vitest-environment happy-dom
// Canvas answers Passing paper's Copy through the SDK's guard (`mini.duplicate`): `view.duplicate` copies the board on screen into a
// new board on this device and answers `{board}`; a Canvas opened with those params shows the copy, not the shared board; and
// `view.duplicate.discard` empties that copy only while it is unchanged. The rooms are the SDK's real personal ones over a fake kv.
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
const call = async (name: string, input: unknown) => { let out: unknown; await act(async () => { out = await (handlers.get(name) as (i: unknown) => unknown)(input); }); await tick(); return out; };
const canvasLabel = () => el.querySelector("canvas")?.getAttribute("aria-label");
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
afterEach(() => { render(null, el); handlers.clear(); });

describe("Canvas makes a real Copy for Passing paper", () => {
  it("copies the board into a new board on this device, which a Canvas opened with its params shows", async () => {
    await mount();
    expect(canvasLabel()).toBe("Canvas with 2 shapes");
    const out = await call("view.duplicate", { params: {} }) as { params: { board: string }; title: string };
    expect(out.params.board).toMatch(/^canvas\.copy\./);
    expect(out.title).toBe("Copy of My space");
    const made = await room(out.params.board);
    expect(made.entries().map((e) => e.id).sort()).toEqual(["me1:1", "me1:2"]);
    made.close();
    render(null, el);

    await mount(out.params);
    expect(canvasLabel()).toBe("Canvas with 2 shapes");
    expect(mocks.setTitle).toHaveBeenCalledWith("Canvas", "A copy on this device");
    // An edit on the copy stays on the copy.
    const c = await room(out.params.board);
    await c.update("me1:1", rect({ x: 50 }));
    c.close();
    const shared = await room("canvas");
    expect(shared.get("me1:1")?.value).toMatchObject({ x: 0 });
    shared.close();
  });

  it("empties the copy on discard only while it is unchanged, and never the shared board", async () => {
    await mount();
    const out = await call("view.duplicate", { params: {} }) as { params: Record<string, unknown> };
    expect(await call("view.duplicate.discard", { params: { board: "canvas" } })).toMatchObject({ deleted: false });
    const c = await room(out.params.board as string);
    await c.update("me1:2", rect({ x: 999 }));
    expect(await call("view.duplicate.discard", { params: out.params })).toEqual({ deleted: false, reason: "It was changed after it was made, so it stays." });
    await c.update("me1:2", rect({ x: 200 }));
    c.close();
    expect(await call("view.duplicate.discard", { params: out.params })).toEqual({ deleted: true });
    const after = await room(out.params.board as string);
    expect(after.entries()).toHaveLength(0);
    after.close();
    expect(canvasLabel()).toBe("Canvas with 2 shapes");
  });
});
