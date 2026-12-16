// @vitest-environment happy-dom
// The overview (Overview.tsx): its maths, when it shows, the choice kept on this device, its commands, and that it is
// painted again only when what it shows changed.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { boardCommands, registerAll, type BoardActions } from "../src/boardCommands";
import { createRegistry, type CommandContext } from "../src/commands";
import { type BoxShape, type Doc, type Shape, type ShapeId } from "../src/model";
import {
  BoardOverview, centredOn, contentBeyond, overviewInks, overviewMap, OVERVIEW_H, OVERVIEW_KEY, OVERVIEW_NARROW, OVERVIEW_NARROW_QUERY, OVERVIEW_W, readOverviewOn, toMini, toWorld, useOverview,
  viewRect, type OverviewApi, type OverviewHost,
} from "../src/Overview";
import type { Palette } from "../src/render";
import { Layout } from "../src/spatial";
import type { Viewport } from "../src/tools";

const shape = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });
const docOf = (entries: [string, Shape][]): Doc => new Map(entries as [ShapeId, Shape][]);
const palette = { ground: "g", ink: "i", muted: "m", accent: "a", sel: "s", font: "f", fills: {}, peers: [] } as unknown as Palette;

describe("overview maths", () => {
  it("shows only when some of the board is out of view", () => {
    const view = viewRect({ x: 0, y: 0, zoom: 1 }, 800, 600);
    expect(contentBeyond(null, view, 1)).toBe(false);
    expect(contentBeyond({ x: 10, y: 10, w: 100, h: 100 }, view, 1)).toBe(false);
    expect(contentBeyond({ x: 10, y: 10, w: 1000, h: 100 }, view, 1)).toBe(true);
    expect(contentBeyond({ x: -50, y: 10, w: 10, h: 10 }, view, 1)).toBe(true);
  });

  it("fits the board and the view into the overview, and maps both ways", () => {
    const m = overviewMap({ x: 0, y: 0, w: 2000, h: 500 }, { x: 0, y: 0, w: 800, h: 600 });
    const a = toMini(m, { x: 0, y: 0 }), b = toMini(m, { x: 2000, y: 600 });
    expect(a.x).toBeGreaterThanOrEqual(0); expect(a.y).toBeGreaterThanOrEqual(0);
    expect(b.x).toBeLessThanOrEqual(OVERVIEW_W); expect(b.y).toBeLessThanOrEqual(OVERVIEW_H);
    const back = toWorld(m, toMini(m, { x: 1234, y: 321 }));
    expect(back.x).toBeCloseTo(1234); expect(back.y).toBeCloseTo(321);
  });

  it("centres the view on a point and keeps the zoom", () => {
    expect(centredOn({ x: 500, y: 400 }, { x: 0, y: 0, zoom: 2 }, 800, 600)).toEqual({ zoom: 2, x: 300, y: 250 });
  });
});

describe("overview colours", () => {
  it("paints with the theme, or with system colours when the system forces its own", () => {
    expect(overviewInks({ muted: "m", accent: "a" }, false)).toEqual({ shape: "m", view: "a" });
    expect(overviewInks({ muted: "m", accent: "a" }, true)).toEqual({ shape: "CanvasText", view: "Highlight" });
  });
});

describe("overview choice and commands", () => {
  beforeEach(() => localStorage.removeItem(OVERVIEW_KEY));

  it("is on unless turned off on this device", () => {
    expect(readOverviewOn()).toBe(true);
    localStorage.setItem(OVERVIEW_KEY, "off");
    expect(readOverviewOn()).toBe(false);
  });

  it("offers Show overview when hidden and Hide overview when shown, never while presenting", () => {
    const set = vi.fn();
    const ids = (on: boolean | null, presenting = false) => {
      const reg = createRegistry<CommandContext>();
      const a = { tools: [], panels: [], ...(on === null ? {} : { overview: { on, set } }) } as unknown as BoardActions;
      registerAll(reg, boardCommands(() => a));
      return reg.available({ selection: [], readOnly: false, doc: new Map(), presenting }).filter((c) => c.id.startsWith("view.overview"));
    };
    expect(ids(true).map((c) => c.label)).toEqual(["Hide overview"]);
    expect(ids(false).map((c) => c.label)).toEqual(["Show overview"]);
    expect(ids(true, true)).toEqual([]);
    expect(ids(null)).toEqual([]);
    ids(false)[0]?.run({ selection: [], readOnly: false, doc: new Map(), presenting: false });
    expect(set).toHaveBeenCalledWith(true);
  });
});

describe("overview painting", () => {
  let root: HTMLDivElement, stage: HTMLDivElement;
  const fills: number[] = [];
  const inks: string[] = [];
  beforeEach(() => {
    localStorage.removeItem(OVERVIEW_KEY);
    fills.length = 0;
    inks.length = 0;
    root = document.createElement("div");
    stage = document.createElement("div");
    Object.defineProperty(stage, "clientWidth", { value: 800 });
    Object.defineProperty(stage, "clientHeight", { value: 600 });
    document.body.append(root, stage);
    const ctx = { setTransform() {}, clearRect() {}, strokeRect() { inks.push(this.strokeStyle); }, fillRect() { fills.push(1); inks.push(this.fillStyle); }, globalAlpha: 1, lineWidth: 1, strokeStyle: "", fillStyle: "" };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => ctx as unknown as CanvasRenderingContext2D);
  });
  afterEach(() => { render(null, root); root.remove(); stage.remove(); vi.restoreAllMocks(); });

  const mount = (layout: Layout, view: { current: Viewport }, extra: Partial<OverviewHost> = {}) => {
    let api: OverviewApi | null = null;
    const host: OverviewHost = {
      layout: () => layout, shown: () => view.current, viewport: () => view.current, stage: () => stage, palette: () => palette,
      setViewport: vi.fn(), easeTo: vi.fn(), ...extra,
    };
    function Probe() { const ov = useOverview(host); api = ov; return ov.on && ov.needed ? h(BoardOverview, { ov }) : null; }
    act(() => { render(h(Probe, null), root); });
    const now = (): OverviewApi => { if (!api) throw new Error("not mounted"); return api; };
    act(() => now().paint());
    return { api: now, host, box: () => root.querySelector<HTMLDivElement>(".canvas-overview") };
  };

  it("stays out of sight on a board that fits, and shows once some of it is out of view", () => {
    const layout = new Layout(docOf([["a1:1", shape()]]));
    const view = { current: { x: 0, y: 0, zoom: 1 } };
    const { api, box } = mount(layout, view);
    expect(box()).toBeNull();
    view.current = { x: 2000, y: 0, zoom: 1 };
    act(() => api().paint());
    expect(box()?.hasAttribute("data-shown")).toBe(true);
    view.current = { x: 0, y: 0, zoom: 1 };
    act(() => api().paint());
    expect(box()?.hasAttribute("data-shown")).toBe(false);
  });

  it("paints again only when the view or the board changed", () => {
    const layout = new Layout(docOf([["a1:1", shape()], ["a1:2", shape({ x: 3000 })]]));
    const view = { current: { x: 0, y: 0, zoom: 1 } };
    const { api } = mount(layout, view);
    const after = fills.length;
    expect(after).toBeGreaterThan(0);
    api().paint(); api().paint();
    expect(fills.length).toBe(after);
    view.current = { x: 10, y: 0, zoom: 1 };
    api().paint();
    expect(fills.length).toBeGreaterThan(after);
  });

  it("is skipped by screen readers and takes no focus: the command menu and Zoom to fit are the keyboard way", () => {
    const layout = new Layout(docOf([["a1:1", shape()], ["a1:2", shape({ x: 3000 })]]));
    const { box } = mount(layout, { current: { x: 0, y: 0, zoom: 1 } });
    expect(box()?.getAttribute("aria-hidden")).toBe("true");
    expect(box()?.querySelector("canvas")?.getAttribute("aria-hidden")).toBe("true");
    expect(box()?.querySelectorAll("[tabindex], button, a, input")).toHaveLength(0);
    expect(box()?.getAttribute("title")).toBe("Overview: click or drag to move around the board");
  });

  it("paints with system colours under forced colours, and again when that turns on", () => {
    let forced = false;
    vi.spyOn(window, "matchMedia").mockImplementation((q: string) => ({ matches: q.includes("forced-colors") && forced, media: q } as MediaQueryList));
    const layout = new Layout(docOf([["a1:1", shape()], ["a1:2", shape({ x: 3000 })]]));
    const { api } = mount(layout, { current: { x: 0, y: 0, zoom: 1 } });
    expect(new Set(inks)).toEqual(new Set(["m", "a"]));
    inks.length = 0;
    forced = true;
    act(() => api().paint());
    expect(new Set(inks)).toEqual(new Set(["CanvasText", "Highlight"]));
  });

  it("is smaller on a narrow screen, follows the screen across the breakpoint, and stays big enough for a finger", () => {
    let narrow = true;
    const listeners = new Set<() => void>();
    vi.spyOn(window, "matchMedia").mockImplementation((q: string) => ({
      get matches() { return q === OVERVIEW_NARROW_QUERY && narrow; }, media: q,
      addEventListener: (_: string, f: () => void) => listeners.add(f), removeEventListener: (_: string, f: () => void) => listeners.delete(f),
    } as unknown as MediaQueryList));
    const layout = new Layout(docOf([["a1:1", shape()], ["a1:2", shape({ x: 3000 })]]));
    const { api, box } = mount(layout, { current: { x: 0, y: 0, zoom: 1 } });
    const canvas = () => box()?.querySelector("canvas") as HTMLCanvasElement;
    expect(api().size).toEqual(OVERVIEW_NARROW);
    expect([canvas().style.width, canvas().style.height]).toEqual([`${OVERVIEW_NARROW.w}px`, `${OVERVIEW_NARROW.h}px`]);
    expect(canvas().width).toBe(Math.round(OVERVIEW_NARROW.w * (window.devicePixelRatio || 1)));
    // Touch targets are at least 44 px each way (WCAG 2.5.5), so the small overview needs no extra hit area.
    expect(Math.min(OVERVIEW_NARROW.w, OVERVIEW_NARROW.h)).toBeGreaterThanOrEqual(44);
    expect(OVERVIEW_NARROW.w * OVERVIEW_NARROW.h).toBeLessThan(OVERVIEW_W * OVERVIEW_H / 2);
    narrow = false;
    act(() => { for (const f of listeners) f(); });
    act(() => api().paint());
    expect(api().size).toEqual({ w: OVERVIEW_W, h: OVERVIEW_H });
    expect(canvas().style.width).toBe(`${OVERVIEW_W}px`);
    expect(canvas().width).toBe(Math.round(OVERVIEW_W * (window.devicePixelRatio || 1)));
  });

  it("turned off, it is gone and the choice is kept on this device", () => {
    const layout = new Layout(docOf([["a1:1", shape()], ["a1:2", shape({ x: 3000 })]]));
    const { api, box } = mount(layout, { current: { x: 0, y: 0, zoom: 1 } });
    expect(box()).not.toBeNull();
    act(() => api().set(false));
    expect(box()).toBeNull();
    expect(localStorage.getItem(OVERVIEW_KEY)).toBe("off");
  });
});
