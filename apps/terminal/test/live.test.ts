import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bufferTail, debounce, LiveSession } from "../src/live";
import { watchDpr } from "../src/dpr";
import { fontsReady } from "../src/fonts";
import { FIND_CLOSED, findLabel } from "../src/FindBar";

const fakeBuf = (lines: string[]) => ({ length: lines.length, getLine: (i: number) => (lines[i] === undefined ? undefined : { translateToString: () => lines[i].replace(/\s+$/, "") }) });

describe("bufferTail", () => {
  it("returns the last lines without reading the whole scrollback", () => {
    const lines = Array.from({ length: 10000 }, (_, i) => `line ${i}`).concat(["", "", ""]);
    let reads = 0;
    const buf = { length: lines.length, getLine: (i: number) => { reads++; return { translateToString: () => lines[i] }; } };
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
    expect(w.queries[0].q).toBe("(resolution: 2dppx)");
    w.devicePixelRatio = 1;
    w.queries[0].cbs.forEach((f) => f());
    expect(seen).toEqual([1]);
    expect(w.queries[1].q).toBe("(resolution: 1dppx)");
    expect(w.queries[0].cbs.size).toBe(0);
    w.devicePixelRatio = 2;
    w.queries[1].cbs.forEach((f) => f());
    expect(seen).toEqual([1, 2]);
    off();
    expect(w.queries[2].cbs.size).toBe(0);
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
    // The search begins at the newest match; past the first 2000 its place is not known, and neither is how many there are.
    expect(findLabel({ query: "x", index: -1, count: 2000 })).toBe("2000+");
    expect(findLabel({ query: "x", index: -1, count: 12 })).toBe("12");
  });
});

describe("paste stays with the original terminal pane", () => {
  function fixture() {
    let epoch = 1;
    const target = () => {
      const starting = epoch;
      return () => epoch === starting;
    };
    let confirm!: (allow: boolean) => void;
    const ask = vi.fn(() => new Promise<boolean>(done => { confirm = done; }));
    const paste = vi.fn();
    const pane = Object.assign(Object.create(LiveSession.prototype), {
      id: "fixture", o: { hooks: { capturePasteScope: target, onConfirmPaste: ask } },
      term: { modes: { bracketedPasteMode: false }, paste }, settings: { pasteGuard: true },
    }) as LiveSession;
    return { pane, ask, paste, confirm: () => confirm(true), switchPane: () => { epoch++; } };
  }

  it("does not paste after the user changes panes while approving", async () => {
    const f = fixture();
    const result = f.pane.pasteText("first line\nsecond line");
    expect(f.ask).toHaveBeenCalledTimes(1);
    f.switchPane();
    f.confirm();
    expect(await result).toBe(false);
    expect(f.paste).not.toHaveBeenCalled();
  });

  it("drops clipboard text received after a pane change without asking to paste", async () => {
    const f = fixture();
    let received!: (text: string) => void;
    const reading = new Promise<string>(done => { received = done; });
    const result = f.pane.pasteFromClipboard(() => reading);
    f.switchPane();
    received("first line\nsecond line");
    expect(await result).toBe(false);
    expect(f.ask).not.toHaveBeenCalled();
    expect(f.paste).not.toHaveBeenCalled();
  });

  it("drops an old multi-line approval if the connection has been replaced", async () => {
    const f = fixture();
    const result = f.pane.pasteText("first line\nsecond line");
    f.pane.conn = {} as NonNullable<LiveSession["conn"]>;
    f.confirm();
    expect(await result).toBe(false);
    expect(f.paste).not.toHaveBeenCalled();
  });

  it("still pastes a freshly confirmed excerpt into the unchanged pane", async () => {
    const f = fixture();
    const result = f.pane.pasteText("first line\nsecond line");
    f.confirm();
    expect(await result).toBe(true);
    expect(f.paste).toHaveBeenCalledExactlyOnceWith("first line\nsecond line");
  });
});


it.each(["new query", "closing Find"] as const)("does not search with stale Terminal input after %s while loading", async (action) => {
  const findNext = vi.fn(() => true);
  const addon = { findNext };
  let ready!: (value: typeof addon) => void;
  const searchReady = new Promise<typeof addon>(resolve => { ready = resolve; });
  const pane = Object.assign(Object.create(LiveSession.prototype), {
    findGeneration: 0, searchReady, scheme: "mini", dark: true,
    term: { clearSelection: vi.fn(), options: {} },
  }) as LiveSession;
  const old = pane.find("old query", { caseSensitive: false, regex: false });
  let fresh: Promise<boolean> | undefined;
  if (action === "closing Find") pane.clearFind();
  else fresh = pane.find("fresh query", { caseSensitive: true, regex: false });
  ready(addon);
  expect(await old).toBe(false);
  if (fresh) {
    expect(await fresh).toBe(true);
    expect(findNext).toHaveBeenCalledExactlyOnceWith("fresh query", expect.objectContaining({ caseSensitive: true }));
  } else {
    expect(findNext).not.toHaveBeenCalled();
  }
});


it("clears old Terminal highlights without calling the search engine for an invalid regex", async () => {
  const search = { clearDecorations: vi.fn(), findNext: vi.fn(() => true) };
  const pane = Object.assign(Object.create(LiveSession.prototype), {
    findGeneration: 0, search, scheme: "mini", dark: true, term: { options: {} },
  }) as LiveSession;
  expect(await pane.find("[", { caseSensitive: false, regex: true })).toBe(false);
  expect(search.clearDecorations).toHaveBeenCalledTimes(1);
  expect(search.findNext).not.toHaveBeenCalled();
  expect(await pane.find("[", { caseSensitive: false, regex: false })).toBe(true);
  expect(search.findNext).toHaveBeenCalledExactlyOnceWith("[", expect.objectContaining({ regex: false }));
});
