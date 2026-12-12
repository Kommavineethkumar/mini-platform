// Pins as places, the spot: where the person was on a place's page (scroll and selection) is kept on the place, only on the
// person's press, and a page that lost it is "moved". The page scripts themselves are tested in place.script.test.ts.
import { describe, expect, it } from "vitest";
import { atPlace, forgetSpot, hasSpot, isMoved, isSpot, keepSpot, markMoved, readRestore, readSpot, SPOT_LIMITS, type Spot } from "./place";
import { buildEntries, CommandError, planAction, tabActions } from "./sidebar";
import { emptyTabs, restoreTabs, tabsReducer as r, type TabAction } from "./tabs";
import type { TabsState } from "./types";

const apply = (s: TabsState, ...a: TabAction[]) => a.reduce(r, s);
const go = (id: string, url: string, title = ""): TabAction => ({ type: "update", id, patch: { url, title } });
const tab = (s: TabsState, id: string) => s.tabs.find((t) => t.id === id)!;
const env = { now: 5000, uid: (p: string) => `${p}_new` };
const SPOT: Spot = { x: 0, y: 1840, sel: "The bulk API performs many index operations in one call", pre: "Retries", near: "Bulk API", nearTop: 12, at: 4000 };
const pinned = (extra: Record<string, unknown> = {}) =>
  apply(r(emptyTabs(), { type: "open", id: "a", url: "https://docs.example/bulk", title: "Bulk API", now: 1000, ...extra } as TabAction), { type: "pin", id: "a", pinned: true });
const kept = () => r(pinned(), { type: "placeSpot", id: "a", spot: SPOT });
const ids = (s: TabsState) => tabActions(tab(s, "a"), s).map((a) => a.id);

describe("reading a spot", () => {
  it("keeps the offset, the passage with the words before it, and the block at the top, cut to the limits", () => {
    const long = "word ".repeat(400);
    const s = readSpot({ x: 3.4, y: 1840.6, sel: `  ${long}`, pre: "a\nfew   words before", near: "Bulk  API\tguide", nearTop: 12.2 }, 77)!;
    expect(s).toMatchObject({ x: 3, y: 1841, pre: "a few words before", near: "Bulk API guide", nearTop: 12, at: 77 });
    expect(s.sel!.length).toBe(SPOT_LIMITS.sel);
    expect(s.sel!.startsWith("word word")).toBe(true);
  });
  it("drops what is not a spot, and the parts that are empty", () => {
    expect(readSpot(null, 1)).toBeNull();
    expect(readSpot({ x: "1", y: 2 }, 1)).toBeNull();
    expect(readSpot({ x: 0, y: -5, sel: "  ", pre: "orphan", near: "no top" }, 1)).toEqual({ x: 0, y: 0, at: 1 });
  });
  it("checks a kept spot read back from storage", () => {
    expect(isSpot(SPOT)).toBe(true);
    expect(isSpot({ ...SPOT, sel: "x".repeat(SPOT_LIMITS.sel + 1) })).toBe(false);
    expect(isSpot({ ...SPOT, nearTop: undefined })).toBe(false);
    expect(isSpot({ x: 0, y: 0 })).toBe(false);
    expect(isSpot([SPOT])).toBe(false);
  });
  it("reads the restore script's answer", () => {
    expect(readRestore({ sel: "found", near: "found", moved: false })).toEqual({ moved: false });
    expect(readRestore({ moved: "yes" })).toBeNull();
    expect(readRestore(undefined)).toBeNull();
  });
});

describe("a place keeps a spot", () => {
  it("only while the tab is on its place's page, and a new spot is never moved", () => {
    let s = kept();
    expect(tab(s, "a").home).toEqual({ url: "https://docs.example/bulk", title: "Bulk API", spot: SPOT });
    s = r(s, { type: "placeMoved", id: "a", moved: true });
    expect(isMoved(tab(s, "a"))).toBe(true);
    s = r(s, { type: "placeSpot", id: "a", spot: { ...SPOT, y: 10 } });
    expect(tab(s, "a").home).toEqual({ url: "https://docs.example/bulk", title: "Bulk API", spot: { ...SPOT, y: 10 } });
    const away = r(s, go("a", "https://forum.example/t/1", "A thread"));
    expect(r(away, { type: "placeSpot", id: "a", spot: { ...SPOT, y: 99 } })).toBe(away);
  });

  it("a jump within the page is still the place", () => {
    const s = r(pinned(), go("a", "https://docs.example/bulk#retries", "Bulk API"));
    expect(atPlace(tab(s, "a"))).toBe(true);
    expect(hasSpot(tab(r(s, { type: "placeSpot", id: "a", spot: SPOT }), "a"))).toBe(true);
  });

  it("the title catching up keeps the spot; a new place or an unpin drops it", () => {
    let s = r(r(emptyTabs(), { type: "open", id: "a", url: "https://docs.example/bulk", title: "", now: 1 } as TabAction), { type: "pin", id: "a", pinned: true });
    s = r(s, { type: "placeSpot", id: "a", spot: SPOT });
    s = r(s, go("a", "https://docs.example/bulk", "Bulk API"));
    expect(tab(s, "a").home).toEqual({ url: "https://docs.example/bulk", title: "Bulk API", spot: SPOT });
    const rehomed = r(r(s, go("a", "https://docs.example/other", "Other")), { type: "rehome", id: "a" });
    expect(tab(rehomed, "a").home).toEqual({ url: "https://docs.example/other", title: "Other" });
    expect(tab(r(s, { type: "pin", id: "a", pinned: false }), "a").home).toBeUndefined();
  });

  it("forgetting drops the spot and the moved mark, and keeps the place", () => {
    const s = apply(kept(), { type: "placeMoved", id: "a", moved: true }, { type: "placeSpot", id: "a", spot: null });
    expect(tab(s, "a").home).toEqual({ url: "https://docs.example/bulk", title: "Bulk API" });
    expect(forgetSpot(tab(s, "a"))).toBe(tab(s, "a"));
  });

  it("moved is only said of a place with a spot, and saying it twice changes nothing", () => {
    const plain = tab(pinned(), "a");
    expect(markMoved(plain, true)).toBe(plain);
    const s = r(kept(), { type: "placeMoved", id: "a", moved: true });
    expect(r(s, { type: "placeMoved", id: "a", moved: true })).toBe(s);
    expect(isMoved(tab(r(s, { type: "placeMoved", id: "a", moved: false }), "a"))).toBe(false);
  });

  it("a private tab never keeps one", () => {
    const s = r(pinned({ private: true }), { type: "placeSpot", id: "a", spot: SPOT });
    expect(tab(s, "a").home).toBeUndefined();
    expect(keepSpot(tab(s, "a"), SPOT)).toBe(tab(s, "a"));
  });

  it("is read back from storage when well formed, and a malformed one drops the whole place (settled again)", () => {
    const s = r(kept(), { type: "placeMoved", id: "a", moved: true });
    expect(tab(restoreTabs(JSON.parse(JSON.stringify(s)), "shared"), "a").home).toEqual({ url: "https://docs.example/bulk", title: "Bulk API", spot: SPOT, moved: true });
    const bad = JSON.parse(JSON.stringify(s));
    bad.tabs[0].home.spot = { x: "far", y: 1 };
    expect(tab(restoreTabs(bad, "shared"), "a").home).toEqual({ url: "https://docs.example/bulk", title: "Bulk API" });
    bad.tabs[0].home = { url: "https://docs.example/bulk", title: "Bulk API", moved: "maybe" };
    expect(tab(restoreTabs(bad, "shared"), "a").home).toEqual({ url: "https://docs.example/bulk", title: "Bulk API" });
  });
});

describe("the sidebar offers the spot", () => {
  it("at its place: Remember this spot; with one kept: Back to where you were", () => {
    expect(ids(pinned())).toContain("spot");
    expect(ids(pinned())).not.toContain("place");
    expect(tabActions(tab(kept(), "a"), kept()).find((a) => a.id === "place")).toEqual({ id: "place", label: "Back to where you were" });
  });

  it("away it offers Back to … instead, and no spot to remember", () => {
    const s = r(kept(), go("a", "https://forum.example/t/1", "A thread"));
    expect(ids(s)[0]).toBe("home");
    expect(ids(s)).not.toContain("spot");
    expect(ids(s)).not.toContain("place");
  });

  it("moved: the entry says so, and offers to forget it or remember a new one", () => {
    const s = r(kept(), { type: "placeMoved", id: "a", moved: true });
    const e = buildEntries(s, { now: 9000 })[0]!;
    expect(e.subtitle).toBe("Your spot here moved");
    expect(ids(s)).toEqual(expect.arrayContaining(["spot", "forgetSpot"]));
    expect(ids(s)).not.toContain("place");
  });

  it("nothing of the spot goes into the published entry", () => {
    const json = JSON.stringify(buildEntries(r(kept(), { type: "placeMoved", id: "a", moved: true }), { now: 9000 }));
    expect(json).not.toContain("index operations");
    expect(json).not.toContain("Retries");
    expect(json).not.toContain("1840");
  });

  it("stays within the host's 32 actions at its place with a spot, and away with a moved one", () => {
    const engines = ["chromium", "firefox", "webkit"].map((id) => ({ id, family: id, label: id, builtIn: false, installed: true, downloaded: true, available: true }));
    const eng = { current: "system", engines, rules: { "docs.example": "chromium" }, effective: () => "system" } as never;
    let s = kept();
    for (let i = 0; i < 6; i++) s = r(s, { type: "createGroup", id: `g${i}`, name: `G${i}` });
    const awayMoved = apply(s, { type: "placeMoved", id: "a", moved: true }, go("a", "https://forum.example/t/1"));
    for (const x of [s, awayMoved]) expect(tabActions(tab(x, "a"), { ...x, activeId: null }, eng, true, { muted: true, state: "failed" }).length).toBeLessThanOrEqual(32);
  });

  it("an unpinned or private tab offers none of it", () => {
    const loose = r(emptyTabs(), { type: "open", id: "a", url: "https://docs.example/bulk", title: "Bulk API", now: 1 } as TabAction);
    expect(ids(loose)).not.toContain("spot");
    expect(ids(pinned({ private: true }))).not.toContain("spot");
  });
});

describe("what a press does", () => {
  it("pinning keeps the spot quietly; a private tab's pin keeps none", () => {
    const s = r(emptyTabs(), { type: "open", id: "a", url: "https://docs.example/bulk", title: "Bulk API", now: 1 } as TabAction);
    expect(planAction(s, tab(s, "a"), "pin", env)).toEqual({ actions: [{ type: "pin", id: "a", pinned: true }], effects: [{ kind: "spot", id: "a", quiet: true }] });
    const p = r(emptyTabs(), { type: "open", id: "a", url: "https://docs.example/bulk", title: "", private: true, now: 1 } as TabAction);
    expect(planAction(p, tab(p, "a"), "pin", env).effects).toEqual([]);
  });

  it("Remember this spot reads the page; away it is refused", () => {
    expect(planAction(pinned(), tab(pinned(), "a"), "spot", env)).toEqual({ actions: [], effects: [{ kind: "spot", id: "a" }] });
    const away = r(pinned(), go("a", "https://forum.example/t/1"));
    expect(() => planAction(away, tab(away, "a"), "spot", env)).toThrow(CommandError);
  });

  it("Back to … carries the spot to bring the page back to", () => {
    const s = r(kept(), go("a", "https://forum.example/t/1", "A thread"));
    expect(planAction(s, tab(s, "a"), "home", env).effects).toEqual([{ kind: "home", id: "a", url: "https://docs.example/bulk", spot: SPOT }, { kind: "activate", id: "a" }]);
  });

  it("Back to where you were shows the tab and brings the page back; without a spot it is refused", () => {
    const plan = planAction(kept(), tab(kept(), "a"), "place", env);
    expect(plan).toEqual({ actions: [{ type: "activate", id: "a", now: 5000 }], effects: [{ kind: "place", id: "a", spot: SPOT }, { kind: "activate", id: "a" }] });
    expect(() => planAction(pinned(), tab(pinned(), "a"), "place", env)).toThrow(/no spot/);
  });

  it("Forget the moved spot forgets it", () => {
    const s = r(kept(), { type: "placeMoved", id: "a", moved: true });
    expect(planAction(s, tab(s, "a"), "forgetSpot", env)).toEqual({ actions: [{ type: "placeSpot", id: "a", spot: null }], effects: [] });
  });
});
