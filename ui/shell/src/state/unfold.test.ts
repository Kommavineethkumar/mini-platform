import { afterEach, describe, expect, it, vi } from "vitest";
import { labUnfold, labsKnown } from "./labSignals";
import { UNFOLD_KEY, mirrorUnfold, playUnfold, startUnfold } from "./unfold";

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

describe("playUnfold", () => {
  it("calls the page's player and is false without one", () => {
    expect(playUnfold()).toBe(false);
    (globalThis as { __MINI_UNFOLD__?: unknown }).__MINI_UNFOLD__ = () => true;
    expect(playUnfold()).toBe(true);
    (globalThis as { __MINI_UNFOLD__?: unknown }).__MINI_UNFOLD__ = () => { throw new Error("x"); };
    expect(playUnfold()).toBe(false);
  });
});
