// Pins as places from the page's own menu (design hub sidebar.html#places: "click a paragraph, press Pin this place"): which
// steps the menu offers, and what Undo puts back after each step that moved or forgot something.
import { describe, expect, it } from "vitest";
import { PAGE_PLACE_UNDO_MS, pagePlaceItems, pagePlaceUndoneWords, pagePlaceUndoOf, pagePlaceUndoPlan, pagePlaceWords } from "./pagePlace";
import type { Spot } from "./place";
import { planAction } from "./sidebar";
import { emptyTabs, tabsReducer as r, type TabAction } from "./tabs";
import type { TabsState } from "./types";

const apply = (s: TabsState, ...a: TabAction[]) => a.reduce(r, s);
const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };
const tab = (s: TabsState, id: string) => must(s.tabs.find((t) => t.id === id), `tab ${id}`);
const open = (id: string, url: string, title: string, extra: Record<string, unknown> = {}): TabAction => ({ type: "open", id, url, title, now: 1000, ...extra } as TabAction);
const SPOT: Spot = { x: 0, y: 1840, sel: "Every line must end with a newline", pre: "format", near: "Bulk request format", nearTop: 4, h: 6000, at: 4000 };
const NEW: Spot = { x: 0, y: 3200, sel: "Retry only the failed items", near: "Handling partial failures", nearTop: 2, h: 6000, at: 9000 };

/** Three tabs, the bulk page in a group between two others. */
function desk(): TabsState {
  let s = apply(emptyTabs(), open("x", "https://news.example/", "News"), open("a", "https://docs.example/bulk", "Bulk API"), open("y", "https://mail.example/", "Mail"));
  s = apply(s, { type: "createGroup", id: "g1", name: "Audit", tabId: "a" });
  return s;
}
const pin = (s: TabsState, spot: Spot | null = SPOT) => apply(s, { type: "pin", id: "a", pinned: true }, ...(spot ? [{ type: "placeSpot", id: "a", spot } as TabAction] : []));
const items = (s: TabsState, id = "a", sel = "") => pagePlaceItems(tab(s, id), sel).map((i) => `${i.action}:${i.label}`);

describe("what the page's menu offers", () => {
  it("an unpinned page: Pin this place, naming the selected words when there are some", () => {
    expect(items(desk())).toEqual(["pin:Pin this place"]);
    expect(items(desk(), "a", "Every line")).toEqual(["pin:Pin this place, with the selected words"]);
  });
  it("never a private tab, the agent's tab or a page that is not on the web", () => {
    const s = apply(emptyTabs(), open("p", "https://docs.example/", "P", { private: true }), open("g", "https://docs.example/", "G", { agent: true }), open("n", "about:blank", "New tab"));
    expect(items(s, "p")).toEqual([]);
    expect(items(s, "g")).toEqual([]);
    expect(items(s, "n")).toEqual([]);
    expect(pagePlaceItems(undefined)).toEqual([]);
  });
  it("a pinned place with a spot: pin another place here, or move the spot", () => {
    expect(items(pin(desk()))).toEqual(["addPlace:Pin this place too", "spot:Move your spot here"]);
  });
  it("a pinned place with no spot, or one the page lost: keep this one", () => {
    expect(items(pin(desk(), null))).toEqual(["spot:Pin this place"]);
    expect(items(apply(pin(desk()), { type: "placeMoved", id: "a", moved: true }))).toEqual(["spot:Pin this place"]);
  });
  it("four places on the page: only moving the spot", () => {
    let s = pin(desk());
    for (const id of ["p1", "p2", "p3"]) s = apply(s, { type: "placeAdd", id: "a", placeId: id, spot: { ...NEW, at: NEW.at + id.length } });
    expect(items(s)).toEqual(["spot:Move your spot here"]);
  });
  it("away from the place: the way back first, then this page instead", () => {
    const s = apply(pin(desk()), { type: "update", id: "a", patch: { url: "https://docs.example/refresh", title: "Refresh API" } });
    expect(items(s)).toEqual(["home:Back to Bulk API", "rehome:Pin this page instead"]);
  });
  it("every step it offers is one the tab menu takes", () => {
    const states = [desk(), pin(desk()), pin(desk(), null), apply(pin(desk()), { type: "update", id: "a", patch: { url: "https://docs.example/other", title: "Other" } })];
    for (const s of states) for (const i of pagePlaceItems(tab(s, "a"))) expect(() => planAction(s, tab(s, "a"), i.action, { now: 5000, uid: (p) => `${p}_1` })).not.toThrow();
  });
});

describe("Undo after Pin this place", () => {
  it("unpins it and puts it back where it was, in its group, keeping no place", () => {
    const before = desk();
    const after = pin(before);
    const u = must(pagePlaceUndoOf("pin", "a", before, after, 10_000));
    expect(u).toMatchObject({ kind: "pin", group: "g1", beforeId: "y" });
    expect(pagePlaceWords(u, after, before)).toBe("Pinned this place on Bulk API. Mini will bring you back to this passage.");
    const back = apply(after, ...must(pagePlaceUndoPlan(u, after, 12_000)));
    expect(back.tabs.map((t) => t.id)).toEqual(before.tabs.map((t) => t.id));
    expect(tab(back, "a")).toMatchObject({ pinned: false, group: "g1" });
    expect(tab(back, "a").home).toBeUndefined();
    expect(tab(back, "a").given).toBeUndefined();
  });
  it("a page whose spot could not be read says so", () => {
    const before = desk();
    const after = pin(before, null);
    expect(pagePlaceWords(must(pagePlaceUndoOf("pin", "a", before, after, 10_000)), after, before)).toBe("Pinned Bulk API. Its spot couldn't be read, so it opens at the top.");
  });
  it("the last tab goes back to the end", () => {
    const before = apply(emptyTabs(), open("x", "https://news.example/", "News"), open("a", "https://docs.example/bulk", "Bulk API"));
    const after = pin(before);
    const back = apply(after, ...must(pagePlaceUndoPlan(must(pagePlaceUndoOf("pin", "a", before, after, 10_000)), after, 11_000)));
    expect(back.tabs.map((t) => t.id)).toEqual(["x", "a"]);
  });
  it("does nothing when too late, or when the tab was unpinned or pinned on another page since", () => {
    const before = desk();
    const after = pin(before);
    const u = must(pagePlaceUndoOf("pin", "a", before, after, 10_000));
    expect(pagePlaceUndoPlan(u, after, 10_000 + PAGE_PLACE_UNDO_MS + 1)).toBeNull();
    expect(pagePlaceUndoPlan(u, apply(after, { type: "pin", id: "a", pinned: false }), 11_000)).toBeNull();
    const elsewhere = apply(after, { type: "update", id: "a", patch: { url: "https://docs.example/other", title: "Other" } }, { type: "rehome", id: "a" });
    expect(pagePlaceUndoPlan(u, elsewhere, 11_000)).toBeNull();
    expect(pagePlaceUndoPlan(u, apply(after, { type: "close", id: "a" }), 11_000)).toBeNull();
    expect(pagePlaceUndoneWords(u, false)).toBe("That changed since, so it stays as it is.");
  });
});

describe("Undo after a new spot", () => {
  it("puts back the spot it replaced, only while the new one is kept", () => {
    const before = pin(desk());
    const after = apply(before, { type: "placeSpot", id: "a", spot: NEW });
    const u = must(pagePlaceUndoOf("spot", "a", before, after, 10_000));
    expect(pagePlaceWords(u, after, before)).toBe("Moved your spot on Bulk API. Mini will bring you back to this passage.");
    expect(tab(apply(after, ...must(pagePlaceUndoPlan(u, after, 11_000))), "a").home?.spot).toEqual(SPOT);
    const again = apply(after, { type: "placeSpot", id: "a", spot: { ...NEW, at: 9500 } });
    expect(pagePlaceUndoPlan(u, again, 11_000)).toBeNull();
  });
  it("a spot the page had lost comes back as lost; a first spot is forgotten", () => {
    const lost = apply(pin(desk()), { type: "placeMoved", id: "a", moved: true });
    const after = apply(lost, { type: "placeSpot", id: "a", spot: NEW });
    const back = apply(after, ...must(pagePlaceUndoPlan(must(pagePlaceUndoOf("spot", "a", lost, after, 10_000)), after, 11_000)));
    expect(tab(back, "a").home).toMatchObject({ spot: SPOT, moved: true });
    const none = pin(desk(), null);
    const first = apply(none, { type: "placeSpot", id: "a", spot: NEW });
    const u = must(pagePlaceUndoOf("spot", "a", none, first, 10_000));
    expect(pagePlaceWords(u, first, none)).toBe("Mini will bring you back to this passage on Bulk API.");
    expect(tab(apply(first, ...must(pagePlaceUndoPlan(u, first, 11_000))), "a").home?.spot).toBeUndefined();
  });
  it("nothing to undo when no new spot was kept", () => {
    const s = pin(desk());
    expect(pagePlaceUndoOf("spot", "a", s, s, 10_000)).toBeNull();
  });
});

describe("Undo after Pin this page instead", () => {
  it("brings back the place it gave up, with its spot", () => {
    const away = apply(pin(desk()), { type: "update", id: "a", patch: { url: "https://docs.example/refresh", title: "Refresh API" } });
    const after = apply(away, { type: "rehome", id: "a", now: 10_000 });
    const u = must(pagePlaceUndoOf("rehome", "a", away, after, 10_000));
    expect(pagePlaceWords(u, after, away)).toBe("Pinned this page instead of Bulk API.");
    const back = apply(after, ...must(pagePlaceUndoPlan(u, after, 11_000)));
    expect(tab(back, "a").home).toMatchObject({ url: "https://docs.example/bulk", spot: SPOT });
    expect(pagePlaceUndoneWords(u, true)).toBe("Brought back the place you had.");
  });
  it("going back to the place or pinning another place there is not undone", () => {
    const s = pin(desk());
    expect(pagePlaceUndoOf("home", "a", s, s, 10_000)).toBeNull();
    expect(pagePlaceUndoOf("addPlace", "a", s, apply(s, { type: "placeAdd", id: "a", placeId: "p1", spot: NEW }), 10_000)).toBeNull();
  });
});
