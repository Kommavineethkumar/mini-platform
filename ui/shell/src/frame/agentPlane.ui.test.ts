// @vitest-environment happy-dom
// The Agent panel on the plane (design brief D5): when the pane is eligible, when it must fall back to the solid card, how
// `--card-right` follows the column, how the agent frame is told (and asked again), and the CSS that draws the clear pane.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PLANE_MESSAGE, PLANE_READY, planeEligible, planeIsSolid, trackPlane } from "./agentPlane";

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
  root.style.removeProperty("--card-right");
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
  it("marks the pane and host, sets --card-right to width plus seam, tells the frame, and puts everything back", () => {
    const { pane, host, post } = setup(400);
    const stop = trackPlane(pane, 12, "f1");
    expect(pane.hasAttribute("data-plane")).toBe(true);
    expect(host.hasAttribute("data-plane")).toBe(true);
    expect(root.style.getPropertyValue("--card-right")).toBe("412px");
    expect(post).toHaveBeenCalledWith({ type: PLANE_MESSAGE, on: true }, "https://app.example");
    stop();
    expect(pane.hasAttribute("data-plane")).toBe(false);
    expect(host.hasAttribute("data-plane")).toBe(false);
    expect(root.style.getPropertyValue("--card-right")).toBe("");
    expect(post).toHaveBeenLastCalledWith({ type: PLANE_MESSAGE, on: false }, "https://app.example");
  });
  it("stays solid (no marks, no variable) when the plane is not translucent", () => {
    root.className = "";
    const { pane, post } = setup();
    const stop = trackPlane(pane, 12, "f1");
    expect(pane.hasAttribute("data-plane")).toBe(false);
    expect(root.style.getPropertyValue("--card-right")).toBe("");
    expect(post).toHaveBeenCalledWith({ type: PLANE_MESSAGE, on: false }, "https://app.example");
    stop();
  });
  it("answers the frame's ready message with the current state, only from that frame", () => {
    const { pane, iframe, post } = setup();
    const stop = trackPlane(pane, 12, "f1");
    post.mockClear();
    window.dispatchEvent(new MessageEvent("message", { data: { type: PLANE_READY }, source: window }));
    expect(post).not.toHaveBeenCalled();
    window.dispatchEvent(new MessageEvent("message", { data: { type: PLANE_READY }, source: iframe.contentWindow as unknown as MessageEventSource }));
    expect(post).toHaveBeenCalledWith({ type: PLANE_MESSAGE, on: true }, "https://app.example");
    stop();
  });
  it("uses any origin when the frame's address has none", () => {
    const { pane, iframe, post } = setup();
    iframe.src = "mini-app://agent/panel";
    const stop = trackPlane(pane, 12, "f1");
    expect(post).toHaveBeenCalledWith({ type: PLANE_MESSAGE, on: true }, "*");
    stop();
  });
});

describe("the plane's CSS", () => {
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "styles.css"), "utf8");
  it("draws the plane pane clear and square, with the header and body clear too", () => {
    expect(css).toMatch(/\.pane\[data-plane\] \{ background: transparent; box-shadow: none; border-radius: 0; \}/);
    expect(css).toMatch(/\.pane\[data-plane\] > \.pbody \{ background: transparent; \}/);
  });
  it("keeps the card's rounded corner on the neighbour and quiets the grip, only while the pane is clear", () => {
    expect(css).toMatch(/\.panes:has\(> \.pane\[data-plane\]\) > \.pane\[data-plane-edge\] \{[^}]*border-top-right-radius: var\(--pane-r\)/);
    expect(css).toMatch(/\.panes:has\(> \.pane\[data-plane\]\) > \.grip\.v\[data-plane-grip\]:not\(:hover, :focus-visible, \.on\)::before \{ background: transparent; \}/);
  });
  it("makes the agent iframe transparent only on the plane", () => {
    expect(css).toMatch(/\.fl-host\[data-plane\] > iframe \{ background: transparent;/);
  });
});
