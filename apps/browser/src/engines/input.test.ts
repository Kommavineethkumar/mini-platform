import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InputQueue, buttonName, isAppShortcut, keyEvent, modifiers, mouseEvent, toPage, wheelEvent, type InputEvent } from "./input";

const mods = (o: Partial<Record<"altKey" | "ctrlKey" | "metaKey" | "shiftKey", boolean>> = {}) => ({ altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...o });

describe("input mapping (from the Chromium spike)", () => {
  it("packs modifiers like CDP: Alt 1, Ctrl 2, Meta 4, Shift 8", () => {
    expect(modifiers(mods())).toBe(0);
    expect(modifiers(mods({ altKey: true, shiftKey: true }))).toBe(9);
    expect(modifiers(mods({ ctrlKey: true, metaKey: true }))).toBe(6);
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
    const k = (key: string, over: Record<string, unknown> = {}) => keyEvent("down", { ...mods(), key, code: "x", keyCode: 0, ...over } as any);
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
    expect(sent[0]!.map((e) => (e.type === "mouse" ? `${e.action}${e.x}` : `wheel${(e as any).deltaY}`))).toEqual(["move3", "down1", "wheel30", "move9"]);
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
  ])("keeps $key in the Browser", (event) => expect(isAppShortcut({ ...mods(), ...event })).toBe(true));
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
