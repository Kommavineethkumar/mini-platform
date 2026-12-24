// @vitest-environment happy-dom
// Naming a frame on the real board: from its name, from Enter and from the command menu; and picking a frame up by its name.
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
import { commands, type CommandContext } from "../src/commands";
import { validShape, type BoxShape as Shape, type Doc, type ShapeId } from "../src/model";
import { leave } from "./leave";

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
  await shared.batch([{ op: "set", id: "me1:1", value: rect({ kind: "frame", x: 100, y: 100, w: 300, h: 200, text: "Plan" }) }]);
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
const at = (x: number, y: number) => ({ clientX: x + 40, clientY: y + 40, bubbles: true, button: 0 });
const press = async (x: number, y: number) => {
  for (const type of ["pointerdown", "pointerup"]) await act(async () => { stage().dispatchEvent(new PointerEvent(type, { ...at(x, y), pointerId: 1 })); });
  await tick();
};
const field = () => el.querySelector<HTMLTextAreaElement>('textarea[aria-label="Frame name"]');
const type = async (text: string, end: string) => {
  const f = field();
  if (!f) throw new Error("no field for the name");
  await act(async () => { f.value = text; f.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { f.dispatchEvent(new KeyboardEvent("keydown", { key: end, bubbles: true, cancelable: true })); leave(f); });
  await tick(60);
};
const name = async () => (await shapes()).get("me1:1")?.text;

describe("naming a frame", () => {
  it("opens from a double-click on the name, one line, and keeps what was typed on Enter", async () => {
    await mount();
    await act(async () => { stage().dispatchEvent(new MouseEvent("dblclick", at(102, 92))); });
    await tick();
    expect(field()?.value).toBe("Plan");
    expect(field()?.maxLength).toBe(120);
    await type("This\n quarter ", "Enter");
    expect(field()).toBeNull();
    expect(await name()).toBe("This quarter");
    await key("z", { metaKey: true });
    expect(await name()).toBe("Plan");
  });

  it("opens from Enter on the selected frame, and from the command menu's entry", async () => {
    await mount();
    stage().focus();
    await key("a", { metaKey: true });
    await key("Enter");
    expect(field()).not.toBeNull();
    await type("Next steps", "Escape");
    expect(await name()).toBe("Next steps");
    const ctx: CommandContext = { selection: ["me1:1" as ShapeId], readOnly: false, doc: new Map([["me1:1", rect({ kind: "frame" })]]) as Doc, presenting: false };
    const command = commands.available(ctx).find((c) => c.id === "frame.name");
    expect(command?.label).toBe("Name this frame");
    await act(async () => { await command?.run(ctx); });
    expect(field()?.value).toBe("Next steps");
    expect(commands.available({ ...ctx, readOnly: true }).some((c) => c.id === "frame.name")).toBe(false);
  });

  it("a press on the name selects the frame, and beside it lets go", async () => {
    await mount();
    await press(102, 92);
    expect(stage().getAttribute("aria-label")).toContain("1 selected");
    await press(300, 60);
    expect(stage().getAttribute("aria-label")).not.toContain("selected");
  });
});
