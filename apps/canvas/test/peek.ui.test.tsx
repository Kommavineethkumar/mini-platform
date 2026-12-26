// @vitest-environment happy-dom
// Peek (Labs, peek.ts and PeekLayer.tsx): the switch, when drawing back is worth it, where letting go lands, and the
// keys while the whole board is up.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fitViewport } from "../src/fit";
import { isPeekKey, isPeekRelease, landing, peekLab, peekView } from "../src/peek";
import { PeekLayer, type PeekHandle } from "../src/PeekLayer";

const BOARD = { x: 0, y: 0, w: 7040, h: 5040 }, FROM = { x: 0, y: 0, zoom: 1 };
// The whole board fits 800 by 600 with 48 to spare at exactly a tenth.
const PEEK = { x: -480, y: -480, zoom: 0.1 };

describe("Peek: rules", () => {
  it("is off unless the setting is exactly true", () => {
    expect(peekLab(undefined)).toBe(false);
    expect(peekLab({ labsPeek: "yes" })).toBe(false);
    expect(peekLab({ labsPeek: true })).toBe(true);
  });

  it("draws back only when the board is clearly bigger than the screen", () => {
    expect(peekView(BOARD, FROM, 800, 600, 0.02)).toEqual(PEEK);
    expect(peekView({ x: 0, y: 0, w: 300, h: 200 }, FROM, 800, 600, 0.02)).toBeNull();
    expect(peekView(null, FROM, 800, 600, 0.02)).toBeNull();
    expect(peekView(BOARD, FROM, 0, 600, 0.02)).toBeNull();
  });

  it("lands at the zoom you had, centred where you point, and shows a box your screen's size", () => {
    const l = landing(PEEK, FROM, { x: 480, y: 480 }, 800, 600, null, 0.02);
    expect(l.to).toEqual({ x: 3920, y: 4020, zoom: 1 });
    expect(l.box).toEqual({ x: 440, y: 450, w: 80, h: 60 });
    expect(l.frame).toBeUndefined();
  });

  it("over a frame, fits that frame and takes its outline and name", () => {
    const rect = { x: 4000, y: 4000, w: 1000, h: 800 };
    const l = landing(PEEK, FROM, { x: 480, y: 480 }, 800, 600, { rect, name: "Frame 2" }, 0.02);
    expect(l.to).toEqual(fitViewport(rect, { width: 800, height: 600, pad: 64, zoomMin: 0.02, zoomMax: 1 }));
    expect(l.box).toEqual({ x: 448, y: 448, w: 100, h: 80 });
    expect(l.frame).toBe("Frame 2");
  });

  it("takes Z on its own, by the key's place", () => {
    expect(isPeekKey({ key: "z", code: "KeyZ", metaKey: false, ctrlKey: false, altKey: false })).toBe(true);
    expect(isPeekKey({ key: "y", code: "KeyZ", metaKey: false, ctrlKey: false, altKey: false })).toBe(true);
    expect(isPeekKey({ key: "z", code: "KeyZ", metaKey: true, ctrlKey: false, altKey: false })).toBe(false);
    expect(isPeekKey({ key: "z", code: "", metaKey: false, ctrlKey: false, altKey: false })).toBe(true);
    expect(isPeekKey({ key: "z", code: "KeyZ", metaKey: false, ctrlKey: true, altKey: false })).toBe(false);
    expect(isPeekKey({ key: "Ω", code: "KeyZ", metaKey: false, ctrlKey: false, altKey: true })).toBe(false);
    expect(isPeekRelease({ key: "Z", code: "" })).toBe(true);
    expect(isPeekRelease({ key: "z", code: "KeyY" })).toBe(false);
    expect(isPeekKey({ key: "x", code: "KeyX", metaKey: false, ctrlKey: false, altKey: false })).toBe(false);
  });
});

describe("Peek: on screen", () => {
  let root: HTMLDivElement, canvas: HTMLCanvasElement, handle: { current: PeekHandle | null }, easeTo: ReturnType<typeof vi.fn>;
  const key = (type: "keydown" | "keyup", k: string, code = "", modifiers: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent(type, { key: k, code, bubbles: true, cancelable: true, ...modifiers });
    act(() => { canvas.dispatchEvent(e); });
    return e;
  };
  const mount = (frameUnder: () => { rect: { x: number; y: number; w: number; h: number }; name: string } | null = () => null, board = BOARD) => {
    act(() => {
      render(h(PeekLayer, { handle, canvasRef: { current: canvas }, vpRef: { current: FROM }, easeTo, board: () => board, frameUnder, zoomMin: 0.02 }), root);
    });
  };
  beforeEach(() => {
    root = document.createElement("div");
    canvas = document.createElement("canvas");
    canvas.tabIndex = 0;
    Object.defineProperty(canvas, "clientWidth", { value: 800 });
    Object.defineProperty(canvas, "clientHeight", { value: 600 });
    document.body.append(canvas, root);
    handle = { current: null };
    easeTo = vi.fn();
  });
  afterEach(() => { render(null, root); root.remove(); canvas.remove(); vi.restoreAllMocks(); });

  it("draws back round the place you were pointing, follows the pointer, and dives in when Z is let go", () => {
    mount();
    act(() => { canvas.dispatchEvent(new PointerEvent("pointermove", { clientX: 400, clientY: 300, bubbles: true })); });
    let started = false;
    act(() => { started = handle.current?.start() ?? false; });
    expect(started).toBe(true);
    expect(easeTo).toHaveBeenLastCalledWith(PEEK);
    const box = () => root.querySelector<HTMLElement>(".peek-box");
    expect([box()?.style.left, box()?.style.top, box()?.style.width, box()?.style.height]).toEqual(["48px", "48px", "80px", "60px"]);
    expect(root.querySelector('[role="status"]')?.textContent).toContain("let go of Z");
    act(() => { root.querySelector(".peek-layer")?.dispatchEvent(new PointerEvent("pointermove", { clientX: 480, clientY: 480, bubbles: true })); });
    expect(box()?.style.left).toBe("440px");
    key("keyup", "z", "KeyZ");
    expect(easeTo).toHaveBeenLastCalledWith({ x: 3920, y: 4020, zoom: 1 });
    expect(root.querySelector(".peek-layer")).toBeNull();
    expect(document.activeElement).toBe(canvas);
  });

  it.each(["ctrlKey", "altKey", "metaKey"] as const)("releases the owned Peek key after the held modifier changes: %s", modifier => {
    mount();
    canvas.focus();
    act(() => { handle.current?.start(); });
    expect(handle.current?.up).toBe(true);
    act(() => { root.querySelector(".peek-layer")?.dispatchEvent(new PointerEvent("pointermove", { clientX: 480, clientY: 480, bubbles: true })); });
    const mods = { [modifier]: true };
    expect(key("keyup", "a", "KeyA", mods).defaultPrevented).toBe(false);
    expect(handle.current?.up).toBe(true);
    const release = key("keyup", modifier === "altKey" ? "Ω" : "z", "KeyZ", mods);
    expect(root.querySelector(".peek-layer"), "the Z release must not leave the whole-board overlay stuck").toBeNull();
    expect(release.defaultPrevented).toBe(true);
    expect(easeTo).toHaveBeenCalledTimes(2);
    expect(easeTo).toHaveBeenLastCalledWith({ x: 3920, y: 4020, zoom: 1 });
    expect(key("keydown", "r", "KeyR").defaultPrevented).toBe(false);
  });

  it("puts you back on a quick tap, on Escape, or when the window loses focus", () => {
    mount();
    act(() => { handle.current?.start(); });
    key("keyup", "z", "KeyZ");
    expect(easeTo).toHaveBeenLastCalledWith(FROM);
    act(() => { handle.current?.start(); });
    const heard = vi.fn();
    window.addEventListener("keydown", heard);
    expect(key("keydown", "r", "KeyR").defaultPrevented).toBe(true);
    key("keydown", "Escape");
    window.removeEventListener("keydown", heard);
    expect(heard).not.toHaveBeenCalled();
    expect(easeTo).toHaveBeenLastCalledWith(FROM);
    expect(root.querySelector(".peek-layer")).toBeNull();
    act(() => { handle.current?.start(); });
    act(() => { window.dispatchEvent(new Event("blur")); });
    expect(root.querySelector(".peek-layer")).toBeNull();
    expect(easeTo).toHaveBeenCalledTimes(6);
  });

  it("doesn't consume releases when Peek is not active, before start or after a window blur", () => {
    mount();
    const ctrl = { ctrlKey: true };
    expect(key("keyup", "z", "KeyZ", ctrl).defaultPrevented).toBe(false);
    expect(easeTo).not.toHaveBeenCalled();
    act(() => { handle.current?.start(); });
    act(() => { window.dispatchEvent(new Event("blur")); });
    expect(easeTo).toHaveBeenLastCalledWith(FROM);
    expect(root.querySelector(".peek-layer")).toBeNull();
    expect(key("keyup", "z", "KeyZ", ctrl).defaultPrevented).toBe(false);
    expect(easeTo).toHaveBeenCalledTimes(2);
  });

  it("returns rather than diving on a quick unmoved Z release with a changed modifier", () => {
    mount();
    vi.spyOn(performance, "now").mockReturnValue(1_000);
    act(() => { handle.current?.start(); });
    expect(key("keyup", "z", "KeyZ", { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(easeTo).toHaveBeenLastCalledWith(FROM);
    expect(root.querySelector(".peek-layer")).toBeNull();
  });

  it("over a frame shows its name, and a click there fits the frame", () => {
    const rect = { x: 4000, y: 4000, w: 1000, h: 800 };
    mount(() => ({ rect, name: "Frame 2" }));
    act(() => { handle.current?.start(); });
    expect(root.querySelector(".peek-box")?.classList.contains("is-frame")).toBe(true);
    expect(root.querySelector(".peek-name")?.textContent).toBe("Frame 2");
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Whole board. Letting go of Z opens Frame 2.");
    act(() => { root.querySelector(".peek-layer")?.dispatchEvent(new PointerEvent("pointerdown", { clientX: 450, clientY: 450, bubbles: true, cancelable: true })); });
    expect(easeTo).toHaveBeenLastCalledWith(fitViewport(rect, { width: 800, height: 600, pad: 64, zoomMin: 0.02, zoomMax: 1 }));
    expect(root.querySelector(".peek-layer")).toBeNull();
  });

  it("does nothing when the whole board already fits", () => {
    mount(() => null, { x: 0, y: 0, w: 300, h: 200 });
    let started = true;
    act(() => { started = handle.current?.start() ?? true; });
    expect(started).toBe(false);
    expect(easeTo).not.toHaveBeenCalled();
    expect(root.querySelector(".peek-layer")).toBeNull();
  });
});
