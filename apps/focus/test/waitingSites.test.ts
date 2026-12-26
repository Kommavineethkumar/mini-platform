import { describe, expect, it } from "vitest";
import { hasSite, KEPT_FOR_MS, KEPT_MAX, keptFrom, keptWords, leftOpen, packSites, parseKept, parseSites, pruneKept, setLeftOpen, siteOf, sitesInWords, STARTERS, tieOpen, waitsNow, withKept, withoutKept, withoutSite, withSite, type BlockNow, type KeptPage } from "../src/waitingSites";

const MIN = 60_000, T = new Date(2026, 11, 24, 23, 50).getTime();
const iso = (t: number) => new Date(t).toISOString();
const block = (over: Partial<BlockNow> = {}): BlockNow => ({ title: "Write the plan", startedAt: iso(T), endsAt: iso(T + 25 * MIN), status: "active", ...over });
const W = { sites: ["youtube.com", "x.com"] };

describe("a site from what was typed or pasted", () => {
  it.each([
    ["youtube.com", "youtube.com"], ["  WWW.YouTube.com/ ", "youtube.com"], ["https://www.youtube.com/watch?v=1#t", "youtube.com"], ["youtube.com.", "youtube.com"],
    ["mail.example.com/inbox", "mail.example.com"], ["http://me:secret@example.com/x", "example.com"], ["https://example.com:443", "example.com"], ["example.com:8080/a", "example.com:8080"],
    ["localhost:3000", "localhost:3000"], ["127.0.0.1", "127.0.0.1"], ["www.de", "www.de"], ["Bücher.de/neu", "bücher.de"], ["xn--bcher-kva.de", "xn--bcher-kva.de"], ["news.co.uk", "news.co.uk"],
  ])("%s is %s", (typed, site) => { expect(siteOf(typed)).toEqual({ site }); });

  it.each(["", "   ", "youtube", "not a site", "me@example.com", "mailto:me@example.com", "javascript:alert(1)", "file:///etc/hosts", "mini://newtab", "3.5", "http://", "https://?", ".com", "a..b", "example..com", "-x.com", "co.uk", "com.au", "exa mple.com", "tel:123", "*.example.com"])(
    "%s is no site, and says so plainly", (typed) => {
      const got = siteOf(typed);
      expect(got).toHaveProperty("problem");
      expect((got as { problem: string }).problem).toMatch(/^[A-Z][^!]*\.$/);
    });

  it("the ones offered are sites as they would be typed", () => { for (const s of STARTERS) expect(siteOf(s)).toEqual({ site: s }); });
});

describe("the list", () => {
  it("holds a site once, however it is written, and lets go of it the same way", () => {
    const w = withSite(withSite({ sites: [] }, "bücher.de"), "xn--bcher-kva.de");
    expect(w.sites).toEqual(["bücher.de"]);
    expect(hasSite(w.sites, "xn--bcher-kva.de")).toBe(true);
    expect(withoutSite(w, "xn--bcher-kva.de").sites).toEqual([]);
    expect(withoutSite(w, "other.de")).toBe(w);
  });
  it("stores nothing for an empty list, and reads back nothing that is not one", () => {
    expect(packSites({ sites: [], open: { at: T } })).toBeUndefined();
    for (const v of [undefined, null, 3, "x", {}, { sites: "a" }]) expect(parseSites(v)).toEqual({ sites: [] });
    expect(parseSites({ sites: ["a.com", 1, "a.com", ""], open: { block: 3 } })).toEqual({ sites: ["a.com"] });
  });
  it("reads as words", () => {
    expect(["a", "a b", "a b c", "a b c d"].map((s) => sitesInWords(s.split(" ")))).toEqual(["a", "a and b", "a, b and c", "a, b and 2\u00a0more"]);
  });
});

describe("which sites wait now", () => {
  it("those on the list while a block runs, until it ends, over midnight too", () => {
    expect(waitsNow(W, block(), T)).toEqual({ startedAt: T, until: T + 25 * MIN, title: "Write the plan", sites: W.sites });
    expect(waitsNow(W, block(), T + 24 * MIN)).not.toBeNull();
    expect(waitsNow(W, block({ endsAt: iso(T + 40 * MIN) }), T + 30 * MIN)?.until).toBe(T + 40 * MIN);
  });
  it.each([
    ["no block", undefined], ["a paused one", block({ status: "paused" })], ["a cancelled one", block({ status: "cancelled" })], ["a finished one", block({ status: "completed" })], ["an unreadable one", block({ endsAt: "?" })],
  ])("none with %s", (_, s) => { expect(waitsNow(W, s, T)).toBeNull(); });
  it("none past the end, also when the computer slept and nobody settled the block, and none with an empty list", () => {
    expect(waitsNow(W, block(), T + 25 * MIN)).toBeNull();
    expect(waitsNow(W, block(), T + 600 * MIN)).toBeNull();
    expect(waitsNow({ sites: [] }, block(), T)).toBeNull();
  });
});

describe("left open for one block", () => {
  it("during a block, for that one only", () => {
    const w = setLeftOpen(W, block(), true, T + MIN);
    expect(waitsNow(w, block(), T + MIN)).toBeNull();
    expect(leftOpen(w, block({ status: "paused" }), T + MIN)).toBe(true);
    const next = block({ startedAt: iso(T + 60 * MIN), endsAt: iso(T + 85 * MIN) });
    expect(waitsNow(w, next, T + 60 * MIN)).not.toBeNull();
    expect(tieOpen(w, next, T + 60 * MIN)).toEqual(W);
    expect(waitsNow(setLeftOpen(w, block(), false, T + 2 * MIN), block(), T + 2 * MIN)).not.toBeNull();
  });
  it("before a block, for the next one and not the one after", () => {
    const w = setLeftOpen(W, undefined, true, T - MIN);
    expect(leftOpen(w, block({ status: "completed", startedAt: iso(T - 90 * MIN) }), T - MIN)).toBe(true);
    expect(waitsNow(w, block(), T)).toBeNull();
    const tied = tieOpen(w, block(), T);
    expect(tied.open).toEqual({ block: iso(T) });
    expect(leftOpen(tied, undefined, T + 30 * MIN)).toBe(false);
    expect(waitsNow(tied, block({ startedAt: iso(T + 60 * MIN), endsAt: iso(T + 85 * MIN) }), T + 60 * MIN)).not.toBeNull();
  });
  it("is over when the next block only comes the day after", () => {
    const w = setLeftOpen(W, undefined, true, T - 13 * 60 * MIN);
    expect(waitsNow(w, block(), T)).not.toBeNull();
    expect(tieOpen(w, undefined, T)).toEqual(W);
  });
});

describe("the pages that were kept", () => {
  const page = (id: string, url = `https://x.com/${id}`, at = T): KeptPage => ({ id, url, title: "", at });
  it("take only a web address, without a name and password in it, and a short title on one line", () => {
    expect(keptFrom({ id: "a", url: "https://me:pw@x.com/p?q=1", title: "  A\n title " }, T)).toEqual({ id: "a", url: "https://x.com/p?q=1", title: "A title", at: T });
    for (const bad of [null, {}, { id: "a" }, { id: "", url: "https://x.com" }, { id: "a", url: "javascript:1" }, { id: "a", url: "mini://history" }, { id: "a", url: `https://x.com/${"a".repeat(5000)}` }]) expect(keptFrom(bad, T)).toBeNull();
    expect(keptFrom({ id: "a", url: "https://x.com", title: "é".repeat(500) }, T)?.title).toHaveLength(200);
  });
  it("are one per time the person reached, and one per address", () => {
    const list = withKept([page("a"), page("b")], { ...page("a", "https://x.com/moved"), title: "Moved" });
    expect(list.map((p) => [p.id, p.url])).toEqual([["b", "https://x.com/b"], ["a", "https://x.com/moved"]]);
    expect(withKept(list, page("c", "https://x.com/b")).map((p) => p.id)).toEqual(["a", "c"]);
    expect(withKept(list, { ...page("a", "https://x.com/moved", T + 1), title: "Moved" })).toBe(list);
    expect(withoutKept(list, "none")).toBe(list);
  });
  it("go after a day, and are never more than a few", () => {
    const old = page("old", undefined, T - KEPT_FOR_MS), now = page("now");
    expect(parseKept([old, now, { id: 1 }, "x"], T)).toEqual([now]);
    expect(pruneKept([old, now], T)).toEqual([now]);
    expect(pruneKept([old], T)).toBeUndefined();
    const all = [now]; expect(pruneKept(all, T)).toBe(all);
    let list: KeptPage[] = [];
    for (let i = 0; i < 50; i++) list = withKept(list, page(String(i)));
    expect(list).toHaveLength(KEPT_MAX);
  });
  it("are named by their title, or by their address when they were never opened", () => {
    expect(keptWords({ ...page("a", "https://www.youtube.com/watch?v=1"), title: "Film" })).toEqual({ name: "Film", where: "youtube.com" });
    expect(keptWords(page("a", "https://www.youtube.com/watch?v=1"))).toEqual({ name: "youtube.com/watch?v=1", where: "" });
    expect(keptWords(page("a", "https://x.com/"))).toEqual({ name: "x.com", where: "" });
  });
});
