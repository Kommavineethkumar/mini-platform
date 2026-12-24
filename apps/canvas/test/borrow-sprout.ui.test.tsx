// @vitest-environment happy-dom
// Borrow and Sprout meet on the same part of a board. Use the real Canvas app and SDK personal room over local fixture KV.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, readOnly: false, params: {} as Record<string, unknown>, setTitle: (() => {}) as (...a: unknown[]) => void }));
const presences = vi.hoisted(() => vi.fn());
const activeListeners = vi.hoisted(() => new Set<(active: boolean) => void>());
const settings = vi.hoisted(() => new Set<(s: Record<string, boolean>) => void>());
const handlers = vi.hoisted(() => new Map<string, (input: unknown) => unknown>());
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = (name: string, fn: (input: unknown) => unknown) => { handlers.set(name, fn); return () => { if (handlers.get(name) === fn) handlers.delete(name); }; };
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "local:ws_1" }; }, get settings() { return { labsBorrow: true, labsSprout: true, labsTurn: true, labsLaser: true }; },
      view: { get params() { return mocks.params; } }, on: (name: string, fn: (s: Record<string, boolean>) => void) => {
        if (name === "settings") settings.add(fn);
        return () => { settings.delete(fn); };
      }, onActive: (fn: (active: boolean) => void) => { activeListeners.add(fn); return () => { activeListeners.delete(fn); }; }, handle, duplicate: real.makeDuplicate(handle),
      ui: { setTitle: (...a: unknown[]) => mocks.setTitle(...a), toast: vi.fn() },
      activeInterval: () => () => {},
    },
  };
});
import { createCollabRoom, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import type { CanvasRoom } from "../src/collab";
import { validShape, type BoxShape, type Connector, type Shape } from "../src/model";
import { recorder } from "./fixtures/boards";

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
const rect = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });

for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
let lastPaint = recorder();
HTMLCanvasElement.prototype.getContext = (() => {
  lastPaint = recorder();
  return lastPaint.g;
}) as unknown as typeof HTMLCanvasElement.prototype.getContext;
const sproutGhost = () => lastPaint.calls.some(({ op, args }) => op === "=globalAlpha" && args[0] === 0.55);
const lenderRing = () => lastPaint.calls.some(({ op, args }) =>
  op === "roundRect" && args[0] === 116 && args[1] === -4 && args[2] === 108 && args[3] === 108);
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const scope: CollabScope = personalCollabScope("local:ws_1", { workspace: "My space" });
let currentScope = scope;
let otherKv: ReturnType<typeof fakeKv>;
const scopeListeners = new Set<(s: CollabScope) => void>();
let kv: ReturnType<typeof fakeKv>;
let host: CollabHost;
const room = () => createCollabRoom<Shape, never>(host, "canvas", { validate: validShape, scope: "personal" }) as unknown as Promise<CanvasRoom>;
const el = document.createElement("div");
document.body.append(el);
const tick = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const mount = async () => { mocks.params = {}; await act(async () => { render(<App />, el); }); await tick(40); };
const canvas = () => { const c = el.querySelector("canvas"); if (!c) throw new Error("The canvas is not mounted."); return c; };
/** The view starts at world (-40, -40), zoom 1, and the canvas sits at the page origin: client = world + 40. */
const pointer = async (type: string, wx: number, wy: number, altKey = false) => {
  await act(async () => { canvas().dispatchEvent(new PointerEvent(type, { clientX: wx + 40, clientY: wy + 40, bubbles: true, button: 0, pointerId: 1, pointerType: "mouse", altKey })); });
};
const click = async (x: number, y: number, alt = false) => { await pointer("pointerdown", x, y, alt); await pointer("pointerup", x, y, alt); await tick(); };
const move = async (x: number, y: number, alt = false) => { await pointer("pointermove", x, y, alt); await tick(); };
const alt = async (type: "keydown" | "keyup") => { await act(async () => { window.dispatchEvent(new KeyboardEvent(type, { key: "Alt", altKey: type === "keydown" })); }); await tick(); };
const undo = () => el.querySelector<HTMLButtonElement>('.bar button[aria-label="Undo"]');
const key = async (k: string, o: KeyboardEventInit = {}) => { await act(async () => { canvas().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, ...o })); }); await tick(120); };
/** What the board holds now, as anyone else opening it would read it. */
const stored = async () => { const r = await room(); const out = new Map(r.entries().map((e) => [e.id as string, e.value])); r.close(); return out; };
const added = (m: Map<string, Shape>) => [...m].filter(([id]) => id !== "me1:1" && id !== "me1:2");
const lines = (m: Map<string, Shape>) => added(m).flatMap(([, s]) => (s.kind === "connector" ? [s as Connector] : []));
const label = () => canvas().getAttribute("aria-label");
const overlap = [126, 50] as const;

beforeEach(async () => {
  kv = fakeKv();
  currentScope = scope;
  otherKv = fakeKv();
  host = { get kv() { return (currentScope === scope ? kv : otherKv) as unknown as CollabHost["kv"]; }, scope: () => mocks.readOnly ? { ...currentScope, capabilities: { ...currentScope.capabilities, canWrite: false, canArrange: false } } : currentScope, onScope: (fn) => { scopeListeners.add(fn); return () => { scopeListeners.delete(fn); }; }, workspace: () => currentScope.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = { scope: host.scope, onScope: host.onScope, room: (async (name: string, opts: CollabRoomOptions<unknown> = {}) => {
    const r = await createCollabRoom(host, name, opts);
    const send = r.setPresence.bind(r);
    vi.spyOn(r, "setPresence").mockImplementation((p) => { presences(p); send(p); });
    return r;
  }) as MiniCollab["room"], setMode: vi.fn() };
  mocks.collab = collab;
  const shared = await room();
  await shared.batch([{ op: "set", id: "me1:1", value: rect() }, { op: "set", id: "me1:2", value: rect({ x: 120, fill: "danger", stroke: "progress", parent: { id: "root", pos: "b" } }) }]);
  shared.close();
});
afterEach(() => { render(null, el); handlers.clear(); settings.clear(); activeListeners.clear(); scopeListeners.clear(); presences.mockClear(); mocks.readOnly = false; mocks.setTitle = () => {}; });

describe("Borrow a look beside Sprout controls", () => {
  it("borrows only the style under a Sprout control, keeps the original selection, and needs only one Undo", async () => {
    await mount();
    const before = await stored();
    await click(50, 50);
    await click(...overlap, true);
    const after = await stored();
    expect(after.size).toBe(2);
    expect(after.get("me1:1")).toEqual({ ...before.get("me1:1"), fill: "danger", stroke: "progress" });
    expect(after.get("me1:2")).toEqual(before.get("me1:2"));
    expect(label()).toBe("Canvas with 2 shapes, 1 selected");
    // Borrowing the same donor again makes no edit only if the recipient is still selected.
    await click(...overlap, true);
    expect(await stored()).toEqual(after);
    await key("z", { ctrlKey: true });
    expect(await stored()).toEqual(before);
    expect(undo()?.disabled).toBe(true);
  });

  it("shows only the action that the next click would take, even while the pointer is still", async () => {
    await mount();
    const before = await stored();
    await click(50, 50);
    await move(...overlap);
    expect(canvas().style.cursor).toBe("pointer");
    expect(sproutGhost()).toBe(true);
    expect(lenderRing()).toBe(false);
    await alt("keydown");
    expect({ cursor: canvas().style.cursor, sprout: sproutGhost(), borrow: lenderRing() }).toEqual({ cursor: "copy", sprout: false, borrow: true });
    await alt("keyup");
    expect({ cursor: canvas().style.cursor, sprout: sproutGhost(), borrow: lenderRing() }).toEqual({ cursor: "pointer", sprout: true, borrow: false });
    expect(await stored()).toEqual(before);
  });

  it("clears both the lending preview and copy cursor on blur, without editing", async () => {
    await mount();
    const before = await stored();
    await click(50, 50);
    await move(...overlap, true);
    expect(canvas().style.cursor).toBe("copy");
    expect(lenderRing()).toBe(true);
    expect(sproutGhost()).toBe(false);
    await act(async () => { window.dispatchEvent(new Event("blur")); });
    await tick();
    expect({ cursor: canvas().style.cursor, borrow: lenderRing() }).toEqual({ cursor: "", borrow: false });
    expect(await stored()).toEqual(before);
  });

  it("clears the cursor on leaving the board and ignores Alt until the pointer returns", async () => {
    await mount();
    const before = await stored();
    await click(50, 50);
    await move(...overlap, true);
    expect(canvas().style.cursor).toBe("copy");
    await pointer("pointerleave", -50, 50, true);
    await alt("keyup");
    await alt("keydown");
    expect({ cursor: canvas().style.cursor, borrow: lenderRing(), sprout: sproutGhost() }).toEqual({ cursor: "", borrow: false, sprout: false });
    expect(await stored()).toEqual(before);
  });

  it("refreshes stationary hover when Borrow and Sprout are switched off", async () => {
    await mount();
    const before = await stored();
    await click(50, 50);
    await move(...overlap, true);
    expect(canvas().style.cursor).toBe("copy");
    const switchLabs = async (labsSprout: boolean) => {
      await act(async () => { for (const fn of settings) fn({ labsBorrow: false, labsSprout }); });
      await tick();
    };
    await switchLabs(true);
    expect({ cursor: canvas().style.cursor, borrow: lenderRing(), sprout: sproutGhost() }).toEqual({ cursor: "pointer", borrow: false, sprout: true });
    await switchLabs(false);
    expect({ cursor: canvas().style.cursor, borrow: lenderRing(), sprout: sproutGhost() }).toEqual({ cursor: "", borrow: false, sprout: false });
    expect(await stored()).toEqual(before);
  });

  it("shows Sprout controls only while the current tool can use them", async () => {
    await mount();
    const before = await stored();
    const drawingTool = () => el.querySelector(".canvas-app")?.getAttribute("data-tool");
    const plus = () => lastPaint.calls.some(({ op, args }) => op === "arc" && args[0] === overlap[0] &&
      args[1] === overlap[1] && (args[2] === 9 || args[2] === 11));
    const affordance = () => ({ plus: plus(), ghost: sproutGhost(), cursor: canvas().style.cursor });
    await click(50, 50); // Select only; no click in the Sprout or Connector mode.
    expect(label()).toBe("Canvas with 2 shapes, 1 selected");
    await move(...overlap);
    expect(drawingTool()).toBe("select");
    expect(affordance()).toEqual({ plus: true, ghost: true, cursor: "pointer" });

    await key("l");
    expect(drawingTool()).toBe("connector");
    expect(label()).toBe("Canvas with 2 shapes, 1 selected");
    const withoutPointerMovement = affordance();
    await move(overlap[0] + 1, overlap[1]);
    const afterFreshMove = affordance();

    await key("v");
    expect(drawingTool()).toBe("select");
    await move(...overlap);
    expect(affordance()).toEqual({ plus: true, ghost: true, cursor: "pointer" });
    expect(await stored()).toEqual(before);
    expect(afterFreshMove).toEqual({ plus: false, ghost: false, cursor: "" });
    expect(withoutPointerMovement).toEqual({ plus: false, ghost: false, cursor: "" });
  });

  it("an ordinary click in the same spot adds one connected shape, not the donor's look", async () => {
    await mount();
    const before = await stored();
    await click(50, 50);
    await click(...overlap);
    const after = await stored();
    expect(after.size).toBe(4);
    expect(after.get("me1:1")).toEqual(before.get("me1:1"));
    expect(after.get("me1:2")).toEqual(before.get("me1:2"));
    expect(lines(after)).toHaveLength(1);
    expect(lines(after)[0]?.from).toEqual({ shape: "me1:1", side: "right" });
    expect(label()).toBe("Canvas with 4 shapes, 1 selected");
    await key("z", { ctrlKey: true });
    expect(await stored()).toEqual(before);
    expect(undo()?.disabled).toBe(true);
  });

  it("allows neither a preview nor a write on a read-only board", async () => {
    mocks.readOnly = true;
    await mount();
    const before = await stored();
    await click(50, 50);
    await move(...overlap, true);
    expect(lenderRing()).toBe(false);
    expect(sproutGhost()).toBe(false);
    expect(canvas().style.cursor).not.toBe("copy");
    await click(...overlap, true);
    await click(...overlap);
    expect(await stored()).toEqual(before);
  });
});

describe("Laser takes over the next Canvas pointer action", () => {
  it("replaces a stationary Sprout/Turn hint, and Escape restores the hint without moving", async () => {
    await mount();
    await click(50, 50);
    await move(...overlap);
    expect(canvas().style.cursor).toBe("pointer");
    expect(sproutGhost()).toBe(true);
    await key("k");
    expect({ cursor: canvas().style.cursor, sprout: sproutGhost() }).toEqual({ cursor: "crosshair", sprout: false });
    await move(112, -12);
    expect(canvas().style.cursor).toBe("crosshair");
    await key("Escape");
    expect(canvas().style.cursor).toBe("grab");
    expect(label()).toBe("Canvas with 2 shapes, 1 selected");
  });

  it("draws a temporary laser trail instead of borrowing a style or editing the board", async () => {
    await mount();
    const before = await stored();
    await click(50, 50);
    await key("k");
    await move(...overlap, true);
    expect({ cursor: canvas().style.cursor, sprout: sproutGhost(), borrow: lenderRing() }).toEqual({ cursor: "crosshair", sprout: false, borrow: false });
    await pointer("pointerdown", ...overlap, true);
    await move(151, 66, true);
    await pointer("pointerup", 151, 66, true);
    await tick(50);
    expect(el.querySelector(".laser-line")).not.toBeNull();
    expect(await stored()).toEqual(before);
    expect(undo()?.disabled).toBe(true);
    expect(label()).toBe("Canvas with 2 shapes, 1 selected");
  });
});

it("does not extend a held trail after pressing Stop", async () => {
  await mount();
  await click(50, 50);
  await key("k");
  await pointer("pointerdown", 126, 50);
  await move(151, 66);
  await tick(60);
  const lines = () => [...el.querySelectorAll(".laser-line")].map((l) => Number(l.getAttribute("x2")));
  expect(lines()).toContain(191);
  const stop = [...el.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Stop");
  if (!stop) throw new Error("The laser is not on");
  await act(async () => { stop.click(); });
  expect(el.querySelector(".laser-pill")).toBeNull();
  await move(206, 70);
  await pointer("pointerup", 206, 70);
  await tick(60);
  expect(lines()).not.toContain(246);
  expect(undo()?.disabled).toBe(true);
  expect(label()).toBe("Canvas with 2 shapes, 1 selected");
});

it("clears the active trail when the Laser lab is switched off during a stroke", async () => {
  await mount();
  const before = await stored();
  await click(50, 50);
  await key("k");
  await pointer("pointerdown", 126, 50);
  await move(151, 66);
  expect(presences).toHaveBeenCalledWith(expect.objectContaining({ live: expect.objectContaining({ laser: expect.anything() }) }));
  presences.mockClear();
  await act(async () => { for (const fn of settings) fn({ labsBorrow: true, labsSprout: true, labsTurn: true, labsLaser: false }); });
  await tick();
  expect(el.querySelector(".laser-pill")).toBeNull();
  expect(presences).toHaveBeenCalledWith({ live: null });
  await move(206, 70);
  await pointer("pointerup", 206, 70);
  await tick(60);
  expect(presences).not.toHaveBeenCalledWith(expect.objectContaining({ live: expect.objectContaining({ laser: expect.anything() }) }));
  expect(await stored()).toEqual(before);
  expect(undo()?.disabled).toBe(true);
});


describe("A laser stroke stays within one active board view", () => {
  const laserPresence = expect.objectContaining({ live: expect.objectContaining({ laser: expect.anything() }) });
  const begin = async () => {
    await mount();
    await key("k");
    await pointer("pointerdown", 126, 50);
    await move(151, 66);
    expect(presences).toHaveBeenCalledWith(laserPresence);
    expect(el.querySelector(".laser-line")).not.toBeNull();
    presences.mockClear();
  };
  const staleTail = async () => {
    await move(206, 70);
    await pointer("pointerup", 206, 70);
    await tick(60);
    expect(presences).not.toHaveBeenCalledWith(laserPresence);
    expect(undo()?.disabled).toBe(true);
  };

  it.each(["window blur", "hidden pane"])("retires a held laser stroke on %s until a new press", async (boundary) => {
    await begin();
    const before = await stored();
    await act(async () => {
      if (boundary === "window blur") window.dispatchEvent(new Event("blur"));
      else for (const fn of activeListeners) fn(false);
    });
    expect(presences).toHaveBeenCalledWith({ live: null });
    await staleTail();
    expect(await stored()).toEqual(before);

    if (boundary === "hidden pane") await act(async () => { for (const fn of activeListeners) fn(true); });
    await pointer("pointerdown", 150, 30);
    await move(180, 50);
    await pointer("pointerup", 180, 50);
    expect(presences).toHaveBeenCalledWith(laserPresence);
    expect(await stored()).toEqual(before);
  });

  it("drops the old trail and does not continue it on a different board", async () => {
    const title = vi.fn();
    mocks.setTitle = title;
    await begin();
    await act(async () => {
      currentScope = personalCollabScope("local:ws_2", { workspace: "Another space" });
      for (const fn of [...scopeListeners]) fn(currentScope);
    });
    await tick(60);
    expect(title).toHaveBeenCalledWith("Canvas", "Another space");
    const lingering = el.querySelector(".laser-line");
    await staleTail();
    expect(lingering).toBeNull();
    expect(await stored()).toEqual(new Map());
  });

  it("does not extend or ring a stroke after pointer capture was lost", async () => {
    await begin();
    const before = await stored();
    await pointer("lostpointercapture", 151, 66);
    const finished = presences.mock.calls.flatMap(([p]) => p.live?.laser ?? []);
    expect(finished).toHaveLength(1);
    expect(finished[0]?.ring).toBeUndefined();
    presences.mockClear();
    await staleTail();
    expect(await stored()).toEqual(before);
  });
});

it("retires a held laser before paint when its switch goes Off then On", async () => {
  await mount();
  const before = await stored();
  const laserPresence = expect.objectContaining({ live: expect.objectContaining({ laser: expect.anything() }) });
  await key("k");
  await pointer("pointerdown", 126, 50);
  await move(151, 66);
  expect(presences).toHaveBeenCalledWith(laserPresence);
  presences.mockClear();
  await act(() => {
    for (const fn of settings) fn({ labsBorrow: true, labsSprout: true, labsTurn: true, labsLaser: false });
    // The held pointer lifts before the settings update paints, and before the user enables the lab again.
    canvas().dispatchEvent(new PointerEvent("pointerup", { clientX: 246, clientY: 110, bubbles: true, button: 0, pointerId: 1, pointerType: "mouse" }));
    for (const fn of settings) fn({ labsBorrow: true, labsSprout: true, labsTurn: true, labsLaser: true });
  });
  await tick(60);
  expect(presences).toHaveBeenCalledWith({ live: null });
  expect(presences).not.toHaveBeenCalledWith(laserPresence);
  expect(el.querySelector(".laser-pill")).toBeNull();
  presences.mockClear();
  await key("k");
  await pointer("pointerdown", 126, 50);
  await move(151, 66);
  await pointer("pointerup", 151, 66);
  expect(presences).toHaveBeenCalledWith(laserPresence);
  expect(await stored()).toEqual(before);
  expect(undo()?.disabled).toBe(true);
});
