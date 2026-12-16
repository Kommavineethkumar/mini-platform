// @vitest-environment happy-dom
// The Agent panel as the side column: when the pane is eligible, how the merged header is marked and the agent frame told (and
// asked again), and the CSS that keeps the column a pane like the one beside it (same card, square seam, same header strip).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PLANE_DRAG, PLANE_MENU, PLANE_MESSAGE, PLANE_READY, type PlaneHead, planeEligible, trackPlane } from "./agentPlane";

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

beforeEach(() => {
  // happy-dom logs that it will not load an attached iframe; the frame here is a stand-in that is never loaded.
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.innerHTML = ""; });

describe("trackPlane", () => {
  it("without a merged head, marks nothing and tells the frame it keeps its own header", () => {
    const { pane, host, post } = setup(400);
    const stop = trackPlane(pane, "f1");
    expect(pane.hasAttribute("data-merged")).toBe(false);
    expect(host.hasAttribute("data-merged")).toBe(false);
    expect(post).toHaveBeenCalledWith({ type: PLANE_MESSAGE, merged: false }, "*");
    stop();
  });
  it("never takes the column off the page card, whatever the window's material", () => {
    root.className = "mini-vibrant";
    const { pane, host } = setup(400);
    const stop = trackPlane(pane, "f1", head());
    expect(pane.hasAttribute("data-plane")).toBe(false);
    expect(host.hasAttribute("data-plane")).toBe(false);
    expect(root.style.getPropertyValue("--card-right")).toBe("");
    stop();
    root.className = "";
  });
  it("answers the frame's ready message with the current state, only from that frame", () => {
    const { pane, iframe, post } = setup();
    const stop = trackPlane(pane, "f1", head());
    post.mockClear();
    window.dispatchEvent(new MessageEvent("message", { data: { type: PLANE_READY }, source: window }));
    expect(post).not.toHaveBeenCalled();
    window.dispatchEvent(new MessageEvent("message", { data: { type: PLANE_READY }, source: iframe.contentWindow as unknown as MessageEventSource }));
    expect(post).toHaveBeenCalledWith({ type: PLANE_MESSAGE, merged: true }, "*");
    stop();
  });
  it("with the merged head, marks the pane and host, tells the frame it carries the header's controls, and gives them back on stop", () => {
    const { pane, host, post } = setup();
    const stop = trackPlane(pane, "f1", head());
    expect(pane.hasAttribute("data-merged")).toBe(true);
    expect(host.hasAttribute("data-merged")).toBe(true);
    expect(post).toHaveBeenCalledWith({ type: PLANE_MESSAGE, merged: true }, "*");
    stop();
    expect(pane.hasAttribute("data-merged")).toBe(false);
    expect(host.hasAttribute("data-merged")).toBe(false);
    expect(post).toHaveBeenCalledTimes(2);
    expect(post).toHaveBeenLastCalledWith({ type: PLANE_MESSAGE, merged: false }, "*");
  });
  it("opens View options at the frame's More button, in shell coordinates, only from that frame", () => {
    const { pane, iframe } = setup();
    vi.spyOn(iframe, "getBoundingClientRect").mockReturnValue({ left: 900, top: 50 } as DOMRect);
    const onMenu = vi.fn();
    const stop = trackPlane(pane, "f1", head({ onMenu }));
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
    const stop = trackPlane(pane, "f1", head({ onDrag }));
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
    const plain = trackPlane(pane, "f1");
    window.dispatchEvent(new MessageEvent("message", { data: { type: PLANE_DRAG, phase: "start", x: 1, y: 1, sx: 1, sy: 1 }, source: from }));
    plain();
    const onDrag = vi.fn();
    const stop = trackPlane(pane, "f1", head({ onDrag }));
    window.dispatchEvent(new MessageEvent("message", { data: { type: PLANE_DRAG, phase: "start", x: 5, y: 6, sx: 100, sy: 100 }, source: from }));
    stop();
    expect(onDrag).toHaveBeenLastCalledWith("cancel", 5, 6);
    expect(onDrag).toHaveBeenCalledTimes(2);
  });
  it("posts with any origin: the sandboxed frame's document has an opaque one, whatever its address", () => {
    const { pane, post } = setup();
    const stop = trackPlane(pane, "f1");
    expect(post.mock.calls.every(([, origin]) => origin === "*")).toBe(true);
    stop();
  });
});

describe("the side column's CSS", () => {
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "styles.css"), "utf8");
  it("draws the shell's header strip under the merged frame, with the body and frame host clear over it", () => {
    expect(css).toMatch(/\.pane > \.phead\.phead-under \{ position: absolute; left: 0; right: 0; top: 0;[^}]*height: max\(36px, var\(--hit\)\);/);
    expect(css).toMatch(/\.pane\[data-merged\] > \.pbody \{ background: transparent; \}/);
    expect(css).toMatch(/\.fl-host\[data-merged\], \.fl-host\[data-merged\] > iframe \{ background: transparent; \}/);
    expect(css).toMatch(/\.fl-host\[data-merged\] > iframe \{ color-scheme: inherit; \}/);
  });
  it("no longer rounds the neighbour's corner at the seam, stops the card short or hides the grip", () => {
    expect(css).not.toMatch(/data-plane/);
    expect(css).not.toMatch(/--card-right/);
  });
});
