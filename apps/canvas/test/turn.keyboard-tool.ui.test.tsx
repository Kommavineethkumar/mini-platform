// @vitest-environment happy-dom
// Real Canvas and local SDK room, with fake KV and the existing deterministic drawing recorder.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope } from "@mini/types";

const fixture = vi.hoisted(() => ({ collab: undefined as unknown }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = () => () => {};
  return {
    ...real,
    mini: {
      get collab() { return fixture.collab; },
      context: { workspace: "local:ws_1" }, settings: { labsTurn: true },
      view: { params: {} }, on: () => () => {}, handle, duplicate: real.makeDuplicate(handle),
      ui: { setTitle: () => {}, toast: vi.fn() }, activeInterval: () => () => {},
    },
  };
});
import { createCollabRoom, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import { validShape, type BoxShape, type Shape } from "../src/model";
import { recorder } from "./fixtures/boards";

function fakeKv() {
  const store = new Map<string, unknown>();
  const copy = (data: unknown) => JSON.parse(JSON.stringify(data)) as unknown;
  return {
    store,
    async get(key: string) { const value = store.get(key); return value === undefined ? undefined : copy(value); },
    set: vi.fn(async (key: string, value: unknown) => { store.set(key, copy(value)); }),
    delete: vi.fn(async (key: string) => { store.delete(key); }),
    compareExchange: vi.fn(async (key: string, expected: unknown, replacement: unknown) => {
      if (JSON.stringify(store.get(key)) !== JSON.stringify(expected)) return false;
      if (replacement === undefined) store.delete(key); else store.set(key, copy(replacement));
      return true;
    }),
    async list(prefix = "") { return [...store.keys()].filter((key) => key.startsWith(prefix)); },
  };
}
const scope = personalCollabScope("local:ws_1", { workspace: "My space" });
const box: BoxShape = { kind: "rect", parent: { id: "root", pos: "V" },
  x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent" };
let kv: ReturnType<typeof fakeKv>;
let host: CollabHost;
let root: HTMLElement;
let lastPaint = recorder();
const size = (value: number) => function (this: HTMLElement) { return this.classList.contains("stage") ? value : 0; };
beforeEach(() => {
  root = document.createElement("div");
  document.body.append(root);
  kv = fakeKv();
  host = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  fixture.collab = {
    scope: host.scope, onScope: host.onScope,
    room: ((name: string, opts: CollabRoomOptions<unknown> = {}) => createCollabRoom(host, name, opts)) as MiniCollab["room"],
    setMode: vi.fn(),
  } satisfies MiniCollab;
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(size(800));
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(size(600));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => {
    lastPaint = recorder();
    return lastPaint.g;
  }) as unknown as typeof HTMLCanvasElement.prototype.getContext);
});
afterEach(() => {
  render(null, root);
  root.remove();
  fixture.collab = undefined;
  vi.restoreAllMocks();
});
const canvas = () => {
  const node = root.querySelector("canvas");
  if (!node) throw new Error("Missing Canvas");
  return node;
};
const tool = () => root.querySelector(".canvas-app")?.getAttribute("data-tool");
const cue = () => ({ arrow: lastPaint.calls.some(({ op, args }) => op === "arc" && args[2] === 7), grab: canvas().style.cursor === "grab" });
const writes = () => [kv.set.mock.calls.length, kv.delete.mock.calls.length, kv.compareExchange.mock.calls.length];
const settle = async (ms: number) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
const key = async (value: string, options?: KeyboardEventInit) => {
  await act(async () => { canvas().dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true, ...options })); });
  await settle(120);
};
const move = async (x: number, y: number) => {
  await act(async () => { canvas().dispatchEvent(new PointerEvent("pointermove", {
    clientX: x + 40, clientY: y + 40, bubbles: true, pointerId: 1, pointerType: "mouse",
  })); });
  await settle(30);
};

it("removes the stationary Turn cue when the keyboard chooses Rectangle", async () => {
  const seed = await createCollabRoom<Shape, never>(host, "canvas", { validate: validShape, scope: "personal" });
  try {
    await seed.batch([{ op: "set", id: "me1:1", value: box }]);
  } finally {
    seed.close();
  }
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(canvas().getAttribute("aria-label")).toBe("Canvas with 1 shape"));
  canvas().focus();
  // The normal Select All shortcut selects the one fake shape: no pointer press in setup or in the tested flow.
  await key("a", { ctrlKey: true });
  await vi.waitFor(() => expect(canvas().getAttribute("aria-label")).toBe("Canvas with 1 shape, 1 selected"));
  const boardBefore = JSON.stringify([...kv.store]);
  const opBefore = writes();

  // Same isolated top-right corner as the overlapping-affordance controls, with only Turn enabled.
  await move(112, -12);
  await vi.waitFor(() => expect(cue()).toEqual({ arrow: true, grab: true }));
  expect(tool()).toBe("select");

  await key("r");
  expect(tool()).toBe("rect");
  expect(canvas().getAttribute("aria-label")).toBe("Canvas with 1 shape, 1 selected");
  const rectangleWhileStill = cue();
  // Fresh move is an independent correction control; it never starts a drawing gesture.
  await move(113, -12);
  await vi.waitFor(() => expect(cue()).toEqual({ arrow: false, grab: false }));
  expect(tool()).toBe("rect");

  await key("v");
  expect(tool()).toBe("select");
  // Return to the documented known corner without a pointerdown to demonstrate ordinary functionality.
  await move(112, -12);
  await vi.waitFor(() => expect(cue()).toEqual({ arrow: true, grab: true }));
  expect(document.activeElement).toBe(canvas());
  expect(canvas().getAttribute("aria-label")).toBe("Canvas with 1 shape, 1 selected");
  expect(JSON.stringify([...kv.store])).toBe(boardBefore);
  expect(writes()).toEqual(opBefore);
  expect(rectangleWhileStill).toEqual({ arrow: false, grab: false });
});
