// @vitest-environment happy-dom
// Reading a view-only lend (Passing paper, CONTRACT § 5 "Scrolling a view-only lend"): the shell's `view.scroll {x, y, dx, dy}`
// is answered by the SDK itself for every app. It scrolls the innermost element under the point that can still move that way,
// else the page, never anything outside the view, and an app's own handler wins.
import { describe, expect, it } from "vitest";
import { deepestAt, parseScrollAnswer, parseScrollRequest, scrollFrom, SCROLL_LIMIT } from "@mini/types/viewScroll";
import { scrollView } from "../src/viewScroll";
import { readyMini, tick } from "./harness";

/** A box that scrolls on its own: `room` pixels of overflow down, or none when 0. */
function scroller(room: number, overflow = "auto"): HTMLElement {
  const el = document.createElement("div");
  el.style.overflowY = overflow;
  el.style.overflowX = overflow;
  Object.defineProperty(el, "clientHeight", { configurable: true, value: 100 });
  Object.defineProperty(el, "scrollHeight", { configurable: true, value: 100 + room });
  Object.defineProperty(el, "clientWidth", { configurable: true, value: 100 });
  Object.defineProperty(el, "scrollWidth", { configurable: true, value: 100 });
  return el;
}

describe("the scroll request's check (shared with the shell)", () => {
  it("takes finite numbers, keeps them in bounds and refuses a request that moves nothing", () => {
    expect(parseScrollRequest({ x: 10.4, y: 20, dy: 40 })).toEqual({ x: 10, y: 20, dx: 0, dy: 40 });
    expect(parseScrollRequest({ x: -5, y: 1e9, dx: 0, dy: -1e9 })).toEqual({ x: 0, y: SCROLL_LIMIT, dx: 0, dy: -SCROLL_LIMIT });
    expect(parseScrollRequest({ x: 1, y: 1, dx: 0, dy: 0 })).toBeNull();
    expect(parseScrollRequest({ x: 1, y: Number.NaN, dy: 4 })).toBeNull();
    expect(parseScrollRequest({ x: "1", y: 1, dy: 4 })).toBeNull();
    expect(parseScrollRequest(null)).toBeNull();
    expect(parseScrollAnswer({ scrolled: true })).toEqual({ scrolled: true });
    expect(parseScrollAnswer({ scrolled: "yes" })).toEqual({ scrolled: false });
    expect(parseScrollAnswer(undefined)).toEqual({ scrolled: false });
  });
});

describe("scrolling what is under the point", () => {
  it("moves the innermost box that can still move, and passes over one at its end", () => {
    const top = document.createElement("main");
    const outer = scroller(500);
    const inner = scroller(50);
    const text = document.createElement("p");
    inner.append(text); outer.append(inner); top.append(outer); document.body.append(top);
    expect(scrollFrom(text, top, 0, 40)).toBe(true);
    expect([inner.scrollTop, outer.scrollTop]).toEqual([40, 0]);
    inner.scrollTop = 50; // at its end: the outer box takes the rest
    expect(scrollFrom(text, top, 0, 40)).toBe(true);
    expect([inner.scrollTop, outer.scrollTop]).toEqual([50, 40]);
    top.remove();
  });

  it("moves a right-to-left box sideways both ways (it starts at 0 and counts down)", () => {
    const top = document.createElement("main");
    const box = scroller(0);
    box.style.direction = "rtl";
    Object.defineProperty(box, "scrollWidth", { configurable: true, value: 400 });
    top.append(box); document.body.append(top);
    expect(scrollFrom(box, top, 40, 0)).toBe(false); // already at its right end
    expect(scrollFrom(box, top, -40, 0)).toBe(true);
    expect(box.scrollLeft).toBe(-40);
    expect(scrollFrom(box, top, 40, 0)).toBe(true);
    expect(box.scrollLeft).toBe(0);
    top.remove();
  });

  it("leaves a box that does not scroll on its own, and anything outside the view, alone", () => {
    const outside = scroller(500);
    const top = scroller(0, "visible");
    const clipped = scroller(300, "hidden");
    top.append(clipped); outside.append(top); document.body.append(outside);
    expect(scrollFrom(clipped, top, 0, 40)).toBe(false);
    expect([clipped.scrollTop, outside.scrollTop]).toEqual([0, 0]);
    outside.remove();
  });

  it("finds the deepest box at a point by its bounds, for a tree hit-testing skips", () => {
    const root = document.createElement("div");
    const a = document.createElement("div"), b = document.createElement("div");
    root.append(a); a.append(b);
    const box = (l: number, t: number, w: number, h: number) => () => ({ left: l, top: t, right: l + w, bottom: t + h, width: w, height: h, x: l, y: t, toJSON() {} }) as DOMRect;
    a.getBoundingClientRect = box(0, 0, 100, 100);
    b.getBoundingClientRect = box(0, 50, 100, 50);
    expect(deepestAt(root, 10, 70)).toBe(b);
    expect(deepestAt(root, 10, 10)).toBe(a);
    expect(deepestAt(root, 500, 10)).toBe(root);
  });

  it("answers not scrolled for a malformed request or with no document", () => {
    expect(scrollView(document, { x: 1, y: 1 })).toEqual({ scrolled: false });
    expect(scrollView(undefined, { x: 1, y: 1, dy: 10 })).toEqual({ scrolled: false });
  });
});

describe("view.scroll over the bridge", () => {
  const start = () => readyMini(undefined, { document });
  const results = (fromApp: { type?: string; re?: unknown; output?: unknown; error?: { code?: unknown } }[]) =>
    fromApp.filter((m) => m.type === "commandResult").map((m) => [m.re, m.output ?? null, m.error?.code ?? null]);

  it("is answered by the SDK with no handler, scrolling the box under the point", async () => {
    const { shell } = await start();
    const box = scroller(400);
    const line = document.createElement("p");
    box.append(line); document.body.append(box);
    const was = document.elementFromPoint;
    document.elementFromPoint = () => line;
    await tick(120); // past the startup wait for handlers
    shell.send({ type: "command", name: "view.scroll", id: "s1", args: { x: 20, y: 30, dx: 0, dy: 120 } });
    shell.send({ type: "command", name: "view.scroll", id: "s2", args: { x: 20, y: 30, dx: 0, dy: 0 } });
    await tick(20);
    document.elementFromPoint = was;
    expect(box.scrollTop).toBe(120);
    expect(results(shell.fromApp)).toEqual([["s1", { scrolled: true }, null], ["s2", { scrolled: false }, null]]);
    box.remove();
  });

  it("lets the app's own handler answer instead", async () => {
    const { mini, shell } = await start();
    mini.handle("view.scroll", () => ({ scrolled: true, by: "app" }));
    shell.send({ type: "command", name: "view.scroll", id: "s3", args: { x: 1, y: 1, dy: 5 } });
    await tick(20);
    expect(results(shell.fromApp)).toEqual([["s3", { scrolled: true, by: "app" }, null]]);
  });
});
