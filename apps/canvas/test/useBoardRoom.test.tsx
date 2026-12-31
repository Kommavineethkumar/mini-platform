// @vitest-environment happy-dom
// The board-room hook on its own: opening the room (and dropping an open that lost a race),
// writing a change as room ops, the one-time coordinate conversion, and the room's size cap.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MiniCollab } from "@mini/sdk";
import { fullMessage, roomOps, type CanvasRoom } from "../src/collab";
import { emptyHistory, isAgentShape, validShape, type DocOp, type Shape, type ShapeId } from "../src/model";
import { Layout } from "../src/spatial";
import { useBoardRoom, type BoardRoomApi, type BoardRoomHost } from "../src/useBoardRoom";
import { rect } from "./fixtures/boards";

vi.mock("@mini/sdk", async (actual) => ({ ...(await actual<object>()), mini: { ui: { setTitle: vi.fn() }, onResync: (cb: () => void) => { back = cb; return offBack; } } }));
let back: () => void;
const offBack = vi.fn();

const id = (n: number) => `a:${n}` as ShapeId;
const sized = (n: number): Map<ShapeId, Shape> => new Map(Array.from({ length: n }, (_, i) => [id(i + 1), rect()]));
const scope = { key: "ws:1", role: "member", self: { id: "me" }, label: { workspace: "My space" } };
const stubRoom = (entries: { id: string; value: Shape; seq: number }[] = []) => ({
  batch: vi.fn().mockResolvedValue(undefined), readOnly: false, close: vi.fn(), status: "live", name: "canvas", scope,
  entries: () => entries, arrangement: () => ({ coords: { relativeAfter: 0 } }),
});
type Stub = ReturnType<typeof stubRoom>;
const deferred = <T,>() => { let resolve!: (v: T) => void; const promise = new Promise<T>((r) => { resolve = r; }); return { promise, resolve }; };

let api: BoardRoomApi;
let host: BoardRoomHost;
let el: HTMLElement;
let collab: { room: ReturnType<typeof vi.fn>; onScope: ReturnType<typeof vi.fn>; scope: () => typeof scope } | undefined;
let rescope: (s: typeof scope) => void;
const off = vi.fn();

const makeHost = (copyBoard: string | null): BoardRoomHost => ({
  copyBoard, collabApi: () => collab as unknown as MiniCollab | undefined, explain: (e) => String(e),
  store: { current: new Layout() }, mode: { current: { kind: "idle" } }, selRef: { current: [id(9)] }, history: { current: emptyHistory() },
  gesture: { current: true }, frameReq: { current: 0 },
  setRoom: vi.fn(), setRoomBoard: vi.fn(), setError: vi.fn(), setSelectionState: vi.fn(), setEditing: vi.fn(), setToast: vi.fn(),
  retirePresentation: vi.fn(), leaveTeamBoard: vi.fn(), invalidate: vi.fn(),
});
function Probe() { api = useBoardRoom(host); return null; }
const mount = async (copyBoard: string | null = null) => { host = makeHost(copyBoard); await act(async () => { render(<Probe />, el); }); };

beforeEach(() => {
  off.mockClear();
  collab = { room: vi.fn().mockImplementation(async () => stubRoom()), onScope: vi.fn((cb) => { rescope = cb; return off; }), scope: () => scope };
  el = document.createElement("div");
  document.body.append(el);
});
afterEach(() => { act(() => render(null, el)); el.remove(); });

describe("useBoardRoom", () => {
  it("roomFor allows a change that adds nothing, or fits under 1,999, and refuses and toasts otherwise", async () => {
    await mount();
    expect(api.roomFor(sized(10), sized(10))).toBe(true);
    expect(api.roomFor(sized(1990), sized(1999))).toBe(true);
    expect(host.setToast).not.toHaveBeenCalled();
    expect(api.roomFor(sized(1998), sized(2000))).toBe(false);
    expect(host.setToast).toHaveBeenCalledWith(fullMessage());
    expect(api.roomFor(sized(2005), sized(2005))).toBe(true); // a room a teammate overfilled still takes changes that add nothing
  });

  it("opens a board that could not be opened once the connection is back, and leaves an open one be", async () => {
    collab?.room.mockRejectedValueOnce(new Error("away"));
    await mount();
    expect(host.setError).toHaveBeenLastCalledWith("Error: away");
    await act(async () => { back(); });
    expect(collab?.room).toHaveBeenCalledTimes(2);
    expect(host.setError).toHaveBeenLastCalledWith(null);
    await act(async () => { back(); });
    expect(collab?.room).toHaveBeenCalledTimes(2);
  });

  it("write sends roomOps and nothing for no ops", async () => {
    await mount();
    const room = api.roomRef.current as unknown as Stub;
    room.batch.mockClear();
    const before = sized(1), after = new Map(before).set(id(2), rect({ x: 5 }));
    const ops: DocOp[] = [{ op: "create", id: id(2), shape: rect({ x: 5 }) }];
    api.write(before, after, []);
    expect(room.batch).not.toHaveBeenCalled();
    api.write(before, after, ops);
    expect(room.batch).toHaveBeenCalledWith(roomOps(before, after, [id(2)], false));
  });

  it("a failed write toasts why, except a conflict, which the room settles itself", async () => {
    const { CollabConflictError } = await import("@mini/sdk");
    await mount();
    const room = api.roomRef.current as unknown as Stub;
    const before = sized(1), after = new Map(before).set(id(2), rect());
    const ops: DocOp[] = [{ op: "create", id: id(2), shape: rect() }];
    room.batch.mockRejectedValueOnce(Object.create(CollabConflictError.prototype));
    api.write(before, after, ops);
    await act(async () => {});
    expect(host.setToast).not.toHaveBeenCalled();
    room.batch.mockRejectedValueOnce(new Error("offline"));
    api.write(before, after, ops);
    await act(async () => {});
    expect(host.setToast).toHaveBeenCalledWith("Error: offline");
  });

  it("retires writes and late errors from the old Canvas while a different room opens", async () => {
    const old = stubRoom(), next = stubRoom();
    const opening = deferred<Stub>();
    collab?.room.mockResolvedValueOnce(old).mockReturnValueOnce(opening.promise);
    await mount();
    let fail!: (error: Error) => void;
    const held = new Promise<void>((_, reject) => { fail = reject; });
    old.batch.mockReturnValueOnce(held);
    const before = sized(1), after = new Map(before).set(id(2), rect());
    const ops: DocOp[] = [{ op: "create", id: id(2), shape: rect() }];
    try {
      api.write(before, after, ops);
      await act(async () => { rescope({ ...scope, key: "ws:2" }); });
      api.write(before, after, ops);
      await act(async () => { fail(new Error("Old Canvas write refused")); });
      expect(old.batch).toHaveBeenCalledTimes(1);
      expect(host.setToast).not.toHaveBeenCalled();
    } finally {
      fail(new Error("Old Canvas write refused"));
      await act(async () => { opening.resolve(next); });
    }
    api.write(before, after, ops);
    expect(next.batch).toHaveBeenCalledTimes(1);
  });

  it("a read-only room is never converted", async () => {
    await mount();
    const room = stubRoom([{ id: id(1), value: rect(), seq: 1 }]);
    room.readOnly = true;
    api.convert(room as unknown as CanvasRoom);
    expect(room.batch).not.toHaveBeenCalled();
  });

  it("syncHistory reports how many steps can be undone and redone", async () => {
    await mount();
    expect(api.historyLen).toEqual({ undo: 0, redo: 0 });
    host.history.current = { ...emptyHistory(), undo: [[], []] as never, redo: [[]] as never };
    act(() => api.syncHistory());
    expect(api.historyLen).toEqual({ undo: 2, redo: 1 });
  });

  it("opens the board room with validShape; a copy board opens personal", async () => {
    await mount();
    expect(collab?.room).toHaveBeenCalledWith("canvas", { validate: validShape, workerWrites: isAgentShape });
    expect(host.setRoom).toHaveBeenLastCalledWith(api.roomRef.current);
    expect(host.setRoomBoard).toHaveBeenLastCalledWith(null);
    act(() => render(null, el));
    await mount("canvas.copy.abc");
    expect(collab?.room).toHaveBeenLastCalledWith("canvas.copy.abc", { validate: validShape, workerWrites: isAgentShape, scope: "personal" });
    expect(host.setRoomBoard).toHaveBeenLastCalledWith("canvas.copy.abc");
  });

  it("opening reads the room into the store and starts from a clean slate", async () => {
    collab?.room.mockImplementation(async () => stubRoom([{ id: id(1), value: rect({ x: 7 }), seq: 1 }]));
    await mount();
    expect(host.store.current.doc.get(id(1))).toMatchObject({ x: 7 });
    expect(host.selRef.current).toEqual([]);
    expect(host.gesture.current).toBe(false);
    expect(host.setSelectionState).toHaveBeenCalledWith([]);
    expect(host.setEditing).toHaveBeenCalledWith(null);
    expect(host.setError).toHaveBeenLastCalledWith(null);
    expect(host.invalidate).toHaveBeenCalled();
  });

  it("says so when this Mini has no shared rooms, and when the room cannot be opened", async () => {
    collab = undefined;
    await mount();
    expect(host.setError).toHaveBeenCalledWith("This version of Mini cannot open a shared board. Update Mini and try again.");
    act(() => render(null, el));
    collab = { room: vi.fn().mockRejectedValue(new Error("no access")), onScope: vi.fn(() => off), scope: () => scope };
    await mount();
    expect(host.setError).toHaveBeenLastCalledWith("Error: no access");
  });

  it("retries an unavailable Canvas once without writing to the board", async () => {
    const room = stubRoom([{ id: id(1), value: rect({ x: 19 }), seq: 1 }]);
    const held = deferred<Stub>();
    collab?.room.mockRejectedValueOnce(new Error("Room temporarily unavailable")).mockReturnValueOnce(held.promise);
    await mount();
    expect(host.setError).toHaveBeenLastCalledWith("Error: Room temporarily unavailable");
    const retry = api.retryOpen;
    if (!retry) throw new Error("Missing Retry canvas");
    try {
      await act(() => { retry(); retry(); });
      expect(collab?.room).toHaveBeenCalledTimes(2);
      expect(room.batch).not.toHaveBeenCalled();
      expect(api.roomRef.current).toBeNull();
      expect(api.retryOpen).toBeUndefined();
    } finally { await act(async () => { held.resolve(room); }); }
    expect(api.roomRef.current).toBe(room);
    expect(host.store.current.doc.get(id(1))).toMatchObject({ x: 19 });
    expect(host.setError).toHaveBeenLastCalledWith(null);
    act(() => retry());
    expect(collab?.room).toHaveBeenCalledTimes(2);
    expect(room.batch).not.toHaveBeenCalled();
  });

  it("clears the old Canvas layout immediately while opening a different workspace", async () => {
    const old = stubRoom([{ id: id(1), value: rect({ x: 13 }), seq: 1 }]);
    const next = stubRoom([{ id: id(2), value: rect({ x: 29 }), seq: 1 }]);
    const opening = deferred<Stub>();
    collab?.room.mockResolvedValueOnce(old).mockReturnValueOnce(opening.promise);
    await mount();
    expect(host.store.current.doc.get(id(1))).toMatchObject({ x: 13 });
    host.selRef.current = [id(1)];
    host.gesture.current = true;
    vi.mocked(host.invalidate).mockClear();
    try {
      await act(async () => { rescope({ ...scope, key: "ws:2" }); });
      expect(host.store.current.doc.size).toBe(0);
      expect(host.selRef.current).toEqual([]);
      expect(host.gesture.current).toBe(false);
      expect(host.setRoomBoard).toHaveBeenLastCalledWith(undefined);
      expect(host.invalidate).toHaveBeenCalled();
    } finally { await act(async () => { opening.resolve(next); }); }
    expect(host.store.current.doc.get(id(2))).toMatchObject({ x: 29 });
    expect(host.store.current.doc.has(id(1))).toBe(false);
    expect(old.batch).not.toHaveBeenCalled();
    expect(next.batch).not.toHaveBeenCalled();
  });

  it("a stale open is closed and ignored", async () => {
    const first = deferred<Stub>(), second = deferred<Stub>();
    collab?.room.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    await mount();
    await act(async () => { rescope({ ...scope, key: "ws:2" }); });
    const a = stubRoom(), b = stubRoom();
    await act(async () => { second.resolve(b); });
    await act(async () => { first.resolve(a); });
    expect(a.close).toHaveBeenCalledTimes(1);
    expect(host.setRoom).not.toHaveBeenCalledWith(a);
    expect(host.setRoom).toHaveBeenLastCalledWith(b);
    expect(api.roomRef.current).toBe(b);
  });

  it("opens the first workspace again when the scope returns to it while another one is still opening", async () => {
    const first = stubRoom(), elsewhere = stubRoom(), back = stubRoom();
    const opening = deferred<Stub>();
    collab?.room.mockResolvedValueOnce(first).mockReturnValueOnce(opening.promise).mockResolvedValueOnce(back);
    await mount();
    await act(async () => { rescope({ ...scope, key: "ws:2" }); });
    await act(async () => { rescope(scope); });
    await act(async () => { opening.resolve(elsewhere); });
    expect(collab?.room).toHaveBeenCalledTimes(3);
    expect(elsewhere.close).toHaveBeenCalledTimes(1);
    expect(host.setRoom).not.toHaveBeenCalledWith(elsewhere);
    expect(host.setRoom).toHaveBeenLastCalledWith(back);
    expect(api.roomRef.current).toBe(back);
  });

  it("unmount stops listening and closes the room", async () => {
    await mount();
    const room = api.roomRef.current as unknown as Stub;
    act(() => render(null, el));
    expect(off).toHaveBeenCalledTimes(1);
    expect(offBack).toHaveBeenCalled();
    expect(room.close).toHaveBeenCalledTimes(1);
    expect(api.roomRef.current).toBeNull();
  });

  it("a frame cancelled on the way out is no longer booked, so the next change can ask for one", async () => {
    await mount();
    host.frameReq.current = 7;
    act(() => render(null, el));
    expect(host.frameReq.current).toBe(0);
  });
});
