// @vitest-environment happy-dom
// The board's status line for screen readers (boardSay.ts): a shape this person adds is said with the way back, a tool
// picked by its key is named, and the zoom is said once it has rested, never while it moves. Plain words throughout.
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
import { addedShapes, addedWords, toolWords, zoomWords } from "../src/boardSay";
import { ZOOM_REST_MS } from "../src/zoomReadout";
import { boardAction } from "./fixtures/boardMenus";
import { validShape, type BoxShape, type Doc, type Shape, type ShapeId } from "../src/model";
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
const shapes = () => el.querySelector("canvas")?.getAttribute("aria-label") ?? "";
const canvas = () => { const c = el.querySelector("canvas"); if (!c) throw new Error("no canvas"); return c; };
const drag = async (type: string, x: number, y: number) => {
  await act(async () => { canvas().dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, bubbles: true, button: 0, buttons: type === "pointerup" ? 0 : 1, pointerId: 1 })); });
  await tick(5);
};

const said = () => (el.querySelector('.sr-only[role="status"][aria-live="polite"]')?.textContent ?? "").trim();

describe("the words", () => {
  it("say what was added and the way back, in plain words", () => {
    expect(addedWords(["rect"])).toBe("Rectangle added. Undo takes it back.");
    expect(addedWords(["sticky"])).toBe("Sticky note added. Undo takes it back.");
    expect(addedWords([undefined])).toBe("Shape added. Undo takes it back.");
    expect(addedWords(["rect", "ellipse", "connector"])).toBe("3 shapes added. Undo takes them back.");
    expect(toolWords("Rectangle")).toBe("Rectangle tool");
    expect(zoomWords(1.25)).toBe("Zoomed to 125%.");
    for (const w of [addedWords(["rect"]), addedWords(["rect", "rect"]), toolWords("Select"), zoomWords(0.5)]) expect(w).not.toContain("!");
  });

  it("count only the selected shapes that were not on the board before", () => {
    const before: Doc = new Map([["a:1" as ShapeId, rect()]]);
    expect(addedShapes(before, ["a:1" as ShapeId, "a:2" as ShapeId])).toEqual(["a:2"]);
    expect(addedShapes(before, ["a:1" as ShapeId])).toEqual([]);
  });
});

describe("the board's status line", () => {
  it("names a tool picked by its key", async () => {
    await open();
    canvas().focus();
    await key("r");
    expect(said()).toBe("Rectangle tool");
    await key("v");
    expect(said()).toBe("Select tool");
  });

  it("says a drawn shape, with Undo, rather than the tool going back to Select", async () => {
    await open();
    canvas().focus();
    await key("r");
    await drag("pointerdown", 100, 100);
    await drag("pointermove", 200, 180);
    await drag("pointerup", 200, 180);
    await vi.waitFor(() => expect(shapes()).toContain("1 shape"));
    expect(said()).toBe("Rectangle added. Undo takes it back.");
  });

  it("says a duplicate, and says it again for a second one", async () => {
    await open({ "me1:1": rect() });
    canvas().focus();
    await key("a", { ctrlKey: true });
    await key("d", { ctrlKey: true });
    await vi.waitFor(() => expect(shapes()).toContain("2 shapes"));
    expect(said()).toBe("Rectangle added. Undo takes it back.");
    const first = el.querySelector('.sr-only[role="status"][aria-live="polite"]')?.textContent;
    await key("d", { ctrlKey: true });
    await vi.waitFor(() => expect(shapes()).toContain("3 shapes"));
    expect(said()).toBe("Rectangle added. Undo takes it back.");
    // The same words are told again: the line itself changes.
    expect(el.querySelector('.sr-only[role="status"][aria-live="polite"]')?.textContent).not.toBe(first);
  });

  it("says the zoom once it has rested, while the board has focus", async () => {
    await open({ "me1:1": rect() });
    const before = said();
    await boardAction("Zoom in");
    canvas().focus();
    await tick(200);
    const pct = el.querySelector(".zoom-readout")?.textContent ?? "";
    expect(pct).toBe("125%");
    // Nothing while it moves: only once it has rested.
    expect(said()).toBe(before);
    await tick(ZOOM_REST_MS + 100);
    expect(said()).toBe("Zoomed to 125%.");
  }, 10000);

  it("keeps the zoom to itself when the focus is not in the board", async () => {
    await open({ "me1:1": rect() });
    const before = said();
    await boardAction("Zoom in");
    (document.activeElement as HTMLElement | null)?.blur();
    await tick(ZOOM_REST_MS + 300);
    expect(el.querySelector(".zoom-readout")?.textContent).toBe("125%");
    expect(said()).toBe(before);
  }, 10000);
});
