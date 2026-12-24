// @vitest-environment happy-dom
// The Browser's own menus keep the page live (CONTRACT § 5, "Pop-ups over native pages"): where the shell can lift, the
// Browser reports the open menu's boxes and asks for `occlude` without touching its page; where it cannot (or a pop-up
// that needs pictures is open) it is the Pictures path, as it always was.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const log: string[] = [];
const ui = vi.hoisted(() => {
  const o = { occlude: (on: boolean) => window.parent.postMessage({ mini: 1, type: "occlude", on }, "*"), live: true, watcher: null as ((on: boolean) => void) | null, overlayRects: vi.fn(), liveOverlays: vi.fn(), onLiveOverlays: vi.fn() };
  o.onLiveOverlays.mockImplementation((cb: (on: boolean) => void) => { o.watcher = cb; return () => { o.watcher = null; }; });
  return o;
});
vi.mock("./mini", () => ({ standalone: false, mini: { cap: vi.fn(async () => ({})), ui } }));
const sh = await import("./shell");

type Msg = { type: string; on?: boolean; [k: string]: unknown };
const posted: Msg[] = [];
const realParent = Object.getOwnPropertyDescriptor(window, "parent");
const local = vi.fn(async (_on: boolean) => {});
const wait = (ms = 40) => new Promise<void>((r) => setTimeout(r, ms));
const rectsCalls = () => ui.overlayRects.mock.calls.map((c) => c[0] as { rects: { x: number }[]; modal?: boolean } | null);

type Box = { x: number; y: number; w: number; h: number };
const sized = (el: Element, b: Box) => {
  (el as HTMLElement).getBoundingClientRect = () => ({ left: b.x, top: b.y, width: b.w, height: b.h, right: b.x + b.w, bottom: b.y + b.h, x: b.x, y: b.y, toJSON: () => ({}) }) as DOMRect;
};
/** What the kit draws for a menu: a backdrop over the frame and the menu itself. */
function drawMenu(box: Box, { backdrop = true } = {}) {
  const root = document.getElementById("mini-overlay-root") ?? document.body.appendChild(Object.assign(document.createElement("div"), { id: "mini-overlay-root" }));
  const menu = Object.assign(document.createElement("div"), { className: "mini-menu" });
  sized(menu, box);
  root.append(menu);
  if (backdrop) {
    const back = Object.assign(document.createElement("div"), { className: "mini-menu-backdrop" });
    sized(back, { x: 0, y: 0, w: 800, h: 600 });
    root.prepend(back);
  }
  return menu;
}

beforeEach(() => {
  posted.length = 0; log.length = 0;
  Object.defineProperty(window, "parent", { configurable: true, value: { postMessage: (m: Msg) => { posted.push(m); log.push(`${m.type}:${m.on}`); } } });
  ui.live = true;
  ui.liveOverlays.mockImplementation(() => ui.live);
  ui.overlayRects.mockReset().mockImplementation((r) => log.push(r ? "rects" : "rects:clear"));
  local.mockClear();
  sh.setLocalOcclusion(local);
});
afterEach(() => {
  window.dispatchEvent(new Event("pagehide"));
  sh.setLocalOcclusion(null);
  document.getElementById("mini-overlay-root")?.remove();
  vi.useRealTimers();
  if (realParent) Object.defineProperty(window, "parent", realParent);
});

describe("a Browser menu over a live page", () => {
  it("reports the menu's box first, then asks for occlude, and never touches its own page", async () => {
    drawMenu({ x: 10.123, y: 20, w: 200, h: 120 });
    const release = sh.occlude("menu-backdrop");
    await wait();
    expect(log).toEqual(["rects", "occlude:true"]);
    expect(rectsCalls()[0]).toEqual({ rects: [{ x: 10.12, y: 20, w: 200, h: 120, r: 0 }], modal: true });
    expect(local).not.toHaveBeenCalled();
    release();
    expect(local).not.toHaveBeenCalled();
    expect(log).toEqual(["rects", "occlude:true", "occlude:false", "rects:clear"]);
  });

  it("waits for the menu to be drawn: nothing is sent before it has a box", async () => {
    const release = sh.occlude("menu-backdrop");
    await wait();
    expect(log).toEqual([]);
    drawMenu({ x: 5, y: 5, w: 90, h: 60 });
    await wait();
    expect(log).toEqual(["rects", "occlude:true"]);
    release();
  });

  it("holds readiness until the decision, then lets the menu show", async () => {
    const release = sh.occlude("menu-backdrop");
    let shown = false;
    void sh.occlusionReady()?.then(() => { shown = true; });
    await wait();
    expect(shown).toBe(false);
    drawMenu({ x: 5, y: 5, w: 90, h: 60 });
    await wait(200);
    expect(shown).toBe(true);
    release();
  });

  it("follows the menu while it is open: it grows, scrolls, and the pane resizes", async () => {
    const menu = drawMenu({ x: 10, y: 20, w: 200, h: 120 });
    const release = sh.occlude("menu-backdrop");
    await wait();
    sized(menu, { x: 10, y: 20, w: 200, h: 300 });
    menu.setAttribute("data-grown", "1");
    await wait();
    sized(menu, { x: 10, y: -40, w: 200, h: 300 });
    window.dispatchEvent(new Event("scroll"));
    await wait();
    sized(menu, { x: 50, y: -40, w: 180, h: 300 });
    window.dispatchEvent(new Event("resize"));
    await wait();
    expect(rectsCalls().map((c) => c?.rects[0])).toEqual([
      { x: 10, y: 20, w: 200, h: 120, r: 0 }, { x: 10, y: 20, w: 200, h: 300, r: 0 }, { x: 10, y: -40, w: 200, h: 300, r: 0 }, { x: 50, y: -40, w: 180, h: 300, r: 0 },
    ]);
    expect(posted.filter((m) => m.type === "occlude")).toHaveLength(1);
    release();
  });

  it("does not repeat a report that has not changed", async () => {
    drawMenu({ x: 10, y: 20, w: 200, h: 120 });
    const release = sh.occlude("menu-backdrop");
    await wait();
    window.dispatchEvent(new Event("resize"));
    await wait();
    expect(ui.overlayRects).toHaveBeenCalledTimes(1);
    release();
  });

  it("keeps its box when the overlay root empties while the hold stays (a menu swapping for another)", async () => {
    const menu = drawMenu({ x: 10, y: 20, w: 200, h: 120 });
    const release = sh.occlude("menu-backdrop");
    await wait();
    menu.remove();
    document.querySelector(".mini-menu-backdrop")?.remove();
    await wait();
    expect(ui.overlayRects).toHaveBeenCalledTimes(1);
    expect(posted.at(-1)).toEqual({ mini: 1, type: "occlude", on: true });
    release();
  });

  it("two menus open: the hold ends with the last one, and it is one occlude on and one off", async () => {
    drawMenu({ x: 10, y: 20, w: 200, h: 120 });
    const a = sh.occlude("menu-backdrop");
    await wait();
    const b = sh.occlude("dialog-backdrop");
    a(); a();
    expect(posted.filter((m) => m.type === "occlude")).toEqual([{ mini: 1, type: "occlude", on: true }]);
    b();
    expect(posted.filter((m) => m.type === "occlude")).toEqual([{ mini: 1, type: "occlude", on: true }, { mini: 1, type: "occlude", on: false }]);
    expect(log.at(-1)).toBe("rects:clear");
  });

  it("is released when the view goes away mid-menu", async () => {
    drawMenu({ x: 10, y: 20, w: 200, h: 120 });
    sh.occlude("menu-backdrop");
    await wait();
    window.dispatchEvent(new Event("pagehide"));
    expect(log).toEqual(["rects", "occlude:true", "occlude:false", "rects:clear"]);
    expect(sh.occlusionHolders()).toEqual([]);
    expect(sh.occlusionReady()).toBeNull();
  });

  it("is released before it was ever sent, with nothing told to the shell", async () => {
    const release = sh.occlude("menu-backdrop");
    const ready = sh.occlusionReady();
    release();
    await ready; // does not hang
    expect(log).toEqual([]);
    expect(local).not.toHaveBeenCalled();
    drawMenu({ x: 10, y: 20, w: 200, h: 120 });
    await wait();
    expect(log).toEqual([]);
  });

  it("a Popup's own hold, named after the menu, is live too", async () => {
    drawMenu({ x: 10, y: 20, w: 200, h: 120 });
    const kit = sh.occlude("menu-backdrop");
    const own = sh.occlude("Page actions", { live: true });
    await wait();
    expect(local).not.toHaveBeenCalled();
    expect(log).toEqual(["rects", "occlude:true"]);
    kit(); own();
  });
});

describe("the shell takes live overlays back while a menu is open", () => {
  /** What the SDK does when the shell says `overlay.live`: the answer changes, then the watcher is called. */
  const flip = (on: boolean) => { ui.live = on; ui.watcher?.(on); };

  it("a menu that is already live is shown again the Pictures way: page away, occlude, boxes taken back", async () => {
    drawMenu({ x: 10, y: 20, w: 200, h: 120 });
    const release = sh.occlude("menu-backdrop");
    await wait();
    expect(log).toEqual(["rects", "occlude:true"]);
    flip(false);
    await wait();
    expect(local).toHaveBeenCalledWith(true);
    expect(log).toEqual(["rects", "occlude:true", "occlude:true", "rects:clear"]);
    release();
    expect(local).toHaveBeenLastCalledWith(false);
    expect(log.at(-1)).toBe("occlude:false");
    expect(sh.occlusionHolders()).toEqual([]);
  });

  it("a menu still waiting for its first box goes the Pictures way at once", async () => {
    const release = sh.occlude("menu-backdrop");
    await wait();
    flip(false);
    await wait();
    expect(local).toHaveBeenCalledWith(true);
    expect(log).toEqual(["occlude:true"]);
    expect(ui.overlayRects).not.toHaveBeenCalled();
    release();
  });

  it("nothing happens with no menu open, or when it already is the Pictures way; the next menu is Pictures", async () => {
    flip(false);
    await wait();
    expect(log).toEqual([]);
    expect(local).not.toHaveBeenCalled();
    const release = sh.occlude("menu-backdrop");
    await wait();
    expect(local).toHaveBeenCalledTimes(1);
    expect(log).toEqual(["occlude:true"]);
    flip(false);
    await wait();
    expect(local).toHaveBeenCalledTimes(1);
    expect(log).toEqual(["occlude:true"]);
    release();
  });
});

describe("what stays Pictures", () => {
  it("an app on a shell that cannot lift behaves exactly as before: its own page is put away, then occlude, no boxes", async () => {
    ui.live = false;
    drawMenu({ x: 10, y: 20, w: 200, h: 120 });
    const release = sh.occlude("menu-backdrop");
    await wait();
    expect(local).toHaveBeenCalledWith(true);
    expect(log).toEqual(["occlude:true"]);
    expect(ui.overlayRects).not.toHaveBeenCalled();
    release();
    expect(local).toHaveBeenLastCalledWith(false);
    expect(log).toEqual(["occlude:true", "occlude:false"]);
  });

  it("an app whose SDK has no overlay support (or that throws) is the same", async () => {
    ui.liveOverlays.mockImplementation(() => { throw new Error("not ready"); });
    const release = sh.occlude("menu-backdrop");
    await wait();
    expect(log).toEqual(["occlude:true"]);
    release();
  });

  it("a page that is slow to go away: the pop-up may show, but the shell is told only once the page is gone", async () => {
    vi.useFakeTimers();
    ui.live = false;
    let gone!: () => void;
    local.mockImplementationOnce(() => new Promise<void>((r) => { gone = r; }));
    const release = sh.occlude("dialog-backdrop");
    let shown = false;
    void sh.occlusionReady()?.then(() => { shown = true; });
    await vi.advanceTimersByTimeAsync(sh.OCCLUDE_READY_MS + 10);
    expect(shown).toBe(true);
    expect(log).toEqual([]); // a picture taken now would be of the Browser's own page, painted above its pop-up
    gone();
    await vi.advanceTimersByTimeAsync(0);
    expect(log).toEqual(["occlude:true"]);
    release();
    await vi.advanceTimersByTimeAsync(sh.OCCLUDE_TELL_MS);
    expect(log).toEqual(["occlude:true", "occlude:false"]);
  });

  it("a page that never goes away: the shell is told after the longer limit, and not at all once the pop-up closed", async () => {
    vi.useFakeTimers();
    ui.live = false;
    local.mockImplementation((on) => (on ? new Promise<void>(() => {}) : Promise.resolve()));
    try {
      const release = sh.occlude("dialog-backdrop");
      await vi.advanceTimersByTimeAsync(sh.OCCLUDE_TELL_MS - 10);
      expect(log).toEqual([]);
      await vi.advanceTimersByTimeAsync(20);
      expect(log).toEqual(["occlude:true"]);
      release();
      log.length = 0;
      sh.occlude("dialog-backdrop")();
      await vi.advanceTimersByTimeAsync(sh.OCCLUDE_TELL_MS + 10);
      expect(log.filter((l) => l === "occlude:true")).toEqual([]);
    } finally { local.mockImplementation(async () => {}); }
  });

  it("a pop-up without a backdrop (a suggestion list) is Pictures", async () => {
    const release = sh.occlude("menu");
    await wait();
    expect(local).toHaveBeenCalledWith(true);
    expect(log).toEqual(["occlude:true"]);
    release();
  });

  it("a menu whose box never shows up (or that has no backdrop) falls back after the time allowed, once", async () => {
    vi.useFakeTimers();
    drawMenu({ x: 10, y: 20, w: 200, h: 120 }, { backdrop: false });
    const release = sh.occlude("menu-backdrop");
    const ready = sh.occlusionReady();
    await vi.advanceTimersByTimeAsync(sh.OCCLUDE_READY_MS - 10);
    expect(log).toEqual([]);
    await vi.advanceTimersByTimeAsync(20);
    expect(local).toHaveBeenCalledWith(true);
    await vi.advanceTimersByTimeAsync(300); // the menu waits for the decision, whichever way it went
    await ready;
    expect(local).toHaveBeenCalledWith(true);
    expect(log).toEqual(["occlude:true"]);
    expect(ui.overlayRects).not.toHaveBeenCalled();
    release();
    expect(local).toHaveBeenLastCalledWith(false);
    expect(log).toEqual(["occlude:true", "occlude:false"]);
  });

  it("a whole-pane pop-up joining a live menu turns it to Pictures: the page is put away, then the boxes are taken back", async () => {
    drawMenu({ x: 10, y: 20, w: 200, h: 120 });
    const menu = sh.occlude("menu-backdrop");
    await wait();
    expect(log).toEqual(["rects", "occlude:true"]);
    const wholePane = sh.occlude("bookmark-import");
    await wait();
    expect(local).toHaveBeenCalledWith(true);
    expect(log).toEqual(["rects", "occlude:true", "occlude:true", "rects:clear"]);
    menu();
    expect(log).toHaveLength(4); // the whole-pane pop-up still holds
    wholePane();
    expect(log.slice(4)).toEqual(["occlude:false"]);
    expect(local).toHaveBeenLastCalledWith(false);
  });

  it("a live menu opening after a whole-pane pop-up stays Pictures until all are closed", async () => {
    drawMenu({ x: 10, y: 20, w: 200, h: 120 });
    const wholePane = sh.occlude("bookmark-import");
    const menu = sh.occlude("menu-backdrop");
    await wait();
    expect(log).toEqual(["occlude:true"]);
    expect(ui.overlayRects).not.toHaveBeenCalled();
    wholePane(); menu();
    await wait();
    expect(log).toEqual(["occlude:true", "occlude:false"]);
  });
});

describe("the boxes are the Browser's own and bounded", () => {
  it("reports at most sixteen, from the overlay root only", async () => {
    const root = document.body.appendChild(Object.assign(document.createElement("div"), { id: "mini-overlay-root" }));
    for (let i = 0; i < 30; i++) { const m = Object.assign(document.createElement("div"), { className: "mini-menu" }); sized(m, { x: i, y: 0, w: 10, h: 10 }); root.append(m); }
    const back = Object.assign(document.createElement("div"), { className: "mini-menu-backdrop" }); sized(back, { x: 0, y: 0, w: 800, h: 600 }); root.append(back);
    const outside = Object.assign(document.createElement("div"), { className: "mini-menu" }); sized(outside, { x: 999, y: 0, w: 10, h: 10 }); document.body.append(outside);
    const release = sh.occlude("menu-backdrop");
    await wait();
    const sent = rectsCalls()[0];
    expect(sent?.rects).toHaveLength(16);
    expect(sent?.rects.some((r) => r.x === 999)).toBe(false);
    release();
    outside.remove();
  });
});
