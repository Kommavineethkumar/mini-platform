// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { AppIcon } from "./components";
import { setIconProbeForTests } from "./iconLoad";
import { IconStack, layerSrc } from "./iconStack";
import { applyMotion } from "./motion";

const FLAT = "/api/v1/apps/a/icon?v=3";
const LAYERS = [0, 1, 2].map((n) => layerSrc(FLAT, n));

let asked: string[];
let broken: Set<string>;
let host: HTMLButtonElement;

beforeEach(() => {
  vi.useFakeTimers();
  asked = [];
  broken = new Set();
  setIconProbeForTests((src) => { asked.push(src); return Promise.resolve(!broken.has(src)); });
  host = document.createElement("button");
  document.body.append(host);
});

afterEach(() => {
  act(() => render(null, host));
  host.remove();
  applyMotion("full");
  setIconProbeForTests();
  vi.useRealTimers();
});

/** Let promises settle and one round of timers and frames run. */
async function settle(ms = 0) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}
async function mount(node: preact.ComponentChild) {
  act(() => render(node, host));
  await settle();
}
const stack = () => host.querySelector<HTMLElement>(".mini-icon-stack");
const images = () => [...host.querySelectorAll("img")];
const layers = () => [...host.querySelectorAll<HTMLElement>(".mini-icon-layer")];
async function fire(type: string, init: Record<string, unknown> = {}) {
  act(() => { host.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), init)); });
  await settle(20);
}
/** Run the idle wait so the layers are asked for and answered. */
const idle = () => settle(250);

describe("layerSrc", () => {
  it("puts the layer number after the path and before the query", () => {
    expect(layerSrc("/api/v1/apps/a/icon?v=3", 1)).toBe("/api/v1/apps/a/icon/1?v=3");
    expect(layerSrc("/api/v1/apps/a/icon", 0)).toBe("/api/v1/apps/a/icon/0");
  });
});

describe("IconStack", () => {
  it("at rest draws exactly one image, the flat icon", async () => {
    await mount(<IconStack flat={FLAT} layers={LAYERS} size={44} />);
    await idle();
    expect(images().map((i) => i.getAttribute("src"))).toEqual([FLAT]);
  });

  it("asks for the layers in idle time, not on mount", async () => {
    await mount(<IconStack flat={FLAT} layers={LAYERS} size={44} />);
    expect(asked).toEqual([]);
    await idle();
    expect(asked).toEqual(LAYERS);
  });

  it("on hover mounts one image per layer, back first, each knowing its place", async () => {
    await mount(<IconStack flat={FLAT} layers={LAYERS} size={44} />);
    await idle();
    await fire("pointerenter");
    expect(layers().map((l) => l.getAttribute("src"))).toEqual(LAYERS);
    expect(layers().map((l) => l.style.getPropertyValue("--i"))).toEqual(["0", "1", "2"]);
    expect(stack()?.style.getPropertyValue("--n")).toBe("3");
    expect(stack()?.className).toContain("is-live");
    expect(stack()?.className).toContain("is-lifted");
  });

  it("lifts on keyboard focus the same way", async () => {
    await mount(<IconStack flat={FLAT} layers={LAYERS} size={44} />);
    await idle();
    act(() => host.focus());
    await settle(20);
    expect(layers()).toHaveLength(3);
    expect(stack()?.className).toContain("is-lifted");
    act(() => host.blur());
    await settle(20);
    expect(stack()?.className).not.toContain("is-lifted");
  });

  it("does not lift for focus that a click gave", async () => {
    await mount(<IconStack flat={FLAT} layers={LAYERS} size={44} />);
    await idle();
    host.matches = () => false;
    await fire("focusin");
    expect(layers()).toHaveLength(0);
  });

  it("after the pointer leaves it settles back to the one flat image", async () => {
    await mount(<IconStack flat={FLAT} layers={LAYERS} size={44} />);
    await idle();
    await fire("pointerenter");
    await fire("pointerleave");
    expect(stack()?.className).not.toContain("is-lifted");
    expect(layers()).toHaveLength(3);
    await settle(400);
    expect(images()).toHaveLength(1);
    expect(stack()?.className).not.toContain("is-live");
  });

  it("squeezes while pressed", async () => {
    await mount(<IconStack flat={FLAT} layers={LAYERS} size={44} />);
    await idle();
    await fire("pointerenter");
    await fire("pointerdown");
    expect(stack()?.className).toContain("is-pressed");
    await fire("pointerup");
    expect(stack()?.className).not.toContain("is-pressed");
  });

  it("leans toward the pointer, within -1 to 1", async () => {
    await mount(<IconStack flat={FLAT} layers={LAYERS} size={44} />);
    await idle();
    const el = stack();
    if (!el) throw new Error("no stack");
    el.getBoundingClientRect = () => ({ left: 100, top: 100, width: 40, height: 40, right: 140, bottom: 140, x: 100, y: 100, toJSON: () => ({}) });
    await fire("pointerenter");
    await fire("pointermove", { clientX: 130, clientY: 100 });
    expect(el.style.getPropertyValue("--lean-x")).toBe("0.500");
    expect(el.style.getPropertyValue("--lean-y")).toBe("-1.000");
    await fire("pointermove", { clientX: 900, clientY: 120 });
    expect(el.style.getPropertyValue("--lean-x")).toBe("1.000");
  });

  it("plays the open spring once, on the layers", async () => {
    await mount(<IconStack flat={FLAT} layers={LAYERS} size={44} play="open" />);
    await idle();
    expect(stack()?.className).toContain("is-opening");
    expect(layers()).toHaveLength(3);
    await settle(1300);
    expect(stack()?.className).not.toContain("is-opening");
    expect(images()).toHaveLength(1);
    await mount(<IconStack flat={FLAT} layers={LAYERS} size={44} play="open" />);
    await settle(300);
    expect(stack()?.className).not.toContain("is-opening");
  });

  it("remembers a layer that fails: one piece, and it is not asked for again", async () => {
    broken.add(LAYERS[1] ?? "");
    await mount(<IconStack flat={FLAT} layers={LAYERS} size={44} />);
    await idle();
    await fire("pointerenter");
    expect(layers()).toHaveLength(0);
    expect(stack()?.className).toContain("is-lively");
    const before = asked.length;
    act(() => render(null, host));
    await mount(<IconStack flat={FLAT} layers={LAYERS} size={44} />);
    await idle();
    expect(asked).toHaveLength(before);
    expect(stack()?.className).toContain("is-lively");
  });

  it("moves as one piece when it has no layers, or only one", async () => {
    await mount(<IconStack flat={FLAT} size={44} />);
    await idle();
    await fire("pointerenter");
    expect(images()).toHaveLength(1);
    expect(stack()?.className).toContain("is-lively");
    await mount(<IconStack flat={FLAT} layers={LAYERS.slice(0, 1)} size={44} />);
    await idle();
    await fire("pointerenter");
    expect(images()).toHaveLength(1);
    expect(asked).toEqual([]);
  });

  it("under reduced motion mounts no layers, asks for none and does not lean", async () => {
    applyMotion("reduced");
    await mount(<IconStack flat={FLAT} layers={LAYERS} size={44} play="open" />);
    await idle();
    await fire("pointerenter");
    await fire("pointermove", { clientX: 5, clientY: 5 });
    expect(asked).toEqual([]);
    expect(images()).toHaveLength(1);
    expect(stack()?.className).toBe("mini-icon-stack is-still");
    expect(stack()?.style.getPropertyValue("--lean-x")).toBe("");
  });

  it("stops listening and clears its timers when it goes away mid-lift", async () => {
    const off = vi.spyOn(host, "removeEventListener");
    await mount(<IconStack flat={FLAT} layers={LAYERS} size={44} />);
    await idle();
    await fire("pointerenter");
    act(() => render(null, host));
    expect(off.mock.calls.map((c) => c[0]).sort()).toEqual(
      ["focusin", "focusout", "pointercancel", "pointerdown", "pointerenter", "pointerleave", "pointermove", "pointerup"],
    );
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("AppIcon", () => {
  it("below 28 px is one plain image that listens to nothing", async () => {
    const on = vi.spyOn(host, "addEventListener");
    await mount(<AppIcon src={FLAT} size={16} layers={LAYERS} />);
    await idle();
    await fire("pointerenter");
    expect(stack()).toBeNull();
    expect(images()).toHaveLength(1);
    expect(on).not.toHaveBeenCalled();
    expect(asked).toEqual([FLAT]);
  });

  it("from 28 px up comes apart on hover", async () => {
    await mount(<AppIcon src={FLAT} size={28} layers={LAYERS} />);
    await idle();
    await fire("pointerenter");
    expect(layers()).toHaveLength(3);
  });

  it("shows the fallback glyph when the icon itself does not load", async () => {
    broken.add(FLAT);
    await mount(<AppIcon src={FLAT} size={44} layers={LAYERS} />);
    await idle();
    expect(images()).toHaveLength(0);
    expect(host.querySelector("svg")).not.toBeNull();
  });
});
