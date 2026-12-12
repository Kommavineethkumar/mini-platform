// @vitest-environment happy-dom
// Opening where you were reading (Passing paper, CONTRACT § 5 "Opening where you were reading"): the shell's `view.position {}`
// and `view.position.set {x, y}` are answered by the SDK itself for every app. It reads and moves only the view's main scroller
// (the largest box that scrolls on its own and can move, the page first), in fractions; an app's own handler wins.
import { afterEach, describe, expect, it } from "vitest";
import { mainScroller, moveToSpot, parsePlacedAnswer, parseReadingSpot, parseSpotToSet, placeSpot, readSpot } from "@mini/types/viewPosition";
import { placeView, positionView } from "../src/viewPosition";
import { readyMini, tick } from "./harness";

/** A box `w` by `h` that scrolls on its own, with `ry` pixels of overflow down and `rx` across. */
function scroller(w: number, h: number, ry: number, rx = 0, overflow = "auto"): HTMLElement {
  const el = document.createElement("div");
  el.style.overflowY = overflow;
  el.style.overflowX = overflow;
  Object.defineProperty(el, "clientHeight", { configurable: true, value: h });
  Object.defineProperty(el, "scrollHeight", { configurable: true, value: h + ry });
  Object.defineProperty(el, "clientWidth", { configurable: true, value: w });
  Object.defineProperty(el, "scrollWidth", { configurable: true, value: w + rx });
  return el;
}
afterEach(() => { document.body.replaceChildren(); });

describe("the spot's check (shared with the shell)", () => {
  it("keeps two fractions within 0 and 1 at four places, and reads the very top as nothing to carry", () => {
    expect(parseReadingSpot({ x: 0, y: 0.123456 })).toEqual({ x: 0, y: 0.1235 });
    expect(parseReadingSpot({ y: 3, x: -2 })).toEqual({ x: 0, y: 1 });
    expect(parseReadingSpot({ y: 0.5 })).toEqual({ x: 0, y: 0.5 });
    expect(parseReadingSpot({ x: 0, y: 0 })).toBeNull();
    expect(parseReadingSpot({ x: 0, y: Number.NaN })).toBeNull();
    expect(parseReadingSpot({ y: "0.5" })).toBeNull();
    expect(parseReadingSpot([0.5, 0.5])).toBeNull();
    expect(parseReadingSpot(null)).toBeNull();
    expect(parsePlacedAnswer({ placed: true })).toEqual({ placed: true });
    expect(parsePlacedAnswer({ placed: 1 })).toEqual({ placed: false });
    expect(parsePlacedAnswer(undefined)).toEqual({ placed: false });
  });
});

describe("the view's main scroller", () => {
  it("is the largest box that scrolls on its own and can move; a clipped or full box does not count", () => {
    const list = scroller(200, 600, 900);
    const note = scroller(600, 600, 2000);
    const clipped = scroller(900, 900, 5000, 0, "hidden");
    const full = scroller(1000, 1000, 0);
    document.body.append(list, note, clipped, full);
    expect(mainScroller(document)?.el).toBe(note);
    note.scrollTop = 500;
    expect(readSpot(document)).toEqual({ x: 0, y: 0.25 });
    expect(list.scrollTop).toBe(0);
  });

  it("never takes a small box for the view's main scroller (a tab strip, a side list)", () => {
    const strip = scroller(300, 120, 900);
    document.body.append(strip);
    strip.scrollTop = 450;
    expect(mainScroller(document)).toBeNull();
    expect(readSpot(document)).toBeNull();
    expect(moveToSpot(document, { x: 0, y: 0.9 })).toBe(false);
    expect(strip.scrollTop).toBe(450);
  });

  it("reads null at the top, or when nothing scrolls", () => {
    expect(readSpot(document)).toBeNull();
    document.body.append(scroller(600, 600, 400));
    expect(readSpot(document)).toBeNull();
    expect(readSpot(undefined)).toBeNull();
  });

  it("moves only the main scroller to the same fractions of its own room, however long it is here", () => {
    const side = scroller(300, 600, 300);
    const note = scroller(700, 600, 1000);
    document.body.append(side, note);
    expect(moveToSpot(document, { x: 0, y: 0.4 })).toBe(true);
    expect([note.scrollTop, side.scrollTop]).toEqual([400, 0]);
  });

  it("reads and moves a right-to-left box sideways (it counts down as it moves left)", () => {
    const wide = scroller(800, 600, 0, 800);
    wide.style.direction = "rtl";
    document.body.append(wide);
    wide.scrollLeft = -200;
    expect(readSpot(document)).toEqual({ x: 0.25, y: 0 });
    expect(moveToSpot(document, { x: 0.5, y: 0 })).toBe(true);
    expect(wide.scrollLeft).toBe(-400);
  });

  it("moves back up to the very top when asked (a lend that follows its owner's scroll back up)", async () => {
    expect(parseSpotToSet({ x: 0, y: 0 })).toEqual({ x: 0, y: 0 });
    expect(parseSpotToSet({ y: 0.123456 })).toEqual({ x: 0, y: 0.1235 });
    expect(parseSpotToSet({ y: "0" })).toBeNull();
    expect(parseSpotToSet(null)).toBeNull();
    const box = scroller(500, 500, 1000);
    document.body.append(box);
    box.scrollTop = 600;
    expect(await placeSpot(document, { x: 0, y: 0 }, 40, 10)).toEqual({ placed: true });
    expect(box.scrollTop).toBe(0);
  });

  it("waits a little for a view still loading, and gives up when nothing ever scrolls", async () => {
    setTimeout(() => document.body.append(scroller(500, 500, 1000)), 30);
    expect(await placeSpot(document, { y: 0.5 }, 1000, 10)).toEqual({ placed: true });
    expect((document.body.firstElementChild as HTMLElement).scrollTop).toBe(500);
    document.body.replaceChildren();
    expect(await placeSpot(document, { y: 0.5 }, 40, 10)).toEqual({ placed: false });
    expect(await placeSpot(document, { y: "far" }, 40, 10)).toEqual({ placed: false });
    expect(await placeSpot(undefined, { y: 0.5 }, 40, 10)).toEqual({ placed: false });
    expect(await placeView(document, { y: 0.5 }, 0)).toEqual({ placed: false });
    expect(positionView(undefined)).toBeNull();
  });
});

describe("view.position over the bridge", () => {
  const start = () => readyMini(undefined, { document });
  const results = (fromApp: { type?: string; re?: unknown; output?: unknown; error?: { code?: unknown } }[]) =>
    fromApp.filter((m) => m.type === "commandResult").map((m) => [m.re, m.output ?? null, m.error?.code ?? null]);

  it("is answered by the SDK with no handler: it reads where the view is, and opens another there", async () => {
    const { shell } = await start();
    const note = scroller(500, 500, 1000);
    document.body.append(note);
    note.scrollTop = 300;
    await tick(120); // past the startup wait for handlers
    shell.send({ type: "command", name: "view.position", id: "p1", args: {} });
    await tick(20);
    note.scrollTop = 0;
    shell.send({ type: "command", name: "view.position.set", id: "p2", args: { x: 0, y: 0.3 } });
    await tick(20);
    expect(note.scrollTop).toBe(300);
    expect(results(shell.fromApp)).toEqual([["p1", { x: 0, y: 0.3 }, null], ["p2", { placed: true }, null]]);
  });

  it("lets the app's own handlers answer instead", async () => {
    const { mini, shell } = await start();
    mini.handle("view.position", () => ({ x: 0, y: 0.9, by: "app" }));
    mini.handle("view.position.set", () => ({ placed: true, by: "app" }));
    shell.send({ type: "command", name: "view.position", id: "p3", args: {} });
    shell.send({ type: "command", name: "view.position.set", id: "p4", args: { y: 0.9 } });
    await tick(20);
    expect(results(shell.fromApp)).toEqual([["p3", { x: 0, y: 0.9, by: "app" }, null], ["p4", { placed: true, by: "app" }, null]]);
  });
});
