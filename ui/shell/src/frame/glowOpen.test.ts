// @vitest-environment happy-dom
// The light a pane arrives with (glowOpen.ts): where it is at any moment, when it plays, and that nothing of it is left.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyMotion } from "@mini/kit";
import { GLOW_MS, GLOW_REACH, drawGlow, glowAt, glowPlace, playGlow, type GlowPlace } from "./glowOpen";
import { setPaneMotionTouched } from "./paneSettle";

const place = (p: Partial<GlowPlace> = {}): GlowPlace => ({ from: 1200, to: 400, top: 0, h: 800, room: GLOW_REACH, ...p });
const steps = Array.from({ length: 101 }, (_, i) => i / 100);

describe("glowAt: where the light is", () => {
  it("starts as nothing at the pane's outer edge and ends on the divider, gone", () => {
    const start = glowAt(0, place());
    expect(start.x).toBeCloseTo(1198, 0);
    expect(start.len).toBe(0);
    const end = glowAt(1, place());
    expect(end.x).toBe(400);
    expect(end.arc).toBeCloseTo(0, 6);
    expect(end.light).toBe(0);
    expect(end.len).toBe(800);
  });
  it("is a full line bent the way it travels in the middle", () => {
    const mid = glowAt(0.41, place());
    expect(mid.x).toBeLessThan(1000);
    expect(mid.x).toBeGreaterThan(600);
    expect(mid.arc).toBeLessThan(-100);
    expect(mid.light).toBe(1);
    expect(mid.len).toBe(800);
  });
  it("only ever moves toward the divider and never passes it", () => {
    let last = Number.POSITIVE_INFINITY;
    for (const t of steps) {
      const g = glowAt(t, place());
      expect(g.x).toBeLessThanOrEqual(last);
      expect(g.x).toBeGreaterThanOrEqual(400);
      expect(Math.abs(g.arc)).toBeLessThanOrEqual(GLOW_REACH);
      last = g.x;
    }
  });
  it("mirrors when the pane is on the left, or the window reads right to left", () => {
    for (const t of steps) {
      const a = glowAt(t, place()), b = glowAt(t, place({ from: 0, to: 800 }));
      expect(b.x).toBeCloseTo(1200 - a.x, 6);
      expect(b.arc).toBeCloseTo(-a.arc, 6);
      expect(b.len).toBe(a.len);
    }
  });
  it("never bends over a neighbour that has no room for it", () => {
    for (const t of steps) {
      const g = glowAt(t, place({ room: 0 }));
      expect(g.x + g.arc).toBeGreaterThanOrEqual(400 - 1e-6);
    }
  });
  it("gives plain numbers for tiny sizes and for moments outside the motion", () => {
    for (const p of [place({ from: 0, to: 0, h: 0 }), place({ from: 1, to: 0, h: 1 }), place({ from: 400, to: 400 })])
      for (const t of [-1, 0, 0.3, 0.7, 1, 2, Number.NaN]) for (const n of Object.values(glowAt(t, p))) expect(Number.isFinite(n)).toBe(true);
    expect(glowAt(-1, place())).toEqual(glowAt(0, place()));
    expect(glowAt(2, place())).toEqual(glowAt(1, place()));
  });
});

let stage: HTMLElement;
let frames: FrameRequestCallback[];
let drawn: number;
const box = (el: HTMLElement, x: number, w: number, y = 0, h = 800) => {
  for (const [k, value] of Object.entries({ offsetLeft: x, offsetWidth: w, offsetTop: y, offsetHeight: h })) Object.defineProperty(el, k, { value, configurable: true });
  return el;
};
const pane = (x: number, w: number, y = 0, h = 800) => {
  const el = document.createElement("section");
  el.className = "pane";
  el.dataset.pane = String(x);
  stage.appendChild(el);
  return box(el, x, w, y, h);
};
const native = (el: HTMLElement) => { const s = document.createElement("div"); s.className = "fl-slot"; s.dataset.nativePage = ""; el.appendChild(s); };
const lights = () => document.querySelectorAll("canvas.glow-open").length;
/** Run the queued frame at `now`. */
const frame = (now: number) => { const due = frames; frames = []; for (const f of due) f(now); };
const ctx = () => new Proxy({} as Record<string | symbol, unknown>, {
  get: (o, k) => (k in o ? o[k] : (k === "createLinearGradient" ? () => ({ addColorStop: () => {} }) : (...a: unknown[]) => { if (k === "stroke") drawn++; for (const n of a) if (typeof n === "number" && !Number.isFinite(n)) throw new Error(`${String(k)} got ${n}`); })),
  set: (o, k, v) => { o[k] = v; return true; },
}) as unknown as CanvasRenderingContext2D;
let visibility: DocumentVisibilityState;

beforeEach(() => {
  vi.useFakeTimers();
  frames = []; drawn = 0; visibility = "visible";
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => frames.push(f));
  vi.stubGlobal("cancelAnimationFrame", () => { frames = []; });
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => ctx()) as never);
  stage = document.createElement("div");
  stage.className = "panes";
  document.body.appendChild(stage);
  box(stage, 0, 1200);
  applyMotion("full");
  setPaneMotionTouched(false);
});
afterEach(() => { frame(1e9); vi.runAllTimers(); stage.remove(); applyMotion("system"); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe("glowPlace: from the outer edge to the divider", () => {
  it("a pane on the right comes from the right, one on the left from the left", () => {
    const left = pane(0, 400), right = pane(401, 799);
    expect(glowPlace(right)).toEqual({ from: 1200, to: 401, top: 0, h: 800, room: GLOW_REACH });
    expect(glowPlace(left)).toEqual({ from: 0, to: 400, top: 0, h: 800, room: GLOW_REACH });
  });
  it("one between two others comes from the end of the reading direction", () => {
    pane(0, 400); const mid = pane(401, 398); pane(800, 400);
    expect(glowPlace(mid)).toMatchObject({ from: 799, to: 401 });
    stage.style.direction = "rtl";
    expect(glowPlace(mid)).toMatchObject({ from: 401, to: 799 });
  });
  it("there is no place for it alone, one above the other, or beside only the dock or a slide-over", () => {
    const only = pane(0, 1200, 0, 400);
    expect(glowPlace(only)).toBeNull();
    const under = pane(0, 1200, 401, 399);
    expect(glowPlace(under)).toBeNull();
    under.remove();
    const beside = box(only, 401, 799);
    pane(0, 400).setAttribute("data-dock", "");
    expect(glowPlace(beside)).toBeNull();
    pane(0, 400).setAttribute("data-slide-over", "open");
    expect(glowPlace(beside)).toBeNull();
    const empty = document.createElement("div");
    empty.className = "slot-empty";
    stage.appendChild(box(empty, 0, 400));
    expect(glowPlace(beside)).toMatchObject({ from: 1200, to: 401 });
  });
  it("keeps off a neighbour whose native page would cut it", () => {
    native(pane(0, 400));
    expect(glowPlace(pane(401, 799))).toMatchObject({ room: 0 });
  });
});

describe("playGlow", () => {
  const beside = () => { pane(0, 400); return pane(401, 799); };

  it("draws one canvas over the stage that takes no pointer and is hidden from assistive technology, also before the person has touched the shell", () => {
    playGlow(beside());
    const c = document.querySelector<HTMLCanvasElement>("canvas.glow-open");
    expect(c?.parentElement).toBe(stage);
    expect(c?.getAttribute("aria-hidden")).toBe("true");
    frame(1000); frame(1040);
    expect(drawn).toBeGreaterThan(0);
  });
  it("takes everything away when it has played", () => {
    playGlow(beside());
    let now = 1000;
    for (let i = 0; i < 200 && lights(); i++) { frame(now); now += 16; }
    expect(lights()).toBe(0);
    expect(now - 1000).toBeGreaterThanOrEqual(GLOW_MS);
    expect(now - 1000).toBeLessThan(GLOW_MS + 100);
    expect(frames).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("does not jump over the way when the app that opens holds the window up", () => {
    playGlow(beside());
    frame(1000); frame(1000 + GLOW_MS);
    expect(lights()).toBe(1);
  });
  it("ends by a timer when no frame ever comes", () => {
    playGlow(beside());
    vi.advanceTimersByTime(GLOW_MS + 2000);
    expect(lights()).toBe(0);
    expect(frames).toHaveLength(0);
  });
  it("ends when the window is hidden, and does not start in a hidden one", () => {
    const el = beside();
    playGlow(el);
    visibility = "hidden";
    document.dispatchEvent(new Event("visibilitychange"));
    expect(lights()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    playGlow(el);
    expect(lights()).toBe(0);
  });
  it("ends when its pane closes, by the pane's own word or because it is gone, and when it is alone on the stage", () => {
    const end = playGlow(beside());
    end?.();
    expect(lights()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    stage.replaceChildren();
    const b = beside();
    playGlow(b); frame(1000); b.remove(); frame(1016);
    expect(lights()).toBe(0);
    stage.replaceChildren();
    const c = beside();
    playGlow(c); frame(1000); stage.firstElementChild?.remove(); frame(1016);
    expect(lights()).toBe(0);
  });
  it("a second one replaces the first, and the first one's end leaves it alone", () => {
    const a = beside();
    const endA = playGlow(a);
    const b = box(pane(401, 799), 401, 799);
    a.remove();
    playGlow(b);
    expect(lights()).toBe(1);
    endA?.();
    expect(lights()).toBe(1);
  });
  it("plays nothing under reduced motion or with motion off, and stops when motion is turned down", () => {
    const el = beside();
    applyMotion("reduced"); playGlow(el);
    applyMotion("off"); playGlow(el);
    expect(lights()).toBe(0);
    applyMotion("full"); playGlow(el); frame(1000);
    applyMotion("reduced");
    frame(1016);
    expect(lights()).toBe(0);
  });
  it("plays nothing over a native page, over the Agent side column, or where nothing can be drawn", () => {
    const el = beside();
    native(el);
    playGlow(el);
    expect(lights()).toBe(0);
    stage.replaceChildren();
    const side = beside();
    side.setAttribute("data-side-col", "");
    playGlow(side);
    expect(lights()).toBe(0);
    side.removeAttribute("data-side-col");
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation((() => null) as never);
    playGlow(side);
    expect(lights()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});

it("drawGlow hands the canvas only finite numbers, however small the pane", () => {
  for (const p of [place(), place({ from: 0, to: 800 }), place({ from: 1, to: 0, h: 1 }), place({ from: 0, to: 0, h: 0 })])
    for (const t of steps) for (const dark of [true, false]) expect(() => drawGlow(ctx(), t, p, dark, "#ff7a45")).not.toThrow(); // style-ok: any colour does
});
