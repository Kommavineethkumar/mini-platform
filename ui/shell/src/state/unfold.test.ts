import { afterEach, describe, expect, it, vi } from "vitest";
import { labUnfold, labsKnown } from "./labSignals";
import { UNFOLD_KEY, dockNote, mirrorUnfold, playUnfold, startUnfold, warmHex, type DockNote } from "./unfold";

function memory() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); }, m };
}

afterEach(() => {
  labsKnown.value = false;
  labUnfold.value = false;
  delete (globalThis as { __MINI_UNFOLD__?: unknown }).__MINI_UNFOLD__;
});

describe("Unfold's copy of the switch", () => {
  it("writes 1 while on and nothing while off", () => {
    const s = memory();
    mirrorUnfold(true, s);
    expect(s.m.get(UNFOLD_KEY)).toBe("1");
    mirrorUnfold(false, s);
    expect(s.m.has(UNFOLD_KEY)).toBe(false);
  });

  it("survives a storage that throws", () => {
    const bad = { getItem: () => null, setItem: () => { throw new Error("full"); }, removeItem: () => { throw new Error("no"); } };
    expect(() => { mirrorUnfold(true, bad); mirrorUnfold(false, bad); }).not.toThrow();
    expect(() => { mirrorUnfold(true, undefined); }).not.toThrow();
  });
});

describe("startUnfold", () => {
  it("waits for the switches, copies the first read without playing, then plays when turned on", () => {
    const s = memory();
    const play = vi.fn(() => true);
    labUnfold.value = true;
    const stop = startUnfold(s, play);
    expect(s.m.has(UNFOLD_KEY)).toBe(false); // the host has not answered yet
    labsKnown.value = true;
    expect(s.m.get(UNFOLD_KEY)).toBe("1");
    expect(play).not.toHaveBeenCalled(); // the launch already played from the copy, or did not
    labUnfold.value = false;
    expect(s.m.has(UNFOLD_KEY)).toBe(false);
    labUnfold.value = true;
    expect(play).toHaveBeenCalledTimes(1);
    expect(s.m.get(UNFOLD_KEY)).toBe("1");
    stop();
  });

  it("starts once until stopped", () => {
    const a = vi.fn(() => true), b = vi.fn(() => true);
    const stop = startUnfold(memory(), a);
    startUnfold(memory(), b)();
    labsKnown.value = true;
    labUnfold.value = true;
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).not.toHaveBeenCalled();
    stop();
  });
});

describe("the note for the desktop's opening from the Dock", () => {
  it("carries the switch, the motion setting and the theme's warm colour as #rrggbb", () => {
    expect(warmHex(" #FC9E3D ")).toBe("#fc9e3d");
    expect(warmHex("#f93")).toBe("#ff9933");
    expect(warmHex("rgb(1, 2, 3)")).toBeUndefined();
    expect(warmHex(undefined)).toBeUndefined();
    expect(dockNote(true, "system", "#fc9e3d")).toEqual({ type: "window", op: "unfold", on: true, motion: "system", warm: "#fc9e3d" });
    expect(dockNote(false, "off", "")).toEqual({ type: "window", op: "unfold", on: false, motion: "off" });
  });

  it("is sent once the switches are known, again when the switch changes, and not twice for the same", () => {
    vi.useFakeTimers();
    const sent: DockNote[] = [];
    const stop = startUnfold(memory(), () => true, (n) => sent.push(n), () => "#123456");
    vi.runAllTimers();
    expect(sent).toEqual([]); // the host has not answered
    labsKnown.value = true;
    vi.runAllTimers();
    expect(sent).toEqual([{ type: "window", op: "unfold", on: false, motion: "system", warm: "#123456" }]);
    labUnfold.value = true;
    vi.runAllTimers();
    expect(sent.at(-1)?.on).toBe(true);
    labUnfold.value = false;
    labUnfold.value = false;
    vi.runAllTimers();
    expect(sent.length).toBe(3);
    stop();
    vi.useRealTimers();
  });

  it("on a Mac desktop, turning the switch on asks the desktop to play it from the Dock, not the page", () => {
    vi.useFakeTimers();
    const sent: DockNote[] = [];
    const play = vi.fn(() => true);
    const stop = startUnfold(memory(), play, (n) => sent.push(n), () => "#123456", () => true);
    labsKnown.value = true;
    vi.runAllTimers();
    expect(sent.at(-1)?.play).toBeUndefined(); // the first read only copies the switch
    labUnfold.value = true;
    vi.runAllTimers();
    expect(play).not.toHaveBeenCalled();
    expect(sent.at(-1)).toEqual({ type: "window", op: "unfold", on: true, motion: "system", warm: "#123456", play: true });
    stop();
    vi.useRealTimers();
  });
});

describe("playUnfold", () => {
  it("calls the page's player and is false without one", () => {
    expect(playUnfold()).toBe(false);
    (globalThis as { __MINI_UNFOLD__?: unknown }).__MINI_UNFOLD__ = () => true;
    expect(playUnfold()).toBe(true);
    (globalThis as { __MINI_UNFOLD__?: unknown }).__MINI_UNFOLD__ = () => { throw new Error("x"); };
    expect(playUnfold()).toBe(false);
  });
});
