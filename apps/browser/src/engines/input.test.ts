import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InputQueue, SCROLL_END_MS, ScrollGesture, agentStorageShortcut, backToPinShortcut, buttonName, findInTabsShortcut, inspectShortcut, isAppShortcut, keyEvent, markdownLinkShortcut, modifiers, mouseEvent, newTabInGroupShortcut, readLaterShortcut, sendPageShortcut, toPage, wheelEvent, type InputEvent, type ScrollMark } from "./input";

const mods = (o: Partial<Record<"altKey" | "ctrlKey" | "metaKey" | "shiftKey", boolean>> = {}) => ({ altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...o });

describe("Read page later (⇧⌘B)", () => {
  const press = (key: string, code: string, mods: Partial<Record<"metaKey" | "ctrlKey" | "shiftKey" | "altKey", boolean>>) => ({ key, code, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...mods });
  it("is the Browser's, by the letter typed, and ⌘B and Ctrl+Alt+Shift+B stay the page's", () => {
    for (const mods of [{ metaKey: true, shiftKey: true }, { ctrlKey: true, shiftKey: true }]) {
      expect(readLaterShortcut(press("B", "KeyB", mods))).toBe(true);
      expect(isAppShortcut(press("B", "KeyB", mods))).toBe(true);
      expect(readLaterShortcut(press("И", "KeyB", mods))).toBe(true);
      expect(readLaterShortcut(press("X", "KeyB", mods))).toBe(false);
    }
    expect(isAppShortcut(press("b", "KeyB", { metaKey: true }))).toBe(false);
    expect(readLaterShortcut(press("B", "KeyB", { ctrlKey: true, altKey: true, shiftKey: true }))).toBe(false);
  });
});

describe("input mapping (from the Chromium spike)", () => {
  it("packs modifiers like CDP: Alt 1, Ctrl 2, Meta 4, Shift 8", () => {
    expect(modifiers(mods())).toBe(0);
    expect(modifiers(mods({ altKey: true, shiftKey: true }))).toBe(9);
    expect(modifiers(mods({ ctrlKey: true, metaKey: true }))).toBe(6);
  });
  it("counts a key that is let go as no longer held", () => {
    const up = (key: string, m = {}) => (keyEvent("up", { ...mods(m), key, code: `${key}Left`, keyCode: 0 }) as { modifiers: number }).modifiers;
    expect(up("Control", { ctrlKey: true })).toBe(0);
    expect(up("Shift", { ctrlKey: true, shiftKey: true })).toBe(2);
    expect((keyEvent("down", { ...mods({ ctrlKey: true }), key: "Control", code: "ControlLeft", keyCode: 17 }) as { modifiers: number }).modifiers).toBe(2);
  });
  it("names buttons", () => {
    expect([0, 1, 2, 3, 4, 9].map(buttonName)).toEqual(["left", "middle", "right", "back", "forward", "none"]);
  });
  it("maps clicks with a click count, and moves with the pressed button", () => {
    const down = mouseEvent("down", { ...mods(), button: 0, buttons: 1, detail: 2 }, { x: 10.4, y: 20.6 });
    expect(down).toEqual({ type: "mouse", action: "down", x: 10, y: 21, button: "left", buttons: 1, clickCount: 2, modifiers: 0 });
    expect(mouseEvent("up", { ...mods(), button: 2, buttons: 0, detail: 0 }, { x: 1, y: 1 })).toMatchObject({ button: "right", clickCount: 1 });
    expect(mouseEvent("move", { ...mods(), button: 0, buttons: 0, detail: 0 }, { x: 1, y: 1 })).toMatchObject({ button: "none", clickCount: 0 });
    expect(mouseEvent("move", { ...mods(), button: 0, buttons: 4, detail: 0 }, { x: 1, y: 1 })).toMatchObject({ button: "middle" });
  });
  it("turns wheel lines and pages into pixels", () => {
    expect(wheelEvent({ ...mods(), deltaX: 0, deltaY: 3, deltaMode: 1 }, { x: 5, y: 6 })).toEqual({ type: "wheel", x: 5, y: 6, deltaX: 0, deltaY: 120, modifiers: 0 });
    expect(wheelEvent({ ...mods({ shiftKey: true }), deltaX: 2, deltaY: 1, deltaMode: 0 }, { x: 0, y: 0 })).toMatchObject({ deltaX: 2, deltaY: 1, modifiers: 8 });
    expect(wheelEvent({ ...mods(), deltaX: 0, deltaY: 1, deltaMode: 2 }, { x: 0, y: 0 }).type).toBe("wheel");
  });
  it("converts canvas coordinates to page CSS pixels (the page is sized to the box, a 2x display changes nothing)", () => {
    const rect = { left: 100, top: 50, width: 400, height: 300 };
    expect(toPage(300, 200, rect, { width: 400, height: 300 })).toEqual({ x: 200, y: 150 });
    expect(toPage(300, 200, rect, { width: 800, height: 600 })).toEqual({ x: 400, y: 300 });
    expect(toPage(5, 5, { left: 0, top: 0, width: 0, height: 0 }, { width: 10, height: 10 })).toEqual({ x: 5, y: 5 });
  });
  it("sends text with a printable key and \\r with Enter; shortcuts and arrows carry no text", () => {
    const k = (key: string, over: Record<string, unknown> = {}) => keyEvent("down", { ...mods(), key, code: "x", keyCode: 0, ...over } as never);
    expect(k("a")).toMatchObject({ type: "key", action: "down", key: "a", keyCode: 65, text: "a" });
    expect(k("Enter")).toMatchObject({ text: "\r", keyCode: 13 });
    expect(k("ArrowLeft")).not.toHaveProperty("text");
    expect((k("ArrowLeft") as any).keyCode).toBe(37);
    expect(k("c", { ctrlKey: true })).not.toHaveProperty("text");
    expect(k("c", { metaKey: true, keyCode: 67 })).toMatchObject({ modifiers: 4, keyCode: 67 });
    expect(keyEvent("up", { ...mods(), key: "a", code: "KeyA", keyCode: 65 })).toEqual({ type: "key", action: "up", key: "a", code: "KeyA", keyCode: 65, modifiers: 0, repeat: false });
    expect(k("b", { repeat: true })).toMatchObject({ repeat: true });
  });
  it("keeps the Browser's own shortcuts", () => {
    expect(isAppShortcut({ ...mods({ metaKey: true }), key: "t" })).toBe(true);
    expect(isAppShortcut({ ...mods({ ctrlKey: true }), key: "L" })).toBe(true);
    expect(isAppShortcut({ ...mods({ metaKey: true }), key: "c" })).toBe(false);
    expect(isAppShortcut({ ...mods({ shiftKey: true }), key: "F3" })).toBe(true);
    expect(isAppShortcut({ ...mods({ ctrlKey: true }), key: "g" })).toBe(false);
    expect(isAppShortcut({ ...mods(), key: "t" })).toBe(false);
  });
});

describe("input queue", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const mv = (x: number): InputEvent => ({ type: "mouse", action: "move", x, y: 0, button: "none", buttons: 0, clickCount: 0, modifiers: 0 });
  const dn: InputEvent = { type: "mouse", action: "down", x: 1, y: 1, button: "left", buttons: 1, clickCount: 1, modifiers: 0 };
  const wl = (dy: number): InputEvent => ({ type: "wheel", x: 1, y: 1, deltaX: 0, deltaY: dy, modifiers: 0 });

  it("merges neighbouring moves and wheel steps, keeps order otherwise", async () => {
    const sent: InputEvent[][] = [];
    const q = new InputQueue(async (e) => { sent.push(e); });
    q.push(mv(1)); q.push(mv(2)); q.push(mv(3)); q.push(dn); q.push(wl(10)); q.push(wl(20)); q.push(mv(9));
    await q.flush();
    expect(sent).toHaveLength(1);
    expect(sent[0].map((e) => (e.type === "mouse" ? `${e.action}${e.x}` : `wheel${(e as any).deltaY}`))).toEqual(["move3", "down1", "wheel30", "move9"]);
  });
  it("sends on a timer when nobody flushes", async () => {
    const send = vi.fn(async () => {});
    const q = new InputQueue(send);
    q.push(dn);
    expect(send).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10);
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("keeps one request in flight and sends what piled up after it", async () => {
    let release: () => void = () => {};
    const calls: InputEvent[][] = [];
    const q = new InputQueue((e) => { calls.push(e); return new Promise<void>((r) => { release = r; }); });
    q.push(dn);
    const first = q.flush();
    q.push({ type: "text", text: "a" }); q.push({ type: "text", text: "b" });
    await q.flush(); // in flight: does nothing
    expect(calls).toHaveLength(1);
    release();
    await first;
    await vi.advanceTimersByTimeAsync(10);
    expect(calls).toHaveLength(2);
    expect(calls[1]).toEqual([{ type: "text", text: "a" }, { type: "text", text: "b" }]);
    release();
  });
  it("survives a failing host and caps the queue, losing moves before typing", async () => {
    const q = new InputQueue(async () => { throw new Error("gone"); }, 3);
    q.push(dn); q.push(mv(1)); q.push({ type: "text", text: "a" }); q.push({ type: "text", text: "b" });
    expect(q.pending).toBe(3);
    await expect(q.flush()).resolves.toBeUndefined();
    q.push(dn);
    q.clear();
    expect(q.pending).toBe(0);
  });
});

describe("scroll gesture signals", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const wl = (dy: number): InputEvent => ({ type: "wheel", x: 1, y: 1, deltaX: 0, deltaY: dy, modifiers: 0 });
  const dn: InputEvent = { type: "mouse", action: "down", x: 1, y: 1, button: "left", buttons: 1, clickCount: 1, modifiers: 0 };
  /** The scroll mark of every request, `-` for none, with how many events it carried. */
  const marks = (send: ReturnType<typeof vi.fn>) => send.mock.calls.map(([events, scroll]) => `${scroll ?? "-"}:${(events as InputEvent[]).length}`);

  it("ScrollGesture starts once and ends a quiet spell after the last step", () => {
    const onEnd = vi.fn();
    const g = new ScrollGesture(onEnd);
    expect(g.step()).toBe(true);
    vi.advanceTimersByTime(100);
    expect(g.step()).toBe(false);
    vi.advanceTimersByTime(SCROLL_END_MS - 1);
    expect(onEnd).not.toHaveBeenCalled();
    expect(g.active).toBe(true);
    vi.advanceTimersByTime(1);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(g.active).toBe(false);
    expect(g.step()).toBe(true); // a new gesture
    g.cancel();
    vi.advanceTimersByTime(SCROLL_END_MS * 2);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it("sends one start and one end for a long scroll, however many steps it has", async () => {
    const send = vi.fn(async (_events: InputEvent[], _scroll?: ScrollMark) => {});
    const q = new InputQueue(send);
    for (let i = 0; i < 60; i++) { q.push(wl(5)); await vi.advanceTimersByTimeAsync(16); }
    expect(send.mock.calls.filter(([, s]) => s === "start")).toHaveLength(1);
    expect(send.mock.calls.filter(([, s]) => s === "end")).toHaveLength(0);
    expect(send.mock.calls[0]?.[1]).toBe("start");
    await vi.advanceTimersByTimeAsync(SCROLL_END_MS + 10);
    const all = marks(send);
    expect(all.filter((m) => m.startsWith("start"))).toHaveLength(1);
    expect(all.at(-1)).toBe("end:0"); // the end goes alone once nothing else is queued
    expect(all.filter((m) => m.startsWith("end"))).toHaveLength(1);
  });

  it("starts with the request that carries the first step, and leaves other input unmarked", async () => {
    const send = vi.fn(async (_events: InputEvent[], _scroll?: ScrollMark) => {});
    const q = new InputQueue(send);
    q.push(dn);
    await q.flush();
    q.push(wl(10));
    await q.flush();
    await vi.advanceTimersByTimeAsync(SCROLL_END_MS + 10);
    expect(marks(send)).toEqual(["-:1", "start:1", "end:0"]);
    // A second gesture gets its own pair.
    q.push(wl(10));
    await vi.advanceTimersByTimeAsync(SCROLL_END_MS + 10);
    expect(marks(send)).toEqual(["-:1", "start:1", "end:0", "start:1", "end:0"]);
  });

  it("never sends an end before its start, even when the first request is slow", async () => {
    let release: () => void = () => {};
    const send = vi.fn((_events: InputEvent[], _scroll?: ScrollMark) => new Promise<void>((r) => { release = r; }));
    const q = new InputQueue(send);
    q.push(dn);
    void q.flush(); // in flight past the end of the gesture below
    q.push(wl(10));
    await vi.advanceTimersByTimeAsync(SCROLL_END_MS + 10);
    expect(marks(send)).toEqual(["-:1"]);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(marks(send)).toEqual(["-:1", "start:1"]);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(marks(send)).toEqual(["-:1", "start:1", "end:0"]);
    release();
  });

  it("ends an already quiet scroll when the canvas detaches before its buffered End is sent", async () => {
    let release: () => void = () => {};
    const send = vi.fn(async (_events: InputEvent[], _scroll?: ScrollMark) => {});
    send.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
    const q = new InputQueue(send);
    q.push(wl(10));
    void q.flush();
    await vi.advanceTimersByTimeAsync(SCROLL_END_MS);
    expect(marks(send)).toEqual(["start:1"]);
    q.clear(true);
    expect(marks(send)).toEqual(["start:1"]);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(marks(send)).toEqual(["start:1", "end:0"]);
  });

  it("keeps a scroll continuous when the canvas rebinds before a buffered End", async () => {
    let release: () => void = () => {};
    const send = vi.fn(async (_events: InputEvent[], _scroll?: ScrollMark) => {});
    send.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
    const q = new InputQueue(send);
    q.push(wl(10));
    void q.flush();
    q.clear(true);
    q.push(wl(15));
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(marks(send)).toEqual(["start:1", "-:1"]);
    await vi.advanceTimersByTimeAsync(SCROLL_END_MS + 10);
    expect(marks(send)).toEqual(["start:1", "-:1", "end:0"]);
  });

  it("ends a started gesture when the canvas is unbound, and forgets it when the surface closes", async () => {
    const send = vi.fn(async (_events: InputEvent[], _scroll?: ScrollMark) => {});
    const q = new InputQueue(send);
    q.push(wl(10));
    await q.flush();
    q.clear(true);
    expect(marks(send)).toEqual(["start:1", "end:0"]);
    await vi.advanceTimersByTimeAsync(SCROLL_END_MS + 10);
    expect(marks(send)).toHaveLength(2); // no second end from the timer
    q.push(wl(10));
    await q.flush();
    q.clear();
    await vi.advanceTimersByTimeAsync(SCROLL_END_MS + 10);
    expect(marks(send)).toEqual(["start:1", "end:0", "start:1"]);
  });
});

describe("native editing and Browser shortcuts", () => {
  it.each([
    ["a", "KeyA", false, "selectAll"], ["z", "KeyZ", false, "undo"], ["Z", "KeyZ", true, "redo"], ["y", "KeyY", false, "redo"],
  ])("maps command editing %s", (key, code, shiftKey, command) => {
    expect(keyEvent("down", { ...mods({ metaKey: true, shiftKey }), key, code, keyCode: 0 })).toMatchObject({ commands: [command] });
    expect(keyEvent("up", { ...mods({ metaKey: true, shiftKey }), key, code, keyCode: 0 })).not.toHaveProperty("commands");
  });
  it.each([
    { key: "F12" }, { key: "ˆ", code: "KeyI", metaKey: true, altKey: true }, { key: "I", code: "KeyI", ctrlKey: true, shiftKey: true },
    { key: "C", code: "KeyC", metaKey: true, shiftKey: true }, { key: "9", ctrlKey: true }, { key: "{", code: "BracketLeft", metaKey: true, shiftKey: true },
    { key: "ArrowLeft", altKey: true }, { key: "ArrowRight", metaKey: true },
    { key: "P", code: "KeyP", metaKey: true, shiftKey: true }, { key: "P", code: "KeyP", ctrlKey: true, shiftKey: true },
  ])("keeps $key in the Browser", (event) => expect(isAppShortcut({ ...mods(), ...event })).toBe(true));
  it("keeps Mod+Shift+P (pin) but leaves Mod+P, bare Shift+P and Mod+Alt+Shift+P to the page", () => {
    expect(isAppShortcut({ ...mods({ metaKey: true }), key: "p", code: "KeyP" })).toBe(false);
    expect(isAppShortcut({ ...mods({ shiftKey: true }), key: "P", code: "KeyP" })).toBe(false);
    expect(isAppShortcut({ ...mods({ metaKey: true, altKey: true, shiftKey: true }), key: "P", code: "KeyP" })).toBe(false);
  });
  it("keeps ⌥⌘K and Ctrl+Alt+K for Agent storage, and nothing near them", () => {
    const k = { key: "˚", code: "KeyK" };
    expect(agentStorageShortcut({ ...mods({ metaKey: true, altKey: true }), ...k })).toBe(true);
    expect(agentStorageShortcut({ ...mods({ ctrlKey: true, altKey: true }), ...k })).toBe(true);
    expect(isAppShortcut({ ...mods({ metaKey: true, altKey: true }), ...k })).toBe(true);
    expect(agentStorageShortcut({ ...mods({ metaKey: true }), ...k })).toBe(false);
    expect(agentStorageShortcut({ ...mods({ metaKey: true, altKey: true, shiftKey: true }), ...k })).toBe(false);
    expect(agentStorageShortcut({ ...mods({ altKey: true }), ...k })).toBe(false);
    expect(agentStorageShortcut({ ...mods({ ctrlKey: true, altKey: true }), ...k, getModifierState: (m: string) => m === "AltGraph" })).toBe(false);
    expect(agentStorageShortcut({ ...mods({ metaKey: true, altKey: true }), key: "j", code: "KeyJ" })).toBe(false);
  });
  it("keeps ⇧⌘C for Inspect Element and gives ⌥⇧⌘C and Ctrl+Alt+Shift+C to Copy as Markdown", () => {
    const c = { key: "Ç", code: "KeyC" };
    expect(inspectShortcut({ ...mods({ metaKey: true, shiftKey: true }), key: "C", code: "KeyC" })).toBe("pick");
    expect(inspectShortcut({ ...mods({ ctrlKey: true, shiftKey: true }), key: "C", code: "KeyC" })).toBe("pick");
    expect(inspectShortcut({ ...mods({ metaKey: true, shiftKey: true, altKey: true }), ...c })).toBeNull();
    expect(markdownLinkShortcut({ ...mods({ metaKey: true, shiftKey: true, altKey: true }), ...c })).toBe(true);
    expect(markdownLinkShortcut({ ...mods({ ctrlKey: true, shiftKey: true, altKey: true }), ...c })).toBe(true);
    expect(isAppShortcut({ ...mods({ metaKey: true, shiftKey: true, altKey: true }), ...c })).toBe(true);
    expect(markdownLinkShortcut({ ...mods({ metaKey: true, shiftKey: true }), ...c })).toBe(false);
    expect(markdownLinkShortcut({ ...mods({ metaKey: true, altKey: true }), ...c })).toBe(false);
    expect(markdownLinkShortcut({ ...mods({ shiftKey: true, altKey: true }), ...c })).toBe(false);
    expect(markdownLinkShortcut({ ...mods({ ctrlKey: true, shiftKey: true, altKey: true }), ...c, getModifierState: (m: string) => m === "AltGraph" })).toBe(false);
  });
  it("sends the page with ⌥⇧⌘S and Ctrl+Alt+Shift+S, and leaves ⇧⌘S and AltGr alone", () => {
    const s = { key: "Í", code: "KeyS" };
    for (const m of [{ metaKey: true }, { ctrlKey: true }]) {
      expect(sendPageShortcut({ ...mods({ ...m, shiftKey: true, altKey: true }), ...s })).toBe(true);
      expect(isAppShortcut({ ...mods({ ...m, shiftKey: true, altKey: true }), ...s })).toBe(true);
      expect(sendPageShortcut({ ...mods({ ...m, shiftKey: true }), ...s })).toBe(false);
    }
    expect(sendPageShortcut({ ...mods({ ctrlKey: true, shiftKey: true, altKey: true }), ...s, getModifierState: (m: string) => m === "AltGraph" })).toBe(false);
  });
  it("opens a tab in the group with ⌥⌘T on a Mac only, and keeps ⇧⌥⌘T for the closed window", () => {
    const t = { key: "†", code: "KeyT" };
    expect(newTabInGroupShortcut({ ...mods({ metaKey: true, altKey: true }), ...t })).toBe(true);
    expect(isAppShortcut({ ...mods({ metaKey: true, altKey: true }), ...t })).toBe(true);
    expect(newTabInGroupShortcut({ ...mods({ ctrlKey: true, altKey: true }), ...t })).toBe(false);
    expect(newTabInGroupShortcut({ ...mods({ metaKey: true }), ...t })).toBe(false);
    expect(newTabInGroupShortcut({ ...mods({ metaKey: true, altKey: true, shiftKey: true }), ...t })).toBe(false);
    expect(newTabInGroupShortcut({ ...mods({ metaKey: true, altKey: true }), key: "k", code: "KeyK" })).toBe(false);
  });
  it("goes back to the pinned page on ⌘Return and Ctrl+Return, never in a text field, while composing, or with other keys", () => {
    const enter = { key: "Enter", code: "Enter", target: document.body as EventTarget | null };
    expect(backToPinShortcut({ ...mods({ metaKey: true }), ...enter })).toBe(true);
    expect(backToPinShortcut({ ...mods({ ctrlKey: true }), ...enter })).toBe(true);
    expect(backToPinShortcut({ ...mods({ metaKey: true }), ...enter, target: null })).toBe(true);
    expect(backToPinShortcut({ ...mods(), ...enter })).toBe(false);
    expect(backToPinShortcut({ ...mods({ metaKey: true, shiftKey: true }), ...enter })).toBe(false);
    expect(backToPinShortcut({ ...mods({ metaKey: true, altKey: true }), ...enter })).toBe(false);
    expect(backToPinShortcut({ ...mods({ metaKey: true }), key: "Enter", target: document.body })).toBe(true);
    expect(backToPinShortcut({ ...mods({ metaKey: true }), ...enter, isComposing: true })).toBe(false);
    expect(backToPinShortcut({ ...mods({ metaKey: true }), ...enter, keyCode: 229 })).toBe(false);
    expect(backToPinShortcut({ ...mods({ metaKey: true }), ...enter, repeat: true })).toBe(false);
    for (const tag of ["input", "textarea", "select"]) {
      expect(backToPinShortcut({ ...mods({ metaKey: true }), ...enter, target: document.createElement(tag) }), tag).toBe(false);
    }
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    const inner = document.createElement("span");
    editable.append(inner);
    expect(backToPinShortcut({ ...mods({ metaKey: true }), ...enter, target: inner })).toBe(false);
    // Return has no key path from a focused native page, so it is not one of the keys the Browser keeps from the page.
    expect(isAppShortcut({ ...mods({ metaKey: true }), key: "Enter", code: "Enter" })).toBe(false);
  });
  it("chunks a large burst into requests no larger than 128 events", async () => {
    const send = vi.fn(async (_events: InputEvent[]) => {});
    const queue = new InputQueue(send, 600);
    for (let i = 0; i < 400; i++) queue.push({ type: "text", text: String(i) });
    await queue.flush();
    await vi.waitFor(() => expect(queue.sent).toBe(400));
    expect(send.mock.calls.map(([events]) => events.length)).toEqual([128, 128, 128, 16]);
    expect(send.mock.calls.flatMap(([events]) => events).map((e) => (e as { text: string }).text)).toEqual(Array.from({ length: 400 }, (_, i) => String(i)));
  });
});

describe("Find in all tabs", () => {
  it("is ⌥⌘F or Ctrl+Alt+F by the physical key, kept from the page, and never ⌘F, ⇧⌥⌘F or AltGr+F", () => {
    const f = { key: "ƒ", code: "KeyF" }, none = { altKey: false, ctrlKey: false, metaKey: false, shiftKey: false };
    for (const mod of [{ metaKey: true }, { ctrlKey: true }]) {
      expect(findInTabsShortcut({ ...none, ...mod, altKey: true, ...f })).toBe(true);
      expect(isAppShortcut({ ...none, ...mod, altKey: true, ...f })).toBe(true);
      expect(findInTabsShortcut({ ...none, ...mod, ...f })).toBe(false);
      expect(findInTabsShortcut({ ...none, ...mod, altKey: true, shiftKey: true, ...f })).toBe(false);
    }
    expect(findInTabsShortcut({ ...none, ctrlKey: true, altKey: true, ...f, getModifierState: (k) => k === "AltGraph" })).toBe(false);
  });
});
