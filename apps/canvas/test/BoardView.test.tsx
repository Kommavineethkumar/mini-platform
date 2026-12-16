// @vitest-environment happy-dom
// The board view's markup, pinned: an empty board, and one with shapes and its layer list open. The snapshots were taken
// before the JSX moved out of `App()`, so they hold the move to "nothing on screen changed".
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
import { BoardView } from "../src/BoardView";
import type { CanvasRoom } from "../src/collab";
import { validShape, type BoxShape, type Shape } from "../src/model";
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
/** The markup with what differs from run to run taken out: generated ids and the references to them. */
const normalise = (html: string) => html
  .replace(/\b(id|for|aria-labelledby|aria-describedby|aria-controls|aria-owns|list)="[^"]*"/g, '$1="*"')
  .replace(/></g, ">\n<");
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

describe("the board view", () => {
  it("is a component of its own", () => {
    expect(typeof BoardView).toBe("function");
  });

  it("draws an empty board with its first-run card", async () => {
    await open();
    const card = el.querySelector(".hint.first-run");
    expect(card?.querySelector(".first-run-title")?.textContent).toBe("Start your board");
    expect(card?.querySelector(".first-run-step")?.textContent).toBe("Pick a tool and drag on the canvas to draw.");
    // The keys are the toolbar's own: S, R and T pick those tools, and the command menu's shortcut opens it.
    const keys = [...(card?.querySelectorAll(".first-run-key") ?? [])].map((k) => k.textContent);
    expect(keys.slice(0, 3)).toEqual(["S Sticky note", "R Rectangle", "T Text"]);
    expect(keys[3]).toMatch(/J Command menu$/);
    expect(card?.textContent).not.toContain("!");
    expect(normalise(el.innerHTML)).toMatchSnapshot();
  });

  it("fades the first-run card out once the board has a shape", async () => {
    const collab = mocks.collab as MiniCollab;
    const original = collab.room;
    let active: CanvasRoom | undefined;
    collab.room = (async (name: string, opts: CollabRoomOptions<unknown>) => {
      const room = await original(name, opts);
      if (name === "canvas") active = room as CanvasRoom;
      return room;
    }) as MiniCollab["room"];
    await open();
    expect(el.querySelector(".first-run")?.hasAttribute("data-leaving")).toBe(false);
    if (!active) throw new Error("Missing open Canvas room");
    const room = active;
    await act(async () => { await room.batch([{ op: "set", id: "me1:1", value: rect() }]); });
    await tick(0);
    // It stays a moment, marked as leaving and hidden from assistive tech, so it can fade out rather than vanish.
    const leaving = el.querySelector(".first-run");
    expect(leaving?.hasAttribute("data-leaving")).toBe(true);
    expect(leaving?.getAttribute("aria-hidden")).toBe("true");
    await tick(200);
    expect(el.querySelector(".first-run")).toBeNull();
    expect(el.querySelector("canvas")?.getAttribute("aria-label")).toContain("1 shape");
  });

  it("does not leave Canvas shapes or layers visible when the room closes", async () => {
    const collab = mocks.collab as MiniCollab;
    const original = collab.room;
    let active: CanvasRoom | undefined;
    collab.room = (async (name: string, opts: CollabRoomOptions<unknown>) => {
      const room = await original(name, opts);
      if (name === "canvas") active = room as CanvasRoom;
      return room;
    }) as MiniCollab["room"];
    await open({ "me1:1": rect() });
    await boardAction("Layers", el);
    await tick();
    expect(el.querySelector("canvas")?.getAttribute("aria-label")).toContain("1 shape");
    expect(el.querySelectorAll("ul.layers > li")).toHaveLength(1);
    if (!active) throw new Error("Missing open Canvas room");
    const room = active;
    await act(() => room.close());
    await vi.waitFor(() => expect(el.textContent).toContain("This canvas is no longer available."));
    expect(el.querySelector("canvas")?.hidden).toBe(true);
    expect(el.querySelector("ul.layers")).toBeNull();
    expect(el.textContent).not.toContain("Nothing on this canvas yet.");
  });

  it("slides the Layers pane out when closed, out of reach, and gives focus back to More", async () => {
    await open({ "me1:1": rect() });
    await boardAction("Layers", el);
    await tick();
    const close = el.querySelector<HTMLButtonElement>('button[aria-label="Close layers"]');
    if (!close) throw new Error("no Close layers button");
    close.focus();
    await act(() => close.click());
    const pane = el.querySelector(".layers-pane");
    expect(pane?.hasAttribute("data-leaving")).toBe(true);
    expect(pane?.hasAttribute("inert")).toBe(true);
    expect(pane?.getAttribute("aria-hidden")).toBe("true");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("More");
    await vi.waitFor(() => expect(el.querySelector(".layers-pane")).toBeNull());
  });

  it("closes the Layers pane on Escape once nothing is selected, as its close button does", async () => {
    await open({ "me1:1": rect() });
    await boardAction("Layers", el);
    await tick();
    const row = el.querySelector<HTMLButtonElement>("ul.layers button");
    if (!row) throw new Error("no Layers row");
    row.focus();
    // A selected shape: the first Escape lets go of it and the pane stays.
    await act(() => row.click());
    expect(el.querySelector("canvas")?.getAttribute("aria-label")).toContain("1 selected");
    const press = () => act(() => { row.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await press();
    expect(el.querySelector("canvas")?.getAttribute("aria-label")).not.toContain("selected");
    expect(el.querySelector(".layers-pane")?.hasAttribute("data-leaving")).toBe(false);
    await press();
    expect(el.querySelector(".layers-pane")?.hasAttribute("data-leaving")).toBe(true);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("More");
    await vi.waitFor(() => expect(el.querySelector(".layers-pane")).toBeNull());
  });

  it("preserves focused Layers below the first chunk when the room adds and removes a shape", async () => {
    const collab = mocks.collab as MiniCollab;
    const original = collab.room;
    let active: CanvasRoom | undefined;
    collab.room = (async (name: string, opts: CollabRoomOptions<unknown>) => {
      const room = await original(name, opts);
      if (name === "canvas") active = room as CanvasRoom;
      return room;
    }) as MiniCollab["room"];
    let showMore: (() => void) | undefined;
    vi.stubGlobal("IntersectionObserver", class {
      constructor(private callback: IntersectionObserverCallback) {}
      observe(node: Element) {
        if (node.closest("ul.layers")) showMore = () => this.callback(
          [{ isIntersecting: true }] as IntersectionObserverEntry[], this as unknown as IntersectionObserver,
        );
      }
      disconnect() {}
    });
    try {
      await open(Object.fromEntries(Array.from({ length: 119 }, (_, i) => [`me1:${i+1}`, rect()])));
      await boardAction("Layers", el);
      const buttons = () => el.querySelectorAll<HTMLButtonElement>("ul.layers button[data-layer-id]");
      expect(buttons()).toHaveLength(60);
      await vi.waitFor(() => expect(showMore).toBeDefined());
      await act(() => showMore?.());
      expect(buttons()).toHaveLength(119);
      const button = buttons()[79];
      if (!button || !active) throw new Error("Missing deep row or room");
      await act(() => { button.click(); button.focus(); });
      const room = active;
      await act(async () => { await room.update("peer1:1", rect()); });
      await vi.waitFor(() => expect(el.querySelector('ul.layers [data-layer-id="peer1:1"]')).not.toBeNull());
      expect(buttons()).toHaveLength(119);
      expect(document.activeElement).toBe(button);
      expect(button.getAttribute("aria-pressed")).toBe("true");
      await act(async () => { await room.remove("peer1:1"); });
      await vi.waitFor(() => expect(el.querySelector('ul.layers [data-layer-id="peer1:1"]')).toBeNull());
      expect(document.activeElement).toBe(button);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("draws a board with shapes, one selected and the layer list open, as it always has", async () => {
    await open({
      "me1:1": rect(),
      "me1:2": rect({ x: 203, y: 37, h: 60, parent: { id: "root", pos: "W" } }),
    });
    const canvas = el.querySelector("canvas");
    if (!canvas) throw new Error("no canvas");
    for (const type of ["pointerdown", "pointerup"]) {
      await act(async () => { canvas.dispatchEvent(new PointerEvent(type, { clientX: 90, clientY: 90, bubbles: true, button: 0, pointerId: 1 })); });
    }
    await boardAction("Layers", el);
    await tick();
    expect(el.querySelectorAll("ul.layers > li")).toHaveLength(2);
    expect(normalise(el.innerHTML)).toMatchSnapshot();
  });
});
