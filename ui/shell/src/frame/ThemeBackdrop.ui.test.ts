// @vitest-environment happy-dom
// The theme backdrop's canvas (Labs, `labs.backdrop`): the pointer it parts round is forgotten when the pointer is gone,
// reduced motion draws one still frame and asks for no more, a hidden page stops the loop and a shown one starts it again,
// and unmounting cancels the frame and takes off every listener it put on.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const motion = vi.hoisted(() => ({ reduced: false }));
vi.mock("@mini/kit", async (orig) => ({
  ...(await orig<typeof import("@mini/kit")>()),
  reducedMotion: () => motion.reduced,
  frameHidden: () => false,
  onMotion: () => () => {},
  onFrameHidden: () => () => {},
}));
vi.mock("../state/backdropSim", async (orig) => {
  const real = await orig<typeof import("../state/backdropSim")>();
  return { ...real, stepField: vi.fn(real.stepField), drawFrame: vi.fn() };
});

import { resolveBackdrop } from "../state/backdrop";
import { drawFrame, stepField } from "../state/backdropSim";
import { ThemeBackdrop } from "./ThemeBackdrop";

const spec = resolveBackdrop(null, { ground: "#fafafb", ink: "#111216", accent: "#007aff" }, "light");
let root: HTMLDivElement;
let frames: Map<number, FrameRequestCallback>;
let nextId: number;
let visibility: DocumentVisibilityState;
let raf: ReturnType<typeof vi.fn>;
let caf: ReturnType<typeof vi.fn>;

/** A 2D context that accepts every call and draws nothing. */
const fakeContext = () => new Proxy<Record<string | symbol, unknown>>({}, { get: (t, k) => { if (!(k in t)) t[k] = vi.fn(); return t[k]; }, set: (t, k, v) => { t[k] = v; return true; } });

beforeEach(() => {
  motion.reduced = false;
  visibility = "visible";
  frames = new Map();
  nextId = 1;
  raf = vi.fn((cb: FrameRequestCallback) => { const id = nextId++; frames.set(id, cb); return id; });
  caf = vi.fn((id: number) => { frames.delete(id); });
  vi.stubGlobal("requestAnimationFrame", raf);
  vi.stubGlobal("cancelAnimationFrame", caf);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => fakeContext() as never);
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
  vi.mocked(stepField).mockClear();
  vi.mocked(drawFrame).mockClear();
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const mount = () => act(() => { render(h(ThemeBackdrop, { spec, label: "test" }), root); });
/** Run the frame the loop asked for, `t` ms on the clock. */
const tick = (t: number) => { const [id, cb] = [...frames][0] ?? []; if (id === undefined || !cb) throw new Error("no frame pending"); frames.delete(id); act(() => cb(t)); };
const lastPointer = () => (vi.mocked(stepField).mock.calls.at(-1)?.[1] as { pointer: { x: number; y: number } | null } | undefined)?.pointer;
const pointer = (type: string, extra: Record<string, unknown> = {}) => act(() => { window.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), extra)); });

describe("the pointer the particles part round", () => {
  it("is followed while it moves", () => {
    mount();
    pointer("pointermove", { clientX: 40, clientY: 50 });
    tick(16); tick(32);
    expect(lastPointer()).toEqual({ x: 40, y: 50 });
  });

  it("is forgotten when it leaves the window", () => {
    mount();
    pointer("pointermove", { clientX: 40, clientY: 50 });
    pointer("pointerout", { relatedTarget: null });
    tick(16); tick(32);
    expect(lastPointer()).toBeNull();
  });

  it("is kept when it only moves from one element to another", () => {
    mount();
    pointer("pointermove", { clientX: 40, clientY: 50 });
    pointer("pointerout", { relatedTarget: document.body });
    tick(16); tick(32);
    expect(lastPointer()).toEqual({ x: 40, y: 50 });
  });

  it("is forgotten when a touch lifts or is cancelled, but not when a mouse button does", () => {
    mount();
    pointer("pointermove", { clientX: 10, clientY: 20 });
    pointer("pointerup", { pointerType: "mouse" });
    tick(16); tick(32);
    expect(lastPointer()).toEqual({ x: 10, y: 20 });
    pointer("pointerup", { pointerType: "touch" });
    tick(48);
    expect(lastPointer()).toBeNull();
    pointer("pointermove", { clientX: 10, clientY: 20 });
    pointer("pointercancel");
    tick(64);
    expect(lastPointer()).toBeNull();
  });

  it("is forgotten when the window loses focus", () => {
    mount();
    pointer("pointermove", { clientX: 10, clientY: 20 });
    pointer("blur");
    tick(16); tick(32);
    expect(lastPointer()).toBeNull();
  });
});

describe("reduced motion", () => {
  it("draws one still frame and asks for no more", () => {
    motion.reduced = true;
    mount();
    expect(drawFrame).toHaveBeenCalledTimes(1);
    expect(raf).not.toHaveBeenCalled();
    expect(frames.size).toBe(0);
    pointer("pointermove", { clientX: 1, clientY: 2 });
    expect(raf).not.toHaveBeenCalled();
  });
});

describe("a hidden page", () => {
  it("draws nothing while hidden, and starts again when shown", () => {
    visibility = "hidden";
    mount();
    expect(raf).not.toHaveBeenCalled();
    visibility = "visible";
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(raf).toHaveBeenCalledTimes(1);
    expect(frames.size).toBe(1);
  });

  it("stops a running loop when the page is hidden", () => {
    mount();
    expect(frames.size).toBe(1);
    visibility = "hidden";
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(caf).toHaveBeenCalled();
    expect(frames.size).toBe(0);
  });
});

describe("unmounting", () => {
  it("cancels the frame and removes every listener it added", () => {
    const added: Array<[EventTarget, string, unknown]> = [];
    const removed: Array<[EventTarget, string, unknown]> = [];
    for (const target of [window, document]) {
      const add = target.addEventListener.bind(target);
      const remove = target.removeEventListener.bind(target);
      vi.spyOn(target, "addEventListener").mockImplementation(((type: string, fn: unknown, opts?: unknown) => { added.push([target, type, fn]); add(type, fn as EventListener, opts as AddEventListenerOptions); }) as never);
      vi.spyOn(target, "removeEventListener").mockImplementation(((type: string, fn: unknown, opts?: unknown) => { removed.push([target, type, fn]); remove(type, fn as EventListener, opts as EventListenerOptions); }) as never);
    }
    mount();
    const mine = added.filter(([, type]) => ["pointermove", "pointerdown", "pointerout", "pointerup", "pointercancel", "blur", "visibilitychange"].includes(type));
    expect(mine.map(([, type]) => type).sort()).toEqual(["blur", "pointercancel", "pointerdown", "pointermove", "pointerout", "pointerup", "visibilitychange"]);
    expect(frames.size).toBe(1);
    act(() => render(null, root));
    expect(frames.size).toBe(0);
    expect(caf).toHaveBeenCalled();
    for (const m of mine) expect(removed.some((r) => r[0] === m[0] && r[1] === m[1] && r[2] === m[2])).toBe(true);
  });
});
