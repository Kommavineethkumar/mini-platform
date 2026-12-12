// Living seams, the Browser's passage (seamPassage.ts): a selection the Lasso reads from a page's own text is kept under a
// session id that rides on the selection's place (ids only), and the hand-back of that place finds the passage again.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeSeam } from "@mini/sdk/seam";
import { parseSeamPlace } from "@mini/types/seam";

const state = vi.hoisted(() => ({ active: { id: "t1", private: false } as { id: string; private: boolean } | null }));
vi.mock("./mini", () => ({ mini: {} }));
vi.mock("./state", () => ({ activeTab: { peek: () => state.active } }));

import { createLasso, LASSO_SCRIPT, parseSelection, type LassoState, type LassoTab } from "./lasso";
import { createSeamPassages, goToPassage, PASSAGE_KEEP, passageParams, reportingPassage, withPassage, type PassageBackDeps } from "./seamPassage";
import { placeSeams, tabPlace } from "./seams";
import { PLACE_LIT_ATTR } from "./core/place";

const page = (html: string) => { document.body.innerHTML = html; };
const runInPage = (script: string): unknown => new Function(`return ${script}`)();
/** Select `text` in the page, at its `nth` appearance (0-based) inside one text node. */
function select(text: string, nth = 0) {
  const walk = document.createTreeWalker(document.body, 4);
  let seen = 0;
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const v = n.nodeValue ?? "";
    let at = v.indexOf(text);
    while (at >= 0) {
      if (seen++ === nth) {
        const r = document.createRange();
        r.setStart(n, at); r.setEnd(n, at + text.length);
        const s = window.getSelection();
        s?.removeAllRanges(); s?.addRange(r);
        return;
      }
      at = v.indexOf(text, at + 1);
    }
  }
  throw new Error(`no ${text}`);
}
const selected = () => window.getSelection()?.toString() ?? "";

afterEach(() => { window.getSelection()?.removeAllRanges(); document.body.innerHTML = ""; });

describe("the Lasso's read of a page selection", () => {
  it("says where a selection in the page's own text sits: the words before it and the scroll offset", () => {
    page("<p>Intro words here.</p><p>The tide rose at noon and the tide fell by night.</p>");
    select("the tide fell");
    const sel = parseSelection(runInPage(LASSO_SCRIPT));
    expect(sel?.text).toBe("the tide fell");
    expect(sel?.spot).toEqual({ pre: "tro words here.The tide rose at noon and", x: 0, y: 0 });
  });

  it("gives no spot for a field, where the passage is not the page's own text", () => {
    page('<input id="f" type="text" value="hello world">');
    const f = document.getElementById("f") as HTMLInputElement;
    f.focus(); f.setSelectionRange(0, 5);
    const sel = parseSelection(runInPage(LASSO_SCRIPT));
    expect(sel).toMatchObject({ text: "hello", editable: true });
    expect(sel?.spot).toBeUndefined();
  });

  it("drops a spot that is not well formed, and never keeps control characters", () => {
    expect(parseSelection({ text: "a", spot: { x: -1, y: 0 } })?.spot).toBeUndefined();
    expect(parseSelection({ text: "a", spot: { x: "1", y: 0 } })?.spot).toBeUndefined();
    expect(parseSelection({ text: "a", spot: { x: 0, y: 0, pre: "a\u0000b" } })?.spot).toEqual({ x: 0, y: 0, pre: "a b" });
    expect(parseSelection({ text: "a", editable: true, spot: { x: 0, y: 0 } })?.spot).toBeUndefined();
    expect(parseSelection({ text: "a", spot: { x: 0, y: 0, pre: "z".repeat(90) } })?.spot?.pre).toHaveLength(40);
  });
});

describe("createLasso hands the spot on with the report", () => {
  const tab: LassoTab = { id: "t1", url: "https://example.com/a", title: "Example", private: false, agent: false };
  const shown: LassoState = { tab, appVisible: true, pageShown: true };
  it("passes the tab, the words and the spot only when the page gave one", async () => {
    const report = vi.fn();
    let answer: unknown = { text: "hi", rect: { x: 1, y: 2, w: 3, h: 4 }, spot: { pre: "say", x: 0, y: 40 } };
    const lasso = createLasso({ state: () => shown, evalIn: async () => answer, report, container: () => ({ left: 0, top: 0 }), setInterval: () => 1, clearInterval: () => {} });
    await lasso.tick();
    expect(report).toHaveBeenLastCalledWith(expect.objectContaining({ text: "hi" }), { tab, text: "hi", spot: { pre: "say", x: 0, y: 40 } });
    expect(JSON.stringify(report.mock.calls[0]?.[0])).not.toContain("say");
    answer = { text: "other" };
    await lasso.tick();
    expect(report.mock.calls[1]).toHaveLength(1);
  });
});

describe("keeping passages", () => {
  it("keeps one id per passage, reuses it for the same passage again, and forgets the oldest past the cap", () => {
    let n = 0;
    const p = createSeamPassages(() => 5, () => `bp${++n}`);
    const a = p.keep("t1", "https://example.com/a", "the tide fell", { pre: "noon and", x: 0, y: 10 });
    expect(a).toBe("bp1");
    expect(p.keep("t1", "https://example.com/a", "the tide fell", { pre: "noon and", x: 0, y: 99 })).toBe("bp1");
    expect(p.get("bp1")).toMatchObject({ tabId: "t1", url: "https://example.com/a", spot: { sel: "the tide fell", pre: "noon and", x: 0, y: 10 } });
    expect(p.keep("", "https://example.com/a", "x", { x: 0, y: 0 })).toBeNull();
    expect(p.keep("t1", "https://example.com/a", "   ", { x: 0, y: 0 })).toBeNull();
    for (let i = 0; i < PASSAGE_KEEP; i++) p.keep("t1", "https://example.com/a", `words ${i}`, { x: 0, y: 0 });
    expect(p.get("bp1")).toBeUndefined();
    p.clear();
    expect(p.get(`bp${n}`)).toBeUndefined();
  });

  it("makes ids a seam place takes, different after a reload", () => {
    const a = createSeamPassages(() => 1).keep("t1", "https://e.example/", "x y", { x: 0, y: 0 });
    const b = createSeamPassages(() => 2).keep("t1", "https://e.example/", "x y", { x: 0, y: 0 });
    expect(a).not.toBe(b);
    expect(parseSeamPlace({ tabId: "t1", passage: a, seam: true })).toEqual({ tabId: "t1", passage: a, seam: true });
  });
});

describe("the place a report carries", () => {
  beforeEach(() => { state.active = { id: "t1", private: false }; });

  it("names the passage only while that tab's selection is being reported, and only ids", () => {
    const seam = makeSeam(() => {}, () => 0, () => document);
    const stop = placeSeams(seam);
    let during: unknown;
    withPassage("t1", "bp7", () => { during = seam.placeNow(); });
    expect(during).toEqual({ tabId: "t1", passage: "bp7", seam: true });
    expect(seam.placeNow()).toEqual({ tabId: "t1", seam: true });
    expect(reportingPassage()).toBeNull();
    withPassage("t2", "bp8", () => { during = seam.placeNow(); });
    expect(during).toEqual({ tabId: "t1", seam: true });
    withPassage("t1", null, () => { during = seam.placeNow(); });
    expect(during).toEqual({ tabId: "t1", seam: true });
    stop();
  });

  it("names nothing for a private tab, and forgets the passage even when the report throws", () => {
    expect(tabPlace({ id: "t1", private: true }, { tabId: "t1", passage: "bp1" })).toBeNull();
    expect(() => withPassage("t1", "bp1", () => { throw new Error("x"); })).toThrow();
    expect(reportingPassage()).toBeNull();
  });
});

describe("going back to the passage", () => {
  const url = "https://example.com/a";
  function setup(over: Partial<PassageBackDeps> = {}) {
    let n = 0;
    const passages = createSeamPassages(() => 1, () => `bp${++n}`);
    const toasts: string[] = [];
    let tabUrl = url;
    const deps: PassageBackDeps = {
      passages, tab: (id) => (id === "t1" ? { id, url: tabUrl } : undefined), run: async (_id, script) => runInPage(script),
      toast: (t) => { toasts.push(t); }, wait: async () => {}, tries: [0, 10], ...over,
    };
    return { passages, deps, toasts, go: (url2: string) => { tabUrl = url2; } };
  }

  it("selects the very passage it was taken from, not an earlier copy of the same words, and lights its paragraph", async () => {
    page("<p>At first the tide rose at noon.</p><p>Later the tide rose again.</p>");
    select("the tide rose", 1);
    const read = parseSelection(runInPage(LASSO_SCRIPT));
    const h = setup();
    const id = read?.spot ? h.passages.keep("t1", url, read.text, read.spot) : null;
    window.getSelection()?.removeAllRanges();
    expect(await goToPassage({ tabId: "t1", passage: id, seam: true }, h.deps)).toBe("found");
    expect(selected()).toBe("the tide rose");
    const range = window.getSelection()?.getRangeAt(0);
    expect(range?.startContainer.parentElement?.textContent).toBe("Later the tide rose again.");
    expect(document.querySelector(`[${PLACE_LIT_ATTR}]`)).not.toBeNull();
    expect(h.toasts).toEqual([]);
  });

  it("says so when the passage is gone from the page", async () => {
    page("<p>Something else entirely.</p>");
    const h = setup();
    const id = h.passages.keep("t1", url, "the tide fell", { x: 0, y: 0 });
    expect(await goToPassage({ tabId: "t1", passage: id, seam: true }, h.deps)).toBe("moved");
    expect(h.toasts).toEqual(["That passage is not on the page any more, so the Browser showed where it was."]);
  });

  it("says so when the tab shows another page now, and never reads that page", async () => {
    const run = vi.fn(async () => ({ moved: false }));
    const h = setup({ run });
    const id = h.passages.keep("t1", url, "words", { x: 0, y: 0 });
    h.go("https://example.com/b");
    expect(await goToPassage({ tabId: "t1", passage: id, seam: true }, h.deps)).toBe("other-page");
    expect(run).not.toHaveBeenCalled();
    expect(h.toasts).toEqual(["That tab shows another page now, so the Browser could not go back to the passage."]);
  });

  it("says so for a passage from before a reload or from another tab", async () => {
    const h = setup();
    const id = h.passages.keep("t2", url, "words", { x: 0, y: 0 });
    expect(await goToPassage({ tabId: "t1", passage: "bpold", seam: true }, h.deps)).toBe("unknown");
    expect(await goToPassage({ tabId: "t1", passage: id, seam: true }, h.deps)).toBe("unknown");
    expect(h.toasts).toEqual(Array(2).fill("The Browser no longer knows that passage, so it showed the tab."));
  });

  it("tries again while the page is not there yet, then says it could not read it", async () => {
    const run = vi.fn(async () => { throw new Error("The page is not open yet."); });
    const wait = vi.fn(async () => {});
    const h = setup({ run, wait, tries: [100, 400, 900] });
    const id = h.passages.keep("t1", url, "words", { x: 0, y: 0 });
    expect(await goToPassage({ tabId: "t1", passage: id, seam: true }, h.deps)).toBe("unread");
    expect(run).toHaveBeenCalledTimes(3);
    expect(wait.mock.calls).toEqual([[100], [300], [500]]);
    expect(h.toasts).toEqual(["The page has not loaded yet, so the Browser showed the tab without the passage."]);
  });

  it("finds it on a later try once the page has drawn it", async () => {
    let calls = 0;
    const h = setup({ run: async () => (++calls < 2 ? { moved: true } : { moved: false }) });
    const id = h.passages.keep("t1", url, "words", { x: 0, y: 0 });
    expect(await goToPassage({ tabId: "t1", passage: id, seam: true }, h.deps)).toBe("found");
    expect(h.toasts).toEqual([]);
  });

  it("does nothing for params that name no passage, or a tab closed since", async () => {
    const run = vi.fn();
    const h = setup({ run });
    expect(passageParams({ tabId: "t1", seam: true })).toBeNull();
    expect(passageParams({ tabId: "t1", passage: "bp1" })).toBeNull();
    expect(await goToPassage({ tabId: "t1", seam: true }, h.deps)).toBe("none");
    const id = h.passages.keep("t9", url, "words", { x: 0, y: 0 });
    expect(await goToPassage({ tabId: "t9", passage: id, seam: true }, h.deps)).toBe("none");
    expect(run).not.toHaveBeenCalled();
    expect(h.toasts).toEqual([]);
  });
});
