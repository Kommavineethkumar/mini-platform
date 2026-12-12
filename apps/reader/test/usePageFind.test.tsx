// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { PageHit } from "../src/session";
import { FIND_THROTTLE_MS, usePageFind, type PageFind, type PageFindInput, type PageSearch } from "../src/view/usePageFind";

// A stand-in for `findInPages`: each page's words, the pages read so far, and a cap on the hits returned. A hit is a
// word equal to the query (case-blind unless `matchCase`); hits run in page order and, on a page, in word order.
let words: Record<number, string[]>, read: number[], cap: number;
const search = vi.fn((query: string, opts: { matchCase: boolean }): PageSearch => {
  const eq = (w: string) => (opts.matchCase ? w === query : w.toLowerCase() === query.toLowerCase());
  const all: PageHit[] = [];
  for (const page of [...read].sort((a, b) => a - b)) {
    let ordinal = 0;
    for (const w of words[page] ?? []) if (eq(w)) all.push({ page, ordinal: ordinal++, snippet: w });
  }
  return { hits: all.slice(0, cap), searched: read.length, total: 5, truncated: all.length > cap };
});

const host = document.createElement("div");
document.body.append(host);
let out!: PageFind;
function Probe(p: PageFindInput) { out = usePageFind(p); return null; }
const base: PageFindInput = { search, on: true, query: "", matchCase: false, wholeWord: false, extracted: 0, pages: 5, generation: 1, page: 1 };
let props: PageFindInput;
async function show(p: Partial<PageFindInput>) {
  props = { ...props, ...p };
  await act(async () => { render(<Probe {...props} />, host); });
}
/** Pages `more` are read: they join `read` and `extracted` counts them. */
const arrive = (...more: number[]) => { read.push(...more); return show({ extracted: read.length }); };
const at = (h: PageHit | null) => (h ? [h.page, h.ordinal] : null);
const wait = (ms: number) => act(async () => { vi.advanceTimersByTime(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  words = { 1: ["needle"], 2: [], 3: ["needle", "x", "needle"], 4: ["needle"], 5: ["needle"] };
  read = [];
  cap = 500;
  props = base;
  search.mockClear();
});
afterEach(() => { render(null, host); vi.useRealTimers(); });

describe("usePageFind", () => {
  it("takes as current the first hit on or after the page being read, else the first hit, and asks to go there", async () => {
    read = [1, 2, 3, 4, 5];
    await show({ extracted: 5, page: 4, query: "needle" });
    expect(at(out.current)).toEqual([4, 0]);
    expect(out.count).toBe("4 of 5");
    expect(out.go).toMatchObject({ page: 4, ordinal: 0 });
    words = { 1: ["needle"], 2: ["needle"], 3: [], 4: [], 5: [] };
    await show({ generation: 2 }); // another document: nothing on or after page 4
    expect(at(out.current)).toEqual([1, 0]);
    expect(out.go).toMatchObject({ page: 1, ordinal: 0 });
  });

  it("chooses and goes to the first hit when one first appears, after a search that found none", async () => {
    await show({ query: "needle", page: 3 });
    expect(out.current).toBeNull();
    expect(out.go).toBeNull();
    await arrive(4);
    await wait(FIND_THROTTLE_MS);
    expect(at(out.current)).toEqual([4, 0]);
    expect(out.go).toMatchObject({ page: 4, ordinal: 0 });
  });

  it("keeps the current hit, and its number follows it, as earlier hits arrive; the view is not moved", async () => {
    await arrive(3);
    await show({ query: "needle", page: 3 });
    out.step(1);
    await show({});
    expect(at(out.current)).toEqual([3, 1]);
    const go = out.go;
    await arrive(1, 2, 4, 5);
    expect(at(out.current)).toEqual([3, 1]);
    expect(out.count).toBe("3 of 5");
    expect(out.go).toBe(go);
  });

  it("falls back to the first hit on or after its page when the current hit is pushed out, else to the last, staying put", async () => {
    cap = 2;
    await arrive(3);
    await show({ query: "needle", page: 3 });
    out.step(1);
    await show({});
    expect(at(out.current)).toEqual([3, 1]);
    let go = out.go;
    await arrive(1); // [1#0, 3#0] of 3: 3#1 is gone
    await wait(FIND_THROTTLE_MS);
    expect(at(out.current)).toEqual([3, 0]);
    expect(out.count).toBe("2 of 2+");
    expect(out.go).toBe(go);

    words = { 1: ["needle"], 2: ["needle"], 3: [], 4: ["needle"], 5: [] };
    read = [4];
    await show({ generation: 2, extracted: 1, page: 4 });
    expect(at(out.current)).toEqual([4, 0]);
    go = out.go;
    await arrive(1, 2); // [1#0, 2#0] of 3: nothing on or after page 4 is left
    await wait(FIND_THROTTLE_MS);
    expect(at(out.current)).toEqual([2, 0]);
    expect(out.count).toBe("2 of 2+");
    expect(out.go).toBe(go);
    cap = 500;
    await arrive(3); // the fall-back is now the current hit: it stays when page 4's hit is back
    await wait(FIND_THROTTLE_MS);
    expect(at(out.current)).toEqual([2, 0]);
  });

  it("steps wrap round in both directions, each asking to go and saying which hit of how many", async () => {
    read = [1, 2, 3, 4, 5];
    await show({ extracted: 5, page: 5, query: "needle" });
    expect(out.count).toBe("5 of 5");
    let s = out.step(1)!;
    await show({});
    expect([at(s.hit), s.n, s.of, s.atLeast]).toEqual([[1, 0], 1, 5, false]);
    expect(out.count).toBe("1 of 5");
    const go = out.go!;
    s = out.step(-1)!;
    await show({});
    expect([at(s.hit), s.n]).toEqual([[5, 0], 5]);
    expect(out.go).toMatchObject({ page: 5, ordinal: 0 });
    expect(out.go!.seq).toBeGreaterThan(go.seq);
    s = out.pick(out.hits[1]!)!;
    await show({});
    expect([at(out.current), s.n]).toEqual([[3, 0], 2]);
    const again = out.go!.seq;
    out.pick(out.hits[1]!);
    await show({});
    expect(out.go!.seq).toBeGreaterThan(again); // the same hit again is a new request to go
  });

  it("moves one hit per quick step before a new render", async () => {
    read = [1, 2, 3, 4, 5];
    await show({ extracted: 5, page: 3, query: "needle" });
    expect(at(out.current)).toEqual([3, 0]);
    await act(() => {
      const { step } = out;
      expect(at(step(1)?.hit ?? null)).toEqual([3, 1]);
      expect(at(step(1)?.hit ?? null)).toEqual([4, 0]);
    });
    expect(at(out.current)).toEqual([4, 0]);
    expect(out.go).toMatchObject({ page: 4, ordinal: 0 });
  });

  it("does not report a document-wide negative once page extraction ends early", async () => {
    await show({ query: "missing" });
    await arrive(1, 2);
    await wait(FIND_THROTTLE_MS);
    expect(out.searching).toBe("Searching 2 of 5 pages");

    // A damaged page can stop text extraction. Reader marks the attempt complete,
    // but the search result still knows only the pages that yielded text items.
    await show({ extracted: 5 });
    expect(out.searching).toBe("");
    expect(out.count).toBe("No matches in the 2 of 5 pages searched");

    await show({ query: "needle" });
    expect(at(out.current)).toEqual([1, 0]);
    expect(out.count).toBe("1 of 1 · 2 of 5 pages searched");
  });

  it("distinguishes no searchable pages from a complete search with no matches", async () => {
    await show({ query: "missing", extracted: 5 });
    expect(out.count).toBe("No pages could be searched");

    read = [1, 2, 3, 4, 5];
    await show({ generation: 2 });
    expect(out.count).toBe("No matches");
  });

  it("searches again as pages arrive at most once per 250 ms, and once more as reading ends", async () => {
    await arrive(1);
    await show({ query: "needle" });
    expect(search).toHaveBeenCalledTimes(1);
    await arrive(2);
    await arrive(3);
    expect(search).toHaveBeenCalledTimes(1);
    await wait(FIND_THROTTLE_MS - 1);
    expect(search).toHaveBeenCalledTimes(1);
    await wait(1);
    expect(search).toHaveBeenCalledTimes(2);
    expect(out.hits.map(at)).toEqual([[1, 0], [3, 0], [3, 1]]);
    await arrive(4); // just ran: waits
    expect(search).toHaveBeenCalledTimes(2);
    await arrive(5); // reading ends: runs at once, and the wait is dropped
    expect(search).toHaveBeenCalledTimes(3);
    await wait(FIND_THROTTLE_MS * 4);
    expect(search).toHaveBeenCalledTimes(3);
    expect(out.count).toBe("1 of 5");
    await show({});
    expect(search).toHaveBeenCalledTimes(3); // nothing new, nothing run
  });

  it("runs no further search once unmounted with pages still arriving", async () => {
    await arrive(1);
    await show({ query: "needle" });
    await arrive(2); // a re-search is now waiting on the clock
    expect(search).toHaveBeenCalledTimes(1);
    await act(async () => { render(null, host); });
    expect(vi.getTimerCount()).toBe(0); // the waiting re-search is dropped, not left to fire
    await wait(FIND_THROTTLE_MS * 4);
    expect(search).toHaveBeenCalledTimes(1);
  });

  it("gives nothing from an old query once a new one is typed, and the new one chooses afresh", async () => {
    words = { 1: ["needle", "pin"], 2: ["pin"], 3: ["needle"], 4: [], 5: [] };
    await arrive(1);
    await show({ query: "needle", page: 1 });
    await arrive(2); // a re-search is waiting
    out.step(1);
    await show({});
    const go = out.go!;
    await show({ query: "pin" });
    expect(out.hits.map((h) => h.snippet)).toEqual(["pin", "pin"]);
    expect(at(out.current)).toEqual([1, 0]);
    expect(out.go!.seq).toBeGreaterThan(go.seq);
    await wait(FIND_THROTTLE_MS);
    await arrive(3);
    await wait(FIND_THROTTLE_MS);
    expect(search.mock.calls.slice(search.mock.calls.findIndex(([q]) => q === "pin")).every(([q]) => q === "pin")).toBe(true);
    expect(out.hits.every((h) => h.snippet === "pin")).toBe(true);
    await show({ matchCase: true, query: "PIN" }); // new options choose afresh too
    expect(out.current).toBeNull();
  });

  it("says Searching only while pages are still read and searched, and No matches only once reading has ended", async () => {
    words = { 1: [], 2: ["needle"], 3: [], 4: [], 5: [] };
    await arrive(1);
    await show({ query: "needle" });
    expect([out.count, out.searching]).toEqual(["", "Searching 1 of 5 pages"]);
    await arrive(2);
    await wait(FIND_THROTTLE_MS);
    expect([out.count, out.searching]).toEqual(["1 of 1", "Searching 2 of 5 pages"]);
    await show({ query: "nothing" });
    expect([out.count, out.searching]).toEqual(["", "Searching 2 of 5 pages"]);
    read.push(3, 4, 5); // successfully read empty pages still count toward coverage
    await show({ extracted: 5 });
    expect([out.count, out.searching]).toEqual(["No matches", ""]);
    await show({ query: "needle" });
    expect([out.count, out.searching]).toEqual(["1 of 1", ""]);
  });

  it.each(["", "no matches for this input"])("starts from the current page when reusing a search after %j", async interim => {
    read = [1, 2, 3, 4, 5];
    await show({ extracted: 5, query: "needle", page: 3 });
    await act(() => { out.step(1); });
    expect(at(out.current)).toEqual([3, 1]);
    const previousJump = out.go;
    await show({ query: interim, page: 4 });
    expect(out.current).toBeNull();
    await show({ query: "needle" });
    expect(at(out.current)).toEqual([4, 0]);
    expect(out.go).toMatchObject({ page: 4, ordinal: 0 });
    expect(out.go?.seq).toBeGreaterThan(previousJump?.seq ?? 0);
  });

  it("is idle when off: nothing searched, nothing current, and coming back keeps the hit without going", async () => {
    read = [1, 2, 3, 4, 5];
    await show({ extracted: 5, query: "needle", page: 3 });
    out.step(1);
    await show({});
    const go = out.go;
    expect(at(out.current)).toEqual([3, 1]);
    search.mockClear();
    await show({ on: false });
    expect([out.current, out.count, out.searching, out.hits.length]).toEqual([null, "", "", 0]);
    expect(search).not.toHaveBeenCalled();
    await show({ on: true });
    expect(at(out.current)).toEqual([3, 1]);
    expect(out.go).toBe(go);
  });
});
