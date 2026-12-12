// @vitest-environment happy-dom
// The edit-history hook on its own: a change becomes one undo step and one write, the stack is capped,
// and undo/redo stand still while a gesture is in flight or the room cannot take the result.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CanvasRoom } from "../src/collab";
import { emptyHistory, type Doc, type DocOp, type ShapeId } from "../src/model";
import { Layout } from "../src/spatial";
import type { Mode } from "../src/tools";
import { useEditHistory, type EditHistoryApi, type EditHistoryHost } from "../src/useEditHistory";
import { rect } from "./fixtures/boards";

const id = (n: number) => `a:${n}` as ShapeId;
const createOp = (n: number): DocOp => ({ op: "create", id: id(n), shape: rect({ x: n }) });
const room = (readOnly = false) => ({ readOnly }) as unknown as CanvasRoom;

let api: EditHistoryApi;
let host: EditHistoryHost & { write: ReturnType<typeof vi.fn>; roomFor: ReturnType<typeof vi.fn>; syncHistory: ReturnType<typeof vi.fn>; setSelection: ReturnType<typeof vi.fn> };
let el: HTMLElement;

function Probe() { api = useEditHistory(host); return null; }
const mount = (r: CanvasRoom | null = room()) => {
  const store = { current: new Layout() };
  host = {
    roomRef: { current: r }, store, mode: { current: { kind: "idle" } as Mode }, selRef: { current: [] }, history: { current: emptyHistory() },
    // The real write updates the layout before the room hears of it; the stub keeps that half.
    write: vi.fn((_before: Doc, after: Doc) => { store.current.update(after); }),
    roomFor: vi.fn(() => true), syncHistory: vi.fn(), setSelection: vi.fn(),
  };
  act(() => { render(<Probe />, el); });
};

beforeEach(() => { el = document.createElement("div"); document.body.append(el); });
afterEach(() => { act(() => render(null, el)); el.remove(); });

describe("useEditHistory", () => {
  it("commit refuses with no room, a read-only room, or no ops", () => {
    mount(null);
    expect(api.commit([createOp(1)])).toBe(false);
    mount(room(true));
    expect(api.commit([createOp(1)])).toBe(false);
    mount();
    expect(api.commit([])).toBe(false);
    expect(host.write).not.toHaveBeenCalled();
    expect(host.history.current.undo).toHaveLength(0);
  });

  it("commit records one undo step and writes the applied ops", () => {
    mount();
    const before = host.store.current.doc, op = createOp(1);
    expect(api.commit([op])).toBe(true);
    expect(host.history.current.undo).toHaveLength(1);
    expect(host.write).toHaveBeenCalledWith(before, expect.anything(), [op], false);
    expect(host.syncHistory).toHaveBeenCalled();
    expect(host.store.current.doc.has(id(1))).toBe(true);
  });

  it("commit passes restore through to the write", () => {
    mount();
    api.commit([createOp(1)], false, true);
    expect(host.write.mock.calls[0]?.[3]).toBe(true);
  });

  it("an op that changes nothing is not a step", () => {
    mount();
    expect(api.commit([{ op: "delete", id: id(7) }])).toBe(false);
    expect(host.write).not.toHaveBeenCalled();
    expect(host.syncHistory).not.toHaveBeenCalled();
  });

  it("the stack holds 200 steps", () => {
    mount();
    for (let i = 0; i < 201; i++) api.commit([createOp(i + 1)]);
    expect(host.history.current.undo).toHaveLength(200);
  });

  it("commit with extend folds into the last step", () => {
    mount();
    api.commit([createOp(1)]);
    api.commit([createOp(2)], true);
    expect(host.history.current.undo).toHaveLength(1);
    api.travel("undo");
    expect(host.store.current.doc.size).toBe(0);
  });

  it("commit refuses when roomFor says the room is full", () => {
    mount();
    host.roomFor.mockReturnValue(false);
    expect(api.commit([createOp(1)])).toBe(false);
    expect(host.write).not.toHaveBeenCalled();
    expect(host.history.current.undo).toHaveLength(0);
  });

  it("travel undoes and redoes, writes with restore=true and trims the selection", () => {
    mount();
    api.commit([createOp(1)]);
    api.commit([createOp(2)]);
    host.selRef.current = [id(1), id(2)];
    host.write.mockClear();
    host.syncHistory.mockClear();
    api.travel("undo");
    expect(host.store.current.doc.has(id(2))).toBe(false);
    expect(host.write.mock.calls[0]?.[3]).toBe(true);
    expect(host.setSelection).toHaveBeenCalledWith([id(1)]);
    expect(host.syncHistory).toHaveBeenCalledTimes(1);
    expect(host.history.current).toMatchObject({ undo: { length: 1 }, redo: { length: 1 } });
    api.travel("redo");
    expect(host.store.current.doc.has(id(2))).toBe(true);
    expect(host.history.current).toMatchObject({ undo: { length: 2 }, redo: { length: 0 } });
  });

  it("retires an undo whose target a teammate removed without writing or touching selection", () => {
    mount();
    const surviving = id(2);
    host.store.current.update(new Map([[id(1), rect()], [surviving, rect()]]));
    expect(api.commit([{ op: "update", id: id(1), patch: { x: 123 } }])).toBe(true);
    const peerBoard: Doc = new Map([[surviving, rect({ x: 50 })]]);
    host.store.current.update(peerBoard);
    host.selRef.current = [surviving];
    host.write.mockClear();
    host.setSelection.mockClear();
    host.syncHistory.mockClear();

    api.travel("undo");

    expect(host.write).not.toHaveBeenCalled();
    expect(host.setSelection).not.toHaveBeenCalled();
    expect(host.syncHistory).toHaveBeenCalledOnce();
    expect(host.history.current).toEqual(emptyHistory());
    expect(host.store.current.doc).toBe(peerBoard);
  });

  it("travel does nothing mid-gesture, in a read-only room, with nothing to step, or when the room is full", () => {
    mount();
    api.travel("undo"); // nothing recorded yet
    api.commit([createOp(1)]);
    host.write.mockClear();
    host.mode.current = { kind: "marquee" } as unknown as Mode;
    api.travel("undo");
    host.mode.current = { kind: "idle" };
    host.roomRef.current = room(true);
    api.travel("undo");
    host.roomRef.current = room();
    host.roomFor.mockReturnValue(false);
    api.travel("undo");
    expect(host.write).not.toHaveBeenCalled();
    expect(host.setSelection).not.toHaveBeenCalled();
    expect(host.history.current.undo).toHaveLength(1);
  });

  it("reads the host it was last rendered with", () => {
    mount();
    const first = api;
    host = { ...host, roomRef: { current: null } };
    act(() => { render(<Probe />, el); });
    expect(first.commit([createOp(1)])).toBe(false);
  });
});
