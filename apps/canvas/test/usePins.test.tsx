// @vitest-environment happy-dom
// Pins as places on their own: the open board's size and readiness, the sidebar's presses answered only for the board
// open here, place changes kept one at a time, and the Pin button's state following what was kept.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CANVAS_ROOM, type CanvasRoom } from "../src/collab";
import type { Doc, ShapeId } from "../src/model";
import { Layout } from "../src/spatial";
import { placesKey } from "../src/place";
import type { Mode } from "../src/tools";
import { type PinsApi, type PinsHost, usePins } from "../src/usePins";
import { rect } from "./fixtures/boards";

const A = "a:1" as ShapeId;
const KEY = "ws:1";
type Handler = (args: { id: string; action?: string }) => unknown;

let api: PinsApi;
let host: PinsHost;
let el: HTMLElement;
let kept: Map<string, unknown>;
let kv: { get: ReturnType<typeof vi.fn>; set: ReturnType<typeof vi.fn> };
let handlers: Map<string, Handler>;
let offs: ReturnType<typeof vi.fn>[];
let sidebar: { set: ReturnType<typeof vi.fn>; on: ReturnType<typeof vi.fn> };

function Probe() { api = usePins(host); return null; }
const draw = () => act(() => { render(<Probe />, el); });
/** Let kept-place reads and writes, and the renders they cause, settle. */
const settle = async () => { for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); }); };

const room = (over: { key?: string; status?: string; name?: string; workspaceId?: string } = {}) => ({
  name: over.name ?? CANVAS_ROOM, status: over.status ?? "live", readonly: false,
  scope: { key: over.key ?? KEY, workspaceId: over.workspaceId ?? "w1", kind: "personal", label: { workspace: "My space" } },
}) as unknown as CanvasRoom;

const mount = async (over: Partial<PinsHost> = {}) => {
  const store = new Layout();
  store.update(new Map([[A, rect({ x: 10, y: 20 })]]) as Doc);
  const stage = document.createElement("div");
  Object.defineProperty(stage, "clientWidth", { value: 800 });
  Object.defineProperty(stage, "clientHeight", { value: 600 });
  const r = over.room === undefined ? room() : over.room;
  host = {
    room: r, entries: [], roomRef: { current: r }, store: { current: store }, mode: { current: { kind: "idle" } as Mode },
    vpRef: { current: { x: 0, y: 0, zoom: 1 } }, selRef: { current: [] }, canvasRef: { current: null }, stageRef: { current: stage },
    kvApi: () => kv, workspaceNow: () => "w1", sidebarApi: () => sidebar,
    fit: vi.fn(), setViewport: vi.fn(), setSelection: vi.fn(), setToast: vi.fn(), tell: vi.fn(), explain: (e) => String(e),
    ...over,
  };
  draw();
  await settle();
};

beforeEach(() => {
  kept = new Map();
  kv = {
    get: vi.fn(async (key: string) => kept.get(key)),
    set: vi.fn(async (key: string, value: unknown) => { kept.set(key, value); }),
  };
  handlers = new Map();
  offs = [];
  sidebar = {
    set: vi.fn(async () => undefined),
    on: vi.fn((command: string, fn: Handler) => { handlers.set(command, fn); const off = vi.fn(); offs.push(off); return off; }),
  };
  el = document.createElement("div");
  document.body.append(el);
});
afterEach(() => { act(() => { render(null, el); }); el.remove(); vi.useRealTimers(); });

describe("usePins", () => {
  it("does not pin or restore a board owned by a different workspace", async () => {
    await mount({ room: room({ workspaceId: "w2" }) });
    await act(async () => { await api.togglePin(); });
    await expect(api.placeAction(KEY, "place")).resolves.toEqual({ done: false });
    expect(kv.set).not.toHaveBeenCalled();
    expect(sidebar.set).not.toHaveBeenCalled();
  });

  it("stageSize reads the stage, 0 by 0 without one", async () => {
    await mount();
    expect(api.stageSize()).toEqual({ w: 800, h: 600 });
    host.stageRef.current = null;
    expect(api.stageSize()).toEqual({ w: 0, h: 0 });
  });

  it("boundsNow reads a shape's box from the board as laid out", async () => {
    await mount();
    expect(api.boundsNow(A)).toMatchObject({ x: 10, y: 20, w: 100, h: 100 });
    expect(api.boundsNow("gone")).toBeUndefined();
  });

  it("boardReady resolves the room once it is no longer loading", async () => {
    await mount();
    await expect(api.boardReady()).resolves.toBe(host.roomRef.current);
  });

  it("boardReady gives up after 100 polls of 50 ms", async () => {
    await mount({ room: room({ status: "loading" }) });
    vi.useFakeTimers();
    const p = api.boardReady();
    await vi.advanceTimersByTimeAsync(5000);
    await expect(p).resolves.toBeNull();
  });

  it("boardReady picks up a board that finishes loading while it waits", async () => {
    await mount({ room: room({ status: "loading" }) });
    vi.useFakeTimers();
    const p = api.boardReady();
    await vi.advanceTimersByTimeAsync(120);
    const live = room();
    host.roomRef.current = live;
    await vi.advanceTimersByTimeAsync(50);
    await expect(p).resolves.toBe(live);
  });

  it("elsewhere tells which board is not open", async () => {
    await mount();
    api.elsewhere("x");
    expect(host.tell).toHaveBeenCalledWith("That board is not the board open here. Open Canvas there to go back to it.");
  });

  it("the sidebar's presses are listened for while mounted, and no longer after", async () => {
    await mount();
    expect([...handlers.keys()].sort()).toEqual(["action", "activate"]);
    act(() => { render(null, el); });
    expect(offs).toHaveLength(2);
    for (const off of offs) expect(off).toHaveBeenCalledTimes(1);
  });

  it("a host without a sidebar or storage still mounts, and reads nothing", async () => {
    await mount({ sidebarApi: () => undefined, kvApi: () => undefined });
    expect(kv.get).not.toHaveBeenCalled();
    expect(api.pinnedNow).toBe(false);
  });

  it("opening a board reads its workspace's places, and publishes nothing when none were ever kept", async () => {
    await mount();
    expect(kv.get).toHaveBeenCalledTimes(1);
    expect(sidebar.set).not.toHaveBeenCalled();
    expect(api.pinnedNow).toBe(false);
  });

  it("a board in another room is not a place: nothing is read, and the Pin button does nothing", async () => {
    await mount({ room: room({ name: "copy" }) });
    expect(kv.get).not.toHaveBeenCalled();
    await act(async () => { await api.togglePin(); });
    expect(kv.set).not.toHaveBeenCalled();
    expect(api.pinnedNow).toBe(false);
  });

  it("togglePin pins the open board, keeps it, publishes it and says so; again unpins it", async () => {
    await mount();
    await act(async () => { await api.togglePin(); });
    await settle();
    expect(kv.set).toHaveBeenCalledTimes(1);
    expect(sidebar.set).toHaveBeenCalledTimes(1);
    expect(host.tell).toHaveBeenLastCalledWith("Pinned My space to the sidebar");
    expect(api.pinnedNow).toBe(true);

    await act(async () => { await api.togglePin(); });
    await settle();
    expect(kv.set).toHaveBeenCalledTimes(2);
    expect(host.tell).toHaveBeenLastCalledWith("Unpinned My space");
    expect(api.pinnedNow).toBe(false);
  });

  it("a pin that cannot be kept is told in a toast, and the board stays unpinned", async () => {
    await mount();
    kv.set.mockRejectedValueOnce(new Error("full"));
    await act(async () => { await api.togglePin(); });
    await settle();
    expect(host.setToast).toHaveBeenCalledWith("Could not pin this board: Error: full");
    expect(api.pinnedNow).toBe(false);
  });

  it("place changes run one after another: the second read starts only once the first change is kept", async () => {
    const other = { key: "ws:2", kind: "personal", title: "Other board", at: 1 };
    const initial = { v: 1, pins: [other] };
    kept.set(placesKey("w1"), initial);
    await mount();
    kv.get.mockClear();
    let letGo: (v: unknown) => void = () => {};
    kv.get.mockImplementationOnce(() => new Promise((ok) => { letGo = ok; }));
    let first!: Promise<void>, second!: Promise<unknown>;
    await act(async () => {
      first = api.togglePin();
      second = api.placeAction(other.key, "unpin");
      await Promise.resolve();
    });
    await settle();
    expect(kv.get).toHaveBeenCalledTimes(1);
    expect(kv.set).not.toHaveBeenCalled();
    await act(async () => { letGo(initial); await first; await second; });
    expect(kv.get).toHaveBeenCalledTimes(2);
    expect(kv.set).toHaveBeenCalledTimes(2);
    await settle();
    await expect(second).resolves.toEqual({ done: true });
    expect(api.pinnedNow).toBe(true);
    expect(kept.get(placesKey("w1"))).toMatchObject({ pins: [{ key: KEY }] });
  });

  it("openPlace opens only the board open here, and says so for another", async () => {
    await mount();
    await expect(api.openPlace(KEY)).resolves.toBe(true);
    await expect(api.openPlace("ws:2")).resolves.toBe(false);
    expect(host.tell).toHaveBeenCalledWith("That board is not the board open here. Open Canvas there to go back to it.");
    await expect(handlers.get("activate")?.({ id: KEY })).resolves.toEqual({ opened: true });
  });

  it("going back to a pinned board restores the spot it was pinned at", async () => {
    await mount();
    host.vpRef.current = { x: 40, y: 50, zoom: 2 };
    await act(async () => { await api.togglePin(); });
    await settle();
    host.vpRef.current = { x: 0, y: 0, zoom: 1 };
    const done = await api.placeAction(KEY, "place");
    expect(done).toMatchObject({ done: true });
    expect(host.setSelection).toHaveBeenCalledWith([]);
    expect(vi.mocked(host.setViewport).mock.calls.length + vi.mocked(host.fit).mock.calls.length).toBe(1);
  });

  it.each(["closed", "access-removed"])("does not restore selection or camera when a saved-place read outlives room access (%s)", async (status) => {
    await mount();
    host.selRef.current = [A];
    await act(async () => { await api.togglePin(); });
    await settle();
    const opened = host.roomRef.current as CanvasRoom;
    const oldRead = kv.get.getMockImplementation();
    let release: (() => void) | undefined;
    const held = new Promise<void>(resolve => { release = resolve; });
    kv.get.mockImplementationOnce(async (...args) => { await held; return oldRead?.(...args); });
    const opening = api.placeAction(KEY, "place");
    await settle();
    expect(kv.get).toHaveBeenCalledTimes(3);
    // SDK room objects can close in place while the host is still painting the old board.
    Object.defineProperty(opened, "status", { value: status });
    release?.();
    await expect(opening).resolves.toEqual({ done: false });
    expect(host.setSelection).not.toHaveBeenCalled();
    expect(host.setViewport).not.toHaveBeenCalled();
    expect(host.fit).not.toHaveBeenCalled();
  });

  it("going back waits for a gesture in flight, and finds nothing on a board with no kept spot", async () => {
    await mount();
    await expect(api.placeAction(KEY, "place")).resolves.toEqual({ done: true, found: "none" });
    host.mode.current = { kind: "marquee" } as unknown as Mode;
    await expect(api.placeAction(KEY, "place")).resolves.toEqual({ done: false });
    expect(host.setSelection).not.toHaveBeenCalled();
    await expect(api.placeAction("ws:2", "place")).resolves.toEqual({ done: false });
  });

  it("remembering a spot needs the board open and pinned; an unknown action does nothing", async () => {
    await mount();
    await expect(api.placeAction("ws:2", "spot")).rejects.toThrow("Open this board first, then remember a spot on it.");
    await expect(api.placeAction(KEY, "spot")).rejects.toThrow("Pin this board first: a pin is a place.");
    await expect(api.placeAction(KEY, "nonsense")).resolves.toEqual({ done: false });
    await expect(handlers.get("action")?.({ id: KEY })).resolves.toEqual({ done: false });
  });
});
