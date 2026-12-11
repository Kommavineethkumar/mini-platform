// @vitest-environment happy-dom
// The reply that is streaming flows in a few characters per frame instead of jumping with each burst of tokens (ui/flow.ts).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextShown, useFlowedText } from "../src/ui/flow";

describe("nextShown", () => {
  it("reveals a little when little is waiting and more when a lot is", () => {
    expect(nextShown("abcdefghij", 0)).toBe(2);
    expect(nextShown("x".repeat(1000), 0)).toBe(48);
    expect(nextShown("x".repeat(200), 0)).toBe(20);
  });
  it("stops at the end and never splits a surrogate pair", () => {
    expect(nextShown("abc", 2)).toBe(3);
    expect(nextShown("abc", 3)).toBe(3);
    expect(nextShown("a😀b", 0)).toBe(3);
  });
});

describe("useFlowedText", () => {
  let frames: FrameRequestCallback[] = [];
  beforeEach(() => {
    frames = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
  });
  afterEach(() => { vi.unstubAllGlobals(); document.documentElement.removeAttribute("data-motion"); document.body.innerHTML = ""; });

  const Probe = ({ text, live }: { text: string; live: boolean }) => <p>{useFlowedText(text, live)}</p>;
  const mount = (text: string, live: boolean) => {
    const el = document.createElement("div");
    document.body.append(el);
    act(() => render(<Probe text={text} live={live} />, el));
    return { el, set: (t: string, l = live) => act(() => render(<Probe text={t} live={l} />, el)), out: () => el.textContent };
  };
  const tick = () => act(() => { const run = frames.splice(0); for (const f of run) f(0); });

  it("shows what is already there at once, then flows the part that arrives", () => {
    const m = mount("Hello", true);
    expect(m.out()).toBe("Hello");
    m.set("Hello, world of streaming");
    expect(m.out()).toBe("Hello");
    tick();
    expect(m.out()).toBe("Hello, ");
    for (let i = 0; i < 20; i++) tick();
    expect(m.out()).toBe("Hello, world of streaming");
  });
  it("flushes what is left the moment the run stops writing", () => {
    const m = mount("a", true);
    m.set("a long burst of text");
    expect(m.out()).toBe("a");
    m.set("a long burst of text", false);
    expect(m.out()).toBe("a long burst of text");
  });
  it("shows everything at once when reduced motion is on", () => {
    document.documentElement.setAttribute("data-motion", "reduced");
    const m = mount("a", true);
    m.set("a long burst of text");
    expect(m.out()).toBe("a long burst of text");
    expect(frames).toHaveLength(0);
  });
  it("shows replaced text at once", () => {
    const m = mount("first draft", true);
    m.set("something else entirely");
    tick();
    expect(m.out()).toBe("something else entirely");
  });
});
