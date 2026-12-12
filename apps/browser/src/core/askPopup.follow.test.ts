// Labs, Ask from where it asked, round sixty-six: a pop-up keeps its mark through its own redirects as it opens.
import { describe, expect, it } from "vitest";
import { followPopupIn, notePopupIn, POPUP_FOLLOW_MS, POPUP_SETTLE_MS, popupMarkShows, popupStepOf, popupStillOpening, popupViaLine, type PopupFroms } from "./askPopup";

const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };
const base = { opener: "news.example", anchor: null, agent: false, private: false };
const opened = (url = "https://news.example/auth/start", at = 0, more: { openedUrl?: string; landed?: boolean } = {}): PopupFroms =>
  notePopupIn([], { ...base, tabId: "t2", url, ...more }, at);

describe("following a pop-up while it opens", () => {
  it("moves the mark to the site a redirect lands on and keeps where it started", () => {
    const a = opened();
    const b = followPopupIn(a, "t2", { url: "https://accounts.example/signin?x=1" }, 100);
    const p = must(b[0]);
    expect(p.origin).toBe("https://accounts.example");
    expect(p.via).toBe("https://news.example");
    expect(popupMarkShows(p, "https://accounts.example/signin")).toBe(true);
    expect(popupMarkShows(p, "https://news.example/auth/start")).toBe(false);
  });

  it("keeps the first site through a chain of redirects", () => {
    let a = opened();
    a = followPopupIn(a, "t2", { url: "https://track.example/r" }, 10);
    a = followPopupIn(a, "t2", { url: "https://shop.example/deal" }, 20);
    expect(must(a[0])).toMatchObject({ origin: "https://shop.example", via: "https://news.example" });
  });

  it("stops following once the first page has loaded and settled, so the person's own link loses the mark as before", () => {
    let a = opened();
    a = followPopupIn(a, "t2", { url: "https://accounts.example/signin", loaded: true }, 100);
    expect(must(a[0]).landedAt).toBe(100);
    // A page that sends itself on at once still counts.
    a = followPopupIn(a, "t2", { url: "https://accounts.example/next" }, 100 + POPUP_SETTLE_MS);
    const settled = followPopupIn(a, "t2", { url: "https://elsewhere.example/" }, 101 + POPUP_SETTLE_MS);
    expect(settled).toBe(a);
    expect(popupMarkShows(must(settled[0]), "https://elsewhere.example/")).toBe(false);
  });

  it("follows a page that sends itself on right after it loaded", () => {
    let a = opened();
    a = followPopupIn(a, "t2", { loaded: true }, 50);
    a = followPopupIn(a, "t2", { url: "https://go.example/" }, 50 + POPUP_SETTLE_MS - 1);
    expect(must(a[0]).origin).toBe("https://go.example");
    // A second load does not restart the settle.
    a = followPopupIn(a, "t2", { loaded: true }, 60 + POPUP_SETTLE_MS);
    expect(must(a[0]).landedAt).toBe(50);
  });

  it("never follows past the hard limit, however slowly the page loads", () => {
    const a = opened("https://news.example/auth/start", 0);
    expect(popupStillOpening(must(a[0]), POPUP_FOLLOW_MS)).toBe(true);
    expect(followPopupIn(a, "t2", { url: "https://late.example/" }, POPUP_FOLLOW_MS + 1)).toBe(a);
  });

  it("changes nothing for another tab, the same site, an address that is not a web page, or an entry with no site", () => {
    const a = opened();
    expect(followPopupIn(a, "t9", { url: "https://x.example/" }, 1)).toBe(a);
    expect(followPopupIn(a, "t2", { url: "https://news.example/other" }, 1)).toBe(a);
    expect(followPopupIn(a, "t2", { url: "about:blank" }, 1)).toBe(a);
    const blank = notePopupIn([], { ...base, tabId: "t2", url: "about:blank" }, 0);
    expect(followPopupIn(blank, "t2", { url: "https://x.example/" }, 1)).toBe(blank);
  });

  it("keeps a redirect that already happened while Mini looked at the opener", () => {
    const a = opened("https://accounts.example/signin", 0, { openedUrl: "https://news.example/auth/start", landed: true });
    expect(must(a[0])).toMatchObject({ origin: "https://accounts.example", via: "https://news.example", landedAt: 0 });
    const same = opened("https://maps.example/r", 0, { openedUrl: "https://maps.example/r" });
    expect(must(same[0]).via).toBeUndefined();
    expect(must(same[0]).landedAt).toBeUndefined();
  });
});

describe("what an engine event says", () => {
  it("reads a move and a finished load, and nothing else", () => {
    expect(popupStepOf({ event: "navigated", url: "https://a.example/" })).toEqual({ url: "https://a.example/" });
    expect(popupStepOf({ event: "navigated", url: "https://a.example/", loading: false })).toEqual({ url: "https://a.example/", loaded: true });
    expect(popupStepOf({ event: "loaded" })).toEqual({ loaded: true });
    expect(popupStepOf({ event: "loading", loading: false })).toEqual({ loaded: true });
    expect(popupStepOf({ event: "loading", loading: true })).toBeNull();
    expect(popupStepOf({ event: "title" })).toBeNull();
  });
});

describe("site information's sent-on line", () => {
  it("says where it was sent on from, and nothing when it was not or came back", () => {
    expect(popupViaLine({ origin: "https://www.accounts.example", via: "https://news.example" })).toBe("It first opened news.example, which sent it on to accounts.example.");
    expect(popupViaLine({ origin: "https://accounts.example" })).toBe("");
    expect(popupViaLine({ origin: "https://news.example", via: "https://news.example" })).toBe("");
  });
});
