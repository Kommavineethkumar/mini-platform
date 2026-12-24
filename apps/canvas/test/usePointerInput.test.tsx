// @vitest-environment happy-dom
// Pointer input on its own: where a pointer is on the canvas, how often the cursor is sent to teammates, what a
// press and a double-click start, and that a drag in flight and a running presentation are sent as one.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CanvasRoom } from "../src/collab";
import type { Doc, Shape, ShapeId } from "../src/model";
import { createSnapper } from "../src/snap";
import { Layout, hitTest } from "../src/spatial";
import type { Mode, Tool } from "../src/tools";
import { CURSOR_THROTTLE_MS, EDITOR_MARGIN, editorRoom, intoView, usePointerInput, type PointerApi, type PointerHost } from "../src/usePointerInput";
import { HOME } from "../src/useViewport";
import { endGrow, growTo, takeAim } from "../src/textFit";
import { fingerOf, shapeUnder } from "../src/handleHover";
import { rect } from "./fixtures/boards";

const R = "a:1" as ShapeId, F = "a:2" as ShapeId;
const at = (x: number, y: number, o: Partial<PointerEvent> = {}) =>
  ({ button: 0, clientX: x + 10, clientY: y + 20, pointerId: 1, shiftKey: false, preventDefault: vi.fn(), ...o }) as unknown as PointerEvent;

let api: PointerApi;
let host: PointerHost;
let el: HTMLElement;
let setPresence: ReturnType<typeof vi.fn>;
let room: { readOnly: boolean; setPresence: typeof setPresence };

function Probe() { api = usePointerInput(host); return null; }
const mount = () => act(() => { render(<Probe />, el); });
const unmount = () => act(() => { render(null, el); });

beforeEach(() => {
  vi.useFakeTimers();
  // The throttle reads a last-sent time of 0 as "nothing sent yet", so the clock must not start there.
  vi.advanceTimersByTime(1000);
  setPresence = vi.fn();
  room = { readOnly: false, setPresence };
  const store = new Layout();
  // A rect at 0..100 and a frame at 300..500, clear of each other.
  store.update(new Map<ShapeId, Shape>([
    [R, rect()],
    [F, { ...rect({ x: 300, y: 300, w: 200, h: 200 }), kind: "frame" } as unknown as Shape],
  ]) as Doc);
  const canvas = document.createElement("canvas");
  canvas.getBoundingClientRect = () => ({ left: 10, top: 20 }) as DOMRect;
  host = {
    roomRef: { current: room as unknown as CanvasRoom },
    store: { current: store },
    mode: { current: { kind: "idle" } as Mode },
    vpRef: { current: { ...HOME, x: 0, y: 0, zoom: 1 } },
    toolRef: { current: "select" as Tool },
    selRef: { current: [] },
    snapper: createSnapper(),
    snapKeys: { current: { mod: false, off: false } } as PointerHost["snapKeys"],
    fresh: { current: null },
    spaceDown: { current: false },
    annotating: { current: { allowed: false, picking: false } },
    canvasRef: { current: canvas },
    canvasRect: { current: null },
    readOnly: false,
    invalidate: vi.fn(),
    setViewport: vi.fn(),
    setSelection: vi.fn((ids: ShapeId[]) => { host.selRef.current = ids; }),
    setEditing: vi.fn(),
    setDraft: vi.fn(),
    setComposeFor: vi.fn(),
    commit: vi.fn(() => true),
    create: vi.fn(),
    moveBy: vi.fn(),
    resizeTo: vi.fn(),
    connect: vi.fn(),
    mind: { carried: (ids: ShapeId[]) => ids, drop: vi.fn(), text: () => null } as unknown as PointerHost["mind"],
  };
  el = document.createElement("div");
  document.body.append(el);
  mount();
});
afterEach(() => { unmount(); el.remove(); vi.useRealTimers(); });

describe("usePointerInput", () => {
  it("local subtracts the canvas rect", () => {
    expect(api.local({ clientX: 110, clientY: 70 } as MouseEvent)).toEqual({ x: 100, y: 50 });
  });

  it("local throws when the canvas is not mounted", () => {
    host.canvasRef.current = null;
    host.canvasRect.current = null;
    expect(() => api.local({ clientX: 0, clientY: 0 } as MouseEvent)).toThrow("The canvas is not mounted.");
  });

  it("sendCursor sends at once, defers within the throttle, and null clears", () => {
    expect(CURSOR_THROTTLE_MS).toBe(60);
    api.sendCursor({ x: 1, y: 2 });
    expect(setPresence).toHaveBeenLastCalledWith({ cursor: { x: 1, y: 2 } });
    vi.advanceTimersByTime(10);
    api.sendCursor({ x: 3, y: 4 });
    expect(setPresence).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(50);
    expect(setPresence).toHaveBeenLastCalledWith({ cursor: { x: 3, y: 4 } });
    api.sendCursor(null);
    expect(setPresence).toHaveBeenLastCalledWith({ cursor: null });
  });

  it("only the latest cursor of a throttled burst is sent", () => {
    api.sendCursor({ x: 1, y: 1 });
    vi.advanceTimersByTime(10);
    api.sendCursor({ x: 2, y: 2 });
    api.sendCursor({ x: 3, y: 3 });
    vi.advanceTimersByTime(CURSOR_THROTTLE_MS);
    expect(setPresence).toHaveBeenCalledTimes(2);
    expect(setPresence).toHaveBeenLastCalledWith({ cursor: { x: 3, y: 3 } });
  });

  it("a cursor cleared mid-wait is not sent afterwards", () => {
    api.sendCursor({ x: 1, y: 1 });
    vi.advanceTimersByTime(10);
    api.sendCursor({ x: 2, y: 2 });
    api.sendCursor(null);
    vi.advanceTimersByTime(CURSOR_THROTTLE_MS * 2);
    expect(setPresence).toHaveBeenLastCalledWith({ cursor: null });
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([false, true])("does not send a cursor queued on a previous canvas to the next (moved on new board: %s)", moved => {
    api.sendCursor({ x: 1, y: 1 });
    vi.advanceTimersByTime(10);
    api.sendCursor({ x: 2, y: 2 });
    const next = vi.fn();
    host.roomRef.current = { readOnly: false, setPresence: next } as unknown as CanvasRoom;
    if (moved) {
      api.sendCursor({ x: 3, y: 3 });
      expect(next).toHaveBeenCalledExactlyOnceWith({ cursor: { x: 3, y: 3 } });
    }
    vi.advanceTimersByTime(CURSOR_THROTTLE_MS);
    expect(setPresence).toHaveBeenCalledExactlyOnceWith({ cursor: { x: 1, y: 1 } });
    if (moved) expect(next).toHaveBeenCalledExactlyOnceWith({ cursor: { x: 3, y: 3 } });
    else expect(next).not.toHaveBeenCalled();
  });

  it("unmount clears the cursor timer", () => {
    api.sendCursor({ x: 1, y: 1 });
    vi.advanceTimersByTime(10);
    api.sendCursor({ x: 2, y: 2 });
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("pointerdown on a shape selects it and starts a drag", () => {
    api.onPointerDown(at(50, 50));
    expect(host.setSelection).toHaveBeenCalledWith([R]);
    expect(host.mode.current.kind).toBe("dragging");
    expect(host.invalidate).toHaveBeenCalled();
  });

  it("pointerdown on a read-only room starts nothing", () => {
    room.readOnly = true;
    host.readOnly = true;
    api.onPointerDown(at(50, 50));
    expect(host.mode.current.kind).not.toBe("dragging");
    expect(host.moveBy).not.toHaveBeenCalled();
  });

  it("a right-button press is left alone", () => {
    api.onPointerDown(at(50, 50, { button: 2 }));
    expect(host.mode.current).toEqual({ kind: "idle" });
    expect(host.setSelection).not.toHaveBeenCalled();
  });

  it("while picking a shape to comment on, a press opens the composer and selects nothing", () => {
    host.annotating.current = { allowed: true, picking: true };
    const e = at(50, 50);
    api.onPointerDown(e);
    expect(host.setComposeFor).toHaveBeenCalledWith(R);
    expect(e.preventDefault).toHaveBeenCalled();
    expect(host.setSelection).not.toHaveBeenCalled();
    expect(host.mode.current).toEqual({ kind: "idle" });
  });

  it("while the board is pulled along the cursor is a closed hand, and plain again once let go", () => {
    api.onPointerDown(at(500, 50, { button: 1 }));
    expect(host.mode.current.kind).toBe("panning");
    api.onPointerMove(at(520, 60));
    expect(host.canvasRef.current?.style.cursor).toBe("grabbing");
    api.onPointerUp(at(520, 60));
    expect(host.canvasRef.current?.style.cursor).toBe("");
  });

  it("the pointer says what a press will do: pull a corner, draw with a tool in hand, move the board with Space", () => {
    const cursor = () => host.canvasRef.current?.style.cursor;
    host.selRef.current = [R];
    api.onPointerMove(at(100, 100));
    expect(cursor()).toBe("nwse-resize");
    host.toolRef.current = "rect";
    api.onPointerMove(at(100, 100));
    expect(cursor()).toBe("");
    host.toolRef.current = "select";
    host.spaceDown.current = true;
    api.onPointerMove(at(100, 100));
    expect(cursor()).toBe("grab");
    // The hand closes with the press, and is open again after it while Space is still held.
    api.onPointerDown(at(100, 100));
    expect([host.mode.current.kind, cursor()]).toEqual(["panning", "grabbing"]);
    api.onPointerUp(at(100, 100));
    expect(cursor()).toBe("grab");
  });

  it("a selected line's end is taken hold of, and the hand closes on it", () => {
    const L = "a:9" as ShapeId, doc = new Map(host.store.current.doc);
    doc.set(L, { kind: "connector", parent: { id: "root", pos: "Z" }, from: { x: 300, y: 300 }, to: { x: 500, y: 300 }, route: "straight", fromHead: "none", toHead: "arrow", stroke: "accent" });
    host.store.current.update(doc);
    host.selRef.current = [L];
    api.onPointerMove(at(500, 300));
    expect(host.canvasRef.current?.style.cursor).toBe("grab");
    api.onPointerDown(at(500, 300));
    expect([host.mode.current.kind, host.canvasRef.current?.style.cursor]).toEqual(["connecting", "grabbing"]);
    api.onPointerMove(at(520, 320));
    expect(host.canvasRef.current?.style.cursor).toBe("grabbing");
  });

  it("several shapes are resized by a corner of the box round them, and not once someone else changed one", () => {
    const S = "a:3" as ShapeId, doc = new Map(host.store.current.doc);
    doc.set(S, rect({ x: 120, y: 0 }));
    host.store.current.update(doc);
    host.selRef.current = [R, S];
    host.resizeInterrupted = vi.fn();
    // The dashed box sits 4 px outside the shapes, and its corner says which way it pulls.
    api.onPointerMove(at(224, 104));
    expect(host.canvasRef.current?.style.cursor).toBe("nwse-resize");
    api.onPointerDown(at(224, 104));
    api.onPointerMove(at(444, 204));
    api.onPointerUp(at(444, 204));
    expect(host.resizeTo).toHaveBeenCalledExactlyOnceWith(R, { x: 0, y: 0, w: 440, h: 200 }, true, expect.objectContaining({ box: { x: 0, y: 0, w: 220, h: 100 } }));
    api.onPointerDown(at(224, 104));
    host.store.current.update(new Map(doc).set(S, rect({ x: 150, y: 0 })));
    api.onPointerMove(at(300, 150));
    expect(host.resizeInterrupted).toHaveBeenCalledOnce();
    expect(host.resizeTo).toHaveBeenCalledOnce();
  });

  it("a move sends the cursor in board coordinates, rounded", () => {
    host.vpRef.current = { ...host.vpRef.current, x: 100, y: 0, zoom: 2 };
    api.onPointerMove(at(51, 31));
    expect(setPresence).toHaveBeenCalledWith({ cursor: { x: 126, y: 16 } });
  });

  it("a drag moves what is selected, and only as a drag in flight until it is let go", () => {
    api.onPointerDown(at(50, 50));
    api.onPointerMove(at(90, 50));
    const live = setPresence.mock.calls.map((c) => c[0] as { live?: unknown }).filter((p) => "live" in p);
    expect(live.length).toBeGreaterThan(0);
    api.dispatch({ type: "up" });
    expect(host.moveBy).toHaveBeenCalled();
    expect(host.mode.current).toEqual({ kind: "idle" });
  });

  it("does not let a deferred drag or old presentation leak into the next shared room", () => {
    api.present({ slide: F, index: 0 });
    api.onPointerDown(at(50, 50));
    vi.advanceTimersByTime(1);
    api.onPointerMove(at(90, 50));
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    const next = vi.fn();
    host.roomRef.current = { ...room, setPresence: next } as unknown as CanvasRoom;
    vi.advanceTimersByTime(CURSOR_THROTTLE_MS + 1);
    expect(next).not.toHaveBeenCalled();
    api.present({ slide: R, index: 0 });
    expect(next).toHaveBeenCalledExactlyOnceWith({ live: { present: { slide: R, index: 0 } } });
  });

  it("a presentation is sent with the drag in flight, not instead of it", () => {
    const present = { slide: 0 } as unknown as Parameters<PointerApi["present"]>[0];
    api.present(present);
    const first = setPresence.mock.lastCall?.[0] as { live: unknown };
    expect(first.live).toBeTruthy();
    api.present(null);
    expect(setPresence).toHaveBeenLastCalledWith({ live: null });
  });

  it("double-click on a rect starts a text edit; on a frame it does not", () => {
    expect(hitTest(host.store.current, 400, 300, 3)).toBe(F);
    api.onDblClick(at(400, 300) as unknown as MouseEvent);
    expect(host.setEditing).not.toHaveBeenCalled();
    api.onDblClick(at(50, 50) as unknown as MouseEvent);
    expect(host.setEditing).toHaveBeenCalledWith(R);
    expect(host.mode.current).toMatchObject({ kind: "editingText", id: R });
  });

  it("double-click on a read-only board starts nothing", () => {
    host.readOnly = true;
    api.onDblClick(at(50, 50) as unknown as MouseEvent);
    api.onDblClick(at(700, 50) as unknown as MouseEvent);
    expect(host.setEditing).not.toHaveBeenCalled();
    expect(host.create).not.toHaveBeenCalled();
  });

  it("double-click on empty ground makes a text box whose first line is under the pointer, in a frame too", () => {
    api.onDblClick(at(700, 50) as unknown as MouseEvent);
    // Half a line (16 by 1.3) above the press.
    expect(host.create).toHaveBeenLastCalledWith("text", { x: 700, y: 50 - 10.4, w: 200, h: 40 });
    api.onDblClick(at(400, 400) as unknown as MouseEvent);
    expect(host.create).toHaveBeenLastCalledWith("text", { x: 400, y: 400 - 10.4, w: 200, h: 40 });
    expect(host.create).toHaveBeenCalledTimes(2);
  });

  it("double-click makes nothing with a drawing tool picked, or while a shape is picked for a comment", () => {
    host.toolRef.current = "rect";
    api.onDblClick(at(700, 50) as unknown as MouseEvent);
    host.toolRef.current = "select";
    host.annotating.current.picking = true;
    api.onDblClick(at(700, 50) as unknown as MouseEvent);
    expect(host.create).not.toHaveBeenCalled();
  });

  it("double-click on a frame's name edits the name", () => {
    api.onDblClick(at(302, 290) as unknown as MouseEvent);
    expect(host.setEditing).toHaveBeenCalledWith(F);
    api.finishText(F, " Next\nsteps ");
    expect(host.commit).toHaveBeenCalledExactlyOnceWith([{ op: "update", id: F, patch: { text: "Next steps" } }], false);
  });

  it("finishText writes a changed label once and leaves the text edit", () => {
    api.dispatch({ type: "edit", id: R });
    api.finishText(R, "hello");
    // A label edit never extends the step that created its shape, so it is its own undo step (extend: false).
    expect(host.commit).toHaveBeenCalledExactlyOnceWith([{ op: "update", id: R, patch: { text: "hello" } }], false);
    expect(host.setEditing).toHaveBeenLastCalledWith(null);
    expect(host.mode.current).toEqual({ kind: "idle" });
  });

  it("finishText with the text unchanged writes nothing", () => {
    api.dispatch({ type: "edit", id: R });
    api.finishText(R, "");
    expect(host.commit).not.toHaveBeenCalled();
    expect(host.fresh.current).toBeNull();
  });

  it("a sticky keeps the height it grew to while typed into, and a double-click aims the caret", () => {
    const S = "a:3" as ShapeId;
    host.store.current.update(new Map<ShapeId, Shape>([[R, rect()], [S, rect({ kind: "sticky", x: 600, y: 0, w: 160, h: 160, fill: "progress", stroke: "none" })]]) as Doc);
    api.onDblClick(at(620, 30) as unknown as MouseEvent);
    expect(host.mode.current).toEqual({ kind: "editingText", id: S });
    expect(takeAim(S)).toEqual({ x: 620, y: 30 });
    growTo(S, 160, 240, "many words", 0, true);
    api.finishText(S, "many words");
    expect(host.commit).toHaveBeenCalledExactlyOnceWith([{ op: "update", id: S, patch: { text: "many words", h: 240 } }], false);
    endGrow();
    // A short word never makes it shorter.
    api.dispatch({ type: "edit", id: S });
    api.finishText(S, "hi");
    expect(host.commit).toHaveBeenLastCalledWith([{ op: "update", id: S, patch: { text: "hi" } }], false);
  });

  it("a rectangle makes room for the words typed into it over and under, so its middle stays, and never gets shorter", () => {
    api.dispatch({ type: "edit", id: R });
    api.finishText(R, Array.from({ length: 12 }, () => "warehouse").join(" "));
    const patch = (host.commit as ReturnType<typeof vi.fn>).mock.calls[0]?.[0][0].patch as { text: string; y: number; h: number };
    expect(patch.h).toBeGreaterThan(200);
    expect(patch.y + patch.h / 2).toBe(50);
    api.dispatch({ type: "edit", id: R });
    api.finishText(R, "Go");
    expect(host.commit).toHaveBeenLastCalledWith([{ op: "update", id: R, patch: { text: "Go" } }], false);
  });

  describe("touch and pen", () => {
    const finger = (x: number, y: number, id: number) => at(x, y, { pointerId: id, pointerType: "touch" });

    it("two fingers zoom by how far they spread, keeping the board point between them under them", () => {
      api.onPointerDown(finger(100, 100, 1));
      api.onPointerDown(finger(200, 100, 2));
      // Spread to twice as far apart, and both moved 50 to the right: the point that was at 150,100 is now under 200,100.
      api.onPointerMove(finger(100, 100, 1));
      api.onPointerMove(finger(300, 100, 2));
      expect(host.setViewport).toHaveBeenLastCalledWith({ zoom: 2, x: 150 - 200 / 2, y: 100 - 100 / 2 });
      api.onPointerMove(finger(50, 100, 1));
      expect(host.setViewport).toHaveBeenLastCalledWith({ zoom: 2.5, x: 150 - 175 / 2.5, y: 100 - 100 / 2.5 });
      expect(host.mode.current).toEqual({ kind: "idle" });
    });

    it("two fingers moved together pull the board along without zooming", () => {
      api.onPointerDown(finger(500, 100, 1));
      api.onPointerDown(finger(600, 100, 2));
      api.onPointerMove(finger(530, 140, 1));
      api.onPointerMove(finger(630, 140, 2));
      expect(host.setViewport).toHaveBeenLastCalledWith({ zoom: 1, x: -30, y: -40 });
    });

    it("a second finger undoes the drag the first one started, and the finger left after the pinch does nothing", () => {
      api.onPointerDown(finger(50, 50, 1));
      api.onPointerMove(finger(80, 50, 1));
      expect(host.mode.current.kind).toBe("dragging");
      api.onPointerDown(finger(200, 200, 2));
      expect(host.mode.current).toEqual({ kind: "idle" });
      api.onPointerUp(finger(200, 200, 2));
      vi.mocked(host.moveBy).mockClear();
      api.onPointerMove(finger(120, 50, 1));
      api.onPointerUp(finger(120, 50, 1));
      expect(host.moveBy).not.toHaveBeenCalled();
      expect(host.mode.current).toEqual({ kind: "idle" });
      // A finger on its own works as before.
      api.onPointerDown(finger(50, 50, 3));
      expect(host.mode.current.kind).toBe("dragging");
    });

    it("a finger or a pen takes hold of a handle from further away than a mouse", () => {
      host.selRef.current = [R];
      // 12 pixels beyond the bottom-right corner of the selected rect: past a mouse's reach, within a finger's.
      api.onPointerDown(at(112, 112));
      expect(host.mode.current.kind).toBe("selecting");
      api.onPointerCancel(at(112, 112));
      host.selRef.current = [R];
      api.onPointerDown(at(112, 112, { pointerId: 2, pointerType: "touch" }));
      expect(host.mode.current).toMatchObject({ kind: "resizing", handle: "se" });
      api.onPointerUp(at(112, 112, { pointerId: 2, pointerType: "touch" }));
      api.onPointerDown(at(112, 112, { pointerId: 3, pointerType: "pen" }));
      expect(host.mode.current).toMatchObject({ kind: "resizing", handle: "se" });
    });

    it("a finger on the empty board pulls it along, and is known as a finger to the draw loop", () => {
      api.onPointerDown(finger(200, 200, 1));
      expect(host.mode.current.kind).toBe("panning");
      expect(fingerOf(host.mode)).toBe(true);
      api.onPointerMove(finger(170, 160, 1));
      expect(host.setViewport).toHaveBeenLastCalledWith({ zoom: 1, x: 30, y: 40 });
      api.onPointerUp(finger(170, 160, 1));
      api.onPointerDown(at(200, 200, { pointerId: 2 }));
      expect(host.mode.current.kind).toBe("selecting");
      expect(fingerOf(host.mode)).toBe(false);
    });

    it("a pinch that starts on a shape leaves the selection as it was", () => {
      host.selRef.current = [F];
      api.onPointerDown(finger(50, 50, 1));
      expect(host.selRef.current).toEqual([R]);
      api.onPointerDown(finger(200, 200, 2));
      expect(host.selRef.current).toEqual([F]);
      expect(host.moveBy).not.toHaveBeenCalled();
    });

    it("on the selected shape itself a finger still moves it rather than taking a handle", () => {
      host.selRef.current = [R];
      api.onPointerDown(at(90, 90, { pointerType: "touch" }));
      expect(host.mode.current.kind).toBe("dragging");
    });
  });

  it("Shift pressed or let go mid-draw, without moving, squares the shape being drawn and then frees it", () => {
    host.toolRef.current = "rect";
    api.onPointerDown(at(10, 10));
    api.onPointerMove(at(60, 30));
    expect(host.mode.current).toMatchObject({ kind: "drawing", to: { x: 60, y: 30 }, square: false });
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift" })); });
    expect(host.mode.current).toMatchObject({ kind: "drawing", to: { x: 60, y: 30 }, square: true });
    act(() => { window.dispatchEvent(new KeyboardEvent("keyup", { key: "Shift" })); });
    expect(host.mode.current).toMatchObject({ kind: "drawing", square: false });
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift" })); });
    api.onPointerUp(at(60, 30, { shiftKey: true }));
    expect(host.create).toHaveBeenCalledWith("rect", { x: 10, y: 10, w: 50, h: 50 });
    // With nothing in hand, Shift does nothing.
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift" })); });
    expect(host.mode.current).toEqual({ kind: "idle" });
  });

  describe("the on-screen keyboard over the text being typed", () => {
    it("works out the part of the board that shows and how far to move the text box into it", () => {
      const room = editorRoom({ left: 0, top: 160, right: 390, bottom: 844 }, { left: 0, top: 0, width: 390, height: 420 });
      expect(room).toEqual({ left: 0, top: 160, right: 390, bottom: 420 });
      expect(intoView({ left: 240, top: 200, right: 380, bottom: 290 }, room)).toBeNull();
      expect(intoView({ left: 240, top: 680, right: 380, bottom: 770 }, room)).toEqual({ dx: 0, dy: 770 - 420 + EDITOR_MARGIN });
      // Too tall for what shows: its top comes into sight, where typing starts.
      expect(intoView({ left: 0, top: 600, right: 100, bottom: 1000 }, room)).toEqual({ dx: 0, dy: 600 - 160 - EDITOR_MARGIN });
      expect(intoView({ left: 0, top: 600, right: 100, bottom: 700 }, { left: 0, top: 10, right: 390, bottom: 10 })).toBeNull();
    });

    it("moves the board once the visible part of the page gets shorter while a shape's text is edited", () => {
      const canvas = host.canvasRef.current!;
      el.append(canvas);
      const field = document.createElement("textarea");
      field.className = "text-edit";
      field.getBoundingClientRect = () => ({ left: 240, top: 680, right: 380, bottom: 770 }) as DOMRect;
      el.append(field);
      canvas.getBoundingClientRect = () => ({ left: 0, top: 160, right: 390, bottom: 844 }) as DOMRect;
      Object.defineProperty(window, "innerHeight", { configurable: true, value: 420 });
      Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
      const vv = window.visualViewport;
      Object.defineProperty(window, "visualViewport", { configurable: true, value: null });
      try {
        unmount(); mount();
        window.dispatchEvent(new Event("resize"));
        vi.advanceTimersByTime(50);
        expect(host.setViewport).not.toHaveBeenCalled();
        host.mode.current = { kind: "editingText", id: R };
        window.dispatchEvent(new Event("resize"));
        window.dispatchEvent(new Event("resize"));
        vi.advanceTimersByTime(50);
        expect(host.setViewport).toHaveBeenCalledTimes(1);
        expect(host.setViewport).toHaveBeenLastCalledWith({ zoom: 1, x: 0, y: 770 - 420 + EDITOR_MARGIN });
      } finally {
        Object.defineProperty(window, "visualViewport", { configurable: true, value: vv });
        field.remove(); canvas.remove();
      }
    });
  });
});

describe("measure spacing (Labs)", () => {
  const alt = (type: "keydown" | "keyup") => act(() => { window.dispatchEvent(new KeyboardEvent(type, { key: "Alt" })); });

  it("holding Alt with a shape selected measures, says so once, follows the pointer and ends when let go", () => {
    const hot: { current: { over: ShapeId | null } | null } = { current: null }, said = vi.fn();
    Object.assign(host, { measureRef: { current: true }, measureHot: hot, sayMeasure: said });
    host.selRef.current = [R];
    alt("keydown");
    expect(hot.current).toEqual({ over: null });
    expect(said).toHaveBeenCalledTimes(1);
    alt("keydown"); // a held key repeats: it is said once
    expect(said).toHaveBeenCalledTimes(1);
    act(() => { api.onPointerMove(at(350, 350, { altKey: true })); });
    expect(hot.current).toEqual({ over: F });
    alt("keyup");
    expect(hot.current).toBeNull();
  });

  it("with the switch off, or nothing selected, Alt measures nothing", () => {
    const hot: { current: { over: ShapeId | null } | null } = { current: null }, said = vi.fn();
    Object.assign(host, { measureRef: { current: false }, measureHot: hot, sayMeasure: said });
    host.selRef.current = [R];
    alt("keydown");
    expect(hot.current).toBeNull();
    alt("keyup");
    host.measureRef = { current: true };
    host.selRef.current = [];
    alt("keydown");
    expect(hot.current).toBeNull();
    expect(said).not.toHaveBeenCalled();
  });
});

describe("dot vote (Labs)", () => {
  it("while a vote takes dots, a press on a shape gives it my dot and does nothing else; a frame still selects", () => {
    const pick = vi.fn();
    Object.assign(host, { voteRef: { current: true }, votePick: pick });
    act(() => { api.onPointerDown(at(50, 50)); });
    expect(pick).toHaveBeenCalledWith(R);
    expect(host.setSelection).not.toHaveBeenCalled();
    act(() => { api.onPointerDown(at(320, 320)); api.onPointerUp(at(320, 320)); });
    expect(pick).toHaveBeenCalledTimes(1);
  });

  it("with no vote taking dots, a press selects as ever", () => {
    const pick = vi.fn();
    Object.assign(host, { voteRef: { current: false }, votePick: pick });
    act(() => { api.onPointerDown(at(50, 50)); api.onPointerUp(at(50, 50)); });
    expect(pick).not.toHaveBeenCalled();
    expect(host.setSelection).toHaveBeenCalled();
  });
});

describe("the shape under the pointer", () => {
  const under = () => shapeUnder(host.mode);
  it("is the one a press would select, and none once the pointer leaves or a finger is used", () => {
    mount();
    act(() => api.onPointerMove(at(50, 50, { pointerType: "mouse" })));
    expect(under()).toBe(R);
    act(() => api.onPointerMove(at(200, 200, { pointerType: "mouse" })));
    expect(under()).toBeNull();
    act(() => api.onPointerMove(at(50, 50, { pointerType: "mouse" })));
    act(() => api.sendCursor(null));
    expect(under()).toBeNull();
    unmount();
  });
  it("is none with a drawing tool, and an open hand shows while Space is held", () => {
    mount();
    host.toolRef.current = "rect";
    act(() => api.onPointerMove(at(50, 50, { pointerType: "mouse" })));
    expect(under()).toBeNull();
    host.toolRef.current = "select";
    host.spaceDown.current = true;
    act(() => api.onPointerMove(at(50, 50, { pointerType: "mouse" })));
    expect([under(), host.canvasRef.current?.style.cursor]).toEqual([null, "grab"]);
    unmount();
  });
});
