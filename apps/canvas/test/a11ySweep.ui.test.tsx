// @vitest-environment happy-dom
// Keyboard and screen readers around the newer board pieces: a notice or Comments that goes while it has focus hands it
// back (never to nothing), Enter and Escape move between the board and its text editor, and the board's name is not
// re-read on every move of a drag.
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
import { DELETE_NOTICE_MS } from "../src/deleteNotice";
import { validShape, type BoxShape, type Shape } from "../src/model";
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

const canvas = () => { const c = el.querySelector("canvas"); if (!c) throw new Error("no canvas"); return c; };
const drag = async (type: string, x: number, y: number) => {
  await act(async () => { canvas().dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, bubbles: true, button: 0, buttons: type === "pointerup" ? 0 : 1, pointerId: 1 })); });
  await tick(5);
};

describe("the notice after a delete, by keyboard", () => {
  it("does not take focus, and its Undo hands focus back to the board", async () => {
    await open({ "me1:1": rect(), "me1:2": rect({ x: 300, parent: { id: "root", pos: "W" } }) });
    canvas().focus();
    await key("a", { ctrlKey: true });
    await key("Delete");
    await vi.waitFor(() => expect(toasts()).toHaveLength(1));
    expect(document.activeElement).toBe(canvas());
    const undo = [...el.querySelectorAll<HTMLButtonElement>(".mini-toast button")].find((b) => b.textContent === "Undo");
    expect(undo?.tabIndex).toBe(0);
    undo?.focus();
    expect(document.activeElement).toBe(undo);
    await press("Undo");
    // Still fading out, the notice is gone for the keyboard: focus is on the board, not left in it.
    expect(leavingNotices()).toHaveLength(1);
    expect(leavingNotices()[0]?.contains(document.activeElement)).toBe(false);
    expect(document.activeElement).toBe(canvas());
    await vi.waitFor(() => expect(shapes()).toContain("2 shapes"));
    expect(toasts()).toHaveLength(0);
    expect(document.activeElement).toBe(canvas());
  });

  it("hands focus back to the board when it leaves by itself while focused", async () => {
    await open({ "me1:1": rect() });
    canvas().focus();
    await key("a", { ctrlKey: true });
    await key("Delete");
    await vi.waitFor(() => expect(toasts()).toHaveLength(1));
    el.querySelector<HTMLButtonElement>('.mini-toast button[aria-label="Dismiss"]')?.focus();
    await tick(DELETE_NOTICE_MS + 100);
    expect(toasts()).toHaveLength(0);
    expect(document.activeElement).toBe(canvas());
  }, 10000);

  it("leaves focus alone when it was somewhere else", async () => {
    await open({ "me1:1": rect() });
    const outside = document.createElement("button");
    document.body.append(outside);
    try {
      await key("a", { ctrlKey: true });
      await key("Delete");
      await vi.waitFor(() => expect(toasts()).toHaveLength(1));
      outside.focus();
      await press("Dismiss");
      expect(toasts()).toHaveLength(0);
      expect(document.activeElement).toBe(outside);
    } finally { outside.remove(); }
  });
});

describe("the selection's buttons, by keyboard", () => {
  it("Delete takes its own button away and hands focus to the board", async () => {
    await open({ "me1:1": rect() });
    canvas().focus();
    await key("a", { ctrlKey: true });
    const del = el.querySelector<HTMLButtonElement>('.sel-group button[aria-label="Delete"]');
    del?.focus();
    expect(document.activeElement).toBe(del);
    await act(async () => { del?.click(); });
    await tick(20);
    expect(del?.isConnected).toBe(false);
    expect(document.activeElement).toBe(canvas());
  });
});

describe("typing in a shape", () => {
  it("Enter puts focus in the editor and Escape gives it back to the board", async () => {
    await open({ "me1:1": rect({ kind: "sticky", text: "Hello" } as Partial<BoxShape>) });
    canvas().focus();
    await key("a", { ctrlKey: true });
    await act(async () => { canvas().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    await tick(20);
    const editor = el.querySelector<HTMLTextAreaElement>("textarea.text-edit");
    expect(editor).not.toBeNull();
    expect(document.activeElement).toBe(editor);
    await act(async () => { editor?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await tick(20);
    expect(el.querySelector("textarea.text-edit")).toBeNull();
    expect(document.activeElement).toBe(canvas());
  });
});

describe("the board's name for screen readers", () => {
  it("keeps its words through a box select and catches up when the press lifts", async () => {
    await open({ "me1:1": rect({ x: 100, y: 100 }), "me1:2": rect({ x: 300, y: 100, parent: { id: "root", pos: "W" } }) });
    const before = shapes();
    expect(before).toBe("Canvas with 2 shapes");
    await drag("pointerdown", 20, 20);
    await drag("pointermove", 250, 250);
    await drag("pointermove", 500, 300);
    expect(shapes()).toBe(before);
    await drag("pointerup", 500, 300);
    await vi.waitFor(() => expect(shapes()).toMatch(/selected$/));
  });
});

describe("Comments, by keyboard", () => {
  it("closed with Escape from inside, hands focus to its toolbar button", async () => {
    await open({ "me1:1": rect() });
    const toggle = () => el.querySelector<HTMLButtonElement>('.bar button[aria-label^="Comments"]');
    expect(toggle()).not.toBeNull();
    await act(async () => { toggle()?.click(); });
    await vi.waitFor(() => expect(el.querySelector(".chat.feedback")).not.toBeNull());
    const close = el.querySelector<HTMLButtonElement>('.chat.feedback button[aria-label="Close comments"]');
    close?.focus();
    expect(document.activeElement).toBe(close);
    await act(async () => { close?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await tick(20);
    // It slides away out of reach (no focus can stay in it), then goes.
    const leaving = el.querySelector(".chat.feedback");
    expect(leaving === null || (leaving.hasAttribute("data-leaving") && leaving.hasAttribute("inert"))).toBe(true);
    expect(document.activeElement).toBe(toggle());
    await vi.waitFor(() => expect(el.querySelector(".chat.feedback")).toBeNull());
  });

  const toggle = () => el.querySelector<HTMLButtonElement>('.bar button[aria-label^="Comments"]');
  const openComments = async () => {
    await act(async () => { toggle()?.click(); });
    await vi.waitFor(() => expect(el.querySelector(".chat.feedback:not([data-leaving])")).not.toBeNull());
  };

  it("slides away as it closes, as Layers does, out of reach of the keyboard and screen readers, then goes", async () => {
    await open({ "me1:1": rect() });
    await openComments();
    await act(async () => { el.querySelector<HTMLButtonElement>('.chat.feedback button[aria-label="Close comments"]')?.click(); });
    const pane = el.querySelector(".chat.feedback");
    expect(pane?.hasAttribute("data-leaving")).toBe(true);
    expect(pane?.hasAttribute("inert")).toBe(true);
    expect(pane?.getAttribute("aria-hidden")).toBe("true");
    expect(toggle()?.getAttribute("aria-pressed")).toBe("false");
    await vi.waitFor(() => expect(el.querySelector(".chat.feedback")).toBeNull());
  });

  it("opened again while it is still leaving, is a fresh panel that closes again", async () => {
    await open({ "me1:1": rect() });
    await openComments();
    const first = el.querySelector(".chat.feedback");
    await act(async () => { el.querySelector<HTMLButtonElement>('.chat.feedback button[aria-label="Close comments"]')?.click(); });
    await act(async () => { toggle()?.click(); });
    const again = el.querySelector(".chat.feedback");
    expect(again?.hasAttribute("data-leaving")).toBe(false);
    expect(again).not.toBe(first);
    await act(async () => { el.querySelector<HTMLButtonElement>('.chat.feedback button[aria-label="Close comments"]')?.click(); });
    expect(el.querySelector(".chat.feedback")?.hasAttribute("data-leaving")).toBe(true);
    await vi.waitFor(() => expect(el.querySelector(".chat.feedback")).toBeNull());
  });

  it("goes at once with less motion", async () => {
    document.documentElement.setAttribute("data-motion", "reduced");
    try {
      await open({ "me1:1": rect() });
      await openComments();
      await act(async () => { el.querySelector<HTMLButtonElement>('.chat.feedback button[aria-label="Close comments"]')?.click(); });
      expect(el.querySelector(".chat.feedback")).toBeNull();
    } finally { document.documentElement.removeAttribute("data-motion"); }
  });
});
