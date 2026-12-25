// @vitest-environment happy-dom
// Getting around a board in the running Canvas: the command menu opens from the keyboard and runs a command, frames
// are stepped through as slides with the editing chrome out of the way, and a link opens the board on its target
// (or says the target is gone). The room is the SDK's real personal one over a fake kv.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({ workspace: "local:ws_1", collab: undefined as unknown, kv: undefined as unknown, params: {} as Record<string, unknown> }));
const listeners = vi.hoisted(() => new Map<string, Set<(c: unknown) => void>>());
const handlers = vi.hoisted(() => new Map<string, (input: unknown) => unknown>());
const posted = vi.hoisted(() => [] as { type: string; payload: Record<string, unknown> }[]);
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = (name: string, fn: (input: unknown) => unknown) => { handlers.set(name, fn); return () => { if (handlers.get(name) === fn) handlers.delete(name); }; };
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: mocks.workspace }; }, settings: {},
      get kv() { return mocks.kv; },
      view: { get params() { return mocks.params; } }, handle,
      on: (name: string, fn: (c: unknown) => void) => { const set = listeners.get(name) ?? new Set(); listeners.set(name, set); set.add(fn); return () => set.delete(fn); },
      surface: real.makeSurface((type, payload) => { posted.push({ type, payload }); }, handle),
      ui: { setTitle: vi.fn(), toast: vi.fn() },
      activeInterval: () => () => {},
    },
  };
});
import { createCollabRoom, mini, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import { BoardMoreMenu } from "../src/boardMenus";
import type { CanvasRoom } from "../src/collab";
import { buildTree, transact, validShape, type BoxShape, type Doc, type DocOp, type Shape } from "../src/model";
import { boardAction } from "./fixtures/boardMenus";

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

/** The value, or a failed test that says what was missing. */
function need<T>(v: T | null | undefined, what: string): T {
  if (v === null || v === undefined) throw new Error(`missing: ${what}`);
  return v;
}
for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? () => ({ width: 7 }) : () => {}), set: () => true })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const scope: CollabScope = personalCollabScope("local:ws_1", { workspace: "Launch" });
let kv: ReturnType<typeof fakeKv>;
let host: CollabHost;
const el = document.createElement("div");
document.body.append(el);
const tick = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const button = (label: string) => el.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`) ?? [...el.querySelectorAll("button")].find((b) => b.textContent?.trim() === label) ?? null;
const canvasLabel = () => el.querySelector("canvas")?.getAttribute("aria-label");
const mount = async () => { await act(async () => { render(<App />, el); }); await tick(40); };

beforeEach(async () => {
  kv = fakeKv();
  host = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = { scope: () => scope, onScope: host.onScope, room: ((name: string, opts: CollabRoomOptions<unknown> = {}) => createCollabRoom(host, name, opts)) as MiniCollab["room"], setMode: vi.fn() };
  mocks.workspace = scope.workspaceId;
  mocks.collab = collab;
  mocks.params = {};
  mocks.kv = kv;
  listeners.clear();
  posted.length = 0;
});
afterEach(() => { render(null, el); handlers.clear(); });

import { RECENTS_KEY, useNavigation, type NavigationHost } from "../src/navigation";
import { LINK_ELSEWHERE, LINK_GONE, LINK_HELD, LINK_MAX_TARGETS, LINK_NO_BOARD, encodeLink, linkParams, linkTooMany } from "../src/links";
import { PresentMode } from "../src/PresentMode";
import type { ShapeId } from "../src/model";
import { loadEvery } from "../src/late";

// What is fetched when it is first used is here already; its coming has a test of its own (late.ui.test.tsx).
beforeAll(loadEvery, 60_000);

const F1 = "s1:1" as ShapeId, F2 = "s1:2" as ShapeId, R = "s1:3" as ShapeId;
const shape = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });
const open = () => createCollabRoom<Shape, never>(host, "canvas", { validate: validShape, scope: "personal" }) as unknown as Promise<CanvasRoom>;
/** Two frames and a rectangle, written by another connection before the Canvas opens. */
const seed = async () => {
  const r = await open();
  await r.batch([
    { op: "set", id: F1, value: shape({ kind: "frame", parent: { id: "root", pos: "a" }, w: 400, h: 300 }), ifSeq: 0 },
    { op: "set", id: F2, value: shape({ kind: "frame", parent: { id: "root", pos: "c" }, x: 1000, w: 400, h: 300 }), ifSeq: 0 },
    { op: "set", id: R, value: shape({ parent: { id: "root", pos: "e" }, x: 2000, y: 2000 }), ifSeq: 0 },
  ]);
  r.close();
};
const ids = async () => { const r = await open(); const out = r.entries().map((e) => e.id).sort(); r.close(); return out; };
const key = async (k: string, o: KeyboardEventInit = {}, on: EventTarget = document.body) => {
  await act(async () => { on.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); });
  await tick(10);
};
const field = () => el.querySelector<HTMLInputElement>('input[role="combobox"]');
const rows = () => [...el.querySelectorAll('[role="option"]')].map((o) => need(o.querySelector(".canvas-cmd-label"), "row label").textContent);
const type = async (text: string) => {
  const input = need(field(), "the menu's field");
  await act(async () => { input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await tick(10);
};
const HERE = { workspace: "local:ws_1", project: null };
const COPY = "canvas.copy.abc", C1 = "c1:1" as ShapeId;
/** A copy board kept on this device, with one shape of its own. */
const seedCopy = async (text?: string) => {
  const r = await (createCollabRoom<Shape, never>(host, COPY, { validate: validShape, scope: "personal" }) as unknown as Promise<CanvasRoom>);
  await r.batch([{ op: "set", id: C1, value: shape({ parent: { id: "root", pos: "a" }, x: 500, y: 500, ...(text === undefined ? {} : { text }) }), ifSeq: 0 }]);
  r.close();
};
/** The shell hands a link's params to the Canvas that is already open. */
const arrive = async (params: unknown) => {
  await act(async () => { for (const fn of listeners.get("command") ?? []) fn({ name: "view.params", args: params }); });
  await tick(60);
};
/** Waits for the board to say this (another board's room takes a moment to open), then lets the test assert it. */
const settled = async (label: string) => {
  for (let i = 0; i < 40 && !canvasLabel()?.includes(label); i++) await tick(25);
};
const notice = () => el.querySelector(".toast-wrap")?.textContent ?? null;
const pointer = async (type: string, x: number, y: number) => {
  await act(async () => { need(el.querySelector("canvas"), "the board").dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, bubbles: true, button: 0, pointerId: 1 })); });
};
const zoom = () => need(el.querySelector(".bar .num"), "zoom readout").textContent;
const root = () => need(el.querySelector(".canvas-app"), "the Canvas");
const slideSaid = () => need(el.querySelector(".canvas-present [role='status']"), "slide status").textContent;

describe("command menu", () => {
  it("opens from the keyboard, lists what applies, and runs the chosen command", async () => {
    await seed();
    await mount();
    expect(field()).toBeNull();
    await key("k", { ctrlKey: true }); // the shell's palette key is left to the shell
    expect(field()).toBeNull();

    await key("j", { ctrlKey: true });
    expect(document.activeElement).toBe(field());
    expect(rows()).toEqual(expect.arrayContaining(["Zoom to fit", "Select all", "Go to frame: Frame 1", "Go to frame: Frame 2", "Present frames as slides"]));
    expect(rows()).not.toContain("Delete selection");
    expect(rows()).not.toContain("Copy link to selection");
    expect(el.querySelector(".canvas-cmd-recent")).toBeNull();

    await type("sel all");
    expect(rows()[0]).toBe("Select all");
    await key("Enter", {}, need(field(), "field"));
    expect(field()).toBeNull();
    expect(canvasLabel()).toContain("3 selected");

    // With a selection its commands are there, and the last command used leads the list.
    await key("j", { ctrlKey: true });
    expect(rows()[0]).toBe("Select all");
    expect(el.querySelectorAll(".canvas-cmd-recent")).toHaveLength(1);
    expect(rows()).toEqual(expect.arrayContaining(["Delete selection", "Duplicate selection", "Bring to front", "Copy link to selection"]));
    await key("Escape", {}, need(field(), "field"));
    expect(field()).toBeNull();
    expect(canvasLabel()).toContain("3 selected");

    // The other way in, and the arrows: "/" from the board, then down to the second match.
    await key("/");
    await type("go to frame");
    expect(rows().slice(0, 2)).toEqual(["Go to frame: Frame 1", "Go to frame: Frame 2"]);
    await key("ArrowDown", {}, need(field(), "field"));
    expect(need(el.querySelector('[role="option"][aria-selected="true"] .canvas-cmd-label'), "current row").textContent).toBe("Go to frame: Frame 2");
    await key("Enter", {}, need(field(), "field"));
    expect(canvasLabel()).toContain("1 selected");
    expect(await kv.get(RECENTS_KEY)).toEqual([`frame.go:${F2}`, "edit.selectAll"]);
  });

  it.each(["Enter", "Escape"] as const)("retires the command menu immediately after %s", async (first) => {
    await seed();
    await mount();
    await key("a", { ctrlKey: true });
    expect(canvasLabel()).toContain("3 selected");
    await key("j", { ctrlKey: true });
    await type("duplicate selection");
    expect(rows()[0]).toBe("Duplicate selection");
    const input = need(field(), "the open command menu");
    const sendKey = (key: string) => input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    await act(() => { sendKey(first); sendKey("Enter"); });
    await tick(40);
    expect(field()).toBeNull();
    expect((await ids()).length, "only a live menu can duplicate these shapes").toBe(first === "Enter" ? 6 : 3);
    if (first === "Escape") expect(await kv.get(RECENTS_KEY)).toBeUndefined();

    // A fresh opening still works, with exactly one copy for this new deliberate choice.
    await key("j", { ctrlKey: true });
    await type("duplicate selection");
    await key("Enter", {}, need(field(), "the freshly opened menu"));
    await tick(40);
    expect(await ids()).toHaveLength(first === "Enter" ? 9 : 6);
  });

  it.each(["Enter", "old row click"] as const)("does not activate a Canvas command from the previous search via %s", async method => {
    await seed();
    await mount();
    await key("a", { ctrlKey: true });
    expect(canvasLabel()).toContain("3 selected");
    await key("j", { ctrlKey: true });
    await type("Delete selection");
    expect(rows()[0]).toBe("Delete selection");
    const input = need(field(), "the command search");
    const oldRow = need(el.querySelector<HTMLElement>('[role="option"][aria-selected="true"]'), "the old delete command");
    const next = "Go to frame: Frame 2";
    await act(() => {
      input.value = next;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      if (method === "Enter") input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      else oldRow.click();
    });
    await tick(40);
    expect(await ids(), "A command from the old results must not remove these shapes").toEqual([F1, F2, R]);
    expect(field()?.value).toBe(next);
    expect(rows()[0]).toBe(next);
    expect(await kv.get(RECENTS_KEY)).toBeUndefined();

    await key("Enter", { repeat: true }, need(field(), "the reviewed search"));
    expect(field()?.value).toBe(next);
    expect(await kv.get(RECENTS_KEY)).toBeUndefined();

    await key("Enter", {}, need(field(), "the reviewed search"));
    expect(field()).toBeNull();
    expect(canvasLabel()).toContain("1 selected");
    expect(await kv.get(RECENTS_KEY)).toEqual([`frame.go:${F2}`]);
    expect(await ids()).toEqual([F1, F2, R]);
  });

  it("deletes through the menu, as one undoable change", async () => {
    await seed();
    await mount();
    await key("j", { ctrlKey: true });
    await type("select all");
    await key("Enter", {}, need(field(), "field"));
    await key("j", { ctrlKey: true });
    await type("delete");
    expect(rows()[0]).toBe("Delete selection");
    await key("Enter", {}, need(field(), "field"));
    await tick(40);
    expect(await ids()).toEqual([]);
    await key("j", { ctrlKey: true });
    await type("undo");
    await key("Enter", {}, need(field(), "field"));
    await tick(40);
    expect(await ids()).toEqual([F1, F2, R]);
  });
});

describe("presenting", () => {
  it("steps through the frames as slides, skips one on request, and gives the view back", async () => {
    await seed();
    await mount();
    expect(zoom()).toBe("100%");
    await boardAction("Present frames as slides", el);
    await tick();
    expect(root().hasAttribute("data-presenting")).toBe(true);
    expect(slideSaid()).toBe("Slide 1 of 2: Frame 1");
    const fitted = zoom();
    expect(fitted).not.toBe("100%");

    await key("ArrowRight");
    expect(slideSaid()).toBe("Slide 2 of 2: Frame 2");
    await key("ArrowRight");
    expect(slideSaid()).toBe("Slide 2 of 2: Frame 2");
    await key("ArrowLeft");
    expect(slideSaid()).toBe("Slide 1 of 2: Frame 1");
    // Editing keys do nothing here: the board is only shown.
    await key("Delete");
    await key("a", { ctrlKey: true });
    expect(canvasLabel()).not.toContain("selected");

    await act(async () => { need(button("Slides"), "slides button").click(); });
    const skip = need(el.querySelector<HTMLInputElement>('input[aria-label="Show Frame 1"]'), "skip toggle");
    await act(async () => { skip.click(); });
    await tick();
    expect(slideSaid()).toBe("Slide 1 of 1: Frame 2");

    await key("Escape");
    expect(el.querySelector(".canvas-present")).toBeNull();
    expect(root().hasAttribute("data-presenting")).toBe(false);
    expect(zoom()).toBe("100%");
    expect(await ids()).toEqual([F1, F2, R]);
  });

  it.each([false, true])("returns focus on presenter Exit only when it is still inside the show (outside: %s)", async outside => {
    await seed();
    await mount();
    const boardCanvas = need(el.querySelector<HTMLCanvasElement>("canvas:not([hidden])"), "board canvas");
    const other = document.body.appendChild(document.createElement("button"));
    try {
      await boardAction("Present frames as slides", el);
      await tick();
      const view = need(el.querySelector(".canvas-present"), "presentation");
      const exit = need([...view.querySelectorAll("button")].find(b => b.textContent === "Exit"), "exit button");
      const focused = outside ? other : exit;
      focused.focus();
      expect(document.activeElement).toBe(focused);
      await act(() => { exit.click(); });
      expect(el.querySelector(".canvas-present")).toBeNull();
      expect(boardCanvas.isConnected).toBe(true);
      expect(document.activeElement).toBe(outside ? other : boardCanvas);
      expect(zoom()).toBe("100%");
      expect(await ids()).toEqual([F1, F2, R]);
    } finally {
      other.remove();
    }
  });

  it.each([false, true])("preserves a teammate’s same presentation checkbox change before repaint (started skipped: %s)", async initiallySkipped => {
    let doc: Doc = new Map([
      [F1, shape({ kind: "frame", parent: { id: "root", pos: "a" }, skip: initiallySkipped })],
      [F2, shape({ kind: "frame", parent: { id: "root", pos: "b" } })],
    ]);
    const commit = vi.fn((ops: DocOp[]) => { doc = transact(doc, ops).doc; return true; });
    const noop = () => {};
    const navHost: NavigationHost = {
      ready: true, readOnly: false, selection: [], layout: () => ({ doc, tree: buildTree(doc), bounds: () => undefined }),
      stage: () => null, viewport: () => ({ x: 0, y: 0, zoom: 1 }), setViewport: noop, setSelection: noop, commit, zoom: { min: .1, max: 4 },
      commitConfirmed: async ops => commit(ops) ? "confirmed" : "not-started", skipStillPending: () => false,
      board: null, place: () => null, linkCopyTarget: () => () => true, boardOnDevice: async () => false, openBoard: noop, settle: noop, frameName: (id) => id === F1 ? "One" : "Two",
      toast: noop, say: noop, done: noop, tools: [], setTool: noop, travel: noop, canUndo: false, canRedo: false,
      removeSelection: noop, duplicateSelection: noop, reorderSelection: noop, zoomBy: noop, fit: noop, panels: [],
    };
    const View = () => { const nav = useNavigation(navHost); return <><button type="button" disabled={!nav.canPresent} onClick={nav.startPresent}>Present frames as slides</button>{nav.overlay}</>; };
    await act(() => render(<View />, el));
    await act(() => { need(button("Present frames as slides"), "present button").click(); });
    await act(() => { need(button("Slides"), "slides button").click(); });
    const box = () => need(el.querySelector<HTMLInputElement>('input[aria-label="Show One"]'), "first slide visibility");
    const skipped = () => (doc.get(F1) as BoxShape).skip === true;
    expect(box().checked).toBe(!initiallySkipped);

    // The board store saw a peer's edit but the checkbox still shows what the person is clicking.
    doc = transact(doc, [{ op: "update", id: F1, patch: { skip: !initiallySkipped } }]).doc;
    expect(box().checked).toBe(!initiallySkipped);
    await act(() => { box().click(); });
    expect(commit).not.toHaveBeenCalled();
    expect(skipped()).toBe(!initiallySkipped);

    await act(() => render(<View />, el));
    expect(box().checked).toBe(initiallySkipped);
    await act(() => { box().click(); });
    expect(commit).toHaveBeenCalledExactlyOnceWith([{ op: "update", id: F1, patch: { skip: initiallySkipped } }]);
    expect(skipped()).toBe(initiallySkipped);
  });

  it("keeps a skipped frame on the board: for the next show and after a reload, until it is turned back on", async () => {
    await seed();
    await mount();
    const present = async () => { await boardAction("Present frames as slides", el); await tick(); };
    await present();
    await act(async () => { need(button("Slides"), "slides button").click(); });
    await act(async () => { need(el.querySelector<HTMLInputElement>('input[aria-label="Show Frame 1"]'), "skip toggle").click(); });
    await tick();
    expect(slideSaid()).toBe("Slide 1 of 1: Frame 2");
    await key("Escape");
    const r = await open();
    expect(r.entries().find((e) => e.id === F1)?.value).toMatchObject({ kind: "frame", skip: true });
    r.close();

    await present();
    expect(slideSaid()).toBe("Slide 1 of 1: Frame 2");
    await key("Escape");
    await act(async () => { render(null, el); });
    await mount();
    await present();
    expect(slideSaid()).toBe("Slide 1 of 1: Frame 2");
    await key("Escape");

    // The reload dropped the undo history, so the way back is the same toggle.
    await present();
    await act(async () => { need(button("Slides"), "slides button").click(); });
    const toggle = need(el.querySelector<HTMLInputElement>('input[aria-label="Show Frame 1"]'), "skip toggle");
    expect(toggle.checked).toBe(false);
    await act(async () => { toggle.click(); });
    await tick();
    // The frame being shown stays the slide; the one turned back on is in the deck again, before it.
    expect(slideSaid()).toBe("Slide 2 of 2: Frame 2");
  });

  it.each([" ", "Enter"])("advances one presentation slide per deliberate %j press", async (key) => {
    const mountPoint = document.body.appendChild(document.createElement("div"));
    const third = "s1:4" as ShapeId;
    const onSlide = vi.fn();
    try {
      await act(() => { render(<PresentMode order={[F1, F2, third]} skipped={new Set()} name={id => id} onSlide={onSlide} onExit={() => {}} />, mountPoint); });
      const stage = need(mountPoint.querySelector<HTMLElement>('[aria-label="Presentation"]'), "presentation");
      const press = async (repeat: boolean) => {
        const event = new KeyboardEvent("keydown", { key, repeat, bubbles: true, cancelable: true });
        await act(() => { stage.dispatchEvent(event); });
        expect(event.defaultPrevented).toBe(true);
      };
      onSlide.mockClear();
      await press(false);
      expect(onSlide).toHaveBeenCalledExactlyOnceWith({ slide: F2, index: 1 });
      onSlide.mockClear();
      await press(true);
      expect(onSlide).not.toHaveBeenCalled();
      expect(mountPoint.querySelector('[role="status"]')?.textContent).toContain("Slide 2 of 3");
      await press(false);
      expect(onSlide).toHaveBeenCalledExactlyOnceWith({ slide: third, index: 2 });
    } finally {
      await act(() => { render(null, mountPoint); });
      mountPoint.remove();
    }
  });

  it.each([false, true])("returns focus to Slides when a teammate removes the focused deck row (outside: %s)", async outside => {
    const pane = document.body.appendChild(document.createElement("div"));
    const other = document.body.appendChild(document.createElement("button"));
    const onSkip = vi.fn();
    const show = (order: readonly ShapeId[]) => act(() => {
      render(<PresentMode order={order} skipped={new Set()} name={id => id === F1 ? "One" : "Two"}
        onSlide={() => {}} onExit={() => {}} onSkip={onSkip} />, pane);
    });
    try {
      await show([F1, F2]);
      const slides = need(pane.querySelector<HTMLButtonElement>('button[aria-label="Slides"]'), "Slides");
      await act(() => slides.click());
      const row = need(pane.querySelector<HTMLInputElement>('input[aria-label="Show One"]'), "first slide checkbox");
      (outside ? other : row).focus();
      await show([F1, F2]);
      expect(document.activeElement).toBe(outside ? other : row);
      await show([F2]);
      expect(row.isConnected).toBe(false);
      expect(document.activeElement).toBe(outside ? other : slides);
      expect(slides.getAttribute("aria-expanded")).toBe("true");
      expect(pane.querySelector('input[aria-label="Show Two"]')).toBeTruthy();
      expect(onSkip).not.toHaveBeenCalled();
    } finally {
      await act(() => render(null, pane));
      pane.remove(); other.remove();
    }
  });

  it.each([false, true])("keeps presentation keyboard focus usable while a slide change is pending (outside: %s)", async outside => {
    const pane = document.body.appendChild(document.createElement("div"));
    const other = document.body.appendChild(document.createElement("button"));
    const onSkip = vi.fn(), onSlide = vi.fn();
    const show = (skipPending: ReadonlySet<ShapeId>, skipped = new Set<ShapeId>()) => act(() => {
      render(<PresentMode order={[F1, F2]} skipped={skipped} skipPending={skipPending}
        name={id => id === F1 ? "One" : "Two"} onSlide={onSlide} onExit={() => {}} onSkip={onSkip} />, pane);
    });
    try {
      await show(new Set());
      const slides = need(pane.querySelector<HTMLButtonElement>('button[aria-label="Slides"]'), "Slides");
      await act(() => slides.click());
      const row = need(pane.querySelector<HTMLInputElement>('input[aria-label="Show Two"]'), "second slide checkbox");
      (outside ? other : row).focus();
      expect(document.activeElement).toBe(outside ? other : row);
      onSlide.mockClear();

      // The pending state is what the real navigation controller publishes while waiting for the board.
      await show(new Set([F2]));
      expect(row.isConnected && row.disabled && row.checked).toBe(true);
      expect(pane.textContent).toContain("Waiting for Canvas to confirm");
      expect(slides.getAttribute("aria-expanded")).toBe("true");
      expect(document.activeElement, "do not leave focus on the now-disabled focused slide").toBe(outside ? other : slides);
      expect(onSlide).not.toHaveBeenCalled();
      expect(onSkip).not.toHaveBeenCalled();

      await show(new Set(), new Set([F2]));
      expect(row.disabled).toBe(false);
      expect(row.checked).toBe(false);
      expect(document.activeElement).toBe(outside ? other : slides);
      expect(onSkip).not.toHaveBeenCalled();
    } finally {
      await act(() => render(null, pane));
      pane.remove(); other.remove();
    }
  });

  it("shows someone who cannot edit which frames are skipped, without letting them change it", async () => {
    const onSkipless = document.createElement("div");
    document.body.append(onSkipless);
    await act(async () => {
      render(<PresentMode order={[F1, F2]} skipped={new Set([F1])} name={(id) => (id === F1 ? "One" : "Two")} onSlide={() => {}} onExit={() => {}} />, onSkipless);
    });
    await act(async () => { need(onSkipless.querySelector<HTMLButtonElement>('button[aria-label="Slides"]'), "slides button").click(); });
    const boxes = [...onSkipless.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(boxes.map((b) => [b.checked, b.disabled])).toEqual([[false, true], [true, true]]);
    const note = need(onSkipless.querySelector(`#${need(boxes[0], "box").getAttribute("aria-describedby")}`), "the reason");
    expect(note.textContent).toContain("not change it");
    expect(need(onSkipless.querySelector("[role='status']"), "status").textContent).toBe("Slide 1 of 1: Two");
    await act(async () => { render(null, onSkipless); });
    onSkipless.remove();
  });

  it("starts on the selected frame", async () => {
    await seed();
    mocks.params = need(linkParams([F2]), "link params");
    await mount();
    await key("j", { ctrlKey: true });
    await type("present");
    await key("Enter", {}, need(field(), "field"));
    await tick();
    expect(slideSaid()).toBe("Slide 2 of 2: Frame 2");
  });
});

describe("links", () => {
  it("opens the board on the linked frame, which can be linked to again", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    await seed();
    mocks.params = need(linkParams([F2]), "link params");
    await mount();
    expect(canvasLabel()).toContain("1 selected");
    expect(el.querySelector(".toast-wrap")).toBeNull();
    await key("j", { ctrlKey: true });
    await type("copy link frame");
    expect(rows()[0]).toBe("Copy link to this frame");
    await key("Enter", {}, need(field(), "field"));
    await tick();
    // The link names the workspace it was copied in, so it opens there and nowhere else.
    expect(writeText).toHaveBeenCalledWith(encodeLink([F2], null, HERE));
    expect(writeText).toHaveBeenCalledWith("mini://open?app=dev.mini.canvas&view=main&go=s1:2&ws=local:ws_1");
  });

  it("opens the board as usual with a notice when the target was deleted", async () => {
    await seed();
    mocks.params = need(linkParams(["s1:99" as ShapeId]), "link params");
    await mount();
    expect(need(el.querySelector(".toast-wrap"), "notice").textContent).toContain(LINK_GONE);
    expect(canvasLabel()).not.toContain("selected");
    expect(zoom()).toBe("100%");
    expect(await ids()).toEqual([F1, F2, R]);
  });

  it("follows a link that arrives while the Canvas is open", async () => {
    await seed();
    await mount();
    expect(canvasLabel()).not.toContain("selected");
    await arrive(linkParams([R, F1]));
    expect(canvasLabel()).toContain("2 selected");
    expect(notice()).toBeNull();
  });
});

describe("a link to another board", () => {
  /** Delay the device check, not a timeout or the eventual opening of a board. */
  const holdCopy = async () => {
    await seed(); await seedCopy();
    await mount();
    const collab = mocks.collab as MiniCollab, openRoom = collab.room.bind(collab);
    let release!: () => void, probes = 0;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    vi.spyOn(collab, "room").mockImplementation(async (name, opts) => {
      if (name === COPY && ++probes === 1) await gate;
      return openRoom(name, opts);
    });
    await arrive(linkParams([C1], COPY));
    expect(probes).toBe(1);
    return async (assertWaiting = true) => {
      await act(async () => { release(); });
      await tick(60);
      if (assertWaiting) expect(probes, "do not open the copy behind a newer interaction").toBe(1);
      return () => probes;
    };
  };

  it.each(["typed", "first composition", "unconfirmed"] as const)("waits for a newer inline draft before opening a checked Canvas copy (%s)", async mode => {
    const finish = await holdCopy();
    await act(async () => { need(button("Text"), "the Text tool").click(); });
    await pointer("pointerdown", 300, 300); await pointer("pointerup", 300, 300);
    await tick();
    const editor = need(el.querySelector<HTMLTextAreaElement>("textarea.text-edit"), "new inline editor");
    const text = "  This newer text should stay\n完成した文字  ";
    if (mode !== "first composition") {
      await act(() => { editor.value = text; editor.dispatchEvent(new Event("input", { bubbles: true })); });
    } else {
      await act(() => { editor.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); });
    }
    const opens = await finish(false);
    expect(el.querySelector("textarea.text-edit"), "a delayed link must not retire a newer inline editor").toBe(editor);
    expect(opens()).toBe(1);
    expect(el.textContent).toContain("Finish editing to open this Canvas link.");
    if (mode === "first composition") {
      await act(() => {
        editor.value = text;
        editor.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "完成した文字" }));
      });
    }
    expect(editor.value).toBe(text);
    const savedText = async () => {
      const original = await open();
      const value = original.entries().filter(row => row.value.kind === "text").map(row => (row.value as { text?: string }).text);
      original.close();
      return value;
    };
    expect(await savedText()).not.toContain(text);
    expect(opens()).toBe(1);
    const set = kv.set.bind(kv);
    let started = 0, release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    vi.spyOn(kv, "set").mockImplementation(async (key, value) => {
      if ((value as { value?: { text?: string } } | undefined)?.value?.text === text) {
        started++;
        await held;
        if (mode === "unconfirmed") throw new Error("Synthetic missing text receipt");
      }
      return set(key, value);
    });
    try {
      await act(() => { editor.blur(); }); // The original canvas' normal, explicit edit finish.
      await vi.waitFor(() => expect(started).toBe(1));
      expect(el.textContent).toContain("Waiting for Canvas to confirm your text");
      expect(opens()).toBe(1);
    } finally { await act(() => release()); }
    if (mode === "unconfirmed") {
      const recovery = () => el.querySelector<HTMLTextAreaElement>('[aria-label="Your unsaved shape text"]');
      await vi.waitFor(() => expect(recovery()?.value).toBe(text));
      expect(el.textContent).toContain("Review or dismiss the unsaved text");
      expect(opens()).toBe(1);
      expect(await savedText()).not.toContain(text);
      await act(() => { need(button("Dismiss unsaved text"), "dismiss recovery").click(); });
    }
    await vi.waitFor(() => expect(opens()).toBe(2));
    await settled("1 selected");
    expect(el.querySelector("textarea.text-edit")).toBeNull();
    expect(el.textContent).not.toContain("Finish editing to open this Canvas link.");
    await key("a", { ctrlKey: true });
    expect(canvasLabel()).toContain("1 selected"); // The exact copy has one shape, unlike the source.
    expect(opens()).toBe(2);
    expect(started).toBe(1);
    if (mode !== "unconfirmed") expect(await savedText()).toEqual([text]);
    else expect(await savedText()).not.toContain(text);
  });

  it("keeps a copied-board link waiting while a later Mermaid draft is open", async () => {
    const finish = await holdCopy();
    await key("j", { ctrlKey: true });
    await type("Import Mermaid");
    await key("Enter", {}, need(field(), "the command field"));
    const draft = need(el.querySelector<HTMLTextAreaElement>('[aria-label="Mermaid text"]'), "Mermaid input");
    const source = "flowchart LR\n  Plan --> Review";
    await act(async () => { draft.value = source; draft.dispatchEvent(new Event("input", { bubbles: true })); });
    const opens = await finish();
    expect(notice()).toContain(LINK_HELD);
    expect(el.querySelector<HTMLInputElement>('[aria-label="Mermaid text"]')?.value).toBe(source);
    await act(async () => { need(button("Cancel"), "cancel the import").click(); });
    await settled("1 selected");
    expect(canvasLabel()).toContain("1 selected");
    await key("a", { ctrlKey: true });
    expect(canvasLabel()).toContain("1 selected"); // The copy has one shape, the original has three.
    expect(opens()).toBe(2); // One check and one board open, no second probe.
    expect(await ids()).toEqual([F1, F2, R]);
  });

  it.each([false, true])("keeps the newer shared link when an older copy check finishes late (dialog: %s)", async (held) => {
    const finish = await holdCopy();
    const dialog = document.createElement("div");
    dialog.setAttribute("aria-modal", "true");
    if (held) document.body.append(dialog);
    try {
      await arrive(linkParams([R, F1], null, HERE));
      if (held) expect(notice()).toContain(LINK_HELD);
      else expect(canvasLabel()).toContain("2 selected");
      await finish();
    } finally { dialog.remove(); }
    await settled("2 selected");
    expect(canvasLabel()).toContain("2 selected");
    await key("a", { ctrlKey: true });
    expect(canvasLabel()).toContain("3 selected"); // All three shapes of the shared board, not the copy's one.
  });

  it("drops a late copy check when the workspace changed, even for a link without a workspace", async () => {
    const finish = await holdCopy();
    mocks.workspace = "local:ws_2";
    await finish();
    expect(notice()).toBeNull();
    await key("a", { ctrlKey: true });
    expect(canvasLabel()).toContain("3 selected");
  });

  it("goes to the copy and its shapes when it arrives while the Canvas is open on the shared board", async () => {
    await seed(); await seedCopy();
    await mount();
    await arrive(linkParams([C1], COPY, HERE));
    await settled("1 selected");
    expect(canvasLabel()).toContain("1 selected");
    expect(notice()).toBeNull();
    // It is the copy that is on screen: its one shape, not the shared board's three.
    await key("a", { ctrlKey: true });
    expect(canvasLabel()).toContain("1 selected");
    expect(await ids()).toEqual([F1, F2, R]);
  });

  it("comes back to the shared board for a link that names no copy", async () => {
    await seed(); await seedCopy();
    await mount();
    await arrive(linkParams([C1], COPY, HERE));
    await settled("1 selected");
    await arrive(linkParams([R, F1], null, HERE));
    await settled("2 selected");
    expect(canvasLabel()).toContain("2 selected");
    await key("a", { ctrlKey: true });
    expect(canvasLabel()).toContain("3 selected");
  });

  it("opens on the copy just the same when the Canvas was closed", async () => {
    await seed(); await seedCopy();
    mocks.params = need(linkParams([C1], COPY, HERE), "link params");
    await mount();
    await tick(60);
    expect(canvasLabel()).toContain("1 selected");
    expect(notice()).toBeNull();
    await key("a", { ctrlKey: true });
    expect(canvasLabel()).toContain("1 selected");
  });

  it.each([
    ["a copy that is not on this device", "canvas.copy.gone"],
    ["a room that is not a copy's", "canvas"],
  ])("leaves the board on screen as it is and says so: %s", async (_what, board) => {
    await seed(); await seedCopy();
    await mount();
    await arrive(linkParams([F1], null, HERE));
    expect(canvasLabel()).toContain("1 selected");
    await arrive({ go: C1, board, ws: HERE.workspace });
    expect(notice()).toContain(LINK_NO_BOARD);
    expect(canvasLabel()).toContain("1 selected");
    await key("a", { ctrlKey: true });
    expect(canvasLabel()).toContain("3 selected");
    // Following the link made no room of that name.
    expect([...kv.store.keys()].some((k) => k.includes("canvas.copy.gone"))).toBe(false);
  });

  it("says the same, on the shared board, when the Canvas is opened by a link to a copy that is not here", async () => {
    await seed();
    mocks.params = { go: C1, board: "canvas.copy.gone", ws: HERE.workspace };
    await mount();
    await tick(60);
    expect(notice()).toContain(LINK_NO_BOARD);
    await key("a", { ctrlKey: true });
    expect(canvasLabel()).toContain("3 selected");
  });
});

describe("a link that arrives in the middle of something", () => {
  it("keeps the text being typed, then goes", async () => {
    await seed(); await seedCopy();
    await mount();
    await act(async () => { need(button("Text"), "the Text tool").click(); });
    await pointer("pointerdown", 300, 300); await pointer("pointerup", 300, 300);
    await tick();
    const text = need(el.querySelector<HTMLTextAreaElement>("textarea.text-edit"), "the text field");
    await act(async () => { text.value = "Kept"; text.dispatchEvent(new Event("input", { bubbles: true })); });
    await arrive(linkParams([C1], COPY, HERE));
    await settled("1 selected");
    expect(el.querySelector("textarea.text-edit")).toBeNull();
    expect(canvasLabel()).toContain("1 selected");
    const r = await open();
    const kept = r.entries().filter((e) => e.value.kind === "text").map((e) => (e.value as { text?: string }).text);
    r.close();
    expect(kept).toEqual(["Kept"]);
  });

  it("leaves a presentation for the link", async () => {
    await seed();
    await mount();
    await key("j", { ctrlKey: true });
    await type("present");
    await key("Enter", {}, need(field(), "field"));
    await tick();
    expect(el.querySelector(".canvas-present")).not.toBeNull();
    await arrive(linkParams([R], null, HERE));
    expect(el.querySelector(".canvas-present")).toBeNull();
    expect(canvasLabel()).toContain("1 selected");
  });

  it("leaves board history for the link", async () => {
    await seed();
    await mount();
    await tick(80);
    await boardAction("Board history", el);
    await tick();
    expect(el.querySelector(".canvas-history")).not.toBeNull();
    await arrive(linkParams([R], null, HERE));
    expect(el.querySelector(".canvas-history")).toBeNull();
    expect(canvasLabel()).toContain("1 selected");
  });

  it("closes the command menu for the link", async () => {
    await seed();
    await mount();
    await key("j", { ctrlKey: true });
    expect(field()).not.toBeNull();
    await arrive(linkParams([R], null, HERE));
    expect(field()).toBeNull();
    expect(canvasLabel()).toContain("1 selected");
  });

  it("waits for an open dialog, says so, and follows the link when the dialog closes", async () => {
    await seed();
    await mount();
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog"); dialog.setAttribute("aria-modal", "true");
    await act(async () => { document.body.append(dialog); });
    await arrive(linkParams([R], null, HERE));
    expect(notice()).toContain(LINK_HELD);
    expect(canvasLabel()).not.toContain("selected");
    await act(async () => { dialog.remove(); });
    await tick(60);
    expect(canvasLabel()).toContain("1 selected");
  });
});

describe("a link and the workspace it names", () => {
  it("is not followed in a Canvas open in another workspace, and nothing on screen changes", async () => {
    await seed();
    await mount();
    await arrive(linkParams([F1], null, HERE));
    await arrive(linkParams([R, F2], null, { workspace: "acct_1/ws_b", project: null }));
    expect(notice()).toContain(LINK_ELSEWHERE);
    expect(canvasLabel()).toContain("1 selected");
  });

  it("is not followed for this workspace's project when the Canvas is on the workspace's own board", async () => {
    await seed();
    await mount();
    await arrive(linkParams([R], null, { workspace: HERE.workspace, project: "prj_1" }));
    expect(notice()).toContain(LINK_ELSEWHERE);
    expect(canvasLabel()).not.toContain("selected");
  });

  it("is followed as it always was when it names no workspace", async () => {
    await seed();
    await mount();
    await arrive({ go: `${R},${F1}` });
    expect(canvasLabel()).toContain("2 selected");
  });

  it("is ignored when a param is not what a link carries, rather than followed part of the way", async () => {
    await seed();
    await mount();
    await arrive({ go: `${R},not an id` });
    await arrive({ go: R, ws: "/nope" });
    expect(canvasLabel()).not.toContain("selected");
  });
});

it("does not replace a newer copied Canvas link when the earlier clipboard request fails late", async () => {
  await seed();
  await mount();
  let failFirst!: (reason: Error) => void;
  const first = new Promise<void>((_, reject) => { failFirst = reject; });
  let clipboard: string | undefined;
  const writeText = vi.fn(async (text: string) => { clipboard = text; }).mockImplementationOnce(() => first);
  const fallback = vi.fn(() => {
    clipboard = [...document.querySelectorAll("textarea")].find(area => area.readOnly && area.style.opacity === "0")?.value;
    return true;
  });
  const oldClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const oldExec = Object.getOwnPropertyDescriptor(document, "execCommand");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  Object.defineProperty(document, "execCommand", { configurable: true, value: fallback });
  const copySelected = async (id: ShapeId) => {
    await arrive(linkParams([id], null, HERE));
    await key("j", { ctrlKey: true });
    await type("copy link selection");
    await key("Enter", {}, need(field(), "field"));
  };
  try {
    await copySelected(F1);
    expect(writeText).toHaveBeenNthCalledWith(1, encodeLink([F1], null, HERE));
    await copySelected(F2);
    const newer = encodeLink([F2], null, HERE);
    expect(writeText).toHaveBeenNthCalledWith(2, newer);
    expect(clipboard).toBe(newer);
    failFirst(new Error("Clipboard request refused"));
    await tick();
    expect(fallback).not.toHaveBeenCalled();
    expect(clipboard).toBe(newer);
  } finally {
    if (oldClipboard) Object.defineProperty(navigator, "clipboard", oldClipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
    if (oldExec) Object.defineProperty(document, "execCommand", oldExec);
    else Reflect.deleteProperty(document, "execCommand");
  }
});

it.each(["refused", "accepted"] as const)("retires a Canvas link copy after opening another board and the old request is %s", async result => {
  await seed();
  await seedCopy();
  await mount();
  let accept!: () => void, refuse!: (e: Error) => void;
  const first = new Promise<void>((resolve, reject) => { accept = resolve; refuse = reject; });
  const writeText = vi.fn().mockImplementationOnce(() => first).mockRejectedValue(new Error("Clipboard grant unavailable"));
  const fallback = vi.fn(() => [...document.querySelectorAll("textarea")].find(area => area.readOnly && area.style.opacity === "0")?.value);
  const toast = vi.mocked(mini.ui.toast);
  toast.mockClear();
  const oldClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const oldExec = Object.getOwnPropertyDescriptor(document, "execCommand");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  Object.defineProperty(document, "execCommand", { configurable: true, value: fallback });
  const copySelection = async () => {
    await key("j", { ctrlKey: true });
    await type("copy link selection");
    await key("Enter", {}, need(field(), "field"));
  };
  try {
    await arrive(linkParams([F1], null, HERE));
    await copySelection();
    expect(writeText).toHaveBeenCalledExactlyOnceWith(encodeLink([F1], null, HERE));
    await arrive(linkParams([C1], COPY, HERE));
    await key("a", { ctrlKey: true });
    expect(canvasLabel()).toContain("1 selected"); // The shared board has three shapes.
    await act(async () => { if (result === "refused") refuse(new Error("Clipboard grant unavailable")); else accept(); });
    await tick(0);
    expect(fallback).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
    expect(el.textContent).not.toContain("Couldn't copy the link.");

    await copySelection();
    const fresh = encodeLink([C1], COPY, HERE);
    expect(writeText).toHaveBeenNthCalledWith(2, fresh);
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(fallback).toHaveReturnedWith(fresh);
    expect(toast).toHaveBeenCalledExactlyOnceWith("Link to the selection copied.");
  } finally {
    if (oldClipboard) Object.defineProperty(navigator, "clipboard", oldClipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
    if (oldExec) Object.defineProperty(document, "execCommand", oldExec);
    else Reflect.deleteProperty(document, "execCommand");
  }
});

describe("copying a link to more shapes than a link holds", () => {
  const many = LINK_MAX_TARGETS + 2;
  const copyLinkToSelection = async () => {
    const writeText = vi.fn(async (_text: string) => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    await key("a", { ctrlKey: true });
    await key("j", { ctrlKey: true });
    await type("copy link selection");
    expect(rows()[0]).toBe("Copy link to selection");
    await key("Enter", {}, need(field(), "field"));
    await tick();
    return writeText;
  };
  const fill = async (parent: ShapeId | "root") => {
    const r = await open();
    await r.batch(Array.from({ length: many }, (_, i) => ({ op: "set" as const, id: `s2:${i + 1}` as ShapeId, value: shape({ parent: { id: parent, pos: `m${"abcdefghijklmnopqrstuvwxyz"[i]}` }, x: 10 + i, y: 10, w: 5, h: 5 }), ifSeq: 0 })));
    r.close();
  };

  it("copies nothing and says how many a link holds when they are not all in one frame", async () => {
    await seed(); await fill("root");
    await mount();
    const writeText = await copyLinkToSelection();
    expect(writeText).not.toHaveBeenCalled();
    expect(notice()).toContain(linkTooMany(many + 3));
  });

  it("copies a link to the frame they all sit in, and says that it did", async () => {
    const r = await open();
    await r.batch([{ op: "set", id: F1, value: shape({ kind: "frame", parent: { id: "root", pos: "a" }, w: 400, h: 300 }), ifSeq: 0 }]);
    r.close();
    await fill(F1);
    await mount();
    const writeText = await copyLinkToSelection();
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith(encodeLink([F1], null, HERE));
    expect(notice()).toContain("Link to the frame");
    expect(notice()).toContain(`all ${many + 1} selected shapes`);
  });

  it("copies the shapes themselves at exactly the most a link holds", async () => {
    const r = await open();
    await r.batch(Array.from({ length: LINK_MAX_TARGETS }, (_, i) => ({ op: "set" as const, id: `s2:${i + 1}` as ShapeId, value: shape({ parent: { id: "root", pos: `m${"abcdefghijklmnopqrstuvwxyz"[i]}` }, x: 10 + i }), ifSeq: 0 })));
    r.close();
    await mount();
    const writeText = await copyLinkToSelection();
    const sent = String(writeText.mock.calls[0]?.[0]);
    expect(new URLSearchParams(sent.slice(sent.indexOf("?"))).get("go")?.split(",")).toHaveLength(LINK_MAX_TARGETS);
    expect(notice()).toBeNull();
    // It went as asked: said in sight, in passing, and not as a warning on the board.
    expect(mini.ui.toast).toHaveBeenLastCalledWith("Link to the selection copied.");
  });
});


it.each(["refused", "accepted"] as const)("keeps a late Mermaid clipboard %s result off a different Canvas", async outcome => {
  await seed();
  const marker = "Replacement diagram marker";
  await seedCopy(marker);
  await mount();
  let accept!: () => void, refuse!: (error: Error) => void;
  const held = new Promise<void>((resolve, reject) => { accept = resolve; refuse = reject; });
  const writeText = vi.fn().mockImplementationOnce(() => held).mockRejectedValue(new Error("Clipboard grant unavailable"));
  const fallback = vi.fn(() => [...document.querySelectorAll("textarea")].find(area => area.readOnly && area.style.opacity === "0")?.value);
  const oldClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const oldExec = Object.getOwnPropertyDescriptor(document, "execCommand");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  Object.defineProperty(document, "execCommand", { configurable: true, value: fallback });
  const say = vi.mocked(mini.ui.toast);
  const exportMermaid = async () => {
    await act(async () => { need(button("Export"), "Export button").click(); });
    const option = need([...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(b => b.textContent?.startsWith("Copy as Mermaid")), "Mermaid export");
    await act(async () => { option.click(); });
  };
  try {
    await exportMermaid();
    expect(writeText).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^flowchart /));
    expect(writeText.mock.calls[0]?.[0]).not.toContain(marker);
    await arrive(linkParams([C1], COPY, HERE));
    await settled("1 selected");
    expect(canvasLabel()).toContain("1 selected");
    say.mockClear();
    await act(async () => { if (outcome === "refused") refuse(new Error("Clipboard grant unavailable")); else accept(); });
    expect(fallback).not.toHaveBeenCalled();
    expect(say).not.toHaveBeenCalled();
    expect(notice() ?? "").not.toContain("Could not copy the Mermaid text here");

    await exportMermaid();
    expect(writeText).toHaveBeenCalledTimes(2);
    const fresh = writeText.mock.calls[1]?.[0];
    expect(fresh).toContain(marker);
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(fallback).toHaveReturnedWith(fresh);
    expect(say).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("Mermaid"));
  } finally {
    if (oldClipboard) Object.defineProperty(navigator, "clipboard", oldClipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
    if (oldExec) Object.defineProperty(document, "execCommand", oldExec);
    else Reflect.deleteProperty(document, "execCommand");
  }
});

describe("Canvas More after a daily action changes", () => {
  it.each(["focused row", "other focused row", "background document"] as const)("only closes a retired action from the foreground: %s", async which => {
    const foreground = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const into = document.createElement("div");
    document.body.append(into);
    const handoff = vi.fn(), other = vi.fn();
    const target = { label: "Make an app from this", icon: "puzzle", run: handoff };
    const layers = { label: "Layers", icon: "layers", run: other };
    const menu = { label: "Command menu", icon: "search", run: other };
    const rest = [{ label: "Keyboard shortcuts", icon: "keyboard", run: other }];
    const show = (present: boolean) => act(async () => { render(<BoardMoreMenu daily={present ? [target, layers] : [layers]} menu={menu} rest={rest} />, into); });
    const row = (name: string) => need([...document.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]')].find(r => r.textContent?.trim() === name), name);
    try {
      await show(true);
      const opener = need(into.querySelector<HTMLButtonElement>('button[aria-label="More"]'), "More opener");
      opener.focus();
      await act(async () => { opener.click(); });
      const focused = row(which === "other focused row" ? "Layers" : "Make an app from this");
      focused.focus();
      expect(document.activeElement).toBe(focused);
      if (which === "background document") foreground.mockReturnValue(false);
      await show(false);
      if (which === "focused row") {
        expect(opener.getAttribute("aria-expanded")).toBe("false");
        expect(document.activeElement).toBe(opener);
        await act(async () => { opener.click(); });
        expect(row("Layers").isConnected).toBe(true);
      } else {
        expect(opener.getAttribute("aria-expanded")).toBe("true");
        if (which === "other focused row") expect(document.activeElement).toBe(focused);
        else expect(document.activeElement).not.toBe(opener);
      }
      expect(handoff).not.toHaveBeenCalled();
      expect(other).not.toHaveBeenCalled();
    } finally {
      await act(async () => { render(null, into); });
      into.remove();
      foreground.mockRestore();
    }
  });
});
