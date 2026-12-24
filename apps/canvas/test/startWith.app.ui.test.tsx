// @vitest-environment happy-dom
// "Start a brainstorm" from elsewhere in Mini: an empty board starts from the layout once; a board with something on it is only
// opened, and neither a second ask nor a reload adds it again.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, params: {} as Record<string, unknown>, on: new Set<(c: unknown) => void>() }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "local:ws_1" }; }, settings: {},
      view: { get params() { return mocks.params; }, instance: "main:1" }, handle: () => () => {},
      on: (name: string, fn: (c: unknown) => void) => { if (name !== "command") return () => {}; mocks.on.add(fn); return () => mocks.on.delete(fn); },
      ui: { setTitle() {}, toast() {} }, activeInterval: () => () => {},
    },
  };
});
import { createCollabRoom, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import { validShape, type BoxShape } from "../src/model";
import { startOf } from "../src/startWith";

const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? () => ({ width: 7 }) : () => {}), set: () => true })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const scope: CollabScope = personalCollabScope("local:ws_1", { workspace: "My space" });
const el = document.body.appendChild(document.createElement("div"));
let host: CollabHost;
const room = () => createCollabRoom<BoxShape, never>(host, "canvas", { validate: validShape, scope: "personal" });
const tick = (ms = 60) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const mount = async (params: Record<string, unknown> = {}) => { mocks.params = params; await act(async () => { render(<App />, el); }); await tick(); await tick(); };
const ask = async (args: unknown) => { await act(async () => { for (const fn of [...mocks.on]) fn({ name: "view.params", args }); }); await tick(); };
const shapes = async () => { const r = await room(); const all = r.entries().map((e) => e.value); r.close(); return all; };

beforeEach(() => {
  sessionStorage.clear();
  const store = new Map<string, unknown>();
  const kv = {
    async get(k: string) { const v = store.get(k); return v === undefined ? undefined : copy(v); }, async set(k: string, v: unknown) { store.set(k, copy(v)); }, async delete(k: string) { store.delete(k); },
    async compareExchange(k: string, was: unknown, next: unknown) { if (JSON.stringify(store.get(k)) !== JSON.stringify(was)) return false; if (next === undefined) store.delete(k); else store.set(k, copy(next)); return true; },
    async list(p = "") { return [...store.keys()].filter((k) => k.startsWith(p)); },
  };
  host = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = { scope: () => scope, onScope: host.onScope, room: ((name: string, o: CollabRoomOptions<unknown> = {}) => createCollabRoom(host, name, o)) as MiniCollab["room"], setMode: vi.fn() };
  mocks.collab = collab;
});
afterEach(() => { render(null, el); });

it("starts an empty board from the brainstorm layout, once however often it is asked", async () => {
  await mount({ startWith: "brainstorm" });
  const first = await shapes();
  expect(first.filter((s) => s.kind === "sticky")).toHaveLength(6);
  await ask({ startWith: "brainstorm" });
  expect(await shapes()).toHaveLength(first.length);
});

it("does not start again after a reload, even when the board was emptied since", async () => {
  sessionStorage.setItem("mini.canvas.startWith", "main:1 brainstorm");
  await mount({ startWith: "brainstorm" });
  expect(await shapes()).toHaveLength(0);
  await ask({ startWith: "brainstorm" }); // asked for again by the person
  expect((await shapes()).length).toBeGreaterThan(6);
});

it("only opens a board that has something on it", async () => {
  const r = await room();
  await r.batch([{ op: "set", id: "me1:1", value: { kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent" } as BoxShape }]);
  r.close();
  await mount({ startWith: "brainstorm" });
  await ask({ startWith: "brainstorm" });
  expect(await shapes()).toHaveLength(1);
});

it("reads only layouts it knows", () => {
  expect(startOf({ startWith: "brainstorm" })).toBe("brainstorm");
  for (const p of [null, "brainstorm", {}, { startWith: 1 }, { startWith: "nope" }]) expect(startOf(p)).toBeNull();
});
