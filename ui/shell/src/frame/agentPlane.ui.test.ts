// @vitest-environment happy-dom
// The Agent panel on the plane (design brief D5): when the pane is eligible, when it must fall back to the solid card, how
// `--card-right` follows the column, how the agent frame is told (and asked again), and the CSS that draws the clear pane.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PLANE_DRAG, PLANE_MENU, PLANE_MESSAGE, PLANE_READY, type PlaneHead, planeEligible, planeIsSolid, trackPlane } from "./agentPlane";

const head = (over: Partial<PlaneHead> = {}): PlaneHead => ({ onMenu: () => {}, onDrag: () => {}, ...over });

const agent = { appId: "dev.mini.agent", viewId: "panel", slot: "pane" };
const root = document.documentElement;

describe("planeEligible", () => {
  it("is the Agent panel, in a pane, as the last of several columns", () => {
    expect(planeEligible(agent, "last", false)).toBe(true);
  });
  it("is not for another app, another view, the dock, another column or the slide-over", () => {
    expect(planeEligible({ ...agent, appId: "dev.mini.notes" }, "last", false)).toBe(false);
    expect(planeEligible({ ...agent, viewId: "settings" }, "last", false)).toBe(false);
    expect(planeEligible({ ...agent, slot: "dock" }, "last", false)).toBe(false);
    expect(planeEligible(agent, "mid", false)).toBe(false);
    expect(planeEligible(agent, "first", false)).toBe(false);
    expect(planeEligible(agent, undefined, false)).toBe(false);
    expect(planeEligible(agent, "last", true)).toBe(false);
  });
});

function setup(width = 400) {
  document.body.innerHTML = `<div class="shell"><div class="panes"><section class="pane"></section></div></div><div class="fl-host" data-frame="f1"><iframe></iframe></div>`;
  const pane = document.querySelector<HTMLElement>(".pane");
  const iframe = document.querySelector("iframe");
  const host = document.querySelector<HTMLElement>(".fl-host");
  if (!pane || !iframe || !host) throw new Error("fixture missing");
  Object.defineProperty(pane, "offsetWidth", { value: width, configurable: true });
  Object.defineProperty(iframe, "src", { value: "https://app.example/x", configurable: true, writable: true });
  const post = vi.fn();
  Object.defineProperty(iframe, "contentWindow", { value: { postMessage: post }, configurable: true });
  return { pane, iframe, post, host };
}

function media(on: string[]) {
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: on.includes(q), addEventListener() {}, removeEventListener() {} }));
}

beforeEach(() => {
  // happy-dom logs that it will not load an attached iframe; the frame here is a stand-in that is never loaded.
  vi.spyOn(console, "error").mockImplementation(() => {});
  root.className = "mini-vibrant";
  delete root.dataset.transparency;
  delete root.dataset.contrast;
  media([]);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.innerHTML = ""; root.className = ""; });

describe("planeIsSolid", () => {
  it("is clear on a vibrant platform with nothing asked for", () => {
    expect(planeIsSolid(setup().pane)).toBe(false);
  });
  it("is solid where the platform draws no backdrop", () => {
    root.className = "";
    expect(planeIsSolid(setup().pane)).toBe(true);
  });
  it("is solid under forced colours and increased contrast, from the OS or from the person", () => {
    media(["(forced-colors: active)"]);
    expect(planeIsSolid(setup().pane)).toBe(true);
    media(["(prefers-contrast: more)"]);
    expect(planeIsSolid(setup().pane)).toBe(true);
    media([]);
    root.dataset.contrast = "more";
    expect(planeIsSolid(setup().pane)).toBe(true);
  });
  it("is solid when the person chose reduced transparency, even over the OS", () => {
    root.dataset.transparency = "reduced";
    expect(planeIsSolid(setup().pane)).toBe(true);
  });
  it("follows the OS reduced-transparency ask unless the person chose full", () => {
    media(["(prefers-reduced-transparency: reduce)"]);
    expect(planeIsSolid(setup().pane)).toBe(true);
    root.dataset.transparency = "full";
    expect(planeIsSolid(setup().pane)).toBe(false);
  });
  it("is solid on a stage that draws no card", () => {
    const { pane } = setup();
    pane.style.setProperty("--card-display", "none");
    vi.spyOn(window, "getComputedStyle").mockReturnValue({ getPropertyValue: () => " none" } as unknown as CSSStyleDeclaration);
    expect(planeIsSolid(pane)).toBe(true);
  });
});

describe("trackPlane", () => {
  /** On the shell, not the root (restyleCost.test.ts). */
  const cardRight = () => { expect(root.style.getPropertyValue("--card-right")).toBe(""); return document.querySelector<HTMLElement>(".shell")?.style.getPropertyValue("--card-right"); };
  it("marks the pane and host, sets --card-right to width plus seam, tells the frame, and puts everything back", () => {
    const { pane, host, post } = setup(400);
    const stop = trackPlane(pane, 12, "f1");
    expect(pane.hasAttribute("data-plane")).toBe(true);
    expect(host.hasAttribute("data-plane")).toBe(true);
    expect(cardRight()).toBe("412px");
    expect(post).toHaveBeenCalledWith({ type: PLANE_MESSAGE, on: true, merged: false }, "*");
    stop();
    expect(pane.hasAttribute("data-plane")).toBe(false);
    expect(host.hasAttribute("data-plane")).toBe(false);
    expect(cardRight()).toBe("");
    expect(post).toHaveBeenLastCalledWith({ type: PLANE_MESSAGE, on: false, merged: false }, "*");
  });
  it("stays solid (no marks, no variable) when the plane is not translucent", () => {
    root.className = "";
    const { pane, post } = setup();
    const stop = trackPlane(pane, 12, "f1");
    expect(pane.hasAttribute("data-plane")).toBe(false);
    expect(cardRight()).toBe("");
    expect(post).toHaveBeenCalledWith({ type: PLANE_MESSAGE, on: false, merged: false }, "*");
    stop();
  });
  it("answers the frame's ready message with the current state, only from that frame", () => {
    const { pane, iframe, post } = setup();
    const stop = trackPlane(pane, 12, "f1");
    post.mockClear();
    window.dispatchEvent(new MessageEvent("message", { data: { type: PLANE_READY }, source: window }));
    expect(post).not.toHaveBeenCalled();
    window.dispatchEvent(new MessageEvent("message", { data: { type: PLANE_READY }, source: iframe.contentWindow as unknown as MessageEventSource }));
    expect(post).toHaveBeenCalledWith({ type: PLANE_MESSAGE, on: true, merged: false }, "*");
    stop();
  });
  it("with the merged head, tells the frame it carries the only header, and gives it back on stop", () => {
    const { pane, post } = setup();
    const stop = trackPlane(pane, 12, "f1", head());
    expect(post).toHaveBeenCalledWith({ type: PLANE_MESSAGE, on: true, merged: true }, "*");
    // The shell draws the strip under the merged frame: the pane and its host are marked so they stay clear over it.
    expect(pane.hasAttribute("data-merged")).toBe(true);
    expect(document.querySelector(".fl-host")?.hasAttribute("data-merged")).toBe(true);
    stop();
    expect(pane.hasAttribute("data-merged")).toBe(false);
    expect(document.querySelector(".fl-host")?.hasAttribute("data-merged")).toBe(false);
    expect(post).toHaveBeenCalledTimes(2);
    expect(post).toHaveBeenLastCalledWith({ type: PLANE_MESSAGE, on: false, merged: false }, "*");
  });
  it("gives the header back on stop even when the plane was solid", () => {
    root.className = "";
    const { pane, post } = setup();
    const stop = trackPlane(pane, 12, "f1", head());
    expect(post).toHaveBeenLastCalledWith({ type: PLANE_MESSAGE, on: false, merged: true }, "*");
    stop();
    expect(post).toHaveBeenLastCalledWith({ type: PLANE_MESSAGE, on: false, merged: false }, "*");
  });
  it("opens View options at the frame's More button, in shell coordinates, only from that frame", () => {
    const { pane, iframe } = setup();
    vi.spyOn(iframe, "getBoundingClientRect").mockReturnValue({ left: 900, top: 50 } as DOMRect);
    const onMenu = vi.fn();
    const stop = trackPlane(pane, 12, "f1", head({ onMenu }));
    window.dispatchEvent(new MessageEvent("message", { data: { type: PLANE_MENU, x: 300, y: 30 }, source: window }));
    window.dispatchEvent(new MessageEvent("message", { data: { type: PLANE_MENU, x: "300", y: 30 }, source: iframe.contentWindow as unknown as MessageEventSource }));
    expect(onMenu).not.toHaveBeenCalled();
    window.dispatchEvent(new MessageEvent("message", { data: { type: PLANE_MENU, x: 300, y: 30 }, source: iframe.contentWindow as unknown as MessageEventSource }));
    expect(onMenu).toHaveBeenCalledWith(1200, 80);
    stop();
  });
  it("relays the merged row's drag in shell coordinates: the start from the frame's rect, later points by screen movement", () => {
    const { pane, iframe } = setup();
    const rect = vi.spyOn(iframe, "getBoundingClientRect").mockReturnValue({ left: 900, top: 50 } as DOMRect);
    const onDrag = vi.fn();
    const stop = trackPlane(pane, 12, "f1", head({ onDrag }));
    const from = iframe.contentWindow as unknown as MessageEventSource;
    const send = (data: object, source: MessageEventSource = from) => window.dispatchEvent(new MessageEvent("message", { data: { type: PLANE_DRAG, ...data }, source }));
    send({ phase: "move", sx: 10, sy: 10 });
    expect(onDrag).not.toHaveBeenCalled();
    send({ phase: "start", x: 40, y: 12, sx: 1000, sy: 500 }, window);
    send({ phase: "start", x: 40, y: 12, sx: 1000, sy: 500 }, from);
    expect(onDrag).toHaveBeenLastCalledWith("start", 940, 62);
    // The frame moves with the lifted pane: its rect no longer counts once the drag has started.
    rect.mockReturnValue({ left: 700, top: 90 } as DOMRect);
    send({ phase: "move", sx: 880, sy: 530 });
    expect(onDrag).toHaveBeenLastCalledWith("move", 820, 92);
    send({ phase: "bogus", sx: 0, sy: 0 });
    send({ phase: "move", sx: "1", sy: 0 });
    expect(onDrag).toHaveBeenCalledTimes(2);
    send({ phase: "end", sx: 800, sy: 520 });
    expect(onDrag).toHaveBeenLastCalledWith("end", 740, 82);
    send({ phase: "move", sx: 1, sy: 1 });
    expect(onDrag).toHaveBeenCalledTimes(3);
    stop();
  });
  it("ignores drags when not merged, and cancels one still held when it stops", () => {
    const { pane, iframe } = setup();
    vi.spyOn(iframe, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0 } as DOMRect);
    const from = iframe.contentWindow as unknown as MessageEventSource;
    const plain = trackPlane(pane, 12, "f1");
    window.dispatchEvent(new MessageEvent("message", { data: { type: PLANE_DRAG, phase: "start", x: 1, y: 1, sx: 1, sy: 1 }, source: from }));
    plain();
    const onDrag = vi.fn();
    const stop = trackPlane(pane, 12, "f1", head({ onDrag }));
    window.dispatchEvent(new MessageEvent("message", { data: { type: PLANE_DRAG, phase: "start", x: 5, y: 6, sx: 100, sy: 100 }, source: from }));
    stop();
    expect(onDrag).toHaveBeenLastCalledWith("cancel", 5, 6);
    expect(onDrag).toHaveBeenCalledTimes(2);
  });
  it("posts with any origin: the sandboxed frame's document has an opaque one, whatever its address", () => {
    const { pane, post } = setup();
    const stop = trackPlane(pane, 12, "f1");
    expect(post.mock.calls.every(([, origin]) => origin === "*")).toBe(true);
    stop();
  });
});

describe("the plane's CSS", () => {
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "styles.css"), "utf8");
  it("gives the plane pane the page colour and rounded corner of the view beside it, with the body and frame host clear", () => {
    expect(css).toMatch(/\.pane\[data-plane\] \{ background: var\(--ground\); box-shadow: none; border-radius: var\(--pane-r\); \}/);
    expect(css).toMatch(/\.fl-host\[data-plane\], \.fl-host\[data-plane\] > iframe \{ background: transparent; \}/);
    expect(css).toMatch(/\.pane\[data-plane\] > \.pbody \{ background: transparent; \}/);
  });
  it("keeps the card's rounded corner on the neighbour and quiets the grip, only while the pane is clear", () => {
    expect(css).toMatch(/\.panes:has\(> \.pane\[data-plane\]\) > \.pane\[data-plane-edge\] \{[^}]*border-top-right-radius: var\(--pane-r\)/);
    expect(css).toMatch(/\.panes:has\(> \.pane\[data-plane\]\) > \.grip\.v\[data-plane-grip\]:not\(:hover, :focus-visible, \.on\)::before \{ background: transparent; \}/);
  });
  it("rounds the outer corners of the card and the panel together, and keeps the seam between them straight", () => {
    expect(css).toMatch(/\.panes:has\(> \.pane\[data-plane\]\) > \.pane\[data-pos="first"\] \{ border-top-left-radius: var\(--stage-r\); \}/);
    expect(css).toMatch(/\.panes > \.pane\[data-plane\] \{ border-top-right-radius: var\(--stage-r\); \}/);
    expect(css).toMatch(/:has\(> \.main \.panes > \.pane\[data-plane\]\)::before \{ border-radius: var\(--stage-r\) 0 0 var\(--stage-r\); \}/);
  });
  it("draws the shell's header strip under the merged frame, with the body and frame host clear over it", () => {
    expect(css).toMatch(/\.pane > \.phead\.phead-under \{ position: absolute; left: 0; right: 0; top: 0;[^}]*height: max\(36px, var\(--hit\)\);/);
    expect(css).toMatch(/\.pane\[data-merged\] > \.pbody \{ background: transparent; \}/);
    expect(css).toMatch(/\.fl-host\[data-merged\], \.fl-host\[data-merged\] > iframe \{ background: transparent; \}/);
  });
  it("makes the agent iframe transparent only on the plane", () => {
    expect(css).toMatch(/\.fl-host\[data-plane\] > iframe \{ background: transparent;/);
  });
});
