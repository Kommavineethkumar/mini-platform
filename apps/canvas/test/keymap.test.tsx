// @vitest-environment happy-dom
// The board's key map on its own: one row per key the window handler knows, each asserting exactly the one
// act it calls and no other. This table is the list of every key and what it does.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CanvasRoom } from "../src/collab";
import { TOOL_ENTRIES } from "../src/kinds";
import { QUICK_DIR, useBoardKeys, useSnapKeys, useTidyKeys, type KeyActs, type KeyHost } from "../src/keymap";
import type { Doc, Shape, ShapeId } from "../src/model";
import { Layout } from "../src/spatial";
import type { SnapKeys, TidyAction } from "../src/Tidy";
import type { Mode } from "../src/tools";
import { connector, rect } from "./fixtures/boards";

const A = "a:1" as ShapeId, B = "a:2" as ShapeId;
const DRAGGING = { kind: "dragging" } as unknown as Mode;

type ActName = keyof KeyActs;
let acts: { [K in ActName]: ReturnType<typeof vi.fn> };
let host: KeyHost;
let el: HTMLElement;
let canvas: HTMLCanvasElement;
let layers: HTMLUListElement;
let room: { readOnly: boolean };
let tidied: TidyAction[];
let snap: { readonly current: SnapKeys };

function Probe() {
  useBoardKeys(host);
  useTidyKeys((a) => { tidied.push(a); }, (t) => !t || t === document.body || t === host.canvasRef.current);
  snap = useSnapKeys();
  return null;
}

interface Chord { key: string; code?: string; mod?: boolean; shift?: boolean; alt?: boolean }
/** Presses a key on `target`, and says whether the page's own handling of it was stopped. */
const press = (c: Chord, target: EventTarget = canvas, type: "keydown" | "keyup" = "keydown"): boolean => {
  const e = new KeyboardEvent(type, { key: c.key, code: c.code ?? "", metaKey: !!c.mod, shiftKey: !!c.shift, altKey: !!c.alt, bubbles: true, cancelable: true });
  target.dispatchEvent(e);
  return e.defaultPrevented;
};
/** Every act called, as `name(args)`, in order; not the Laser's or Focus's look at Escape (whether it is in hand, whether a frame has the focus), which act only when they say so. */
const called = (): string[] =>
  (Object.keys(acts) as ActName[]).flatMap((name) => acts[name].mock.calls.map((args) => `${name}(${args.filter((a) => !(a instanceof KeyboardEvent)).map((a) => JSON.stringify(a)).join(",")})`))
    .filter((c) => c !== 'laserKey("off")' && c !== 'focusKey("escape")' && c !== "putToolDown()" && !c.startsWith("hopKey("));
/** The same, without the first looks at each key: Enter's at the picked tool, the mind map's, and Frame hop's (Labs) whether an offer is up. */
const did = (): string[] => called().filter((c) => !c.startsWith("mindKey(") && !c.startsWith("hopKey(") && !c.startsWith("focusKey(") && !c.startsWith("openThing(") && c !== "place()");

beforeEach(() => {
  acts = { makePart: vi.fn(),
    dispatch: vi.fn(), travel: vi.fn(), removeSelection: vi.fn(), reorderSelection: vi.fn(), nudge: vi.fn(), setTool: vi.fn(),
    setSelection: vi.fn(), setComposeFor: vi.fn(), quickAdd: vi.fn(), dateStep: vi.fn(() => true), duplicateSelection: vi.fn(), frame: vi.fn(), stack: vi.fn(), textStep: vi.fn(() => false), words: vi.fn(() => false), borrowKey: vi.fn(() => false), sayKey: vi.fn(() => false), laserKey: vi.fn(() => false), hopKey: vi.fn(() => false), cheerKey: vi.fn(() => false), peekKey: vi.fn(() => false), zoom: vi.fn(), pan: vi.fn(), walk: vi.fn(), voteKey: vi.fn(() => false), resize: vi.fn(), place: vi.fn(() => false), openThing: vi.fn(() => false), putToolDown: vi.fn(() => false), mindKey: vi.fn(() => false), stays: vi.fn(), flag: vi.fn(), focusKey: vi.fn(() => false),
  };
  const store = new Layout();
  store.update(new Map<ShapeId, Shape>([[A, rect()], [B, rect({ x: 300 })]]) as Doc);
  el = document.createElement("div");
  canvas = document.createElement("canvas");
  canvas.tabIndex = 0;
  layers = document.createElement("ul");
  document.body.append(el, canvas, layers);
  room = { readOnly: false };
  tidied = [];
  host = {
    acts: { current: acts as unknown as KeyActs },
    mode: { current: { kind: "idle" } as Mode },
    canvasRef: { current: canvas },
    layersRef: { current: layers },
    spaceDown: { current: false },
    store: { current: store },
    selRef: { current: [] },
    roomRef: { current: room as unknown as CanvasRoom },
    annotating: { current: { allowed: false, picking: false } },
    tools: TOOL_ENTRIES,
  };
  act(() => { render(<Probe />, el); });
});
afterEach(() => { act(() => { render(null, el); }); el.remove(); canvas.remove(); layers.remove(); });

describe("the board's keys", () => {
  it("Space on the canvas holds the pan key until it is let go", () => {
    expect(press({ key: " " })).toBe(true);
    expect([host.spaceDown.current, canvas.style.cursor]).toEqual([true, "grab"]);
    press({ key: " " }, canvas, "keyup");
    expect([host.spaceDown.current, canvas.style.cursor]).toEqual([false, ""]);
    expect(called()).toEqual([]);
  });

  it("releases Space pan when focus leaves before the keyup can reach Canvas", () => {
    expect(press({ key: " " })).toBe(true);
    expect(host.spaceDown.current).toBe(true);
    window.dispatchEvent(new Event("blur"));
    expect(host.spaceDown.current).toBe(false);
    expect(called()).toEqual([]);
    expect(press({ key: " " })).toBe(true);
    expect(host.spaceDown.current).toBe(true);
    press({ key: " " }, canvas, "keyup");
    expect(host.spaceDown.current).toBe(false);
  });

  it("Escape cancels a gesture in flight", () => {
    host.mode.current = DRAGGING;
    press({ key: "Escape" });
    expect(called()).toEqual(['dispatch({"type":"cancel"})']);
  });

  it("Escape with nothing in flight clears the selection, on the canvas only", () => {
    press({ key: "Escape" });
    expect(called()).toEqual(["setSelection([])"]);
    const button = document.createElement("button");
    document.body.append(button);
    press({ key: "Escape" }, button);
    expect(called()).toEqual(["setSelection([])"]);
    button.remove();
  });

  it("Escape puts a picked tool down before anything else, from the toolbar too, and with a shape half drawn", () => {
    let held = true;
    acts.putToolDown = vi.fn(() => { const was = held; held = false; return was; });
    press({ key: "Escape" });
    expect(held).toBe(false);
    expect(called()).toEqual([]);
    press({ key: "Escape" });
    expect(called()).toEqual(["setSelection([])"]);
    const bar = document.createElement("div"), button = document.createElement("button"), menu = document.createElement("div"), row = document.createElement("button");
    bar.className = "bar";
    menu.setAttribute("role", "menu");
    menu.append(row);
    bar.append(button, menu);
    document.body.append(bar);
    acts.putToolDown.mockClear();
    acts.setSelection.mockClear();
    press({ key: "Escape" }, row);
    expect(acts.putToolDown).not.toHaveBeenCalled();
    press({ key: "Escape" }, button);
    expect(acts.putToolDown).toHaveBeenCalledOnce();
    expect(called()).toEqual([]);
    bar.remove();
    acts.putToolDown.mockClear();
    host.mode.current = { kind: "drawing", shape: "rect", from: { x: 0, y: 0 }, to: { x: 9, y: 9 } };
    press({ key: "Escape" });
    expect(called()).toEqual(['dispatch({"type":"cancel"})']);
    expect(acts.putToolDown).toHaveBeenCalledOnce();
  });

  it.each<[string, Chord, string]>([
    ["Mod+z", { key: "z", mod: true }, 'travel("undo")'],
    ["Mod+Shift+z", { key: "Z", mod: true, shift: true }, 'travel("redo")'],
    ["Mod+y", { key: "y", mod: true }, 'travel("redo")'],
  ])("%s steps through history, wherever focus is", (_name, chord, expected) => {
    const button = document.createElement("button");
    document.body.append(button);
    expect(press(chord, button)).toBe(true);
    expect(called()).toEqual([expected]);
    button.remove();
  });

  it("no key but Escape acts while a gesture is in flight", () => {
    host.mode.current = DRAGGING;
    host.selRef.current = [A];
    for (const chord of [{ key: "z", mod: true }, { key: "Delete" }, { key: "ArrowLeft" }, { key: "r" }, { key: "a", mod: true }]) press(chord);
    expect(called()).toEqual([]);
  });

  it("Mod+a selects everything, in drawn order", () => {
    expect(press({ key: "a", mod: true })).toBe(true);
    expect(did()).toEqual([`setSelection(${JSON.stringify([A, B])})`]);
  });

  it("a keyboard set to another script has the same keys: by their place, and only where it types no Latin letter", () => {
    const type = (key: string, code: string, o: Partial<Chord> = {}) => { for (const a of Object.values(acts)) a.mockClear(); press({ key, code, ...o }); return did(); };
    // Russian, Greek, Hebrew, Arabic, Hindi.
    for (const key of ["я", "ζ", "ז", "ئ", "ॆ"]) expect(type(key, "KeyZ", { mod: true }), key).toEqual(['travel("undo")']);
    expect(type("Я", "KeyZ", { mod: true, shift: true })).toEqual(['travel("redo")']);
    expect(type("к", "KeyR")).toEqual(['setTool("rect")']);
    expect(type("ф", "KeyA", { mod: true })).toEqual([`setSelection(${JSON.stringify([A, B])})`]);
    // AZERTY has its Z where others have W, and Dvorak its R on the O key.
    expect(type("w", "KeyZ", { mod: true })).toEqual([]);
    expect(type("z", "KeyW", { mod: true })).toEqual(['travel("undo")']);
    expect(type("r", "KeyO")).toEqual(['setTool("rect")']);
    // Option types signs on a Mac, some of them Greek letters.
    expect(type("Ω", "KeyZ", { mod: true, alt: true })).toEqual([]);
  });

  it("' opens Cursor chat on the board when it is on, and is left alone otherwise", () => {
    expect(press({ key: "'" })).toBe(false);
    expect(did()).toEqual(["sayKey()"]);
    acts.sayKey.mockReturnValue(true);
    expect(press({ key: "'" })).toBe(true);
    expect(press({ key: "'", mod: true })).toBe(false);
    expect(did()).toEqual(["sayKey()", "sayKey()"]);
  });
  it("E opens Quick reactions on the board when it is on, and is left alone otherwise", () => {
    expect(press({ key: "e" })).toBe(false);
    expect(did()).toEqual(["cheerKey()"]);
    acts.cheerKey.mockReturnValue(true);
    expect(press({ key: "e" })).toBe(true);
    expect(press({ key: "e", mod: true })).toBe(false);
    expect(did()).toEqual(["cheerKey()", "cheerKey()"]);
  });
  it("Z held opens Board peek on the board when it is on, and is left alone otherwise", () => {
    expect(press({ key: "z", code: "KeyZ" })).toBe(false);
    expect(did()).toEqual(["peekKey()"]);
    acts.peekKey.mockReturnValue(true);
    expect(press({ key: "z", code: "KeyZ" })).toBe(true);
    press({ key: "z", code: "KeyZ", mod: true });
    expect(acts.peekKey).toHaveBeenCalledTimes(2);
    expect(acts.travel).toHaveBeenCalledWith("undo");
  });
  it("K turns the Laser on and off when it is on, and Escape puts it down before it clears the selection", () => {
    expect(press({ key: "k" })).toBe(false);
    expect(did()).toEqual(["laserKey()"]);
    acts.laserKey.mockReturnValue(true);
    expect(press({ key: "K", shift: true })).toBe(true);
    expect(press({ key: "k", mod: true })).toBe(false);
    host.selRef.current = [A];
    expect(press({ key: "Escape" })).toBe(false);
    expect(acts.laserKey.mock.calls.map((c) => c[0])).toEqual([undefined, undefined, "off"]);
    expect(acts.setSelection).not.toHaveBeenCalled();
    acts.laserKey.mockReturnValue(false);
    press({ key: "Escape" });
    expect(acts.laserKey.mock.calls).toHaveLength(4);
    expect(acts.setSelection.mock.calls).toEqual([[[]]]);
  });
  it("Mod+Alt+C and Mod+Alt+V copy and paste a look by the key's place, and only stop the key when Borrow a look takes it", () => {
    // Option on a Mac types another letter: the key's place is what counts.
    expect(press({ key: "ç", code: "KeyC", mod: true, alt: true })).toBe(false);
    expect(did()).toEqual(['borrowKey("copy")']);
    acts.borrowKey.mockReturnValue(true);
    expect(press({ key: "√", code: "KeyV", mod: true, alt: true })).toBe(true);
    expect(did()).toEqual(['borrowKey("copy")', 'borrowKey("paste")']);
    // Without Alt, or without Mod, these are other keys.
    press({ key: "c", code: "KeyC", alt: true });
    press({ key: "v", code: "KeyV", mod: true });
    expect(did().filter((c) => c.startsWith("borrowKey("))).toHaveLength(2);
  });
  it("> and < make the words of the selection larger and smaller, before a mind map node types them", () => {
    const { textStep } = acts;
    textStep.mockReturnValue(true);
    press({ key: ">", code: "Period", shift: true });
    expect(textStep).not.toHaveBeenCalled();
    host.selRef.current = [A];
    expect(press({ key: ">", code: "Period", shift: true })).toBe(true);
    expect(press({ key: "<", code: "IntlBackslash" })).toBe(true);
    expect(textStep.mock.calls).toEqual([[1], [-1]]);
    expect(called().filter((c) => c.startsWith("mindKey("))).toHaveLength(1);
    // Nothing with words: the key goes on.
    textStep.mockReturnValue(false);
    expect(press({ key: ">", shift: true })).toBe(false);
    room.readOnly = true;
    press({ key: ">", shift: true });
    expect(textStep).toHaveBeenCalledTimes(3);
  });
  it("Mod+d duplicates the selection, when there is one and the board can be written", () => {
    expect(press({ key: "d", mod: true })).toBe(true);
    expect(did()).toEqual([]);
    host.selRef.current = [A];
    press({ key: "d", mod: true });
    expect(did()).toEqual(["duplicateSelection()"]);
    room.readOnly = true;
    expect(press({ key: "d", mod: true })).toBe(true);
    expect(did()).toEqual(["duplicateSelection()"]);
  });

  it("Mod+Shift+d is not the board's: it duplicates nothing, picks no tool, and is left for the shell", () => {
    host.selRef.current = [A];
    expect(press({ key: "D", code: "KeyD", mod: true, shift: true })).toBe(false);
    expect(did()).toEqual([]);
  });

  it.each(Object.entries(QUICK_DIR))("Alt+%s adds a connected shape to the %s of the one selected", (key, dir) => {
    host.selRef.current = [A];
    expect(press({ key, alt: true })).toBe(true);
    expect(did()).toEqual([`quickAdd("${dir}")`]);
  });

  it("Enter types into the one selected shape or line, not into several, and not into a locked one", () => {
    const S = "a:3" as ShapeId, T = "a:4" as ShapeId, L = "a:5" as ShapeId, K = "a:6" as ShapeId, U = "a:7" as ShapeId;
    host.store.current.update(new Map<ShapeId, Shape>([[A, rect()], [B, rect({ x: 300 })], [S, rect({ kind: "sticky" })], [T, rect({ kind: "text", fill: "none", stroke: "none" })], [L, connector()], [K, { ...rect(), locked: true } as Shape], [U, { ...rect(), kind: "sparkle" } as unknown as Shape]]) as Doc);
    host.selRef.current = [U];
    expect(press({ key: "Enter" })).toBe(false);
    host.selRef.current = [S, T];
    expect(press({ key: "Enter" })).toBe(false);
    expect(did()).toEqual([]);
    host.selRef.current = [S];
    expect(press({ key: "Enter" })).toBe(true);
    host.selRef.current = [T];
    press({ key: "Enter" });
    for (const id of [A, L]) { host.selRef.current = [id]; press({ key: "Enter" }); }
    expect(did()).toEqual([S, T, A, L].map((id) => `dispatch(${JSON.stringify({ type: "edit", id })})`));
    host.selRef.current = [K];
    expect(press({ key: "Enter" })).toBe(true);
    expect(did().slice(4)).toEqual(["stays()"]);
    // Not from the layer list, where Enter presses the row; not on a read-only board.
    press({ key: "Enter" }, layers);
    room.readOnly = true;
    press({ key: "Enter" });
    expect(did()).toHaveLength(5);
  });

  it("Mod+G puts a frame round the selection, on a board that can be changed", () => {
    expect(press({ key: "g", mod: true })).toBe(true);
    expect(did()).toEqual([]);
    host.selRef.current = [A, B];
    press({ key: "g", mod: true });
    expect(did()).toEqual(["frame()"]);
    // With Shift it is Mini's own.
    expect(press({ key: "G", mod: true, shift: true })).toBe(false);
    room.readOnly = true;
    press({ key: "g", mod: true });
    expect(did()).toEqual(["frame()"]);
  });

  it("Enter on the one selected frame types its name", () => {
    const F = "a:3" as ShapeId;
    host.store.current.update(new Map<ShapeId, Shape>([[F, rect({ kind: "frame" })]]) as Doc);
    host.selRef.current = [F];
    expect(press({ key: "Enter" })).toBe(true);
    expect(did()).toEqual([`dispatch(${JSON.stringify({ type: "edit", id: F })})`]);
    room.readOnly = true;
    expect(press({ key: "Enter" })).toBe(false);
  });

  it("Alt+arrow adds nothing with two selected, or on a read-only board", () => {
    host.selRef.current = [A, B];
    press({ key: "ArrowRight", alt: true });
    host.selRef.current = [A];
    room.readOnly = true;
    expect(press({ key: "ArrowRight", alt: true })).toBe(true);
    expect(did()).toEqual([]);
  });

  it.each<[string, Chord, string]>([
    ["ArrowLeft", { key: "ArrowLeft" }, "nudge(-1,0)"],
    ["ArrowRight", { key: "ArrowRight" }, "nudge(1,0)"],
    ["ArrowUp", { key: "ArrowUp" }, "nudge(0,-1)"],
    ["ArrowDown", { key: "ArrowDown" }, "nudge(0,1)"],
    ["Shift+ArrowUp", { key: "ArrowUp", shift: true }, "nudge(0,-10)"],
    ["Shift+ArrowRight", { key: "ArrowRight", shift: true }, "nudge(10,0)"],
    ["Delete", { key: "Delete" }, "removeSelection()"],
    ["Backspace", { key: "Backspace" }, "removeSelection()"],
  ])("%s acts on the selection, and not on it without one", (_name, chord, expected) => {
    // The arrows move the view then (keyboardBoard.ui.test.tsx); the other keys do nothing.
    const arrow = chord.key.startsWith("Arrow");
    expect(press(chord)).toBe(arrow);
    expect(did()).toEqual(arrow ? [`pan("${QUICK_DIR[chord.key]}",${!!chord.shift})`] : []);
    acts.pan.mockClear();
    host.selRef.current = [A];
    expect(press(chord)).toBe(true);
    expect(did()).toEqual([expected]);
  });

  it("] and [ bring the selection to the front and send it to the back", () => {
    press({ key: "]" });
    press({ key: "[" });
    expect(did()).toEqual(['reorderSelection("front")', 'reorderSelection("back")']);
  });

  it("Shift with ] and [ is one step, whichever letter the layout types for it", () => {
    for (const k of ["}", "]", "{", "["]) press({ key: k, shift: true });
    expect(did()).toEqual(['reorderSelection("forward")', 'reorderSelection("forward")', 'reorderSelection("backward")', 'reorderSelection("backward")']);
  });

  it("C opens a comment for the Agent on the one selected shape, and does nothing otherwise", () => {
    host.selRef.current = [A];
    press({ key: "c" });
    expect(did()).toEqual([]);
    host.annotating.current = { allowed: true, picking: false };
    host.selRef.current = [A, B];
    press({ key: "c" });
    expect(did()).toEqual([]);
    host.selRef.current = [A];
    expect(press({ key: "c" })).toBe(true);
    expect(did()).toEqual([`setComposeFor("${A}")`]);
  });

  it.each(TOOL_ENTRIES.map((t) => [t.key, t.value] as const))("%s picks the %s tool", (key, value) => {
    press({ key });
    expect(did()).toEqual([`setTool("${value}")`]);
  });

  it("the tool keys are the ones the toolbar shows, and C is not one of them", () => {
    expect(TOOL_ENTRIES.map((t) => t.key).join(" ")).toBe("v r o t f d p h y s g l b m x");
  });

  it("a tool key picks nothing on a read-only board, or with Mod or Alt held", () => {
    press({ key: "r", mod: true });
    press({ key: "r", alt: true });
    room.readOnly = true;
    press({ key: "r" });
    expect(did()).toEqual([]);
  });

  it("the layer list has the canvas's keys", () => {
    const row = document.createElement("li");
    layers.append(row);
    host.selRef.current = [A];
    press({ key: "Delete" }, row);
    expect(did()).toEqual(["removeSelection()"]);
  });

  it("keys typed into a field, or pressed on another control, are left alone", () => {
    host.selRef.current = [A];
    const field = document.createElement("input"), area = document.createElement("textarea"), button = document.createElement("button");
    document.body.append(field, area, button);
    for (const target of [field, area]) {
      for (const chord of [{ key: " " }, { key: "Escape" }, { key: "z", mod: true }, { key: "Delete" }, { key: "r" }, { key: "a", mod: true }]) {
        expect(press(chord, target)).toBe(false);
      }
    }
    for (const chord of [{ key: " " }, { key: "Delete" }, { key: "ArrowLeft" }, { key: "r" }, { key: "a", mod: true }]) expect(press(chord, button)).toBe(false);
    expect(called()).toEqual([]);
    expect(host.spaceDown.current).toBe(false);
    field.remove(); area.remove(); button.remove();
  });

  it("mind-map keys win when a mind node is selected", () => {
    acts.mindKey.mockReturnValue(true);
    host.selRef.current = [A];
    for (const chord of [{ key: "a", mod: true }, { key: "d", mod: true }, { key: "ArrowLeft" }, { key: "Delete" }, { key: "]" }, { key: "c" }, { key: "r" }]) press(chord);
    expect(did()).toEqual([]);
    expect(acts.mindKey).toHaveBeenCalledTimes(7);
  });

  it("undo and Escape are not the mind map's to take", () => {
    acts.mindKey.mockReturnValue(true);
    press({ key: "z", mod: true });
    press({ key: "Escape" });
    expect(called()).toEqual(['travel("undo")', "setSelection([])"]);
  });
});

describe("the tidy keys", () => {
  it("Alt with a letter aligns, by physical key, when the press is the canvas's", () => {
    expect(press({ key: "å", code: "KeyA", alt: true })).toBe(true);
    expect(tidied).toEqual([{ align: "left" }]);
  });

  it("the same press on another control tidies nothing", () => {
    const button = document.createElement("button");
    document.body.append(button);
    expect(press({ key: "å", code: "KeyA", alt: true }, button)).toBe(false);
    expect(tidied).toEqual([]);
    button.remove();
  });

  it("a tidy chord picks no tool", () => {
    press({ key: "d", code: "KeyD", alt: true });
    expect(tidied).toEqual([{ align: "right" }]);
    expect(did()).toEqual([]);
  });
});

describe("the snap keys", () => {
  it("backtick turns snapping off while held", () => {
    press({ key: "`" });
    expect(snap.current.off).toBe(true);
    press({ key: "`" }, canvas, "keyup");
    expect(snap.current.off).toBe(false);
  });

  it("Mod is read from each key press, and a window blur lets everything go", () => {
    press({ key: "Meta", mod: true });
    expect(snap.current.mod).toBe(true);
    press({ key: "`", mod: true });
    window.dispatchEvent(new Event("blur"));
    expect(snap.current).toEqual({ mod: false, off: false });
  });
});

describe("zoom keys", () => {
  it("reads each zoom chord, and nothing else", async () => {
    const { zoomKeyFor } = await import("../src/keymap");
    const k = (key: string, code: string, m: { mod?: boolean; shift?: boolean; alt?: boolean } = {}) =>
      zoomKeyFor({ key, code, metaKey: !!m.mod, ctrlKey: false, shiftKey: !!m.shift, altKey: !!m.alt });
    expect(k("=", "Equal", { mod: true })).toBe("in");
    expect(k("+", "Equal", { mod: true, shift: true })).toBe("in");
    expect(k("-", "Minus", { mod: true })).toBe("out");
    expect(k("0", "Digit0", { mod: true })).toBe("actual");
    expect(k("!", "Digit1", { shift: true })).toBe("fit");
    expect(k(")", "Digit0", { shift: true })).toBe("actual");
    expect(k("@", "Digit2", { shift: true })).toBe("selection");
    expect(k("1", "Digit1")).toBeNull();
    expect(k("=", "Equal")).toBeNull();
    expect(k("=", "Equal", { mod: true, alt: true })).toBeNull();
  });
});

describe("find a layer", () => {
  // The first import of the board takes its time on a busy machine.
  it("keeps the layers whose name has every word typed", async () => {
    const { filterLayers } = await import("../src/BoardView");
    const shapes = new Map<ShapeId, { kind: string; text?: string }>([[A, { kind: "sticky", text: "Launch plan" }], [B, { kind: "sticky", text: "Budget" }]]);
    const get = (id: ShapeId) => shapes.get(id);
    expect(filterLayers([A, B], "", get)).toEqual([A, B]);
    expect(filterLayers([A, B], "PLAN launch", get)).toEqual([A]);
    expect(filterLayers([A, B], "nothing", get)).toEqual([]);
  }, 20_000);
});

describe("Frame hop (Labs) keys", () => {
  it("lets the hop take Enter and Escape while its offer is up, and stops the page's own handling of Enter", () => {
    acts.hopKey.mockImplementation((e: KeyboardEvent) => e.key === "Enter" || e.key === "Escape");
    expect(press({ key: "Enter" })).toBe(true);
    press({ key: "Escape" });
    expect(did()).toEqual([]);
    expect(acts.hopKey.mock.calls.map((c) => (c[0] as KeyboardEvent).key)).toEqual(["Enter", "Escape"]);
    acts.hopKey.mockReturnValue(false);
  });
  it("never sees a key with Mod or Alt", () => {
    press({ key: "Enter", mod: true });
    press({ key: "ArrowUp", alt: true });
    expect(acts.hopKey).not.toHaveBeenCalled();
  });
});

describe("Focus a frame (Labs) keys", () => {
  it("Shift+F on the board asks Focus to toggle, and stops there when it takes the key", () => {
    acts.focusKey.mockImplementation((what: string) => what === "toggle");
    expect(press({ key: "F", shift: true })).toBe(true);
    expect(acts.focusKey.mock.calls).toEqual([["toggle"]]);
    expect(did()).toEqual([]);
  });
  it("leaves plain F to the Frame tool, and Shift+F falls through when Focus is off", () => {
    press({ key: "f" });
    expect(acts.focusKey).not.toHaveBeenCalled();
    expect(did()).toContain('setTool("frame")');
  });
  it("Escape with nothing selected steps out of focus before anything else, and not while a gesture is in flight", () => {
    acts.focusKey.mockImplementation((what: string) => what === "escape");
    press({ key: "Escape" });
    expect(acts.focusKey.mock.calls).toEqual([["escape"]]);
    expect(did()).toEqual([]);
    host.mode.current = DRAGGING;
    press({ key: "Escape" });
    expect(acts.focusKey.mock.calls).toHaveLength(1);
    expect(did()).toEqual(['dispatch({"type":"cancel"})']);
  });
});
