// @vitest-environment happy-dom
// The glass bridge on a scroll: how much DOM reading one scroll frame costs, and that the geometry it posts is fresh.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { lookPref, setGlassSupported } from "./glass";
import { installGlassBridge, registerGlassFrame, SCROLL_SETTLE_MS } from "./glassBridge";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});

const frames: FrameRequestCallback[] = [];
const runFrames = () => { for (const cb of frames.splice(0)) cb(performance.now()); };
const posted: { panels: { id: string; y: number }[] }[] = [];
let scrollY = 0;
const rect = (left: number, top: number, w: number, h: number) => () => ({ left, top: top - scrollY, right: left + w, bottom: top - scrollY + h, x: left, y: top - scrollY, width: w, height: h }) as DOMRect;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
  const w = window as unknown as { __MINI__: { desktop: boolean }; ipc: { postMessage(s: string): void } };
  w.__MINI__ = { desktop: true };
  w.ipc = { postMessage: (s: string) => { const m = JSON.parse(s); if (m.op === "sync") posted.push(m); } };
  document.body.innerHTML = `<div class="shell"><aside data-glass data-glass-id="sidebar"></aside><main data-glass data-glass-id="stage"><div class="list"><div data-glass data-glass-id="c1"></div><div data-glass data-glass-id="c2"></div><div data-glass data-glass-id="c3"></div></div></main></div>`;
  const byId = (id: string) => document.querySelector<HTMLElement>(`[data-glass-id="${id}"]`) as HTMLElement;
  byId("sidebar").getBoundingClientRect = () => ({ left: 0, top: 0, right: 200, bottom: 600 }) as DOMRect;
  byId("stage").getBoundingClientRect = () => ({ left: 200, top: 0, right: 1000, bottom: 600 }) as DOMRect;
  for (const [i, id] of ["c1", "c2", "c3"].entries()) byId(id).getBoundingClientRect = rect(220, 40 + i * 100, 300, 80);
  for (const x of [520, 760]) {
    const host = document.createElement("div");
    const el = document.createElement("div");
    host.append(el);
    byId("stage").append(host);
    el.getBoundingClientRect = rect(x, 40, 200, 300);
    registerGlassFrame(el, () => true).report([{ id: "pill", x: 0, y: 0, w: 120, h: 30, radius: 15, depth: 1 }]);
  }
  setGlassSupported(true);
  lookPref.value = "liquid";
  installGlassBridge({ dark: () => false });
  await Promise.resolve(); // the mutation observer's first records
  runFrames();
});
afterAll(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const counted = () => {
  const qsa = vi.spyOn(document, "querySelectorAll");
  const gcs = vi.spyOn(globalThis, "getComputedStyle");
  // The bridge's own queries only: happy-dom's style engine runs its own `querySelectorAll("style,link…")` after a DOM change.
  const glassQueries = () => qsa.mock.calls.filter((c) => c[0] === "[data-glass]").length;
  return { get: () => ({ querySelectorAll: glassQueries(), getComputedStyle: gcs.mock.calls.length }), restore: () => { qsa.mockRestore(); gcs.mockRestore(); } };
};
const scroll = () => { scrollY += 3; document.dispatchEvent(new Event("scroll")); };
const lastPanels = () => posted[posted.length - 1].panels;
const settle = () => { vi.advanceTimersByTime(SCROLL_SETTLE_MS); runFrames(); };

describe("glass on a scroll", () => {
  it("reads only rects on each scroll frame, and every element and style again once the scroll settles", () => {
    const n = counted();
    const before = posted.length;
    for (let i = 0; i < 100; i++) { scroll(); runFrames(); }
    // Was 100 querySelectorAll and 2000 getComputedStyle (20 a frame: the zoom, 5 shell panels, 2 frames × 7 up their ancestors).
    expect(n.get()).toEqual({ querySelectorAll: 0, getComputedStyle: 0 });
    // Every frame still posts the moved panels, measured fresh.
    expect(posted.length - before).toBe(100);
    expect(lastPanels().find((p) => p.id === "s.c1")?.y).toBe(40 - scrollY);
    expect(lastPanels().filter((p) => p.id.endsWith(".pill")).map((p) => p.y)).toEqual([40 - scrollY, 40 - scrollY]);
    settle();
    expect(n.get()).toEqual({ querySelectorAll: 1, getComputedStyle: 20 });
    n.restore();
  });

  it("collects in full when something else asked for it in the same frame as a scroll, in either order", () => {
    const list = document.querySelector(".list") as HTMLElement;
    for (const [i, order] of ["scroll first", "change first"].entries()) {
      const el = document.createElement("div");
      el.dataset.glass = "";
      el.dataset.glassId = `late${i}`;
      el.getBoundingClientRect = rect(600, 500, 50, 50);
      list.append(el);
      // A resize asks for a full collection at once (the mutation observer reports the new element only later).
      if (order === "scroll first") scroll();
      window.dispatchEvent(new Event("resize"));
      if (order === "change first") scroll();
      runFrames();
      expect(lastPanels().some((p) => p.id === `s.late${i}`), order).toBe(true);
      settle();
    }
  });

  it("collects in full when a known element has left the document, and on a resize", () => {
    const n = counted();
    scroll();
    document.querySelector('[data-glass-id="c3"]')?.remove();
    runFrames(); // before the mutation observer has said anything
    expect(lastPanels().some((p) => p.id === "s.c3")).toBe(false);
    expect(n.get().querySelectorAll).toBe(1);
    settle();
    window.dispatchEvent(new Event("resize"));
    runFrames();
    expect(n.get().querySelectorAll).toBe(3);
    n.restore();
  });
});
