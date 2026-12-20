// @vitest-environment happy-dom
// Cursor chat (Labs, cursorSay.ts, SayBubble.tsx): the words that ride beside a pointer, what travels in presence, and
// the composer's keys: typing sends as you go, Enter lets go and lingers, Mod+Enter keeps a sticky, Escape takes it down.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { liveOf } from "../src/collab";
import { SAY_FADE_MS, SAY_LINGER_MS, SAY_MAX, cleanSay, cursorSayLab, hueOfId, liveSay, sayStickyRect } from "../src/cursorSay";
import { PeerSay, SAY_OFFSET, SayComposer, type SayHandle } from "../src/SayBubble";

/** The thing, or a failed test that names what was missing. */
function must<T>(v: T | null | undefined, what: string): T {
  if (v == null) throw new Error(`no ${what}`);
  return v;
}

describe("Cursor chat: the words", () => {
  it("is off unless the setting is exactly true", () => {
    expect(cursorSayLab(undefined)).toBe(false);
    expect(cursorSayLab({ labsCursorChat: "true" })).toBe(false);
    expect(cursorSayLab({ labsCursorChat: true })).toBe(true);
  });
  it("keeps one line, as typed, cut at its length", () => {
    expect(cleanSay("  hi\nthere\u0000\u200b friend")).toBe("hi there friend");
    expect(cleanSay("look ")).toBe("look ");
    expect([...cleanSay("é".repeat(SAY_MAX + 10))]).toHaveLength(SAY_MAX);
  });
  it("reads a peer's bubble only when presence carries words", () => {
    expect(liveSay({})).toBeNull();
    expect(liveSay({ live: { say: { text: 42 } } })).toBeNull();
    expect(liveSay({ live: { say: { text: "   " } } })).toBeNull();
    expect(liveSay({ live: { say: { text: "over here\n", done: "yes" } } })).toEqual({ text: "over here", done: false });
    expect(liveSay({ live: { say: { text: "done", done: true } } })).toEqual({ text: "done", done: true });
  });
  it("travels with a drag and a presentation in one live, and goes when nothing is left", () => {
    expect(liveOf({ say: { text: "hi", done: false } })).toEqual({ say: { text: "hi", done: false } });
    expect(liveOf({ present: { slide: null, index: 0 }, say: { text: "hi", done: true } })).toEqual({ present: { slide: null, index: 0 }, say: { text: "hi", done: true } });
    expect(liveOf({ say: null })).toBeNull();
  });
  it("wears the colour the SDK gives the id, and a kept bubble is a sticky centred on the pointer", () => {
    expect(hueOfId("abc")).toBe([..."abc"].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 0) % 8);
    expect(sayStickyRect({ x: 100, y: 50 }, { w: 160, h: 160 })).toEqual({ x: 20, y: -30, w: 160, h: 160 });
  });
});

describe("Cursor chat: on the stage", () => {
  let host: HTMLDivElement, canvas: HTMLCanvasElement;
  beforeEach(() => {
    vi.useFakeTimers();
    host = document.createElement("div");
    canvas = document.createElement("canvas");
    canvas.tabIndex = 0;
    document.body.append(canvas, host);
  });
  afterEach(() => { render(null, host); host.remove(); canvas.remove(); vi.useRealTimers(); });

  it("draws a peer's bubble beside their pointer in their colour, and starts the fade once they let go", () => {
    act(() => { render(<PeerSay peer={{ id: "p", hue: 11, live: { say: { text: "this one", done: false } } }} x={40} y={20} />, host); });
    const b = must(host.querySelector<HTMLElement>(".say-bubble"), "bubble");
    expect(b.textContent).toBe("this one");
    expect(b.dataset.peerHue).toBe("3");
    expect(b.getAttribute("aria-hidden")).toBe("true");
    expect(b.style.transform).toBe(`translate(${40 + SAY_OFFSET.x}px, ${20 + SAY_OFFSET.y}px)`);
    expect(b.hasAttribute("data-done")).toBe(false);
    act(() => { render(<PeerSay peer={{ id: "p", hue: 11, live: { say: { text: "this one", done: true } } }} x={40} y={20} />, host); });
    const d = must(host.querySelector<HTMLElement>(".say-bubble"), "bubble");
    expect(d.hasAttribute("data-done")).toBe(true);
    expect(d.style.animationDelay).toBe(`${SAY_LINGER_MS}ms`);
    act(() => { render(<PeerSay peer={{ id: "p", hue: 1 }} x={0} y={0} />, host); });
    expect(host.querySelector(".say-bubble")).toBeNull();
  });

  const mount = (keep = vi.fn(() => true)) => {
    const handle: { current: SayHandle | null } = { current: null };
    const send = vi.fn();
    act(() => { render(<SayComposer handle={handle} canvasRef={{ current: canvas }} hue={2} send={send} keep={keep} />, host); });
    return { handle, send, keep };
  };
  const field = () => host.querySelector<HTMLInputElement>("input.say-input");
  const type = (text: string) => act(() => { const f = must(field(), "field"); f.value = text; f.dispatchEvent(new Event("input", { bubbles: true })); });
  const key = (k: string, mod = false, options: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent("keydown", { key: k, ctrlKey: mod, bubbles: true, cancelable: true, ...options });
    act(() => { must(field(), "field").dispatchEvent(e); });
    return e;
  };

  it("opens at the pointer, sends as you type, and lets go on Enter: it lingers, fades, and is taken down", () => {
    const { handle, send } = mount();
    act(() => { canvas.dispatchEvent(new PointerEvent("pointermove", { clientX: 30, clientY: 40, bubbles: true })); });
    expect(field()).toBeNull();
    let opened = false;
    act(() => { opened = must(handle.current, "handle").open(); });
    expect(opened).toBe(true);
    expect(document.activeElement).toBe(field());
    expect(must(field(), "field").style.transform).toBe(`translate(${30 + SAY_OFFSET.x}px, ${40 + SAY_OFFSET.y}px)`);
    type("look at this");
    expect(send).toHaveBeenLastCalledWith({ text: "look at this", done: false });
    // It rides with the pointer while open.
    act(() => { canvas.dispatchEvent(new PointerEvent("pointermove", { clientX: 50, clientY: 60, bubbles: true })); });
    expect(must(field(), "field").style.transform).toBe(`translate(${50 + SAY_OFFSET.x}px, ${60 + SAY_OFFSET.y}px)`);
    key("Enter");
    expect(send).toHaveBeenLastCalledWith({ text: "look at this", done: true });
    expect(field()).toBeNull();
    expect(host.querySelector(".say-bubble[data-done]")?.textContent).toBe("look at this");
    act(() => { vi.advanceTimersByTime(SAY_LINGER_MS + SAY_FADE_MS); });
    expect(send).toHaveBeenLastCalledWith(null);
    expect(host.querySelector(".say-bubble")).toBeNull();
  });

  it("Escape and an empty Enter take it down; clearing the words withdraws them", () => {
    const { handle, send } = mount();
    act(() => { must(handle.current, "handle").open(); });
    type("hm");
    type("");
    expect(send).toHaveBeenLastCalledWith(null);
    key("Enter");
    expect(field()).toBeNull();
    act(() => { must(handle.current, "handle").open(); });
    type("never mind");
    key("Escape");
    expect(send).toHaveBeenLastCalledWith(null);
    expect(host.querySelector(".say-bubble")).toBeNull();
  });

  it("returns from an owned empty Enter without sending text or stealing newer focus", () => {
    const { handle, send, keep } = mount();
    const outside = document.createElement("button");
    outside.textContent = "Elsewhere";
    document.body.append(outside);
    const open = () => {
      canvas.focus();
      act(() => { must(handle.current, "handle").open(); });
      const input = must(field(), "empty composer");
      expect(input.value).toBe("");
      expect(document.activeElement).toBe(input);
      return input;
    };
    try {
      open();
      key("Escape");
      expect(field()).toBeNull();
      expect(document.activeElement).toBe(canvas);
      expect(send).toHaveBeenLastCalledWith(null);

      open();
      // Even a synchronous focus move triggered during cleanup supersedes the old composer.
      send.mockImplementationOnce(() => { outside.focus(); });
      expect(key("Enter").defaultPrevented).toBe(true);
      expect(field()).toBeNull();
      expect(document.activeElement).toBe(outside);

      const owned = open();
      expect(key("Enter", false, { isComposing: true }).defaultPrevented).toBe(false);
      expect(field()).toBe(owned);
      expect(document.activeElement).toBe(owned);
      expect(send.mock.calls).toEqual([[null], [null]]);
      expect(key("Enter").defaultPrevented).toBe(true);
      expect(field()).toBeNull();
      expect(owned.isConnected).toBe(false);
      expect(canvas.isConnected).toBe(true);
      expect(send.mock.calls).toEqual([[null], [null], [null]]);
      expect(keep).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(canvas);
    } finally {
      outside.remove();
    }
  });

  it("Mod+Enter keeps the words as a sticky at the pointer; where the board cannot take it, Enter's linger instead", () => {
    const keep = vi.fn(() => true);
    const { handle, send } = mount(keep);
    act(() => { canvas.dispatchEvent(new PointerEvent("pointermove", { clientX: 10, clientY: 20, bubbles: true })); });
    act(() => { must(handle.current, "handle").open(); });
    type("ship it");
    key("Enter", true);
    expect(keep).toHaveBeenCalledWith("ship it", { x: 10, y: 20 });
    expect(send).toHaveBeenLastCalledWith(null);
    expect(host.querySelector(".say-bubble")).toBeNull();
    keep.mockReturnValue(false);
    act(() => { must(handle.current, "handle").open(); });
    type("read only");
    key("Enter", true);
    expect(send).toHaveBeenLastCalledWith({ text: "read only", done: true });
  });

  it("lets an IME handle composing Escape without closing or withdrawing the draft", () => {
    const { handle, send, keep } = mount();
    act(() => { must(handle.current, "handle").open(); });
    type("入力中");
    const composing = key("Escape", false, { isComposing: true });
    expect(field()?.value).toBe("入力中");
    expect(composing.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(field());
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenLastCalledWith({ text: "入力中", done: false });
    expect(keep).not.toHaveBeenCalled();

    key("Escape");
    expect(field()).toBeNull();
    expect(send).toHaveBeenLastCalledWith(null);
    expect(document.activeElement).toBe(canvas);
    expect(keep).not.toHaveBeenCalled();
  });

  it("does not turn a legacy IME Mod+Enter into a sticky, but a deliberate press still keeps it once", () => {
    const { handle, send, keep } = mount();
    act(() => { must(handle.current, "handle").open(); });
    type("完成");
    const composing = key("Enter", true, { keyCode: 229, isComposing: false });
    expect(composing.keyCode).toBe(229);
    expect(keep).not.toHaveBeenCalled();
    expect(field()?.value).toBe("完成");
    expect(composing.defaultPrevented).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenLastCalledWith({ text: "完成", done: false });

    key("Enter", true);
    expect(keep).toHaveBeenCalledExactlyOnceWith("完成", { x: 0, y: 0 });
    expect(field()).toBeNull();
    expect(send).toHaveBeenLastCalledWith(null);
  });

  it("takes the bubble down when it unmounts", () => {
    const { handle, send } = mount();
    act(() => { must(handle.current, "handle").open(); });
    type("bye");
    act(() => { render(null, host); });
    expect(send).toHaveBeenLastCalledWith(null);
  });
});
