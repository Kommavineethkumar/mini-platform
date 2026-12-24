// @vitest-environment happy-dom
// What a screen reader is told about the board: which shape is selected, what the keyboard just did to it (move, delete,
// undo, order), and the list of shapes in Layers, with the frame a shape is in and what a connector joins.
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

import { validShape, type BoxShape, type Shape, type ShapeId } from "../src/model";
import { StarterCards } from "../src/FirstRun";
import { boardAction } from "./fixtures/boardMenus";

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
const open = async (seed: Record<string, Shape> = {}) => {
  const room = (await createCollabRoom<Shape, never>(host, "canvas", { validate: validShape, scope: "personal" })) as unknown as CanvasRoom;
  const ops = Object.entries(seed).map(([id, value]) => ({ op: "set" as const, id, value }));
  if (ops.length) await room.batch(ops);
  room.close();
  await act(async () => { render(<App />, el); });
  await tick(40);
};

beforeEach(() => {
  const kv = fakeKv();
  host = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = { scope: () => scope, onScope: host.onScope, room: ((name: string, opts: CollabRoomOptions<unknown> = {}) => createCollabRoom(host, name, opts)) as MiniCollab["room"], setMode: vi.fn() };
  mocks.collab = collab;
});
afterEach(() => { render(null, el); });

const key = async (k: string, o: KeyboardEventInit = {}) => {
  await act(async () => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); });
  await tick(10);
};
const canvas = () => { const c = el.querySelector("canvas"); if (!c) throw new Error("no canvas"); return c; };
const said = () => (el.querySelector('.sr-only[role="status"][aria-live="polite"]')?.textContent ?? "").trim();
const hint = () => document.getElementById(canvas().getAttribute("aria-describedby") ?? "")?.textContent ?? "";
const pos = (n: string, id = "root") => ({ id: id as "root", pos: n });
const one = () => ({ "me1:1": rect({ text: "First step" }) });

describe("the board says what is selected on it", () => {
  it("names the shape, on selecting it and in the board's own description", async () => {
    await open(one());
    expect(hint()).toBe("Page Down and Page Up go from shape to shape. Layers, in the More menu, lists them all.");
    canvas().focus();
    await key("a", { ctrlKey: true });
    expect(said()).toBe("Rectangle: First step selected.");
    expect(hint()).toBe("Rectangle: First step selected.");
    await key("Escape");
    expect(said()).toBe("Nothing selected.");
  });

  it("counts several", async () => {
    await open({ ...one(), "me1:2": rect({ x: 300, parent: pos("W") }) });
    canvas().focus();
    await key("a", { ctrlKey: true });
    expect(said()).toBe("2 shapes selected.");
  });
});

describe("the board says what the keyboard did", () => {
  it("tells where a shape came to rest, once, after the arrow keys stop", async () => {
    await open(one());
    canvas().focus();
    await key("a", { ctrlKey: true });
    await key("ArrowRight", { shiftKey: true });
    await key("ArrowRight", { shiftKey: true });
    await key("ArrowDown");
    expect(said()).toBe("Rectangle: First step selected.");
    await tick(600);
    expect(said()).toBe("Rectangle: First step moved to X 20, Y 1.");
  });

  it("names what was deleted, and what Undo and Redo changed", async () => {
    await open(one());
    canvas().focus();
    await key("a", { ctrlKey: true });
    await key("Delete");
    await vi.waitFor(() => expect(said()).toBe("Rectangle: First step deleted. Undo brings it back."));
    await key("z", { ctrlKey: true });
    await vi.waitFor(() => expect(said()).toBe("Undone. Rectangle: First step is back."));
    await key("z", { ctrlKey: true, shiftKey: true });
    await vi.waitFor(() => expect(said()).toBe("Redone. Rectangle: First step removed."));
  });

  it("says a change of order", async () => {
    await open({ ...one(), "me1:2": rect({ x: 300, parent: pos("W") }) });
    canvas().focus();
    await key("a", { ctrlKey: true });
    await key("[");
    await vi.waitFor(() => expect(said()).toBe("2 shapes sent to the back."));
  });
});

describe("Layers", () => {
  it("is a list that says which frame a shape is in and what a connector joins", async () => {
    await open({
      "me1:1": rect({ kind: "frame", text: "Plan", w: 400, h: 300 }),
      "me1:2": rect({ text: "Start", parent: pos("V", "me1:1") }),
      "me1:3": rect({ text: "Done", x: 600, parent: pos("W") }),
      "me1:4": { kind: "connector", parent: { id: "root", pos: "X" }, from: { shape: "me1:2" as ShapeId, side: "auto" }, to: { shape: "me1:3" as ShapeId, side: "auto" }, route: "elbow", fromHead: "none", toHead: "arrow", stroke: "accent" },
      "me1:5": { kind: "connector", text: "yes", parent: { id: "root", pos: "Y" }, from: { shape: "me1:2" as ShapeId, side: "auto" }, to: { shape: "me1:3" as ShapeId, side: "auto" }, route: "elbow", fromHead: "none", toHead: "arrow", stroke: "accent" },
    });
    await boardAction("Layers");
    await tick();
    const list = el.querySelector<HTMLElement>("ul.layers");
    expect(list?.getAttribute("role")).toBe("list");
    const rows = [...(list?.querySelectorAll("button[data-layer-id]") ?? [])].map((b) => b.textContent);
    expect(rows).toEqual(["Connector: yes, from Rectangle: Start to Rectangle: Done", "Connector: Start to Done", "Rectangle: Done", "Frame: Plan", "Rectangle: Start, in Frame: Plan"]);
    expect(list?.querySelector("button[data-layer-fold]")?.getAttribute("aria-label")).toBe("Frame: Plan, 1 layer inside");
  });
});

it("the starting layouts keep their list role, which WebKit drops from an unstyled list", async () => {
  await act(async () => { render(<StarterCards onPick={() => {}} />, el); });
  expect(el.querySelector("ul")?.getAttribute("role")).toBe("list");
});
