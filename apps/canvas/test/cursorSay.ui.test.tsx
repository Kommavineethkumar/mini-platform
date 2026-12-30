// @vitest-environment happy-dom
// Cursor chat (Labs, cursorSay.ts, SayBubble.tsx): the words that ride beside a pointer, what travels in presence, and
// the composer's keys: typing sends as you go, Enter lets go and lingers, Mod+Enter keeps a sticky, Escape takes it down.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isApplePlatform } from "@mini/kit";
import { render } from "preact";
import { act } from "preact/test-utils";
import { liveOf } from "../src/collab";
import { SAY_FADE_MS, SAY_LINGER_MS, SAY_MAX, cleanSay, cursorSayLab, hueOfId, liveSay, sayClearRect, sayStickyRect } from "../src/cursorSay";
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
  it("keeps a note beside the ones at the pointer, never over them", () => {
    const own = { x: 0, y: 0, w: 160, h: 160 };
    expect(sayClearRect(own, [{ x: 400, y: 0, w: 160, h: 160 }])).toBe(own);
    expect(sayClearRect(own, [{ x: -60, y: 0, w: 160, h: 160 }])).toEqual({ ...own, x: 116 });
    // A row of three: the nearest free place is over or under it, and it touches none of them.
    const row = [-184, 0, 184].map((x) => ({ x, y: 10, w: 160, h: 160 })), at = sayClearRect(own, row);
    expect(row.every((r) => at.y + at.h <= r.y || at.y >= r.y + r.h)).toBe(true);
  });
  it("lets the pointer through its field, and comes in at its place, so the writer's pointer never leaves the board", () => {
    const css = readFileSync(join(__dirname, "..", "src", "styles.css"), "utf8");
    expect(/^\.canvas-app input\.say-input \{([^}]*)\}/m.exec(css)?.[1]).not.toMatch(/pointer-events/);
    expect(/^\.canvas-app \.say-bubble \{([^}]*)\}/m.exec(css)?.[1]).toMatch(/pointer-events: none/);
    expect(/@keyframes canvas-say-in \{(.*)\}/.exec(css)?.[1]).not.toMatch(/scale/);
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
  const key = (k: string, mod = false) => act(() => { must(field(), "field").dispatchEvent(new KeyboardEvent("keydown", { key: k, ctrlKey: mod, bubbles: true, cancelable: true })); });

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

  it("discloses live sharing before typing and describes Escape and the deliberate sticky shortcut", () => {
    const { handle, send, keep } = mount();
    const cue = () => host.querySelector<HTMLElement>(".say-draft-cue");
    expect(cue()).toBeNull();
    act(() => { must(handle.current, "handle").open(); });
    const input = must(field(), "field");
    const [noticeId, keysId] = (input.getAttribute("aria-describedby") ?? "").split(" ");
    expect(noticeId && keysId).toBeTruthy();
    expect(cue()?.textContent).toBe("Shared as you type");
    expect(cue()?.id).toBe(noticeId);
    expect(document.getElementById(must(keysId, "keys ID"))?.textContent).toBe(
      `Escape hides the bubble but does not take back words already seen. ${isApplePlatform() ? "Ctrl+Enter or Command+Enter" : "Ctrl+Enter"} tries to keep a sticky note.`,
    );
    expect(host.querySelector("[aria-live]")).toBeNull();
    expect(document.activeElement).toBe(input);
    expect(send).not.toHaveBeenCalled();
    expect(keep).not.toHaveBeenCalled();

    type("draft");
    expect(cue()?.id).toBe(noticeId);
    expect(send).toHaveBeenLastCalledWith({ text: "draft", done: false });
    key("Escape");
    expect(cue()).toBeNull();
    expect(send).toHaveBeenLastCalledWith(null);
    expect(keep).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(canvas);
  });

  it("keeps a corner editor and sharing cue visible without moving a deliberate sticky's pointer", () => {
    const { handle, send, keep } = mount();
    Object.defineProperties(canvas, { clientWidth: { value: 400 }, clientHeight: { value: 260 } });
    act(() => { canvas.dispatchEvent(new PointerEvent("pointermove", { clientX: 395, clientY: 255, bubbles: true })); });
    act(() => { must(handle.current, "handle").open(); });
    const input = must(field(), "field"), cue = must(host.querySelector<HTMLElement>(".say-draft-cue"), "sharing cue");
    Object.defineProperties(input, { offsetWidth: { value: 180 }, offsetHeight: { value: 28 } });
    Object.defineProperty(cue, "offsetWidth", { value: 95 });
    type("Keep the true spot");
    expect(input.style.transform).toBe("translate(207px, 219px)");
    expect(cue.style.transform).toContain("translate(207px, max(0px");
    expect(document.activeElement).toBe(input);
    expect(send).toHaveBeenLastCalledWith({ text: "Keep the true spot", done: false });
    key("Enter", true);
    expect(keep).toHaveBeenCalledExactlyOnceWith("Keep the true spot", { x: 395, y: 255 });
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

  it("takes the bubble down when it unmounts", () => {
    const { handle, send } = mount();
    act(() => { must(handle.current, "handle").open(); });
    type("bye");
    act(() => { render(null, host); });
    expect(send).toHaveBeenLastCalledWith(null);
  });
});
