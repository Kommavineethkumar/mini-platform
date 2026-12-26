// @vitest-environment happy-dom
// Stacks on the open board (useStacks.ts, StackTools.tsx): made from a selection, changed from the bar, stepped through with the arrow
// keys, dropped into, and taken apart, each as one undo step.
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
import { stackOf } from "../src/autoStack";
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
  await shared.batch([{ op: "set", id: "me1:1", value: rect() }, { op: "set", id: "me1:2", value: rect({ x: 130, text: "Second", parent: { id: "root", pos: "W" } }) }, { op: "set", id: "me1:3", value: rect({ x: 260, text: "Third", parent: { id: "root", pos: "X" } }) }]);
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

const button = (label: string): HTMLButtonElement => {
  const b = [...document.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.getAttribute("aria-label") === label || x.textContent?.trim() === label);
  if (!b) throw new Error(`no button "${label}"`);
  return b;
};
const press = async (label: string) => { await act(async () => { button(label).click(); }); await tick(320); };
const pointer = async (type: string, x: number, y: number, o: PointerEventInit = {}) => {
  await act(async () => { stage().dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, clientX: x, clientY: y, button: 0, buttons: 1, ...o })); });
};
const frameOf = (all: Awaited<ReturnType<typeof shapes>>) => [...all].find(([, s]) => s.kind === "frame");
const xs = (all: Awaited<ReturnType<typeof shapes>>) => ["me1:1", "me1:2", "me1:3"].map((id) => all.get(id)?.x);
const inOrder = (all: Awaited<ReturnType<typeof shapes>>) => ["me1:1", "me1:2", "me1:3"].sort((a, b) => (all.get(a)?.x ?? 0) - (all.get(b)?.x ?? 0));

describe("a stack on the board", () => {
  const make = async () => { await mount(); await key("a", { ctrlKey: true }); await key("A", { shiftKey: true }); await tick(320); };
  it("is made from the selection with Shift+A, keeping the space there was, and Undo takes it back", async () => {
    await make();
    const all = await shapes(), [id, frame] = frameOf(all) ?? [];
    expect(stackOf(frame)).toMatchObject({ dir: "row", gap: 30, pad: 24 });
    expect([frame?.w, frame?.h, xs(all), all.get("me1:1")?.parent.id]).toEqual([408, 148, [24, 154, 284], id]);
    await key("z", { ctrlKey: true });
    const back = await shapes();
    expect([frameOf(back), xs(back), back.get("me1:1")?.parent.id]).toEqual([undefined, [0, 130, 260], "root"]);
  });
  it("changes from its bar: another way to run, and the numbers behind the last button", async () => {
    await make();
    await press("Run as a column");
    expect(xs(await shapes())).toEqual([24, 24, 24]);
    await press("Spacing and more");
    await press("More spacing");
    expect((await shapes()).get("me1:2")?.y).toBe(24 + 100 + 31);
    await press("Turn back into loose items");
    const all = await shapes();
    expect([frameOf(all), all.get("me1:2")?.parent.id]).toEqual([undefined, "root"]);
  });
  it("steps an item along with the arrow keys and tells its place", async () => {
    await make();
    const [, frame] = frameOf(await shapes()) ?? [];
    expect(frame).toBeDefined();
    await key("Escape");
    const now = await shapes(), at = frameOf(now)?.[1] as Shape;
    const v = { x: at.x + 24 + 50, y: at.y + 24 + 50 };
    await pointer("pointerdown", v.x, v.y); await pointer("pointerup", v.x, v.y, { buttons: 0 }); await tick();
    await key("ArrowRight"); await tick(200);
    expect(inOrder(await shapes())).toEqual(["me1:2", "me1:1", "me1:3"]);
    expect([...el.querySelectorAll('[role="status"]')].some((s) => s.textContent?.includes("place 2 of 3"))).toBe(true);
  });
  it("takes a dragged item in at the nearest place, as one undo step", async () => {
    await make();
    const at = frameOf(await shapes())?.[1] as Shape, from = { x: at.x + 24 + 50, y: at.y + 24 + 50 };
    await key("Escape");
    await pointer("pointerdown", from.x, from.y);
    for (const by of [40, 120, 200, 262]) { await pointer("pointermove", from.x + by, from.y + 4); await tick(20); }
    await pointer("pointerup", from.x + 262, from.y + 4, { buttons: 0 }); await tick(200);
    const all = await shapes();
    expect(inOrder(all)).toEqual(["me1:2", "me1:3", "me1:1"]);
    expect(xs(all)).toEqual([284, 24, 154]);
    await key("z", { ctrlKey: true });
    expect(xs(await shapes())).toEqual([24, 154, 284]);
  });
});
