import { describe, expect, it } from "vitest";
import { isAway, placeKey, placeName, samePlace, settleHome } from "./place";
import { buildEntries, CommandError, planAction, tabActions } from "./sidebar";
import { emptyTabs, restoreTabs, tabsReducer as r, type TabAction } from "./tabs";
import type { Tab, TabsState } from "./types";

const open = (s: TabsState, id: string, extra: Record<string, unknown> = {}) =>
  r(s, { type: "open", id, url: `https://${id}.example/guide`, title: `Guide ${id}`, now: 1000, ...extra } as TabAction);
const apply = (s: TabsState, ...a: TabAction[]) => a.reduce(r, s);
const go = (id: string, url: string, title = ""): TabAction => ({ type: "update", id, patch: { url, title } });
const tab = (s: TabsState, id: string) => s.tabs.find((t) => t.id === id)!;
const env = { now: 5000, uid: (p: string) => `${p}_new` };

describe("placeKey", () => {
  it("ignores the scheme, www, a trailing slash and the fragment, and keeps the query", () => {
    expect(samePlace("https://www.Example.com/docs/", "http://example.com/docs#bulk")).toBe(true);
    expect(samePlace("https://example.com/docs?v=8", "https://example.com/docs?v=7")).toBe(false);
    expect(samePlace("https://example.com/docs", "https://example.com/docs/bulk")).toBe(false);
    expect(samePlace("https://example.com:8080/", "https://example.com/")).toBe(false);
  });
  it("compares other addresses as written, without the fragment", () => {
    expect(placeKey("mini://newtab#x")).toBe("mini://newtab");
    expect(placeKey("not a url")).toBe("not a url");
  });
});

describe("a pinned tab keeps its place", () => {
  it("pinning takes the page the tab is on; following a link inside it is being away", () => {
    let s = apply(open(emptyTabs(), "a"), { type: "pin", id: "a", pinned: true });
    expect(tab(s, "a").home).toEqual({ url: "https://a.example/guide", title: "Guide a" });
    expect(isAway(tab(s, "a"))).toBe(false);
    s = r(s, go("a", "https://a.example/guide#retrying"));
    expect(isAway(tab(s, "a"))).toBe(false); // a jump within the page is still the place
    s = r(s, go("a", "https://other.example/post", "A post"));
    expect(isAway(tab(s, "a"))).toBe(true);
    expect(tab(s, "a").home).toEqual({ url: "https://a.example/guide", title: "Guide a" }); // the place does not follow
  });

  it("the place takes the page's title once it loads, but not another page's", () => {
    let s = open(emptyTabs(), "a", { title: "" });
    s = r(s, { type: "pin", id: "a", pinned: true });
    expect(tab(s, "a").home!.title).toBe("");
    s = r(s, go("a", "https://a.example/guide", "Bulk API"));
    expect(tab(s, "a").home!.title).toBe("Bulk API");
    s = r(s, go("a", "https://b.example/", "Somewhere else"));
    expect(tab(s, "a").home!.title).toBe("Bulk API");
  });

  it("a next page's address, shown as the title before the tab's address follows, does not rename the place", () => {
    let s = apply(open(emptyTabs(), "a"), { type: "pin", id: "a", pinned: true });
    // The engine names a page that is still loading by its address, and says so before it says the tab moved.
    for (const standIn of ["a.example/fares", "https://a.example/fares", "127.0.0.1:53296/fares", "b.example"]) {
      s = r(s, { type: "update", id: "a", patch: { title: standIn } });
      expect(tab(s, "a").home?.title).toBe("Guide a");
    }
    s = r(s, go("a", "https://a.example/fares", "Ferry fares"));
    expect(tabActions(tab(s, "a"), s).map((x) => x.label)).toContain("Back to Guide a");
    // The place's own address, and a real title, still name it.
    let own = apply(open(emptyTabs(), "a", { title: "" }), { type: "pin", id: "a", pinned: true });
    own = r(own, { type: "update", id: "a", patch: { title: "a.example/guide" } });
    expect(tab(own, "a").home?.title).toBe("a.example/guide");
    own = r(own, { type: "update", id: "a", patch: { title: "Fares v2.0" } });
    expect(tab(own, "a").home?.title).toBe("Fares v2.0");
  });

  it("unpinning or grouping drops the place; pinning again takes the page it is on then", () => {
    let s = apply(open(emptyTabs(), "a"), { type: "pin", id: "a", pinned: true }, go("a", "https://b.example/x", "X"));
    s = r(s, { type: "pin", id: "a", pinned: false });
    expect(tab(s, "a").home).toBeUndefined();
    s = r(s, { type: "pin", id: "a", pinned: true });
    expect(tab(s, "a").home!.url).toBe("https://b.example/x");
    s = r(s, { type: "createGroup", id: "g", name: "G", tabId: "a" });
    expect(tab(s, "a")).toMatchObject({ pinned: false });
    expect(tab(s, "a").home).toBeUndefined();
  });

  it("a tab dragged among the pinned, or reopened pinned, gets a place", () => {
    let s = apply(open(open(emptyTabs(), "a"), "b"), { type: "pin", id: "a", pinned: true });
    s = r(s, { type: "move", id: "b", beforeId: "a" });
    expect(tab(s, "b")).toMatchObject({ pinned: true, home: { url: "https://b.example/guide" } });
    const re = open(emptyTabs(), "c", { pinned: true });
    expect(tab(re, "c").home!.url).toBe("https://c.example/guide");
  });

  it("private tabs never keep a place", () => {
    const s = apply(open(emptyTabs(), "p", { private: true }), { type: "pin", id: "p", pinned: true }, go("p", "https://b.example/"));
    expect(tab(s, "p").home).toBeUndefined();
    expect(isAway(tab(s, "p"))).toBe(false);
  });

  it("Pin this page instead makes the current page the place", () => {
    let s = apply(open(emptyTabs(), "a"), { type: "pin", id: "a", pinned: true }, go("a", "https://a.example/guide/v9", "Guide v9"));
    s = r(s, { type: "rehome", id: "a" });
    expect(tab(s, "a").home).toEqual({ url: "https://a.example/guide/v9", title: "Guide v9" });
    expect(isAway(tab(s, "a"))).toBe(false);
    const unpinned = open(emptyTabs(), "b");
    expect(r(unpinned, { type: "rehome", id: "b" })).toBe(unpinned);
  });

  it("an action that changes nothing returns the same state", () => {
    const s = apply(open(emptyTabs(), "a"), { type: "pin", id: "a", pinned: true });
    expect(r(s, { type: "activate", id: "missing", now: 1 })).toBe(s);
  });

  it("a saved pinned tab from before places takes the page it is on; a saved place is kept; a broken one is dropped", () => {
    const raw = {
      tabs: [
        { id: "old", url: "https://old.example/", title: "Old", pinned: true, lastActive: 1 },
        { id: "kept", url: "https://kept.example/away", title: "Away", pinned: true, lastActive: 1, home: { url: "https://kept.example/", title: "Kept" } },
        { id: "bad", url: "https://bad.example/", title: "Bad", pinned: false, lastActive: 1, home: { url: 4 } },
      ],
      groups: [], activeId: null, rev: 3,
    };
    const s = restoreTabs(raw, "shared");
    expect(tab(s, "old").home).toEqual({ url: "https://old.example/", title: "Old" });
    expect(tab(s, "kept").home).toEqual({ url: "https://kept.example/", title: "Kept" });
    expect(isAway(tab(s, "kept"))).toBe(true);
    expect(tab(s, "bad").home).toBeUndefined();
  });

  it("names the place by its title, else its site", () => {
    const t: Tab = { id: "x", url: "https://x.example/b", title: "", pinned: true, private: false, agent: false, lastActive: 0, home: { url: "https://docs.example/a", title: " " } };
    expect(placeName(t)).toBe("docs.example");
    expect(placeName(settleHome({ ...t, pinned: false }))).toBe("");
  });
});

describe("the sidebar says when a pinned tab is away", () => {
  const away = () => apply(open(emptyTabs(), "a"), { type: "pin", id: "a", pinned: true }, go("a", "https://forum.example/t/1", "A thread"));

  it("publishes Away from … and offers Back to … first, and Pin this page instead", () => {
    const e = buildEntries(away(), { now: 9000, activeId: "a" })[0]!;
    expect(e).toMatchObject({ pinned: true, title: "A thread", subtitle: "Away from Guide a" });
    expect(e.actions![0]).toEqual({ id: "home", label: "Back to Guide a" });
    expect(e.actions!.map((a) => a.id)).toContain("rehome");
  });

  it("a pinned tab at its place offers neither and says nothing more", () => {
    const s = apply(open(emptyTabs(), "a"), { type: "pin", id: "a", pinned: true });
    const e = buildEntries(s, { now: 9000 })[0]!;
    expect(e.subtitle).toBeUndefined();
    expect(e.actions!.map((a) => a.id)).not.toContain("home");
    expect(e.actions!.map((a) => a.id)).not.toContain("rehome");
    expect(e.actions!.map((a) => a.id)).toContain("spot"); // the spot comes next (place.spot.test.ts)
  });

  it("keeps a sleeping tab's note after the place", () => {
    const s = r({ ...away(), activeId: null }, { type: "sleep", id: "a" });
    const e = buildEntries(s, { now: 9000 })[0]!;
    expect(e.subtitle).toBe("Away from Guide a · Sleeping");
  });

  it("Back to … loads the place and shows the tab; at the place it is refused", () => {
    const s = away();
    const plan = planAction(s, tab(s, "a"), "home", env);
    expect(plan.actions).toEqual([{ type: "activate", id: "a", now: 5000 }]);
    expect(plan.effects).toEqual([{ kind: "home", id: "a", url: "https://a.example/guide" }, { kind: "activate", id: "a" }]);
    const home = r(s, go("a", "https://a.example/guide", "Guide a"));
    expect(() => planAction(home, tab(home, "a"), "home", env)).toThrow(CommandError);
  });

  it("Pin this page instead is a tab action; an unpinned tab refuses it", () => {
    const s = away();
    expect(planAction(s, tab(s, "a"), "rehome", env)).toEqual({ actions: [{ type: "rehome", id: "a", now: env.now }], effects: [{ kind: "spot", id: "a", quiet: true }], result: { undo: "undoPlace" } });
    const loose = open(emptyTabs(), "b");
    expect(() => planAction(loose, tab(loose, "b"), "rehome", env)).toThrow(/pinned/);
  });

  it("stays within the host's 32 actions with every other action offered", () => {
    let s = away();
    for (let i = 0; i < 6; i++) s = r(s, { type: "createGroup", id: `g${i}`, name: `G${i}` });
    const engines = ["chromium", "firefox", "webkit"].map((id) => ({ id, family: id, label: id, builtIn: false, installed: true, downloaded: true, available: true }));
    const acts = tabActions(tab(s, "a"), { ...s, activeId: null }, { current: "system", engines, rules: { "forum.example": "chromium" }, effective: () => "system" } as never, true, { muted: true, state: "failed" });
    expect(acts[0]!.id).toBe("home");
    expect(acts.length).toBeLessThanOrEqual(32);
  });
});
