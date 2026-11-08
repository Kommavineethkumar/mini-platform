import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bufferTail, debounce } from "../src/live";
import { watchDpr } from "../src/dpr";
import { fontsReady } from "../src/fonts";
import { FIND_CLOSED, findLabel } from "../src/FindBar";

const fakeBuf = (lines: string[]) => ({ length: lines.length, getLine: (i: number) => (lines[i] === undefined ? undefined : { translateToString: () => lines[i]!.replace(/\s+$/, "") }) });

describe("bufferTail", () => {
  it("returns the last lines without reading the whole scrollback", () => {
    const lines = Array.from({ length: 10000 }, (_, i) => `line ${i}`).concat(["", "", ""]);
    let reads = 0;
    const buf = { length: lines.length, getLine: (i: number) => { reads++; return { translateToString: () => lines[i]! }; } };
    expect(bufferTail(buf, 3)).toBe("line 9997\nline 9998\nline 9999");
    expect(reads).toBeLessThan(20);
  });
  it("handles short and empty buffers", () => {
    expect(bufferTail(fakeBuf(["a", "b"]), 200)).toBe("a\nb");
    expect(bufferTail(fakeBuf([]), 5)).toBe("");
    expect(bufferTail(fakeBuf(["", "  ", ""]), 5)).toBe("");
  });
  it("keeps blank lines inside the tail", () => {
    expect(bufferTail(fakeBuf(["a", "", "b", "", ""]), 3)).toBe("a\n\nb");
  });
});

describe("debounce", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  it("runs once after the burst settles", () => {
    const fn = vi.fn();
    const d = debounce(fn, 60, 250);
    for (let i = 0; i < 10; i++) { d(); vi.advanceTimersByTime(20); }
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60);
    expect(fn).toHaveBeenCalledTimes(1);
  });
  it("still fires during a long drag (max wait)", () => {
    const fn = vi.fn();
    const d = debounce(fn, 60, 250);
    for (let i = 0; i < 40; i++) { d(); vi.advanceTimersByTime(30); } // 1.2 s of continuous resizing
    expect(fn.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(fn.mock.calls.length).toBeLessThan(10);
  });
  it("cancel and flush", () => {
    const fn = vi.fn();
    const d = debounce(fn, 60);
    d(); d.cancel(); vi.advanceTimersByTime(500);
    expect(fn).not.toHaveBeenCalled();
    d(); d.flush();
    expect(fn).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(500);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe("watchDpr", () => {
  function fakeWin(dpr: number) {
    const w = { devicePixelRatio: dpr, queries: [] as { q: string; cbs: Set<() => void> }[], matchMedia(q: string) {
      const e = { q, cbs: new Set<() => void>() }; w.queries.push(e);
      return { addEventListener: (_: "change", cb: () => void) => e.cbs.add(cb), removeEventListener: (_: "change", cb: () => void) => e.cbs.delete(cb) };
    } };
    return w;
  }
  it("reports a new ratio (moving from a 2x display to a 1x one) and re-arms for the next change", () => {
    const w = fakeWin(2);
    const seen: number[] = [];
    const off = watchDpr(w, (d) => seen.push(d));
    expect(w.queries[0]!.q).toBe("(resolution: 2dppx)");
    w.devicePixelRatio = 1;
    w.queries[0]!.cbs.forEach((f) => f());
    expect(seen).toEqual([1]);
    expect(w.queries[1]!.q).toBe("(resolution: 1dppx)");
    expect(w.queries[0]!.cbs.size).toBe(0);
    w.devicePixelRatio = 2;
    w.queries[1]!.cbs.forEach((f) => f());
    expect(seen).toEqual([1, 2]);
    off();
    expect(w.queries[2]!.cbs.size).toBe(0);
  });
});

describe("fontsReady", () => {
  it("loads the leading families, waits for document.fonts.ready and resolves true", async () => {
    const load = vi.fn(async () => []);
    const ok = await fontsReady('"SF Mono", Menlo, monospace', 13, { fonts: { load, ready: Promise.resolve() } });
    expect(ok).toBe(true);
    expect(load.mock.calls.map((c) => (c as unknown[])[0])).toEqual(['13px "SF Mono"', "13px Menlo", "13px monospace"]);
  });
  it("gives up after the timeout so a slow font never blocks the terminal", async () => {
    const never = new Promise<unknown>(() => {});
    const t = Date.now();
    const ok = await fontsReady("Menlo", 13, { fonts: { load: () => never, ready: never }, timeoutMs: 50 });
    expect(ok).toBe(false);
    expect(Date.now() - t).toBeLessThan(1000);
  });
  it("does not fail when a load rejects or there is no font API", async () => {
    expect(await fontsReady("Menlo", 13, { fonts: { load: () => Promise.reject(new Error("x")), ready: Promise.resolve() } })).toBe(true);
    expect(await fontsReady("Menlo", 13, { fonts: null })).toBe(true);
  });
});

describe("find label", () => {
  it("says what the find bar should show", () => {
    expect(findLabel({ ...FIND_CLOSED, query: "" })).toBe("");
    expect(findLabel({ query: "x", index: -1, count: 0 })).toBe("No results");
    expect(findLabel({ query: "x", index: 2, count: 17 })).toBe("3 of 17");
    expect(findLabel({ query: "x", index: 0, count: 2000 })).toBe("1 of 2000+");
  });
});
