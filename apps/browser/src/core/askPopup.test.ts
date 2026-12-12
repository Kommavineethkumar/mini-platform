import { describe, expect, it } from "vitest";
import { endPopupFroms, MAX_POPUP_FROMS, notePopupIn, popupFromLine, popupMarkLabel, popupMarkShort, popupMarkShows, popupNote, popupOpenedLine, popupOpenerHolds, popupOpenerRequest, popupsOpenedFrom } from "./askPopup";

const used = (name: string) => ({ kind: "element" as const, name });
const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };

describe("the pop-up note", () => {
  it("names the control the person used, on the tab in front", () => {
    expect(popupNote({ target: "maps.example", opener: "news.example", anchor: used("Directions"), agent: false, front: true }))
      .toBe("Opened maps.example in a new tab, from “Directions” on news.example.");
  });
  it("says another page of the same site plainly", () => {
    expect(popupNote({ target: "news.example", opener: "news.example", anchor: used("Read more"), agent: false, front: true }))
      .toBe("Opened another news.example page in a new tab, from “Read more” on news.example.");
  });
  it("says a background pop-up came from a control", () => {
    expect(popupNote({ target: "maps.example", opener: "news.example", anchor: used(""), agent: false, front: false }))
      .toBe("news.example opened maps.example in the background, from a control.");
  });
  it("says when the agent used it", () => {
    expect(popupNote({ target: "pay.example", opener: "shop.example", anchor: used("Checkout"), agent: true, front: false }))
      .toBe("shop.example opened pay.example in the background when the agent used “Checkout”.");
  });
  it("falls back to saying Mini couldn't tell, never guessing a frame or a script", () => {
    expect(popupNote({ target: "ads.example", opener: "news.example", anchor: null, agent: false, front: false }))
      .toBe("news.example opened ads.example in the background. Mini couldn't tell which part of the page did.");
    expect(popupNote({ target: "ads.example", opener: "news.example", anchor: { kind: "frame", name: "" }, agent: false, front: true }))
      .toBe("news.example opened ads.example in a new tab. Mini couldn't tell which part of the page did.");
  });
});

describe("where a pop-up tab came from", () => {
  it("keeps the control as a label, with who used it", () => {
    const a = notePopupIn([], { tabId: "t2", opener: "news.example", anchor: used("Directions"), agent: false, private: false }, 5);
    expect(a).toEqual([{ tabId: "t2", opener: "news.example", at: 5, from: { kind: "control", name: "Directions" } }]);
    expect(popupFromLine(must(a[0]))).toBe("Opened by news.example when you used “Directions”");
    const b = notePopupIn([], { tabId: "t3", opener: "shop.example", anchor: used("Checkout"), agent: true, private: false }, 6);
    expect(popupFromLine(must(b[0]))).toBe("Opened by shop.example when the agent used “Checkout”");
  });
  it("says so when nothing was found", () => {
    const a = notePopupIn([], { tabId: "t2", opener: "news.example", anchor: null, agent: false, private: false }, 5);
    expect(must(a[0]).from).toBeUndefined();
    expect(popupFromLine(must(a[0]))).toBe("Opened by news.example. Mini couldn't tell which part of the page did.");
  });
  it("keeps nothing for a private tab or a page with no host", () => {
    const none: never[] = [];
    expect(notePopupIn(none, { tabId: "t2", opener: "news.example", anchor: used("x"), agent: false, private: true }, 5)).toBe(none);
    expect(notePopupIn(none, { tabId: "t2", opener: "", anchor: used("x"), agent: false, private: false }, 5)).toBe(none);
  });
  it("replaces an entry for the same tab and keeps at most the newest", () => {
    let a = notePopupIn([], { tabId: "t2", opener: "a.example", anchor: null, agent: false, private: false }, 1);
    a = notePopupIn(a, { tabId: "t2", opener: "b.example", anchor: null, agent: false, private: false }, 2);
    expect(a.map((x) => x.opener)).toEqual(["b.example"]);
    for (let i = 0; i < MAX_POPUP_FROMS + 5; i++) a = notePopupIn(a, { tabId: `n${i}`, opener: "c.example", anchor: null, agent: false, private: false }, i);
    expect(a).toHaveLength(MAX_POPUP_FROMS);
    expect(a.at(-1)?.tabId).toBe(`n${MAX_POPUP_FROMS + 4}`);
  });
  it("goes when its tab closes, and stays the same array otherwise", () => {
    const a = notePopupIn([], { tabId: "t2", opener: "news.example", anchor: null, agent: false, private: false }, 1);
    expect(endPopupFroms(a, [{ id: "t2" }])).toBe(a);
    expect(endPopupFroms(a, [{ id: "t1" }])).toEqual([]);
  });
});

describe("the pop-up's mark in the address (round fifty-four)", () => {
  it("keeps the origin the pop-up opened, and nothing for an address that is not a web page", () => {
    const a = notePopupIn([], { tabId: "t2", opener: "news.example", anchor: null, agent: false, private: false, url: "https://maps.example/route?x=1" }, 5);
    expect(must(a[0]).origin).toBe("https://maps.example");
    const b = notePopupIn([], { tabId: "t2", opener: "news.example", anchor: null, agent: false, private: false, url: "about:blank" }, 5);
    expect(must(b[0]).origin).toBeUndefined();
  });
  it("shows only while the tab is on the site the pop-up opened", () => {
    const p = { origin: "https://maps.example" };
    expect(popupMarkShows(p, "https://maps.example/other")).toBe(true);
    expect(popupMarkShows(p, "https://elsewhere.example/")).toBe(false);
    expect(popupMarkShows(p, "http://maps.example/")).toBe(false);
    expect(popupMarkShows({}, "https://maps.example/")).toBe(false);
    expect(popupMarkShows(undefined, "https://maps.example/")).toBe(false);
    expect(popupMarkShows(p, "not a url")).toBe(false);
  });
  it("names the opener, the control and who used it", () => {
    expect(popupMarkShort({ opener: "news.example" })).toBe("from news.example");
    expect(popupMarkLabel({ opener: "news.example", from: { kind: "control", name: "Directions" } }))
      .toBe("A pop-up from news.example, opened when you used “Directions”. Opens site information.");
    expect(popupMarkLabel({ opener: "shop.example", from: { kind: "control", name: "Checkout", agent: true } }))
      .toBe("A pop-up from shop.example, opened when the agent used “Checkout”. Opens site information.");
  });
  it("falls back to the address when nothing was found, and says so", () => {
    expect(popupMarkLabel({ opener: "news.example" }))
      .toBe("A pop-up from news.example. Mini couldn't tell which part of the page opened it. Opens site information.");
  });
});

describe("the mark on the control that opened a pop-up (round fifty-seven)", () => {
  const base = { opener: "news.example", agent: false, private: false };
  const opener = { id: "t1", url: "https://news.example/story" };

  it("keeps the opener tab and its address with the entry, only when both are known", () => {
    const one = must(notePopupIn([], { ...base, tabId: "t2", anchor: used("Directions"), url: "https://maps.example/r", openerTabId: "t1", openerUrl: opener.url }, 1)[0]);
    expect(one).toMatchObject({ openerTabId: "t1", openerUrl: opener.url });
    const none = must(notePopupIn([], { ...base, tabId: "t2", anchor: null, url: "https://maps.example/r", openerTabId: "t1" }, 1)[0]);
    expect(none.openerTabId).toBeUndefined();
  });

  it("lists the pop-ups opened from this tab while it is on the same page, never on a private tab", () => {
    let list = notePopupIn([], { ...base, tabId: "t2", anchor: used("Directions"), url: "https://maps.example/r", openerTabId: "t1", openerUrl: opener.url }, 1);
    list = notePopupIn(list, { ...base, tabId: "t3", anchor: null, url: "https://ads.example/", openerTabId: "t1", openerUrl: opener.url }, 2);
    list = notePopupIn(list, { ...base, tabId: "t4", anchor: null, url: "https://ads.example/", openerTabId: "t9", openerUrl: opener.url }, 3);
    expect(popupsOpenedFrom(list, opener).map((p) => p.tabId)).toEqual(["t2", "t3"]);
    expect(popupsOpenedFrom(list, { ...opener, url: "https://news.example/other" })).toEqual([]);
    expect(popupsOpenedFrom(list, { ...opener, private: true })).toEqual([]);
  });

  it("holds while its pop-up is open and the opener is on the page it was drawn on", () => {
    const list = notePopupIn([], { ...base, tabId: "t2", anchor: used("Directions"), url: "https://maps.example/r", openerTabId: "t1", openerUrl: opener.url }, 1);
    const m = { popupTabId: "t2", openerTabId: "t1", openerUrl: opener.url };
    expect(popupOpenerHolds(list, m)).toBe(true);
    expect(popupOpenerHolds([], m)).toBe(false);
    expect(popupOpenerHolds(list, { ...m, openerUrl: "https://news.example/other" })).toBe(false);
    expect(popupOpenerRequest("t2")).toBe("popup:t2");
  });

  it("words the opener's line with who used what, or says Mini couldn't tell", () => {
    expect(popupOpenedLine({ origin: "https://www.maps.example", from: { kind: "control", name: "Directions" } })).toBe("maps.example, opened when you used “Directions”");
    expect(popupOpenedLine({ origin: "https://maps.example", from: { kind: "control", name: "Checkout", agent: true } })).toBe("maps.example, opened when the agent used “Checkout”");
    expect(popupOpenedLine({ origin: "https://ads.example" })).toBe("ads.example. Mini couldn't tell which part of the page opened it.");
  });
});
