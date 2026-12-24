// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GLASS_MAX_PANELS, makeGlass, measureGlass, type GlassPanel } from "../src/glass";
import { Bridge, type BridgeEnv } from "../src/bridge";

/** Run the queued animation frames by hand. */
let frames: FrameRequestCallback[] = [];
const flush = () => { const f = frames; frames = []; for (const cb of f) cb(0); };
const tick = () => new Promise<void>((r) => setTimeout(r, 0)); // let MutationObserver callbacks run

function box(el: HTMLElement, x: number, y: number, w: number, h: number) {
  el.getBoundingClientRect = () => ({ left: x, top: y, right: x + w, bottom: y + h, width: w, height: h, x, y, toJSON() {} }) as DOMRect;
}

beforeEach(() => {
  frames = [];
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => { frames.push(cb); return frames.length; });
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
  document.body.innerHTML = "";
  document.documentElement.dataset.material = "liquid";
});
afterEach(() => { vi.restoreAllMocks(); delete document.documentElement.dataset.material; });

describe("measureGlass", () => {
  it("reads id, style, radius, depth and group from the data-glass attributes", () => {
    document.body.innerHTML = `<div id="a" data-glass="clear" data-glass-id="card.1" data-glass-radius="12" data-glass-depth="2" data-glass-group="cards"></div><div id="b" data-glass></div>`;
    box(document.getElementById("a")!, 10, 20, 100, 50);
    box(document.getElementById("b")!, 0, 0, 30, 30);
    const out = measureGlass(document, document, () => "auto");
    expect(out).toEqual([
      { id: "card.1", x: 10, y: 20, w: 100, h: 50, radius: 12, depth: 2, style: "clear", group: "cards" },
      { id: "auto", x: 0, y: 0, w: 30, h: 30, radius: 0, depth: 0 },
    ]);
  });

  it("leaves a panel with an invalid group on its own, and reads depth 0 and unreadable depths", () => {
    document.body.innerHTML = `<div id="a" data-glass data-glass-group="has space" data-glass-depth="0"></div><div id="b" data-glass data-glass-depth="deep"></div>`;
    box(document.getElementById("a")!, 0, 0, 10, 10);
    box(document.getElementById("b")!, 0, 0, 10, 10);
    const out = measureGlass(document, document, () => "auto");
    expect("group" in out[0]).toBe(false);
    expect(out.map((p) => p.depth)).toEqual([0, 0]);
  });

  it("skips empty, hidden and off-screen elements, and replaces bad or duplicate ids", () => {
    document.body.innerHTML = `<div id="z" data-glass></div><div id="h" data-glass style="visibility:hidden"></div>
      <div id="o" data-glass></div><div id="bad" data-glass data-glass-id="has space"></div><div id="d1" data-glass data-glass-id="x"></div><div id="d2" data-glass data-glass-id="x"></div>`;
    box(document.getElementById("z")!, 0, 0, 0, 10);
    box(document.getElementById("h")!, 0, 0, 10, 10);
    box(document.getElementById("o")!, -500, 0, 100, 10);
    box(document.getElementById("bad")!, 0, 0, 10, 10);
    box(document.getElementById("d1")!, 0, 0, 10, 10);
    box(document.getElementById("d2")!, 0, 0, 10, 10);
    let n = 0;
    const out = measureGlass(document, document, () => `g${++n}`);
    expect(out.map((p) => p.id)).toEqual(["g1", "x", "g2"]);
  });

  it("sends at most the shell's limit and clamps radius and depth into range", () => {
    document.body.innerHTML = Array.from({ length: GLASS_MAX_PANELS + 5 }, () => `<div data-glass data-glass-radius="5000" data-glass-depth="99999.7"></div>`).join("");
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("[data-glass]"))) box(el, 0, 0, 10, 10);
    let n = 0;
    const out = measureGlass(document, document, () => `g${++n}`);
    expect(out).toHaveLength(GLASS_MAX_PANELS);
    expect(out[0]).toMatchObject({ radius: 1000, depth: 2 });
  });
});

describe("mini.glass.track", () => {
  it("posts once per frame, only on change, and withdraws on stop", async () => {
    document.body.innerHTML = `<div id="a" data-glass></div>`;
    const a = document.getElementById("a")!;
    box(a, 1, 2, 3, 4);
    const sent: GlassPanel[][] = [];
    const glass = makeGlass({ post: (p) => sent.push(p), getDocument: () => document });
    const stop = glass.track();
    flush();
    expect(sent).toEqual([[{ id: "g1", x: 1, y: 2, w: 3, h: 4, radius: 0, depth: 0 }]]);
    glass.refresh(); flush();
    expect(sent).toHaveLength(1); // unchanged: nothing sent
    box(a, 5, 2, 3, 4);
    window.dispatchEvent(new Event("scroll")); flush();
    expect(sent[1]![0]).toMatchObject({ x: 5 });
    stop();
    expect(sent[2]).toEqual([]);
  });

  it("follows the Look: nothing in Classic, panels when Liquid Glass comes on, withdrawn when it goes", async () => {
    delete document.documentElement.dataset.material;
    document.body.innerHTML = `<div id="a" data-glass></div>`;
    box(document.getElementById("a")!, 0, 0, 10, 10);
    const sent: GlassPanel[][] = [];
    makeGlass({ post: (p) => sent.push(p), getDocument: () => document }).track();
    flush();
    expect(sent).toEqual([]);
    document.documentElement.dataset.material = "liquid";
    await tick(); flush();
    expect(sent).toHaveLength(1);
    delete document.documentElement.dataset.material;
    await tick(); flush();
    expect(sent[1]).toEqual([]);
  });

  it("sees elements coming and going", async () => {
    const sent: GlassPanel[][] = [];
    makeGlass({ post: (p) => sent.push(p), getDocument: () => document }).track();
    flush();
    const el = document.createElement("div");
    el.dataset.glass = "regular";
    box(el, 0, 0, 10, 10);
    document.body.appendChild(el);
    await tick(); flush();
    expect(sent.at(-1)).toEqual([{ id: "g1", x: 0, y: 0, w: 10, h: 10, radius: 0, depth: 0, style: "regular" }]);
    el.remove();
    await tick(); flush();
    expect(sent.at(-1)).toEqual([]);
  });

  it("a second track replaces the first", () => {
    document.body.innerHTML = `<section id="s"><div id="a" data-glass></div></section><div id="b" data-glass></div>`;
    box(document.getElementById("a")!, 0, 0, 10, 10);
    box(document.getElementById("b")!, 0, 0, 20, 20);
    const sent: GlassPanel[][] = [];
    const glass = makeGlass({ post: (p) => sent.push(p), getDocument: () => document });
    glass.track(); flush();
    expect(sent.at(-1)).toHaveLength(2);
    glass.track(document.getElementById("s")!);
    expect(sent.at(-1)).toEqual([]); // the first tracker withdrew
    flush();
    expect(sent.at(-1)).toEqual([{ id: "g1", x: 0, y: 0, w: 10, h: 10, radius: 0, depth: 0 }]);
  });

  it("posts {mini:1, type:'glass.panels', panels} through the bridge", () => {
    const out: unknown[] = [];
    const env: BridgeEnv = { parent: { postMessage: (m) => { out.push(m); } }, isTop: false, listen: () => () => {} };
    const bridge = new Bridge(env);
    document.body.innerHTML = `<div id="a" data-glass></div>`;
    box(document.getElementById("a")!, 0, 0, 10, 10);
    makeGlass({ post: (panels) => bridge.post("glass.panels", { panels }), getDocument: () => document }).track();
    flush();
    expect(out).toEqual([{ mini: 1, type: "glass.panels", panels: [{ id: "g1", x: 0, y: 0, w: 10, h: 10, radius: 0, depth: 0 }] }]);
  });
});
