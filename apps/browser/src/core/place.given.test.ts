// Pins as places, giving a place back: unpinning a tab from Mini, or "Pin this page instead", used to forget the place, its spot
// and its other places for good. The Browser now keeps the one given up a minute (`given`, on this device only, never
// published) and answers `undo: "undoPlace"`; Mini's Undo sends `undoPlace`, which pins the tab again with that place only while
// nothing has changed it since. The shell's half is ui/shell/src/frame/sidebar/places.undo.ui.test.ts.
import { describe, expect, it } from "vitest";
import { canTakeBackPlace, isGivenPlace, PLACE_UNDO_MS, UNDO_PLACE, type Spot } from "./place";
import { buildEntries, CommandError, planAction, tabActions } from "./sidebar";
import { emptyTabs, restoreTabs, tabsReducer as r, type TabAction } from "./tabs";
import type { TabsState } from "./types";

const apply = (s: TabsState, ...a: TabAction[]) => a.reduce(r, s);
const tab = (s: TabsState, id = "a") => { const t = s.tabs.find((x) => x.id === id); if (!t) throw new Error(`no tab ${id}`); return t; };
const env = (now: number) => ({ now, uid: (p: string) => `${p}_new` });
const SPOT: Spot = { x: 0, y: 2000, sel: "Throttle writers when the queue grows", h: 4000, at: 4000 };
const MID: Spot = { x: 0, y: 900, near: "Choosing a batch size", nearTop: 8, h: 4000, at: 4100 };
/** Tab `a` pinned on the bulk page with a spot and another place; tab `b` open beside it. */
const placed = () => apply(
  emptyTabs(),
  { type: "open", id: "a", url: "https://docs.example/bulk", title: "Bulk API", now: 1000 } as TabAction,
  { type: "open", id: "b", url: "https://other.example/", title: "Other", now: 1100 } as TabAction,
  { type: "pin", id: "a", pinned: true },
  { type: "placeSpot", id: "a", spot: SPOT },
  { type: "placeAdd", id: "a", placeId: "p1", spot: MID },
);
/** Run a sidebar action through its plan, as the Browser's command handler does. */
const run = (s: TabsState, action: string, now: number, id = "a") => {
  const plan = planAction(s, tab(s, id), action, env(now));
  return { s: apply(s, ...plan.actions), plan };
};

describe("unpinning from Mini", () => {
  it("ends the place but keeps it a minute, answering the way back", () => {
    const { s, plan } = run(placed(), "unpin", 5000);
    expect(plan.result).toEqual({ undo: UNDO_PLACE });
    const t = tab(s);
    expect(t.pinned).toBe(false);
    expect(t.home).toBeUndefined();
    expect(t.given?.by).toBe("unpinned");
    expect(t.given?.home.spot).toEqual(SPOT);
    expect(t.given?.home.more?.map((p) => p.id)).toEqual(["p1"]);
    // Never in the menu, and nothing of it in the published entry.
    expect(tabActions(t, s).some((a) => a.id === UNDO_PLACE)).toBe(false);
    expect(JSON.stringify(buildEntries(s, { now: 6000 }))).not.toContain("Throttle writers");
  });

  it("Undo pins it again with its place, spot and other places, leading the list", () => {
    let { s } = run(placed(), "unpin", 5000);
    s = apply(s, { type: "move", id: "a", beforeId: null });
    s = run(s, UNDO_PLACE, 5000 + 30_000).s;
    const t = tab(s);
    expect(t.pinned).toBe(true);
    expect(t.home?.url).toBe("https://docs.example/bulk");
    expect(t.home?.spot).toEqual(SPOT);
    expect(t.home?.more?.map((p) => p.id)).toEqual(["p1"]);
    expect(t.given).toBeUndefined();
    expect(s.tabs[0]?.id).toBe("a");
    expect(tabActions(t, s).map((a) => a.id)).toContain("place");
    // Once is all: a second Undo has nothing to bring back.
    expect(() => run(s, UNDO_PLACE, 5000 + 31_000)).toThrow(CommandError);
  });

  it("brings it back even after the tab followed a link, as away from its place", () => {
    let { s } = run(placed(), "unpin", 5000);
    s = apply(s, { type: "update", id: "a", patch: { url: "https://docs.example/bulk/errors", title: "Errors" } });
    s = run(s, UNDO_PLACE, 9000).s;
    expect(tabActions(tab(s), s)[0]).toEqual({ id: "home", label: "Back to Bulk API" });
  });

  it("refuses after the minute, after it was pinned again or put in a group, and forgets it once stale", () => {
    const gone = run(placed(), "unpin", 5000).s;
    expect(() => run(gone, UNDO_PLACE, 5000 + PLACE_UNDO_MS + 1)).toThrow(/can't be brought back/);
    const repinned = apply(gone, { type: "pin", id: "a", pinned: true });
    expect(tab(repinned).given).toBeUndefined();
    const grouped = apply(gone, { type: "createGroup", id: "g1", name: "Reading", tabId: "a" });
    expect(canTakeBackPlace(tab(grouped), 6000)).toBe(false);
    // Any action that knows the time drops a given-up place Undo can no longer reach.
    const later = apply(gone, { type: "activate", id: "b", now: 5000 + PLACE_UNDO_MS + 1 });
    expect(tab(later).given).toBeUndefined();
  });

  it("keeps nothing for a tab with no place, or when unpinned without the time (the tab strip)", () => {
    const plain = apply(emptyTabs(), { type: "open", id: "a", url: "https://x.example/", title: "X", now: 1 } as TabAction);
    const p = planAction(plain, tab(plain), "unpin", env(5));
    expect(p.result).toBeUndefined();
    const strip = apply(placed(), { type: "pin", id: "a", pinned: false });
    expect(tab(strip).given).toBeUndefined();
  });
});

describe("Pin this page instead", () => {
  const awayFrom = () => apply(placed(), { type: "update", id: "a", patch: { url: "https://docs.example/bulk/errors", title: "Errors" } });

  it("keeps the old place a minute, and Undo puts it back while the new page is still the place", () => {
    const { s, plan } = run(awayFrom(), "rehome", 7000);
    expect(plan.result).toEqual({ undo: UNDO_PLACE });
    expect(tab(s).home?.url).toBe("https://docs.example/bulk/errors");
    expect(tab(s).given).toMatchObject({ by: "swapped", made: "docs.example/bulk/errors" });
    const back = run(s, UNDO_PLACE, 8000).s;
    expect(tab(back).home?.url).toBe("https://docs.example/bulk");
    expect(tab(back).home?.spot).toEqual(SPOT);
    expect(tabActions(tab(back), back)[0]).toEqual({ id: "home", label: "Back to Bulk API" });
  });

  it("refuses once the place changed again since", () => {
    let s = run(awayFrom(), "rehome", 7000).s;
    s = apply(s, { type: "update", id: "a", patch: { url: "https://docs.example/bulk/retry", title: "Retry" } }, { type: "rehome", id: "a" });
    expect(canTakeBackPlace(tab(s), 8000)).toBe(false);
    expect(() => run(s, UNDO_PLACE, 8000)).toThrow(CommandError);
  });
});

describe("keeping it on this device", () => {
  it("reads a well-formed given-up place back from storage and drops a malformed one", () => {
    const s = run(placed(), "unpin", 5000).s;
    const back = restoreTabs(JSON.parse(JSON.stringify(s)), "shared");
    expect(tab(back).given).toEqual(tab(s).given);
    const bad = JSON.parse(JSON.stringify(s));
    bad.tabs[0].given.by = "stolen";
    expect(tab(restoreTabs(bad, "shared")).given).toBeUndefined();
    expect(isGivenPlace({ home: { url: "https://a.example/", title: "A" }, at: 1, by: "swapped" })).toBe(false);
    expect(isGivenPlace({ home: { url: "https://a.example/", title: "A" }, at: 1, by: "unpinned" })).toBe(true);
  });

  it("a private or agent tab never keeps one", () => {
    const priv = apply(emptyTabs(), { type: "open", id: "a", url: "https://x.example/", title: "X", private: true, now: 1 } as TabAction, { type: "pin", id: "a", pinned: true });
    const p = run(priv, "unpin", 10);
    expect(p.plan.result).toBeUndefined();
    expect(tab(p.s).given).toBeUndefined();
  });
});
