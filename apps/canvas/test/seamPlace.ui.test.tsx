// @vitest-environment happy-dom
// Living seams, round sixteen: a copy or drag from the Canvas names the shape it came from (and a copy board), ids only, and
// "Go to where it came from" hands that place back as view params: the real Canvas selects the shape and brings it into
// view, never writing to the board. A personal canvas (its room in the collab host's own kv) is real; the host is faked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";
import { parseSeamPlace } from "@mini/types/seam";
import { makeSeam } from "@mini/sdk/seam";

const mocks = vi.hoisted(() => ({
  collab: undefined as unknown, kv: undefined as unknown, toast: vi.fn(), title: vi.fn(), seam: undefined as unknown,
  listeners: new Map<string, (data: unknown) => void>(), params: {} as Record<string, unknown>,
}));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    get collab() { return mocks.collab; }, get kv() { return mocks.kv; }, get messages() { return undefined; }, get context() { return { workspace: "local:ws_1" }; },
    get seam() { return mocks.seam; }, get view() { return { params: mocks.params }; }, settings: {},
    on: (event: string, cb: (data: unknown) => void) => { mocks.listeners.set(event, cb); return () => { mocks.listeners.delete(event); }; },
    ui: { setTitle: mocks.title, toast: (t: string) => mocks.toast(t), openView: vi.fn() },
    activeInterval: () => () => {},
  },
}));
import { createCollabRoom, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import { validShape, type BoxShape as Shape, type Shape as CanvasShape, type ShapeId } from "../src/model";
import { HISTORY_ROOM, HISTORY_LIMITS, HISTORY_ENTRY_MAX, validMoment, type Moment } from "../src/history";
import { recordNow, type HistoryRoom } from "../src/useBoardHistory";
import { linkParams } from "../src/links";
import { boardAction } from "./fixtures/boardMenus";
import { canvasPlace, placeSeams, seamShape, shapeOfToken, shapeToken } from "../src/seams";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? (s: string) => ({ width: s.length * 7 }) : () => {}) })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

describe("the Canvas's seam place, by itself", () => {
  it("writes a shape id with a dot for its colon, both ways, and nothing else", () => {
    expect(shapeToken("abc:12")).toBe("abc.12");
    expect(shapeOfToken("abc.12")).toBe("abc:12");
    expect(shapeToken("words here")).toBeNull();
    expect(shapeOfToken("abc:12")).toBeNull();
    expect(shapeOfToken("../etc.1")).toBeNull();
  });

  it("names the shape and a copy board, ids only, or nothing without a shape", () => {
    expect(canvasPlace({ board: null, shape: "abc:12" })).toEqual({ shape: "abc.12" });
    const onCopy = canvasPlace({ board: "canvas.copy.3f2a-9b", shape: "abc:12" });
    expect(onCopy).toEqual({ board: "canvas.copy.3f2a-9b", shape: "abc.12" });
    expect(parseSeamPlace(onCopy)).toEqual(onCopy); // the bridge keeps it as it is
    expect(canvasPlace({ board: "canvas.copy.3f2a-9b", shape: null })).toBeNull();
    expect(canvasPlace(null)).toBeNull();
  });

  it("reads a handed-back place against the board open here, and leaves other params alone", () => {
    expect(seamShape({ shape: "abc.12" }, null)).toBe("abc:12");
    expect(seamShape({ board: "canvas.copy.x", shape: "abc.12" }, "canvas.copy.x")).toBe("abc:12");
    expect(seamShape({ board: "canvas.copy.x", shape: "abc.12" }, null)).toBe("elsewhere");
    expect(seamShape({ shape: "abc.12" }, "canvas.copy.x")).toBe("elsewhere");
    expect(seamShape({ chat: true }, null)).toBeNull();
    expect(seamShape({ board: "canvas.copy.x" }, "canvas.copy.x")).toBeNull();
  });

  it("is said through mini.seam.place and stops; nothing on an SDK without seams", () => {
    const seam = makeSeam(() => {}, () => 0, () => document);
    const stop = placeSeams(() => ({ board: null, shape: "abc:1" }), seam);
    expect(seam.placeNow()).toEqual({ shape: "abc.1" });
    stop();
    expect(seam.placeNow()).toBeUndefined();
    expect(() => placeSeams(() => null, undefined)()).not.toThrow();
  });
});

function fakeKv() {
  const store = new Map<string, unknown>();
  return {
    store,
    async get(key: string) { const v = store.get(key); return v === undefined ? undefined : copy(v); },
    async set(key: string, value: unknown) { store.set(key, copy(value)); },
    async delete(key: string) { store.delete(key); },
    async list(prefix = "") { return [...store.keys()].filter((k) => k.startsWith(prefix)); },
  };
}
function fakeCollab(scope: CollabScope) {
  const kv = fakeKv();
  const host: CollabHost = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = { scope: () => scope, onScope: host.onScope, room: ((name: string, opts: CollabRoomOptions<unknown> = {}) => createCollabRoom(host, name, opts)) as MiniCollab["room"], setMode: vi.fn() };
  return { collab, kv };
}

const SCOPE = personalCollabScope("local:ws_1", { workspace: "My space" });
const shape = (o: Partial<Shape>): Shape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });
const LEFT = "abc:1", RIGHT = "abc:2";

describe("Go to where it came from, in the Canvas", () => {
  const host = document.createElement("div");
  document.body.append(host);
  let roomKv: ReturnType<typeof fakeKv>;
  const tick = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const canvas = () => must(host.querySelector("canvas"), "canvas");
  const pointer = async (type: string, wx: number, wy: number) => {
    await act(async () => { canvas().dispatchEvent(new PointerEvent(type, { clientX: wx + 40, clientY: wy + 40, bubbles: true, button: 0, pointerId: 1 })); });
  };
  const clickAt = async (wx: number, wy: number) => { await pointer("pointerdown", wx, wy); await pointer("pointerup", wx, wy); await tick(); };
  const seam = () => mocks.seam as ReturnType<typeof makeSeam>;
  const handBack = async (place: unknown) => { await act(async () => { mocks.listeners.get("command")?.({ name: "view.params", args: { ...(place as object), params: place } }); }); await tick(60); };

  beforeEach(async () => {
    mocks.toast.mockReset(); mocks.title.mockReset(); mocks.listeners.clear(); mocks.params = {};
    mocks.seam = makeSeam(() => {}, () => 0, () => document);
    const f = fakeCollab(SCOPE);
    roomKv = f.kv;
    const r = await f.collab.room<Shape, never>("canvas", { validate: validShape });
    await r.batch([
      { op: "set", id: LEFT, value: shape({ x: 100, y: 100, parent: { id: "root", pos: "V" } }), ifSeq: 0 },
      { op: "set", id: RIGHT, value: shape({ x: 1400, y: 900, parent: { id: "root", pos: "W" } }), ifSeq: 0 },
    ]);
    r.close();
    mocks.collab = f.collab; mocks.kv = fakeKv();
    await act(async () => { render(<App />, host); });
    await tick(40);
  });
  afterEach(() => { render(null, host); });

  it("names the selected shape while the board has the focus, and nothing from elsewhere", async () => {
    await clickAt(150, 150);
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 2 shapes, 1 selected");
    (document.activeElement as HTMLElement | null)?.blur?.();
    expect(seam().placeNow()).toBeUndefined(); // a copy from outside the board (the chat, a comment) names no shape
    canvas().focus();
    expect(seam().placeNow()).toEqual({ shape: "abc.1" });
  });

  it("selects the shape handed back and brings it into view, without touching the board", async () => {
    const before = JSON.stringify([...roomKv.store.entries()]);
    await handBack({ shape: "abc.2" });
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 2 shapes, 1 selected");
    expect(document.activeElement).toBe(canvas());
    canvas().focus();
    expect(seam().placeNow()).toEqual({ shape: "abc.2" });
    expect(JSON.stringify([...roomKv.store.entries()])).toBe(before);
    expect(mocks.toast).not.toHaveBeenCalled();
  });


  it("does not save an in-progress shape edit when a seam returns to a different shape", async () => {
    await act(() => {
      canvas().dispatchEvent(new MouseEvent("dblclick", { clientX: 190, clientY: 190, bubbles: true }));
    });
    const editing = () => host.querySelector<HTMLTextAreaElement>("textarea.text-edit");
    const field = must(editing(), "editing field");
    expect(field.dataset.shape).toBe(LEFT);
    expect(document.activeElement).toBe(field);
    await act(() => {
      field.value = "My unsent draft";
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const snapshot = JSON.stringify([...roomKv.store.entries()]);

    await handBack({ shape: "abc.2" });
    expect(JSON.stringify([...roomKv.store.entries()])).toBe(snapshot);
    expect(editing()).toBe(field);
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe("My unsent draft");
    expect(mocks.toast).toHaveBeenLastCalledWith("Finish editing this shape, then go to where it came from again.");

    await act(() => { field.blur(); });
    await vi.waitFor(() => expect(editing()).toBeNull());
    await vi.waitFor(() => expect(JSON.stringify([...roomKv.store.entries()])).toContain("My unsent draft"));
    const saved = JSON.stringify([...roomKv.store.entries()]);
    await handBack({ shape: "abc.2" });
    expect(document.activeElement).toBe(canvas());
    expect(seam().placeNow()).toEqual({ shape: "abc.2" });
    expect(JSON.stringify([...roomKv.store.entries()])).toBe(saved);
  });

  it("does not change the hidden live selection when returning from the seam to an earlier History moment", async () => {
    await act(() => { render(null, host); });
    const collab = mocks.collab as MiniCollab;
    const r = await collab.room<CanvasShape, never>("canvas", { validate: validShape });
    const full = new Map<ShapeId, CanvasShape>(r.entries().map(e => [e.id as ShapeId, e.value]));
    r.close();
    const h = await collab.room<Moment, never>(HISTORY_ROOM, { validate: validMoment, maxEntryBytes: HISTORY_ENTRY_MAX }) as HistoryRoom;
    const first = Date.now() - 3_600_000;
    expect(await recordNow(h, new Map([...full].filter(([id]) => id === LEFT)), {
      by: ["Fixture editor"], client: "seed", limits: HISTORY_LIMITS, now: () => first,
    })).toBe("recorded");
    expect(await recordNow(h, full, { by: ["Fixture editor"], client: "seed", limits: HISTORY_LIMITS, now: () => first + 60_000 })).toBe("recorded");
    h.close();
    await act(() => { render(<App />, host); });
    await tick(50);
    await boardAction("Board history", host);
    const history = () => host.querySelector<HTMLElement>('[aria-label="Board history"]');
    const status = () => history()?.querySelector('[role="status"]')?.textContent;
    await vi.waitFor(() => expect(status()).toContain("Moment 2 of 2"));
    await act(() => must(history()?.querySelector<HTMLButtonElement>('button[aria-label="Earlier moment"]')).click());
    await vi.waitFor(() => expect(status()).toContain("Moment 1 of 2"));
    const scrubber = must(history()?.querySelector<HTMLInputElement>('input[aria-label="Moment"]'));
    scrubber.focus();
    const live = () => must(host.querySelector(".stage > canvas"), "live Canvas");
    const previous = { focus: document.activeElement, historicalStatus: status(), liveLabel: live().getAttribute("aria-label") };
    const snapshot = JSON.stringify([...roomKv.store.entries()]);
    await handBack({ shape: "abc.2" });
    expect({
      focus: document.activeElement, historicalStatus: status(), liveLabel: live().getAttribute("aria-label"),
      report: mocks.toast.mock.lastCall?.[0],
    }).toEqual({ ...previous, report: "Close Board history, then go to where it came from again." });
    expect(JSON.stringify([...roomKv.store.entries()])).toBe(snapshot);
    await act(() => must(history()?.querySelector<HTMLButtonElement>('button[aria-label="Close history"]')).click());
    await vi.waitFor(() => expect(history()).toBeNull());
    expect(live().getAttribute("aria-label")).toBe(previous.liveLabel);
    await handBack({ shape: "abc.2" });
    expect(document.activeElement).toBe(live());
    expect(seam().placeNow()).toEqual({ shape: "abc.2" });
    expect(JSON.stringify([...roomKv.store.entries()])).toBe(snapshot);
  });

  it("refuses the source from another kept copy when both copies have the same shape ID", async () => {
    const copy = "canvas.copy.current", from = "canvas.copy.prior";
    await act(() => { render(null, host); });
    const collab = mocks.collab as MiniCollab;
    for (const name of [copy, from]) {
      const r = await collab.room<Shape, never>(name, { validate: validShape, scope: "personal" });
      await r.update(RIGHT, shape({ x: 900, y: 200 }), { ifSeq: 0 });
      r.close();
    }
    mocks.params = { board: copy };
    await act(() => { render(<App />, host); });
    await vi.waitFor(() => expect(canvas().getAttribute("aria-label")).toBe("Canvas with 1 shape"));
    const snapshot = JSON.stringify([...roomKv.store.entries()]);
    await handBack({ board: from, shape: "abc.2" });
    expect(mocks.toast).toHaveBeenLastCalledWith("That came from another board, not the one open here.");
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 1 shape");
    await handBack({ board: copy, shape: "abc.2" });
    expect(seam().placeNow()).toEqual({ board: copy, shape: "abc.2" });
    expect(JSON.stringify([...roomKv.store.entries()])).toBe(snapshot);
  });

  // Release the SDK's first board open without replacing its real room or the Canvas navigation.
  const delayBoard = async (collab: MiniCollab, board: string) => {
    let resume!: () => void;
    const ready = new Promise<void>(resolve => { resume = resolve; });
    const loading = vi.fn();
    const room = (async (name: string, opts?: CollabRoomOptions<unknown>) => {
      if (name === board) { loading(); await ready; }
      return collab.room(name, opts);
    }) as MiniCollab["room"];
    mocks.collab = { ...collab, room };
    await act(() => { render(<App />, host); });
    await vi.waitFor(() => expect(loading).toHaveBeenCalledTimes(1));
    return resume;
  };

  it("leaves the selected shape from a newer copy link alone while an older source return is still loading", async () => {
    await clickAt(150, 150);
    const source = seam().placeNow();
    expect(source).toEqual({ shape: "abc.1" });
    const collab = mocks.collab as MiniCollab;
    const copyName = "canvas.copy.alternate";
    const other = await collab.room<Shape, never>(copyName, { validate: validShape, scope: "personal" });
    await other.batch([
      { op: "set", id: LEFT, value: shape({ x: 250, y: 300 }), ifSeq: 0 },
      { op: "set", id: RIGHT, value: shape({ x: 900, y: 400, parent: { id: "root", pos: "W" } }), ifSeq: 0 },
    ]);
    other.close();
    await act(() => { render(null, host); });
    const resume = await delayBoard(collab, "canvas");
    try {
      await handBack(source);
      // This is an ordinary link the Canvas could have copied, to a different shape on another kept personal copy.
      await handBack(linkParams([RIGHT], copyName, { workspace: SCOPE.workspaceId, project: null }));
      await vi.waitFor(() => expect(mocks.title).toHaveBeenLastCalledWith("Canvas", "A copy on this device"));
      await vi.waitFor(() => expect(canvas().getAttribute("aria-label")).toBe("Canvas with 2 shapes, 1 selected"));
      await tick(120); // let the older return's already scheduled readiness check settle too
      canvas().focus(); // placeNow describes a selection only when the Canvas has focus.
      expect(seam().placeNow()).toEqual({ board: copyName, shape: "abc.2" });
    } finally { await act(() => resume()); }
  });

  it("waits for an exact source on the original board while that same board is opening", async () => {
    await clickAt(150, 150);
    const source = seam().placeNow();
    expect(source).toEqual({ shape: "abc.1" });
    const collab = mocks.collab as MiniCollab;
    await act(() => { render(null, host); });
    const resume = await delayBoard(collab, "canvas");
    try { await handBack(source); }
    finally { await act(() => resume()); }
    await vi.waitFor(() => expect(seam().placeNow()).toEqual(source));
    expect(document.activeElement).toBe(canvas());
  });

  it("keeps newer keyboard focus when a held Living seams return reaches the same board", async () => {
    const boardStore = () => JSON.stringify([...roomKv.store.entries()]);
    const appKv = mocks.kv as ReturnType<typeof fakeKv>;
    const appStore = () => JSON.stringify([...appKv.store.entries()]);
    const beforeBoard = boardStore(), beforeApp = appStore();
    const boardSet = vi.spyOn(roomKv, "set"), boardDelete = vi.spyOn(roomKv, "delete");
    const appSet = vi.spyOn(appKv, "set"), appDelete = vi.spyOn(appKv, "delete");
    const outside = document.createElement("button");
    outside.textContent = "Other control";
    host.after(outside);
    let release: (() => void) | undefined;
    try {
      // An ordinary deliberate return still selects the exact shape and gives Canvas focus.
      await handBack({ shape: "abc.1" });
      expect(document.activeElement).toBe(canvas());
      expect(seam().placeNow()).toEqual({ shape: "abc.1" });

      const collab = mocks.collab as MiniCollab;
      await act(() => { render(null, host); });
      release = await delayBoard(collab, "canvas");
      await handBack({ shape: "abc.2" });
      expect(canvas().getAttribute("aria-label")).not.toContain("1 selected");
      outside.focus();
      expect(document.activeElement).toBe(outside);
      await act(() => { release?.(); });
      await vi.waitFor(() => expect(canvas().getAttribute("aria-label")).toBe("Canvas with 2 shapes, 1 selected"));
      const focusAfterReturn = document.activeElement;
      expect(outside.isConnected).toBe(true);
      // Read the accepted shape only after recording the automatic focus outcome.
      canvas().focus();
      expect(seam().placeNow()).toEqual({ shape: "abc.2" });
      expect(boardStore()).toBe(beforeBoard);
      expect(appStore()).toBe(beforeApp);
      expect(boardSet).not.toHaveBeenCalled();
      expect(boardDelete).not.toHaveBeenCalled();
      expect(appSet).not.toHaveBeenCalled();
      expect(appDelete).not.toHaveBeenCalled();
      expect(mocks.toast).not.toHaveBeenCalled();
      expect(focusAfterReturn).toBe(outside);
    } finally {
      await act(() => { release?.(); });
      outside.remove();
      boardSet.mockRestore(); boardDelete.mockRestore(); appSet.mockRestore(); appDelete.mockRestore();
    }
  });

  it("says so for a shape deleted since or a place on another board, and changes nothing", async () => {
    await handBack({ shape: "abc.9" });
    expect(mocks.toast).toHaveBeenLastCalledWith("That shape is no longer on the board.");
    await handBack({ board: "canvas.copy.elsewhere", shape: "abc.1" });
    expect(mocks.toast).toHaveBeenLastCalledWith("That came from another board, not the one open here.");
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 2 shapes");
  });
});
