// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { EDGE, SWIPE_DIRS, SWIPE_MIN, classifySwipe, isSwipeDir } from "@mini/types/swipes";
import { needsComputer, needsComputerProblem } from "@mini/types/needsComputer";
import { installSwipeWatch } from "../src/swipes";
import { checkManifest } from "../src/vite";
import { makeFetch, makeShell } from "./harness";
import { createMini } from "../src/mini";

type Handler = (e: unknown) => void;
interface Pt { id: number; x: number; y: number }

/** A stand-in window: its listeners are what counts; touches are plain objects with the fields the runtime reads. */
function setup(opts: { height?: number } = {}) {
  const posts: { type: string; payload: Record<string, unknown> }[] = [];
  const handlers = new Map<string, Set<Handler>>();
  const win = {
    innerHeight: opts.height ?? 800,
    scrollX: 0,
    getComputedStyle: (el: Element) => window.getComputedStyle(el),
    addEventListener: (t: string, f: Handler) => { const set = handlers.get(t) ?? new Set<Handler>(); set.add(f); handlers.set(t, set); },
    removeEventListener: (t: string, f: Handler) => { handlers.get(t)?.delete(f); },
  };
  const doc = { defaultView: win } as unknown as Document;
  const stop = installSwipeWatch({ post: (type, payload) => { posts.push({ type, payload }); } }, doc);
  const fire = (type: string, pts: Pt[], over: Record<string, unknown> = {}) => {
    const e = { type, isTrusted: true, defaultPrevented: false, target: document.body, changedTouches: pts.map((p) => ({ identifier: p.id, clientX: p.x, clientY: p.y })), ...over };
    for (const f of [...(handlers.get(type) ?? [])]) f(e);
  };
  /** Two fingers from (x, 300) and (x+40, 360) moving `dx` level. */
  const twoFingers = (x: number, dx: number, over: { start?: Record<string, unknown>; move?: Record<string, unknown>; end?: Record<string, unknown> } = {}) => {
    fire("touchstart", [{ id: 1, x, y: 300 }], over.start);
    fire("touchstart", [{ id: 2, x: x + 40, y: 360 }], over.start);
    fire("touchmove", [{ id: 1, x: x + dx / 2, y: 302 }, { id: 2, x: x + 40 + dx / 2, y: 361 }], over.move);
    fire("touchend", [{ id: 1, x: x + dx, y: 305 }], over.end);
    fire("touchend", [{ id: 2, x: x + 40 + dx, y: 364 }], over.end);
  };
  const dirs = () => posts.filter((p) => p.type === "shell.swipe").map((p) => p.payload.dir);
  return { posts, handlers, win, stop, fire, twoFingers, dirs };
}

afterEach(() => { document.body.innerHTML = ""; });

describe("classifySwipe (the one rule for the shell and the frame)", () => {
  it("two level fingers the same way, or one along the bottom edge; nothing else", () => {
    const t = (x0: number, y0: number, x1: number, y1: number) => ({ x0, y0, x1, y1 });
    expect(classifySwipe([t(500, 300, 360, 305), t(540, 360, 400, 365)], 800)).toBe("next");
    expect(classifySwipe([t(360, 300, 500, 305), t(400, 360, 540, 365)], 800)).toBe("prev");
    expect(classifySwipe([t(200, 800 - EDGE + 4, 200 + SWIPE_MIN, 790)], 800)).toBe("prev");
    expect(classifySwipe([t(400, 300, 200, 300)], 800)).toBeNull(); // one finger in the middle
    expect(classifySwipe([t(500, 300, 360, 305), t(400, 360, 540, 365)], 800)).toBeNull(); // a pinch
    expect(classifySwipe([t(500, 300, 440, 420), t(540, 360, 480, 480)], 800)).toBeNull(); // a diagonal
    expect(classifySwipe([t(500, 300, 360, 305), t(540, 360, 400, 365), t(600, 360, 460, 365)], 800)).toBeNull(); // three
  });
  it("names only the two directions", () => {
    expect(SWIPE_DIRS).toEqual(["next", "prev"]);
    expect(isSwipeDir("next")).toBe(true);
    expect(isSwipeDir("prev")).toBe(true);
    for (const v of ["up", "", null, 1, { dir: "next" }]) expect(isSwipeDir(v)).toBe(false);
  });
});

describe("installSwipeWatch", () => {
  it("says the direction of a two-finger swipe and of one along the bottom edge, and nothing else", () => {
    const s = setup();
    s.twoFingers(500, -140);
    s.twoFingers(300, 140);
    s.fire("touchstart", [{ id: 3, x: 200, y: 792 }]);
    s.fire("touchend", [{ id: 3, x: 400, y: 790 }]);
    // One finger in the middle of the page is the app's (a scroll, a drag): nothing.
    s.fire("touchstart", [{ id: 4, x: 600, y: 400 }]);
    s.fire("touchend", [{ id: 4, x: 300, y: 400 }]);
    expect(s.dirs()).toEqual(["next", "prev", "prev"]);
    // The direction only: never a position or anything on the page.
    for (const p of s.posts) expect(Object.keys(p.payload)).toEqual(["dir"]);
  });

  it("leaves alone a swipe the app took for itself", () => {
    const s = setup();
    s.twoFingers(500, -140, { move: { defaultPrevented: true } });
    s.twoFingers(500, -140, { start: { defaultPrevented: true } });
    s.twoFingers(500, -140, { end: { defaultPrevented: true } });
    expect(s.dirs()).toEqual([]);
  });

  it("leaves alone a swipe over a field, an editable area, a slider or a dialog", () => {
    const s = setup();
    document.body.innerHTML = `<input id="f"><div contenteditable="true"><span id="ed">x</span></div><div role="slider" id="sl"></div><div role="dialog"><button id="dl">b</button></div><div contenteditable="false"><span id="ro">y</span></div>`;
    for (const id of ["f", "ed", "sl", "dl"]) s.twoFingers(500, -140, { start: { target: document.getElementById(id) } });
    expect(s.dirs()).toEqual([]);
    // Text that is marked not editable is an ordinary part of the page.
    s.twoFingers(500, -140, { start: { target: document.getElementById("ro") } });
    expect(s.dirs()).toEqual(["next"]);
  });

  it("leaves alone a swipe that starts in an area that scrolls sideways, or that scrolled something sideways", () => {
    const s = setup();
    document.body.innerHTML = `<div id="strip" style="overflow-x: auto"><span id="in">cards</span></div><div id="clip" style="overflow-x: hidden"><span id="cin">x</span></div><div id="plain"><span id="pin">y</span></div>`;
    const wide = (id: string) => {
      const el = document.getElementById(id);
      if (!el) throw new Error(`no #${id}`);
      Object.defineProperty(el, "scrollWidth", { value: 900, configurable: true });
      Object.defineProperty(el, "clientWidth", { value: 300, configurable: true });
      return el;
    };
    wide("strip"); wide("clip");
    s.twoFingers(500, -140, { start: { target: document.getElementById("in") } });
    expect(s.dirs()).toEqual([]);
    // A clipped area does not scroll, so a swipe there is the shell's.
    s.twoFingers(500, -140, { start: { target: document.getElementById("cin") } });
    expect(s.dirs()).toEqual(["next"]);
    // Something wide scrolled while the fingers were down (a carousel the app moves itself): the app took it.
    s.fire("touchstart", [{ id: 1, x: 500, y: 300 }], { target: document.getElementById("pin") });
    s.fire("touchstart", [{ id: 2, x: 540, y: 360 }], { target: document.getElementById("pin") });
    for (const f of s.handlers.get("scroll") ?? []) f({ type: "scroll", target: document.getElementById("clip") });
    s.fire("touchend", [{ id: 1, x: 360, y: 305 }]);
    s.fire("touchend", [{ id: 2, x: 400, y: 364 }]);
    expect(s.dirs()).toEqual(["next"]);
    // The page itself scrolled sideways while the fingers were down.
    s.fire("touchstart", [{ id: 1, x: 500, y: 300 }]);
    s.fire("touchstart", [{ id: 2, x: 540, y: 360 }]);
    s.win.scrollX = 120;
    for (const f of s.handlers.get("scroll") ?? []) f({ type: "scroll", target: document });
    s.fire("touchend", [{ id: 1, x: 360, y: 305 }]);
    s.fire("touchend", [{ id: 2, x: 400, y: 364 }]);
    expect(s.dirs()).toEqual(["next"]);
  });

  it("drops a touch the browser cancelled and one that was not the person's", () => {
    const s = setup();
    s.fire("touchstart", [{ id: 1, x: 500, y: 300 }]);
    s.fire("touchstart", [{ id: 2, x: 540, y: 360 }]);
    s.fire("touchcancel", [{ id: 1, x: 360, y: 305 }]);
    s.fire("touchend", [{ id: 2, x: 400, y: 364 }]);
    s.twoFingers(500, -140, { start: { isTrusted: false } });
    s.twoFingers(500, -140, { move: { isTrusted: false } });
    expect(s.dirs()).toEqual([]);
    // The next real swipe counts again.
    s.twoFingers(500, -140);
    expect(s.dirs()).toEqual(["next"]);
  });

  it("listens passively, prevents nothing, and takes every listener off when stopped", () => {
    const s = setup();
    const prevent = vi.fn();
    s.twoFingers(500, -140, { start: { preventDefault: prevent, stopPropagation: prevent }, move: { preventDefault: prevent }, end: { preventDefault: prevent } });
    expect(prevent).not.toHaveBeenCalled();
    expect([...s.handlers.values()].reduce((n, h) => n + h.size, 0)).toBe(5);
    s.stop();
    expect([...s.handlers.values()].reduce((n, h) => n + h.size, 0)).toBe(0);
    s.twoFingers(500, -140);
    expect(s.dirs()).toEqual(["next"]);
  });

  it("does nothing without a window", () => {
    expect(() => installSwipeWatch({ post() {} }, {} as Document)()).not.toThrow();
  });
});

describe("shell.swipes in a frame", () => {
  it("follows touches only while the shell asks, and stops when it says so", async () => {
    const shell = makeShell();
    const handlers = new Map<string, Set<Handler>>();
    const win = {
      innerHeight: 800, scrollX: 0, navigator: { platform: "Linux x86_64" },
      getComputedStyle: (el: Element) => window.getComputedStyle(el),
      addEventListener: (t: string, f: Handler) => { const set = handlers.get(t) ?? new Set<Handler>(); set.add(f); handlers.set(t, set); },
      removeEventListener: (t: string, f: Handler) => { handlers.get(t)?.delete(f); },
    };
    const doc = { addEventListener() {}, removeEventListener() {}, defaultView: win } as unknown as Document;
    const mini = createMini({ bridge: shell.bridge, fetch: makeFetch(() => ({ json: {} })).fetch, root: null, document: doc });
    // The layout editor cannot start on a stand-in document and says so; that is not this test's business.
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    await mini.ready();
    quiet.mockRestore();
    const settle = () => new Promise((r) => setTimeout(r, 0));
    const touches = () => (handlers.get("touchstart")?.size ?? 0);
    const swipe = () => {
      const fire = (type: string, id: number, x: number, y: number) => {
        for (const f of [...(handlers.get(type) ?? [])]) f({ type, isTrusted: true, defaultPrevented: false, target: document.body, changedTouches: [{ identifier: id, clientX: x, clientY: y }] });
      };
      fire("touchstart", 1, 500, 300); fire("touchstart", 2, 540, 360); fire("touchend", 1, 360, 305); fire("touchend", 2, 400, 364);
    };
    const said = () => shell.fromApp.filter((m) => m.type === "shell.swipe").map((m) => m.dir);
    // Never asked: nothing listens for touches and nothing is said.
    expect(touches()).toBe(0);
    swipe();
    await settle();
    expect(said()).toEqual([]);
    shell.send({ type: "shell.swipes", watch: true });
    await settle();
    expect(touches()).toBe(1);
    shell.send({ type: "shell.swipes", watch: true }); // told twice: still one listener
    await settle();
    expect(touches()).toBe(1);
    swipe();
    await settle();
    expect(said()).toEqual(["next"]);
    shell.send({ type: "shell.swipes", watch: "yes" }); // anything but true stops it
    await settle();
    expect(touches()).toBe(0);
    swipe();
    await settle();
    expect(said()).toEqual(["next"]);
    shell.close();
  });
});

describe("needsComputer (manifest)", () => {
  const base = { schema: "mini.app/v1", id: "dev.test.big", name: "Big", version: "1.0.0", publisher: { id: "t", name: "T" }, views: [{ id: "main", title: "Big", slots: ["pane"] }], actions: [] };
  it("counts only an explicit true", () => {
    expect(needsComputer({ needsComputer: true })).toBe(true);
    for (const m of [{ needsComputer: false }, { needsComputer: "true" }, { needsComputer: 1 }, {}, null, undefined, "x"]) expect(needsComputer(m)).toBe(false);
  });
  it("is optional, and a boolean when present, at the build check", () => {
    expect(needsComputerProblem(base)).toBeNull();
    expect(needsComputerProblem({ ...base, needsComputer: true })).toBeNull();
    expect(needsComputerProblem({ ...base, needsComputer: false })).toBeNull();
    expect(needsComputerProblem({ ...base, needsComputer: "yes" })).toBe("needsComputer must be true or false");
    expect(checkManifest({ ...base, needsComputer: true })).toEqual([]);
    expect(checkManifest({ ...base, needsComputer: null })).toContain("needsComputer must be true or false");
  });
});
