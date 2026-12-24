// "Tell me when this page changes": what counts as a change (core/pageWatch.ts).
import { describe, expect, it } from "vitest";
import { changesLine, hasWords, judge, problemOf, readAsk, readKept, watchChanges, type WatchAsk, type WatchKept } from "./pageWatch";

const URL_ = "https://shop.example/kettle";
const ask = (a: Partial<WatchAsk> = {}): WatchAsk => ({ look: "any", words: "", title: "Kettle", notify: true, confirm: false, from: URL_, ...a });
const page = (text: string) => ({ url: URL_, title: "Kettle", text });

/** A check as Recipes makes it: a second reading when the first found something. `again`: what the second reading shows. */
function watcher(a: Partial<WatchAsk> = {}) {
  let kept: WatchKept | null = null, now = 1_000;
  return {
    check(text: string, again = text) {
      now += 3_600_000;
      let j = judge(kept, page(text), ask(a), now);
      kept = j.keep;
      if (j.verdict === "maybe") { j = judge(kept, page(again), ask({ ...a, confirm: true }), now + 5_000); kept = j.keep; }
      return j;
    },
    later(ms: number) { now += ms; },
    kept: () => kept,
  };
}

describe("any change", () => {
  it("keeps the first reading, then tells a change once, with the words", () => {
    const w = watcher();
    expect(w.check("Blue kettle\nSold out\nPrice: €22").verdict).toBe("first");
    expect(w.check("Blue kettle\nSold out\nPrice: €22").verdict).toBe("same");
    expect(w.check("Blue kettle\nIn stock\nPrice: €22")).toMatchObject({ verdict: "found", line: "“Sold out” became “In stock”" });
    expect(w.check("Blue kettle\nIn stock\nPrice: €22").verdict).toBe("same");
    expect(w.check("Blue kettle\nIn stock\nPrice: €19")).toMatchObject({ verdict: "found", line: "€22 → €19" });
  });

  it("leaves out clocks, dates, counters and lines that only moved", () => {
    expect(watchChanges("Updated 10:32\n3 minutes ago\n1,204 views\nA\nB", "Updated 11:47\n2 hours ago\n1,310 views\nB\nA")).toEqual([]);
    expect(watchChanges("12\n34", "13\n99")).toEqual([]);
  });

  it("drops what is drawn anew on every load, by looking twice", () => {
    const w = watcher();
    w.check("Kettle\nAdvert: soap");
    expect(w.check("Kettle\nAdvert: shoes", "Kettle\nAdvert: tea").verdict).toBe("same");
    // A real change beside it is still told, alone.
    expect(w.check("Kettle\nAdvert: hats\nBack in stock on Friday", "Kettle\nAdvert: pens\nBack in stock on Friday")).toMatchObject({ verdict: "found", line: "New: “Back in stock on Friday”" });
  });

  it("tells a change that goes back and forth once each way, then no more", () => {
    const w = watcher();
    w.check("Sold out");
    expect(["In stock", "Sold out", "In stock", "Sold out", "In stock"].map((t) => w.check(t).verdict)).toEqual(["found", "found", "same", "same", "same"]);
    w.later(15 * 86_400_000);
    expect(w.check("Sold out").verdict).toBe("found");
  });

  it("asks for a word at the third change in a row, and starts counting again after", () => {
    const w = watcher();
    w.check("Headline zero");
    expect(["Headline one", "Headline two", "Headline three", "Headline four"].map((t) => w.check(t).verdict)).toEqual(["found", "found", "noisy", "found"]);
  });

  it("says one line for many changes", () => {
    expect(changesLine(watchChanges("a b", "a b\nNew job: driver\nNew job: cook\nNew job: baker"))).toBe("New: “New job: driver” and 2 more changes");
    expect(changesLine(watchChanges("a b\nApply now", "a b"))).toBe("Gone: “Apply now”");
  });
});

describe("a word or phrase", () => {
  it("is found whole, in any case and across lines", () => {
    expect(hasWords("Now IN  STOCK!", "in stock")).toBe(true);
    expect(hasWords("In\nstock", "in stock")).toBe(true);
    expect(hasWords("wholesale", "sale")).toBe(false);
    expect(hasWords("可以购买了", "购买")).toBe(true);
    expect(hasWords("anything", " ")).toBe(false);
  });

  it("tells when it appears, not when it goes, and shows its line", () => {
    const w = watcher({ look: "appears", words: "in stock" });
    expect(w.check("Sold out")).toMatchObject({ verdict: "first", present: false });
    expect(w.check("Sold out\nOther news").verdict).toBe("same");
    expect(w.check("In stock, ships Monday")).toMatchObject({ verdict: "found", line: "“in stock” is on the page now: “In stock, ships Monday”" });
    expect(w.check("In stock, ships Monday").verdict).toBe("same");
    expect(w.check("Sold out").verdict).toBe("same");
    expect(w.check("In stock").verdict).toBe("found");
  });

  it("tells when it goes away, and only if a second look agrees", () => {
    const w = watcher({ look: "gone", words: "Sold out" });
    expect(w.check("Sold out").present).toBe(true);
    expect(w.check("Loading", "Sold out").verdict).toBe("same");
    expect(w.check("Buy now")).toMatchObject({ verdict: "found", line: "“Sold out” is no longer on the page" });
  });

  it("starts again when what to look for changes", () => {
    const w = watcher();
    const first = w.check("In stock").keep;
    expect(judge(first, page("In stock"), ask({ look: "appears", words: "in stock" }), 9)).toMatchObject({ verdict: "first", present: true });
  });
});

describe("a reading that can't be used", () => {
  it("is named, and never taken for a change", () => {
    const at = (p: Partial<{ url: string; text: string; status: number; signIn: boolean; title: string }>, first = false) => problemOf({ ...page("Hello"), ...p }, URL_, first);
    expect(at({})).toBeNull();
    expect(at({ status: 200, url: `${URL_}/?utm_source=x#top` })).toBeNull();
    expect(at({ status: 503 })).toBe("error");
    expect(at({ text: "Service Unavailable" })).toBe("error");
    expect(at({ title: "Error response", text: "Error response\nError code: 404\nMessage: File not found." })).toBe("error");
    expect(at({ status: 200, text: "How to fix Error 404" })).toBeNull();
    expect(at({ text: "Room 404 is free\nBook now" })).toBeNull();
    expect(at({ url: "about:blank" })).toBe("failed");
    expect(at({ text: " \n" })).toBe("empty");
    expect(at({ url: "https://shop.example/login?next=kettle" })).toBe("sign_in");
    expect(at({ url: "https://shop.example/other", signIn: true }, true)).toBe("sign_in");
    expect(at({ url: "https://shop.example/en/kettle" }, true)).toBeNull();
    expect(at({ url: "https://shop.example/" })).toBe("moved");
    expect(at({ title: "Just a moment...", text: "Checking your browser" })).toBe("check");
  });
});

it("checks what it is asked and what it reads back", () => {
  expect(readAsk(undefined)).toBeNull();
  expect(readAsk({ look: "appears", words: "  " })).toBeNull();
  expect(readAsk({ look: "gone", words: "Sold\u202e out\n", notify: 1 })).toMatchObject({ words: "Sold out", notify: false, confirm: false });
  expect(readKept({ url: URL_, title: "x", text: "y" })).toBeNull();
  expect(readKept({ url: URL_, text: "y", watch: { v: 1, rule: "any|", at: 1, told: [{ id: 3 }, { id: "a", at: 1 }], log: "1x0" } })?.watch).toEqual({ v: 1, rule: "any|", at: 1, told: [{ id: "a", at: 1 }], log: "10" });
});
