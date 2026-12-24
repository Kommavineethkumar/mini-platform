// @vitest-environment happy-dom
// Presenting feels calm: the view glides from slide to slide (and jumps with reduced motion), a key pressed on the way
// sets off from where the picture is, and a quiet "Slide 2 of 3" in the corner shows on a mouse move or a key press
// and fades after a rest, while the status line says each slide once.
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type BoxShape, type Doc, type Shape, type ShapeId } from "../src/model";
import { easeInOutCubic, easeOutCubic, SLIDE_EASE_MS } from "../src/motion";
import { useNavigation, type NavigationHost } from "../src/navigation";
import { COUNTER_IDLE_MS, PresentMode } from "../src/PresentMode";
import { Layout } from "../src/spatial";
import type { Viewport } from "../src/tools";
import { useViewport, type EaseHow, type ViewportApi } from "../src/useViewport";
import { loadEvery } from "../src/late";

// What is fetched when it is first used is here already; its coming has a test of its own (late.ui.test.tsx).
beforeAll(loadEvery, 60_000);

const F1 = "p1:1" as ShapeId, F2 = "p1:2" as ShapeId, F3 = "p1:3" as ShapeId;
const frame = (pos: string, x: number): BoxShape => ({ kind: "frame", parent: { id: "root", pos }, x, y: 0, w: 400, h: 300, rot: 0, fill: "accent", stroke: "accent" } as BoxShape);
/** The stage starts 40 px down, under the toolbar, and at the top while a presentation hides it. */
const stage = { clientWidth: 800, clientHeight: 600, closest: () => null, getBoundingClientRect: () => ({ top: document.querySelector(".canvas-present") ? 0 : 40 }) } as unknown as HTMLDivElement;

let el: HTMLElement;
let frames: Map<number, () => void>;
let clock = 0;
/** Run the animation frames asked for so far, `ms` later. */
const step = (ms = 16) => { clock += ms; const due = [...frames.values()]; frames.clear(); act(() => { for (const cb of due) cb(); }); };
const key = (k: string) => act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });

beforeEach(() => {
  let n = 0;
  frames = new Map();
  clock = 0;
  vi.stubGlobal("requestAnimationFrame", (cb: () => void) => { frames.set(++n, cb); return n; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => { frames.delete(id); });
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  el = document.createElement("div");
  document.body.append(el);
});
afterEach(() => {
  act(() => render(null, el));
  el.remove();
  document.documentElement.removeAttribute("data-motion");
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the slide glide", () => {
  it("eases in and out, gently at both ends", () => {
    expect([easeInOutCubic(0), easeInOutCubic(0.5), easeInOutCubic(1)]).toEqual([0, 0.5, 1]);
    expect(easeInOutCubic(0.1)).toBeLessThan(easeOutCubic(0.1));
    expect(easeInOutCubic(0.9)).toBeGreaterThan(0.9);
    expect(SLIDE_EASE_MS).toBe(320);
  });

  /** A board of three frames side by side, the viewport over it, and the presentation driving both. */
  function Board({ doc, onApi }: { doc: Doc; onApi: (api: ViewportApi, eased: EaseHow[]) => void }) {
    const [layout] = useState(() => new Layout(doc));
    const [eased] = useState<EaseHow[]>(() => []);
    const api = useViewport({ stageRef: { current: stage }, layout: () => layout, invalidate: () => {}, local: () => ({ x: 0, y: 0 }) });
    const noop = () => {};
    const host: NavigationHost = {
      ready: true, readOnly: true, selection: [], layout: () => layout,
      stage: () => stage, viewport: () => api.vpRef.current, setViewport: api.setViewport,
      easeTo: (v: Viewport, how?: EaseHow) => { eased.push(how ?? {}); api.easeTo(v, how); },
      setSelection: noop, commit: () => false, zoom: { min: 0.1, max: 8 },
      commitConfirmed: async () => "not-started", skipStillPending: () => false,
      board: null, place: () => null, linkCopyTarget: () => null, boardOnDevice: async () => false, openBoard: noop, settle: noop, frameName: (id) => id,
      toast: noop, say: noop, done: noop, tools: [], setTool: noop, travel: noop, canUndo: false, canRedo: false,
      removeSelection: noop, duplicateSelection: noop, reorderSelection: noop, zoomBy: noop, fit: noop, panels: [],
    };
    const nav = useNavigation(host);
    onApi(api, eased);
    return <><button type="button" onClick={nav.startPresent}>Present</button>{nav.overlay}</>;
  }

  const mountBoard = () => {
    const doc: Doc = new Map<ShapeId, Shape>([[F1, frame("a", 0)], [F2, frame("b", 1000)], [F3, frame("c", 2000)]]);
    let api!: ViewportApi, eased!: EaseHow[];
    act(() => render(<Board doc={doc} onApi={(a, e) => { api = a; eased = e; }} />, el));
    act(() => api.setViewport({ x: 0, y: 0, zoom: 1 }, true));
    act(() => el.querySelector("button")!.click());
    // Into the show: the first slide glides in too. Let it land.
    step(SLIDE_EASE_MS);
    step(SLIDE_EASE_MS);
    return { api: () => api, eased: () => eased };
  };
  const centre = (v: Viewport) => v.x + 400 / v.zoom;

  it("glides to the next slide over about 320 ms instead of jumping, and lands there", () => {
    const { api } = mountBoard();
    const start = api().shownRef.current;
    expect(centre(start)).toBeCloseTo(200, 0);
    key("ArrowRight");
    // Where the board is going is known at once; what is painted is still where it was.
    expect(centre(api().vpRef.current)).toBeCloseTo(1200, 0);
    expect(api().shownRef.current).toEqual(start);
    step(SLIDE_EASE_MS / 4);
    const early = centre(api().shownRef.current);
    // Gentle at first: less of the way than a quarter of the time.
    expect(early).toBeGreaterThan(200);
    expect(early).toBeLessThan(200 + 1000 / 4);
    step(SLIDE_EASE_MS / 4);
    expect(centre(api().shownRef.current)).toBeCloseTo(700, 0);
    step(SLIDE_EASE_MS);
    expect(api().shownRef.current).toBe(api().vpRef.current);
    expect(frames.size).toBe(0);
  });

  it("sets off in the same task as the key, not a frame or two later", async () => {
    const { api, eased } = mountBoard();
    const before = eased().length;
    // Outside act, which would run every effect at once: only what the key's own task does (with its microtasks) counts.
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(eased().length).toBe(before + 1);
    expect(centre(api().vpRef.current)).toBeCloseTo(1200, 0);
    // The picture sets off from where it was on the very next frame.
    expect(centre(api().shownRef.current)).toBeCloseTo(200, 0);
    step(SLIDE_EASE_MS / 4);
    expect(centre(api().shownRef.current)).toBeGreaterThan(200);
  });

  it("glides back too, from Page Up, and a click on the stage does not cut a glide short", () => {
    const { api, eased } = mountBoard();
    key("PageDown");
    step(SLIDE_EASE_MS * 2);
    act(() => { window.dispatchEvent(new Event("pointerdown")); });
    key("PageUp");
    expect(eased().at(-1)).toMatchObject({ ms: SLIDE_EASE_MS, keepOnPress: true });
    step(SLIDE_EASE_MS / 2);
    act(() => { window.dispatchEvent(new Event("pointerdown")); });
    const mid = centre(api().shownRef.current);
    expect(mid).toBeGreaterThan(200);
    expect(mid).toBeLessThan(1200);
    expect(frames.size).toBe(1);
  });

  it("a key pressed on the way sets off from where the picture is and keeps moving", () => {
    const { api } = mountBoard();
    key(" ");
    step(SLIDE_EASE_MS / 2);
    const mid = centre(api().shownRef.current);
    key(" ");
    expect(centre(api().vpRef.current)).toBeCloseTo(2200, 0);
    // No jump to the slide it was heading for: it starts from the picture as it is.
    expect(centre(api().shownRef.current)).toBeCloseTo(mid, 6);
    step(16);
    // And it does not stall: the first frame already covers ground.
    expect(centre(api().shownRef.current) - mid).toBeGreaterThan(50);
    step(SLIDE_EASE_MS);
    expect(api().shownRef.current).toBe(api().vpRef.current);
  });

  it("Escape glides back to where the board stood before the show", () => {
    const { api } = mountBoard();
    key("ArrowRight");
    step(SLIDE_EASE_MS * 2);
    const slide = api().shownRef.current;
    key("Escape");
    // The board is there at once for whatever reads it; the picture travels, from where it was seen: the toolbar is back
    // and has pushed the stage down by its height.
    expect(api().vpRef.current).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(api().shownRef.current).toEqual({ ...slide, y: slide.y + 40 / slide.zoom });
    step(SLIDE_EASE_MS / 2);
    expect(centre(api().shownRef.current)).toBeLessThan(centre(slide));
    step(SLIDE_EASE_MS);
    expect(api().shownRef.current).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(frames.size).toBe(0);
  });

  it("sets off for the first slide from where the board was seen, not from where the stage carries it", () => {
    const { eased } = mountBoard();
    expect(eased()[0]?.stageBy).toBe(-40);
    expect(eased().slice(1).every((how) => !how.stageBy)).toBe(true);
  });

  it("with reduced motion the slide changes at once, and Escape gives the view back", () => {
    const { api } = mountBoard();
    document.documentElement.setAttribute("data-motion", "reduced");
    key("ArrowRight");
    expect(api().shownRef.current).toBe(api().vpRef.current);
    expect(centre(api().shownRef.current)).toBeCloseTo(1200, 0);
    expect(frames.size).toBe(0);
    key("Escape");
    expect(el.querySelector(".canvas-present")).toBeNull();
    expect(api().vpRef.current).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(api().shownRef.current).toBe(api().vpRef.current);
  });
});

describe("the slide counter", () => {
  const counter = () => el.querySelector<HTMLElement>(".canvas-present-counter");
  const status = () => el.querySelector(".canvas-present [role='status']")!.textContent;

  it("says Slide 1 of 3 in the corner, shows on a key press or a mouse move, and fades after a rest", () => {
    vi.useFakeTimers();
    act(() => render(<PresentMode order={[F1, F2, F3]} skipped={new Set()} name={(id) => id} onSlide={() => {}} onExit={() => {}} />, el));
    const pill = counter()!;
    expect(pill.textContent).toBe("Slide 1 of 3");
    expect(pill.getAttribute("aria-hidden")).toBe("true");
    expect(pill.hasAttribute("data-awake")).toBe(true);
    act(() => { vi.advanceTimersByTime(COUNTER_IDLE_MS - 1); });
    expect(counter()!.hasAttribute("data-awake")).toBe(true);
    act(() => { vi.advanceTimersByTime(1); });
    expect(counter()!.hasAttribute("data-awake")).toBe(false);

    key("ArrowRight");
    expect(counter()!.textContent).toBe("Slide 2 of 3");
    expect(counter()!.hasAttribute("data-awake")).toBe(true);
    act(() => { vi.advanceTimersByTime(COUNTER_IDLE_MS); });
    expect(counter()!.hasAttribute("data-awake")).toBe(false);

    act(() => { el.querySelector(".canvas-present")!.dispatchEvent(new Event("pointermove", { bubbles: true })); });
    expect(counter()!.hasAttribute("data-awake")).toBe(true);
    // Moving on keeps it up: the rest starts again from the last move.
    act(() => { vi.advanceTimersByTime(COUNTER_IDLE_MS - 500); });
    act(() => { el.querySelector(".canvas-present")!.dispatchEvent(new Event("pointermove", { bubbles: true })); });
    act(() => { vi.advanceTimersByTime(COUNTER_IDLE_MS - 500); });
    expect(counter()!.hasAttribute("data-awake")).toBe(true);
    act(() => { vi.advanceTimersByTime(500); });
    expect(counter()!.hasAttribute("data-awake")).toBe(false);
  });

  it("the status line changes once per slide, not on every move", () => {
    vi.useFakeTimers();
    act(() => render(<PresentMode order={[F1, F2]} skipped={new Set()} name={(id) => (id === F1 ? "One" : "Two")} onSlide={() => {}} onExit={() => {}} />, el));
    // What the status line says after each thing the person does; a repeat is no new announcement.
    const said = [status()];
    const note = () => { if (status() !== said.at(-1)) said.push(status()); };
    act(() => { el.querySelector(".canvas-present")!.dispatchEvent(new Event("pointermove", { bubbles: true })); });
    note();
    act(() => { vi.advanceTimersByTime(COUNTER_IDLE_MS); });
    note();
    key("ArrowRight");
    note();
    // The last slide: Next goes nowhere, and nothing new is said.
    key("ArrowRight");
    note();
    act(() => { vi.advanceTimersByTime(COUNTER_IDLE_MS); });
    note();
    expect(said).toEqual(["Slide 1 of 2: One", "Slide 2 of 2: Two"]);
  });

  it("leaves no timer behind", () => {
    vi.useFakeTimers();
    act(() => render(<PresentMode order={[F1]} skipped={new Set()} name={(id) => id} onSlide={() => {}} onExit={() => {}} />, el));
    act(() => render(null, el));
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("presentation focus at the ends of the deck", () => {
  const find = <T extends HTMLElement>(selector: string) => {
    const control = el.querySelector<T>(selector);
    if (!control) throw new Error(`Missing ${selector}`);
    return control;
  };
  const previous = () => find<HTMLButtonElement>('button[aria-label="Previous slide"]');
  const next = () => find<HTMLButtonElement>('button[aria-label="Next slide"]');
  const region = () => find<HTMLElement>('[aria-label="Presentation"]');
  const showDeck = (order: readonly ShapeId[]) => act(() => render(<PresentMode order={order} skipped={new Set()} name={id => id} onSlide={() => {}} onExit={() => {}} />, el));

  it.each(["first", "last"] as const)("moves focus to the show when the focused button disables on the %s slide", (which) => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    showDeck([F1, F2, F3]);
    next().focus();
    act(() => next().click());
    expect(document.activeElement).toBe(next());
    const action = which === "first" ? previous() : next();
    action.focus();
    act(() => action.click());
    expect(action.disabled).toBe(true);
    expect(document.activeElement).toBe(region());
  });

  it.each(["other control", "parked document"] as const)("does not move focus on a deck change with focus on %s", (which) => {
    const focused = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    showDeck([F1, F2, F3]);
    act(() => next().click());
    const old = next();
    const outside = document.createElement("button");
    document.body.append(outside);
    try {
      if (which === "other control") outside.focus();
      else { old.focus(); focused.mockReturnValue(false); }
      const target = document.activeElement;
      showDeck([F1, F2]);
      expect(next().disabled).toBe(true);
      if (which === "other control") expect(document.activeElement).toBe(target);
      else expect(document.activeElement).not.toBe(region());
    } finally { outside.remove(); }
  });
});

describe("the Slides chooser", () => {
  it("distinguishes same-title frames by their board numbers without changing slide titles or the target", () => {
    const skip = vi.fn();
    const names = new Map([[F1, "Layout"], [F2, "Layout"], [F3, "Confirm"]]);
    const number = new Map([[F1, "Frame 1"], [F2, "Frame 4"], [F3, "Frame 7"]]);
    act(() => render(<PresentMode order={[F1, F2, F3]} skipped={new Set()} onSkip={skip}
      name={id => names.get(id) ?? ""} deckFrameName={id => number.get(id) ?? ""} onSlide={() => {}} onExit={() => {}} />, el));
    const toggle = el.querySelector<HTMLButtonElement>('button[aria-label="Slides"]');
    if (!toggle) throw new Error("Missing Slides chooser");
    act(() => toggle.click());
    const inputs = [...el.querySelectorAll<HTMLInputElement>("input[data-slide]")];
    expect(inputs.map(row => row.getAttribute("aria-label"))).toEqual(["Show Frame 1: Layout", "Show Frame 4: Layout", "Show Confirm"]);
    expect(inputs.map(row => row.closest("label")?.textContent?.trim())).toEqual(["Frame 1 · Layout", "Frame 4 · Layout", "Confirm"]);
    expect(el.querySelector(".canvas-present-bar .canvas-present-title")?.textContent).toBe("Layout");
    const target = inputs.find(row => row.dataset.slide === F2);
    if (!target) throw new Error("Missing exact second frame");
    act(() => target.click());
    expect(skip).toHaveBeenCalledExactlyOnceWith(F2, true);
  });
});
