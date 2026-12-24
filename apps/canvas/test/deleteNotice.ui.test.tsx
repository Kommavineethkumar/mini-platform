// @vitest-environment happy-dom
// After a delete, one calm notice offers Undo; a shape picked on the board shows its Layers row.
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
import { DELETE_NOTICE_MS, deletedText, LAYER_FLASH, revealLayerRow } from "../src/deleteNotice";
import { validShape, type BoxShape, type Shape } from "../src/model";
import { NOTICE_EXIT_MS } from "../src/useLeaving";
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
const shapes = () => el.querySelector("canvas")?.getAttribute("aria-label") ?? "";
// The notices still there for people: one fading out (data-leaving, inert, hidden from screen readers) is gone for them.
const toasts = () => [...el.querySelectorAll(".toast-wrap:not([data-leaving]) .mini-toast")];
const leavingNotices = () => [...el.querySelectorAll(".toast-wrap[data-leaving]")];
const press = async (label: string) => {
  const b = [...el.querySelectorAll<HTMLButtonElement>(".mini-toast button")].find((x) => x.textContent === label || x.getAttribute("aria-label") === label);
  if (!b) throw new Error(`No ${label} button`);
  await act(async () => { b.click(); });
  await tick(20);
};
const pick = async (x: number, y: number) => {
  const canvas = el.querySelector("canvas");
  if (!canvas) throw new Error("no canvas");
  for (const type of ["pointerdown", "pointerup"]) {
    await act(async () => { canvas.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, bubbles: true, button: 0, pointerId: 1 })); });
  }
  await tick(10);
};

describe("the notice after a delete", () => {
  it("says what went in plain words", () => {
    expect(deletedText(1)).toBe("Deleted 1 shape");
    expect(deletedText(3)).toBe("Deleted 3 shapes");
    expect(DELETE_NOTICE_MS).toBe(5000);
  });

  it("offers Undo, which brings the shapes back and closes it", async () => {
    await open({ "me1:1": rect(), "me1:2": rect({ x: 300, parent: { id: "root", pos: "W" } }), "me1:3": rect({ x: 600, parent: { id: "root", pos: "X" } }) });
    expect(shapes()).toContain("3 shapes");
    await key("a", { ctrlKey: true });
    await key("Delete");
    await vi.waitFor(() => expect(toasts()).toHaveLength(1));
    const notice = toasts()[0];
    expect(notice?.textContent).toContain("Deleted 3 shapes");
    expect(notice?.textContent).not.toContain("!");
    expect(shapes()).not.toContain("3 shapes");
    await press("Undo");
    await vi.waitFor(() => expect(shapes()).toContain("3 shapes"));
    expect(toasts()).toHaveLength(0);
  });

  it("never stacks and leaves by itself", async () => {
    await open({ "me1:1": rect(), "me1:2": rect({ x: 300, parent: { id: "root", pos: "W" } }) });
    await pick(50, 50);
    await key("Delete");
    await vi.waitFor(() => expect(toasts()[0]?.textContent).toContain("Deleted 1 shape"));
    await pick(350, 50);
    await key("Delete");
    await vi.waitFor(() => expect(shapes()).not.toMatch(/\b1 shape/));
    expect(toasts()).toHaveLength(1);
    await tick(DELETE_NOTICE_MS + 100);
    expect(toasts()).toHaveLength(0);
  }, 10000);

  it("goes as soon as another step is undone, so Undo never takes back something else", async () => {
    await open({ "me1:1": rect(), "me1:2": rect({ x: 300, parent: { id: "root", pos: "W" } }) });
    await key("a", { ctrlKey: true });
    await key("Delete");
    await vi.waitFor(() => expect(toasts()).toHaveLength(1));
    await key("z", { ctrlKey: true });
    await vi.waitFor(() => expect(shapes()).toContain("2 shapes"));
    expect(toasts()).toHaveLength(0);
  });
});

describe("the notice at the bottom, on its way out", () => {
  afterEach(() => { document.documentElement.removeAttribute("data-motion"); });

  it("fades out instead of vanishing: kept a moment with its words, inert and hidden from screen readers, then gone", async () => {
    await open({ "me1:1": rect(), "me1:2": rect({ x: 300, parent: { id: "root", pos: "W" } }) });
    await pick(50, 50);
    await key("Delete");
    await vi.waitFor(() => expect(toasts()).toHaveLength(1));
    await press("Dismiss");
    expect(toasts()).toHaveLength(0);
    const [going] = leavingNotices() as HTMLElement[];
    expect(going?.textContent).toContain("Deleted 1 shape");
    expect(going?.getAttribute("aria-hidden")).toBe("true");
    expect((going as HTMLElement & { inert?: boolean }).inert).toBe(true);
    await tick(NOTICE_EXIT_MS + 60);
    expect(el.querySelectorAll(".toast-wrap")).toHaveLength(0);
  });

  it("leaves the same way when undone and when it times out", async () => {
    await open({ "me1:1": rect(), "me1:2": rect({ x: 300, parent: { id: "root", pos: "W" } }) });
    await pick(50, 50);
    await key("Delete");
    await vi.waitFor(() => expect(toasts()).toHaveLength(1));
    await press("Undo");
    expect(leavingNotices()).toHaveLength(1);
    await tick(NOTICE_EXIT_MS + 60);
    expect(el.querySelectorAll(".toast-wrap")).toHaveLength(0);
    await pick(350, 50);
    await key("Delete");
    await vi.waitFor(() => expect(toasts()).toHaveLength(1));
    await tick(DELETE_NOTICE_MS - 100);
    await vi.waitFor(() => expect(leavingNotices()).toHaveLength(1), { timeout: 400, interval: 5 });
    await tick(NOTICE_EXIT_MS + 60);
    expect(el.querySelectorAll(".toast-wrap")).toHaveLength(0);
  }, 10000);

  it("is replaced at once by a new notice while it leaves: never two at a time", async () => {
    await open({ "me1:1": rect(), "me1:2": rect({ x: 300, parent: { id: "root", pos: "W" } }) });
    await pick(50, 50);
    await key("Delete");
    await vi.waitFor(() => expect(toasts()).toHaveLength(1));
    await press("Dismiss");
    expect(leavingNotices()).toHaveLength(1);
    await pick(350, 50);
    await key("Delete");
    expect(el.querySelectorAll(".toast-wrap")).toHaveLength(1);
    expect(leavingNotices()).toHaveLength(0);
    expect(toasts()[0]?.textContent).toContain("Deleted 1 shape");
    await tick(NOTICE_EXIT_MS + 60);
    expect(toasts()).toHaveLength(1);
  });

  it("goes at once with less motion", async () => {
    document.documentElement.setAttribute("data-motion", "reduced");
    await open({ "me1:1": rect() });
    await pick(50, 50);
    await key("Delete");
    await vi.waitFor(() => expect(toasts()).toHaveLength(1));
    await press("Dismiss");
    expect(el.querySelectorAll(".toast-wrap")).toHaveLength(0);
  });
});

describe("a deleted frame with a locked shape in it", () => {
  it("leaves that one on the board, selected, and says so; Undo puts it back in its frame", async () => {
    const F = "me1:1";
    await open({ [F]: rect({ kind: "frame", w: 400, h: 300 }), "me1:2": rect({ x: 20, y: 20, locked: true, parent: { id: F, pos: "V" } } as Partial<BoxShape>), "me1:3": rect({ x: 200, y: 20, parent: { id: F, pos: "W" } } as Partial<BoxShape>) });
    await pick(100, 250);
    await key("Delete");
    await vi.waitFor(() => expect(toasts()[0]?.textContent).toContain("Deleted 1 shape. 1 locked shape stayed."));
    const held = async () => {
      const r = (await createCollabRoom<Shape, never>(host, "canvas", { validate: validShape, scope: "personal" })) as unknown as CanvasRoom;
      const all = r.entries().map((e) => [e.id, (e.value as BoxShape).parent.id]).sort();
      r.close();
      return all;
    };
    expect(await held()).toEqual([["me1:2", "root"]]);
    expect(el.querySelector("canvas")?.getAttribute("aria-label")).toContain("1 selected");
    await press("Undo");
    await vi.waitFor(async () => expect(await held()).toEqual([[F, "root"], ["me1:2", F], ["me1:3", F]]));
  });
});

describe("the Layers row of a shape picked on the board", () => {
  it("comes into view with a short highlight, and not for a row picked in the list", async () => {
    const scrolled: Element[] = [];
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) { scrolled.push(this); };
    try {
      await open({ "me1:1": rect(), "me1:2": rect({ x: 300, parent: { id: "root", pos: "W" } }) });
      await boardAction("Layers", el);
      await tick();
      const row = (id: string) => el.querySelector<HTMLButtonElement>(`ul.layers [data-layer-id="${id}"]`);
      await pick(350, 50);
      expect(row("me1:2")?.getAttribute("aria-pressed")).toBe("true");
      expect(scrolled).toContain(row("me1:2"));
      expect(row("me1:2")?.classList.contains(LAYER_FLASH)).toBe(true);
      scrolled.length = 0;
      await act(async () => { row("me1:1")?.click(); });
      await tick(10);
      expect(row("me1:1")?.getAttribute("aria-pressed")).toBe("true");
      expect(scrolled).toHaveLength(0);
      expect(row("me1:1")?.classList.contains(LAYER_FLASH)).toBe(false);
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
    }
  });

  it("skips a row that is not drawn and only scrolls when asked not to highlight", () => {
    const list = document.createElement("ul");
    list.innerHTML = '<li><button data-layer-id="a">A</button></li>';
    expect(revealLayerRow(list, "missing", false)).toBeNull();
    expect(revealLayerRow(null, "a", false)).toBeNull();
    expect(revealLayerRow(list, "a", true, false)?.classList.contains(LAYER_FLASH)).toBe(false);
    expect(revealLayerRow(list, "a", true)?.classList.contains(LAYER_FLASH)).toBe(true);
  });
});
