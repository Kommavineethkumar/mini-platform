// Pins as places from the Browser's own toolbar (design hub sidebar.html#places: the page bar's "Pin this place" beside the
// address): which one step the button offers, and that the band gets the same button only while there is one.
import { describe, expect, it } from "vitest";
import { pagePlaceItems, toolbarPlaceStep } from "./pagePlace";
import type { Spot } from "./place";
import { emptyTabs, tabsReducer as r, type TabAction } from "./tabs";
import type { TabsState } from "./types";
import { PLACE_ITEM, toolbarItems, type ToolbarInput } from "./toolbar";

const apply = (s: TabsState, ...a: TabAction[]) => a.reduce(r, s);
const open = (id: string, url: string, title: string, extra: Record<string, unknown> = {}): TabAction => ({ type: "open", id, url, title, now: 1000, ...extra } as TabAction);
const SPOT: Spot = { x: 0, y: 1840, sel: "Every line must end with a newline", pre: "format", near: "Bulk request format", nearTop: 4, h: 6000, at: 4000 };
const desk = () => apply(emptyTabs(), open("a", "https://docs.example/bulk", "Bulk API"));
const pinned = (spot: Spot | null = SPOT) => apply(desk(), { type: "pin", id: "a", pinned: true }, ...(spot ? [{ type: "placeSpot", id: "a", spot } as TabAction] : []));
const step = (s: TabsState, id = "a") => toolbarPlaceStep(s.tabs.find((t) => t.id === id));

describe("the toolbar's Pin this place", () => {
  it("an unpinned page: Pin this place, not pressed", () => {
    expect(step(desk())).toEqual({ action: "pin", label: "Pin this place", active: false });
  });
  it("a pinned place with a spot: pin another place here, drawn pressed", () => {
    expect(step(pinned())).toEqual({ action: "addPlace", label: "Pin this place too", active: true });
  });
  it("no room for another place: move the spot, with the menu's own words", () => {
    let s = pinned();
    for (const id of ["p1", "p2", "p3"]) s = apply(s, { type: "placeAdd", id: "a", placeId: id, spot: { ...SPOT, at: SPOT.at + id.length * 100 } });
    expect(step(s)).toEqual({ action: "spot", label: "Move your spot here", active: true });
  });
  it("no spot kept, or the page lost it: Pin this place keeps one", () => {
    expect(step(pinned(null))).toEqual({ action: "spot", label: "Pin this place", active: true });
    expect(step(apply(pinned(), { type: "placeMoved", id: "a", moved: true }))?.action).toBe("spot");
  });
  it("away from the place: the way back, not pressed", () => {
    const s = apply(pinned(), { type: "update", id: "a", patch: { url: "https://docs.example/refresh", title: "Refresh API" } });
    expect(step(s)).toEqual({ action: "home", label: "Back to Bulk API", active: false });
  });
  it("never a private tab, the agent's tab, a page not on the web, or no tab", () => {
    const s = apply(emptyTabs(), open("p", "https://docs.example/", "P", { private: true }), open("g", "https://docs.example/", "G", { agent: true }), open("n", "about:blank", "New tab"));
    for (const id of ["p", "g", "n"]) expect(step(s, id)).toBeNull();
    expect(toolbarPlaceStep(undefined)).toBeNull();
  });
  it("always the page menu's first step, so the two never disagree", () => {
    const states = [desk(), pinned(), pinned(null), apply(pinned(), { type: "update", id: "a", patch: { url: "https://docs.example/x", title: "X" } })];
    for (const s of states) {
      const t = s.tabs[0];
      expect(step(s)?.action).toBe(pagePlaceItems(t)[0]?.action);
    }
  });
});

describe("the band's pin item", () => {
  const base: ToolbarInput = {
    url: "https://docs.example/bulk", title: "Bulk API", isPrivate: false, agentHeld: false, agentDriving: false, web: true, loading: false,
    engineName: "Built-in", tabCount: 1, bookmarked: false, reader: "off", zoom: 1, downloadsBusy: 0, downloadsUnseen: 0, closedCount: 0,
    inspectable: false, standalone: false, canShare: false, walkthroughOn: false, canSnooze: true, snoozed: [], hasPrivateTabs: false, hosted: true, hostedTabs: false,
  };
  const pin = (i: ToolbarInput) => toolbarItems(i).find((x) => x.id === PLACE_ITEM);
  it("is there only when the Browser offers a step (Gravity on, a tab that can be a place)", () => {
    expect(pin(base)).toBeUndefined();
    expect(pin({ ...base, place: { label: "Pin this place", active: false } })).toEqual({ id: PLACE_ITEM, name: "Pin this place", title: "Pin this place", icon: "pin", default: "menu", rare: true });
    expect(pin({ ...base, place: { label: "Pin this place too", active: true } })).toMatchObject({ title: "Pin this place too", active: true, default: "band" });
  });
  it("never on a page that is not on the web, or with no words", () => {
    expect(pin({ ...base, web: false, place: { label: "Pin this place", active: false } })).toBeUndefined();
    expect(pin({ ...base, place: { label: "  ", active: false } })).toBeUndefined();
  });
  it("sits before the bookmark star", () => {
    const ids = toolbarItems({ ...base, place: { label: "Pin this place", active: false } }).map((x) => x.id);
    expect(ids.indexOf(PLACE_ITEM)).toBe(ids.indexOf("bookmark") - 1);
  });
});
