// X-ray cuts (Labs, BRW-20): each open page is told the sites cut for its own site, on navigation and when a cut
// changes; private tabs' cuts are never saved; with the switch off every page is told to block nothing.
import { describe, expect, it, vi } from "vitest";
import type { signal } from "@preact/signals";

const h = vi.hoisted(() => ({ blocked: [] as [string, string[]][], saved: [] as unknown[], savedPaused: [] as unknown[], storedPaused: [] as unknown, savedEverywhere: [] as unknown[], storedEverywhere: [] as unknown, savedLet: [] as unknown[], storedLet: {} as unknown, reloaded: [] as string[], listeners: [] as ((e: unknown) => void)[], refuse: new Set<string>(), originsCalls: [] as string[], originsResult: null as unknown, originsFail: false, originsDeferred: false, originReplies: [] as ((r: unknown) => void)[] }));
vi.mock("./state", async () => {
  const { signal } = await import("@preact/signals");
  return {
    settings: signal({ labsXray: false }),
    tabs: signal({ tabs: [{ id: "t1", url: "https://www.news.test/a", private: false }, { id: "t2", url: "https://news.test/b", private: true }, { id: "t3", url: "https://shop.test/", private: false }] }),
  };
});
vi.mock("./pages", async () => ({
  pages: (await import("@preact/signals")).signal({ t1: { wvId: "w1" }, t2: { wvId: "w2" }, t3: { wvId: "w3" } }),
  control: async (tabId: string, op: string) => { h.reloaded.push(`${tabId}:${op}`); },
}));
vi.mock("./mini", () => ({
  mini: {
    kv: {
      get: async (k: string) => (k === "browser.xrayPaused" ? h.storedPaused : k === "browser.xrayEverywhere" ? h.storedEverywhere : k === "browser.xrayLetThrough" ? h.storedLet : { "news.test": ["ads.test"] }),
      set: async (k: string, v: unknown) => { (k === "browser.xrayPaused" ? h.savedPaused : k === "browser.xrayEverywhere" ? h.savedEverywhere : k === "browser.xrayLetThrough" ? h.savedLet : h.saved).push(v); },
    },
  },
}));
vi.mock("./webview", () => ({
  wv: {
    setBlocked: async (id: string, hosts: string[]) => {
      if (h.refuse.has(id)) throw { code: "unsupported" };
      h.blocked.push([id, hosts]);
      return { ok: true, blocked: hosts.length };
    },
    onEvent: (fn: (e: unknown) => void) => { h.listeners.push(fn); return () => {}; },
    origins: async (id: string) => {
      h.originsCalls.push(id);
      if (h.originsFail) throw { code: "unsupported" };
      if (h.originsDeferred) return new Promise((resolve) => { h.originReplies.push(resolve); });
      return h.originsResult;
    },
  },
}));

const { startXrayCuts, setCutsOn, setLetThroughOn, liftEverywhere, setCut, setCuts, setPaused, setEverywhere, setEverywhereSites, setEverywhereFromHere, setLetThrough, reloadPage, cutsForPage, cutUnsupported, resetXrayCutsForTests, stopped, noteStopped } = await import("./xrayCuts");
const { tabs } = await import("./state");
const { pages } = await import("./pages");
const { settings } = (await import("./state")) as unknown as { settings: ReturnType<typeof signal<{ labsXray: boolean }>> };
const emit = (e: unknown) => { for (const f of new Set(h.listeners)) f(e); };
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("X-ray cuts", () => {
  it("tells each page its site's cuts only with the switch on, again on navigation, and keeps private cuts unsaved", async () => {
    startXrayCuts();
    await settle();
    expect(h.blocked, "off: nothing is sent").toEqual([]);
    settings.value = { labsXray: true };
    expect(h.blocked).toEqual([["w1", ["ads.test"]], ["w2", ["ads.test"]]]);
    h.blocked.length = 0;

    emit({ type: "webview.event", id: "w1", event: "navigated", url: "https://news.test/c" });
    expect(h.blocked, "the same site: the list is unchanged, no call").toEqual([]);
    emit({ type: "webview.event", id: "w1", event: "navigated", url: "https://shop.test/" });
    expect(h.blocked, "another site: its own (empty) list").toEqual([["w1", []]]);
    h.blocked.length = 0;

    setCut("w3", "px.test", true);
    expect(h.blocked).toEqual([["w1", ["px.test"]], ["w3", ["px.test"]]]);
    expect(h.saved.at(-1)).toEqual({ "news.test": ["ads.test"], "shop.test": ["px.test"] });
    h.blocked.length = 0;

    const saves = h.saved.length;
    setCut("w2", "cdn.test", true);
    expect(h.saved.length, "a cut in a private tab is never saved").toBe(saves);
    expect(cutsForPage("w2").sites).toEqual(["ads.test", "cdn.test"]);
    expect(h.blocked).toEqual([["w2", ["ads.test", "cdn.test"]]]);
    h.blocked.length = 0;

    h.refuse.add("w3");
    setCut("w3", "px.test", false);
    await settle();
    expect(cutUnsupported.value.has("w3"), "an engine that cannot cut says so").toBe(true);
    expect(h.blocked, "lifting the cut tells the other page of that site").toEqual([["w1", []]]);

    h.blocked.length = 0;
    const before = h.saved.length;
    setCuts("w3", ["doubleclick.net", "google-analytics.com"], true);
    expect(h.blocked, "a company's sites go as one change: one call per page (w3's engine refuses)").toEqual([["w1", ["doubleclick.net", "google-analytics.com"]]]);
    expect(h.saved.length - before, "and one save").toBe(1);
    expect(h.saved.at(-1)).toEqual({ "news.test": ["ads.test"], "shop.test": ["doubleclick.net", "google-analytics.com"] });
    setCuts("w3", ["doubleclick.net", "google-analytics.com"], false);
    expect(h.saved.at(-1)).toEqual({ "news.test": ["ads.test"] });

    h.blocked.length = 0;
    settings.value = { labsXray: false };
    expect(h.blocked, "off: every page that still had cuts is told to block nothing").toEqual([["w2", []]]);
  });

  it("pauses a site's cuts on a press, keeping the list, and resumes them; a private tab's pause is never saved", async () => {
    resetXrayCutsForTests();
    h.blocked.length = 0; h.savedPaused.length = 0; h.refuse.clear();
    h.storedPaused = ["shop.test", "not a site", 3];
    settings.value = { labsXray: true };
    startXrayCuts();
    await settle();
    // Loaded: news.test cuts ads.test; shop.test is paused (and has nothing cut), the bad entries are dropped.
    expect(cutsForPage("w3")).toMatchObject({ page: "shop.test", sites: [], paused: true });
    h.blocked.length = 0;

    setPaused("w1", true);
    expect(h.savedPaused.at(-1), "saved, the old pause kept").toEqual(["shop.test", "news.test"]);
    expect(cutsForPage("w1")).toMatchObject({ page: "news.test", sites: ["ads.test"], paused: true, pausedOutside: false });
    expect(h.blocked, "every page of news.test is told to block nothing, the private one too").toEqual([["w1", []], ["w2", []]]);
    expect(cutsForPage("w2"), "a regular tab's pause holds in a private tab, resumed from a regular one").toMatchObject({ paused: true, pausedOutside: true });

    h.blocked.length = 0;
    setCut("w1", "px.test", true);
    expect(h.blocked, "a cut made while paused waits for Resume").toEqual([]);
    expect(cutsForPage("w1").sites).toEqual(["ads.test", "px.test"]);

    setPaused("w1", false);
    expect(h.savedPaused.at(-1)).toEqual(["shop.test"]);
    expect(h.blocked, "resumed: the whole list goes back").toEqual([["w1", ["ads.test", "px.test"]], ["w2", ["ads.test", "px.test"]]]);

    h.blocked.length = 0;
    const saves = h.savedPaused.length;
    setPaused("w2", true);
    expect(h.savedPaused.length, "a pause in a private tab is never saved").toBe(saves);
    expect(cutsForPage("w2")).toMatchObject({ paused: true, pausedOutside: false });
    expect(cutsForPage("w1").paused, "and holds only in private tabs").toBe(false);
    expect(h.blocked).toEqual([["w2", []]]);
    setPaused("w2", false);
    expect(h.blocked.at(-1)).toEqual(["w2", ["ads.test", "px.test"]]);

    settings.value = { labsXray: false };
    expect(cutsForPage("w3").paused, "off: nothing is paused or cut").toBe(false);

    await reloadPage("w1");
    await reloadPage("nope");
    expect(h.reloaded, "Reload reloads the page's own tab, and nothing for an unknown page").toEqual(["t1:reload"]);
  });

  it("cuts a site on every site on a press: every page is told, the site's own list gives it up, a pause holds it, a private one is never saved", async () => {
    resetXrayCutsForTests();
    h.blocked.length = 0; h.saved.length = 0; h.savedEverywhere.length = 0; h.refuse.clear();
    h.storedPaused = [];
    h.storedEverywhere = ["doubleclick.net", "Bad Site", 7, "doubleclick.net"];
    settings.value = { labsXray: false };
    startXrayCuts();
    await settle();
    expect(h.blocked, "off: nothing is sent, the saved list or not").toEqual([]);
    settings.value = { labsXray: true };
    expect(cutsForPage("w3")).toMatchObject({ page: "shop.test", sites: [], everywhere: ["doubleclick.net"], spared: [] });
    expect(h.blocked, "a saved every-site cut reaches pages of every site").toEqual([["w1", ["ads.test", "doubleclick.net"]], ["w2", ["ads.test", "doubleclick.net"]], ["w3", ["doubleclick.net"]]]);

    h.blocked.length = 0;
    setEverywhere("w1", "ads.test", true);
    expect(h.savedEverywhere.at(-1)).toEqual(["doubleclick.net", "ads.test"]);
    expect(h.saved.at(-1), "news.test's own list gives it up, so Uncut everywhere lifts it there too").toEqual({});
    expect(cutsForPage("w1")).toMatchObject({ sites: [], everywhere: ["doubleclick.net", "ads.test"] });
    expect(h.blocked, "pages of news.test already blocked it; shop.test now does").toEqual([["w3", ["ads.test", "doubleclick.net"]]]);

    h.blocked.length = 0;
    setPaused("w3", true);
    expect(h.blocked, "a site's pause holds its every-site cuts too").toEqual([["w3", []]]);
    setPaused("w3", false);
    h.blocked.length = 0;

    const saves = h.savedEverywhere.length;
    setEverywhere("w2", "px.test", true);
    expect(h.savedEverywhere.length, "from a private tab it is never saved").toBe(saves);
    expect(cutsForPage("w2")).toMatchObject({ everywhere: ["doubleclick.net", "ads.test", "px.test"], everywhereOutside: ["doubleclick.net", "ads.test"] });
    expect(cutsForPage("w1").everywhere, "and holds in private tabs only").toEqual(["doubleclick.net", "ads.test"]);
    expect(h.blocked).toEqual([["w2", ["ads.test", "doubleclick.net", "px.test"]]]);
    h.blocked.length = 0;
    setEverywhere("w2", "ads.test", false);
    expect(cutsForPage("w2").everywhere, "a private tab can't lift a saved one").toContain("ads.test");
    setEverywhere("w2", "px.test", false);

    h.blocked.length = 0;
    setEverywhere("w3", "ads.test", false);
    expect(h.savedEverywhere.at(-1)).toEqual(["doubleclick.net"]);
    expect(h.blocked, "lifted on every site at once").toEqual([["w1", ["doubleclick.net"]], ["w2", ["doubleclick.net"]], ["w3", ["doubleclick.net"]]]);

    h.blocked.length = 0;
    settings.value = { labsXray: false };
    expect(h.blocked, "off: every page is told to block nothing").toEqual([["w1", []], ["w2", []], ["w3", []]]);
    expect(cutsForPage("w3").everywhere).toEqual([]);
  });

  it("lets a site cut on every site through on one site on a press: only that site's pages load from it, and lifting the every-site cut drops the exception", async () => {
    resetXrayCutsForTests();
    h.blocked.length = 0; h.saved.length = 0; h.savedEverywhere.length = 0; h.savedLet.length = 0; h.refuse.clear();
    h.storedPaused = [];
    h.storedEverywhere = ["doubleclick.net", "px.test"];
    h.storedLet = { "shop.test": ["px.test", "Bad Site"], "x y": ["px.test"] };
    settings.value = { labsXray: true };
    startXrayCuts();
    await settle();
    expect(cutsForPage("w3"), "a saved exception is read back, the bad entries dropped").toMatchObject({ page: "shop.test", everywhere: ["doubleclick.net"], letThrough: ["px.test"], letThroughOutside: [] });
    expect(h.blocked.filter(([id]) => id === "w3").at(-1), "shop.test's pages are not told to block it").toEqual(["w3", ["doubleclick.net"]]);

    h.blocked.length = 0;
    setLetThrough("w1", "doubleclick.net", true);
    expect(h.savedLet.at(-1)).toEqual({ "shop.test": ["px.test"], "news.test": ["doubleclick.net"] });
    expect(cutsForPage("w1")).toMatchObject({ sites: ["ads.test"], everywhere: ["px.test"], letThrough: ["doubleclick.net"] });
    expect(h.blocked, "only pages of news.test change; it stays cut on shop.test").toEqual([["w1", ["ads.test", "px.test"]], ["w2", ["ads.test", "px.test"]]]);
    expect(cutsForPage("w2"), "a saved exception holds in a private tab, cut again from a regular one").toMatchObject({ letThrough: ["doubleclick.net"], letThroughOutside: ["doubleclick.net"] });

    const saves = h.savedLet.length;
    setLetThrough("w1", "nothing-cut.test", true);
    setLetThrough("w1", "ads.test", true);
    expect(h.savedLet.length, "only a site cut on every site can be let through").toBe(saves);
    expect(cutsForPage("w1").sites, "this site's own cut stays").toEqual(["ads.test"]);

    h.blocked.length = 0;
    setLetThrough("w2", "px.test", true);
    expect(h.savedLet.length, "from a private tab it is never saved").toBe(saves);
    expect(cutsForPage("w2")).toMatchObject({ everywhere: [], letThrough: ["doubleclick.net", "px.test"], letThroughOutside: ["doubleclick.net"] });
    expect(cutsForPage("w1").everywhere, "and holds in private tabs only").toEqual(["px.test"]);
    expect(h.blocked).toEqual([["w2", ["ads.test"]]]);

    h.blocked.length = 0;
    setLetThrough("w1", "doubleclick.net", false);
    expect(h.savedLet.at(-1), "Cut here again").toEqual({ "shop.test": ["px.test"] });
    expect(h.blocked).toEqual([["w1", ["ads.test", "doubleclick.net", "px.test"]], ["w2", ["ads.test", "doubleclick.net"]]]);

    h.blocked.length = 0;
    setEverywhere("w1", "px.test", false);
    expect(h.savedLet.at(-1), "lifting the every-site cut drops its exceptions").toEqual({});
    expect(cutsForPage("w2").letThrough, "the private one too").toEqual([]);
    setEverywhere("w1", "px.test", true);
    expect(cutsForPage("w3").everywhere, "so cutting it everywhere again cuts it on shop.test too").toEqual(["doubleclick.net", "px.test"]);

    settings.value = { labsXray: false };
    expect(cutsForPage("w3")).toMatchObject({ everywhere: [], letThrough: [] });
  });
  it("cuts several sites on every site in one press, with one save and one call per page, and lifts exactly those the same way", async () => {
    resetXrayCutsForTests();
    h.blocked.length = 0; h.saved.length = 0; h.savedEverywhere.length = 0; h.savedLet.length = 0; h.refuse.clear();
    h.storedPaused = []; h.storedEverywhere = []; h.storedLet = {};
    settings.value = { labsXray: true };
    startXrayCuts();
    await settle();
    h.blocked.length = 0;

    setEverywhereSites("w1", ["ads.test", "doubleclick.net", "hotjar.com"], true);
    expect(h.savedEverywhere, "one save").toEqual([["ads.test", "doubleclick.net", "hotjar.com"]]);
    expect(h.saved, "news.test's own list gives up ads.test in the same save").toEqual([{}]);
    expect(h.blocked, "each page is told once").toEqual([["w1", ["ads.test", "doubleclick.net", "hotjar.com"]], ["w2", ["ads.test", "doubleclick.net", "hotjar.com"]], ["w3", ["ads.test", "doubleclick.net", "hotjar.com"]]]);

    h.blocked.length = 0;
    setEverywhereSites("w1", ["doubleclick.net", "hotjar.com"], false);
    expect(h.savedEverywhere.at(-1), "Undo lifts only those").toEqual(["ads.test"]);
    expect(h.blocked).toEqual([["w1", ["ads.test"]], ["w2", ["ads.test"]], ["w3", ["ads.test"]]]);

    h.blocked.length = 0;
    const saves = h.savedEverywhere.length;
    setEverywhereSites("w2", ["criteo.com", "taboola.com"], true);
    expect(h.savedEverywhere.length, "from a private tab it is never saved").toBe(saves);
    expect(cutsForPage("w2").everywhere).toEqual(["ads.test", "criteo.com", "taboola.com"]);
    expect(cutsForPage("w3").everywhere, "and holds in private tabs only").toEqual(["ads.test"]);
    expect(h.blocked).toEqual([["w2", ["ads.test", "criteo.com", "taboola.com"]]]);
    setEverywhereSites("w2", ["criteo.com", "taboola.com", "ads.test"], false);
    expect(cutsForPage("w2").everywhere, "a private tab lifts its own, never a saved one").toEqual(["ads.test"]);

    h.blocked.length = 0;
    setEverywhereSites("w1", [], true);
    expect(h.blocked, "nothing to cut, nothing sent").toEqual([]);
    settings.value = { labsXray: false };
  });
  it("widens a press's cut on this site to every site on a second press, and that Undo puts it back to this site only, with no new call for its pages", async () => {
    resetXrayCutsForTests();
    h.blocked.length = 0; h.saved.length = 0; h.savedEverywhere.length = 0; h.savedLet.length = 0; h.refuse.clear();
    h.storedPaused = []; h.storedEverywhere = []; h.storedLet = {};
    settings.value = { labsXray: true };
    startXrayCuts();
    await settle();
    setCuts("w1", ["doubleclick.net", "hotjar.com"], true);
    h.blocked.length = 0; h.saved.length = 0;

    setEverywhereFromHere("w1", ["doubleclick.net", "hotjar.com"], true);
    expect(h.savedEverywhere.at(-1)).toEqual(["doubleclick.net", "hotjar.com"]);
    expect(h.saved.at(-1), "news.test's own list gives them up").toEqual({ "news.test": ["ads.test"] });
    expect(cutsForPage("w1").sites).toEqual(["ads.test"]);
    expect(cutsForPage("w1").everywhere).toEqual(["doubleclick.net", "hotjar.com"]);
    expect(h.blocked, "news.test's pages block the same hosts, so only shop.test's page is told").toEqual([["w3", ["doubleclick.net", "hotjar.com"]]]);

    h.blocked.length = 0;
    setEverywhereFromHere("w1", ["doubleclick.net", "hotjar.com"], false);
    expect(h.savedEverywhere.at(-1)).toEqual([]);
    expect(h.saved.at(-1), "cut on news.test again").toEqual({ "news.test": ["ads.test", "doubleclick.net", "hotjar.com"] });
    expect(cutsForPage("w1").everywhere).toEqual([]);
    expect(h.blocked, "one change: news.test's pages are told nothing new").toEqual([["w3", []]]);

    h.blocked.length = 0;
    const saves = [h.saved.length, h.savedEverywhere.length];
    setCuts("w2", ["criteo.com"], true);
    setEverywhereFromHere("w2", ["criteo.com"], true);
    expect(cutsForPage("w2").everywhere).toEqual(["criteo.com"]);
    expect(cutsForPage("w3").everywhere, "a private widen holds in private tabs only").toEqual([]);
    setEverywhereFromHere("w2", ["criteo.com"], false);
    expect(cutsForPage("w2").sites).toContain("criteo.com");
    expect(cutsForPage("w2").everywhere).toEqual([]);
    expect([h.saved.length, h.savedEverywhere.length], "nothing from a private tab is saved").toEqual(saves);
    settings.value = { labsXray: false };
  });

  it("changes another site's cuts from any page on a press, tells that site's open pages, and lifts an every-site cut with an exact Undo", async () => {
    resetXrayCutsForTests();
    h.blocked.length = 0; h.saved.length = 0; h.savedEverywhere.length = 0; h.savedLet.length = 0; h.refuse.clear();
    h.storedPaused = [];
    h.storedEverywhere = ["doubleclick.net"];
    h.storedLet = { "shop.test": ["doubleclick.net"] };
    settings.value = { labsXray: true };
    startXrayCuts();
    await settle();
    expect(h.blocked.filter(([id]) => id === "w3").at(-1)).toEqual(["w3", []]);

    h.blocked.length = 0;
    setCutsOn("shop.test", ["px.test"], true, false);
    expect(h.saved.at(-1)).toEqual({ "news.test": ["ads.test"], "shop.test": ["px.test"] });
    expect(h.blocked, "only shop.test's pages are told").toEqual([["w3", ["px.test"]]]);

    h.blocked.length = 0;
    setLetThroughOn("shop.test", ["doubleclick.net"], false, false);
    expect(h.savedLet.at(-1), "Cut again").toEqual({});
    expect(h.blocked).toEqual([["w3", ["doubleclick.net", "px.test"]]]);
    const saves = h.savedLet.length;
    setLetThroughOn("shop.test", ["not-cut.test"], true, false);
    expect(h.savedLet.length, "only an every-site cut can be let through").toBe(saves);
    setLetThroughOn("shop.test", ["doubleclick.net"], true, false);
    expect(h.savedLet.at(-1)).toEqual({ "shop.test": ["doubleclick.net"] });

    const cutSaves = h.saved.length;
    setCutsOn("shop.test", ["cdn.test"], true, true);
    expect(h.saved.length, "a private tab's change is never saved").toBe(cutSaves);
    expect(cutsForPage("w3").sites, "and holds in private tabs only").toEqual(["px.test"]);

    h.blocked.length = 0;
    const undo = liftEverywhere("doubleclick.net", false);
    expect(h.savedEverywhere.at(-1)).toEqual([]);
    expect(h.savedLet.at(-1), "its exceptions go with it").toEqual({});
    expect(h.blocked.filter(([id]) => id === "w1")).toEqual([["w1", ["ads.test"]]]);
    undo();
    expect(h.savedEverywhere.at(-1)).toEqual(["doubleclick.net"]);
    expect(h.savedLet.at(-1), "Undo puts the exceptions back as they were").toEqual({ "shop.test": ["doubleclick.net"] });
    expect(cutsForPage("w1").everywhere).toEqual(["doubleclick.net"]);
    expect(cutsForPage("w3").letThrough).toEqual(["doubleclick.net"]);
    const everySaves = h.savedEverywhere.length;
    liftEverywhere("doubleclick.net", true)();
    expect(h.savedEverywhere.length, "a private tab can't lift a saved every-site cut").toBe(everySaves);

    settings.value = { labsXray: false };
    const off = h.saved.length;
    setCutsOn("shop.test", ["more.test"], true, false);
    expect(h.saved.length, "nothing changes with the switch off").toBe(off);
  });

  it("reads, once a page with cuts has loaded, how many of its requests to the cut hosts didn't go through, for the mark only", async () => {
    resetXrayCutsForTests();
    h.blocked.length = 0; h.refuse.clear(); h.originsCalls.length = 0; h.originsFail = false;
    h.storedPaused = []; h.storedEverywhere = []; h.storedLet = {};
    h.originsResult = { top: "https://news.test", other: 0, since: 1, complete: true, origins: [{ origin: "https://px.ads.test", count: 3, failed: 3, kinds: ["image"] }, { origin: "https://cdn.example", count: 4, failed: 1, kinds: ["script"] }] };
    startXrayCuts();
    await settle();
    emit({ type: "webview.event", id: "w1", event: "loaded" });
    await settle();
    expect(h.originsCalls, "off: nothing is read").toEqual([]);

    settings.value = { labsXray: true };
    await settle();
    emit({ type: "webview.event", id: "w1", event: "loaded" });
    emit({ type: "webview.event", id: "w3", event: "loading", loading: false });
    await settle();
    expect(h.originsCalls, "only the page with something cut, once per load").toEqual(["w1"]);
    expect(stopped.value).toEqual({ t1: { page: "news.test", total: 3 } });
    expect(h.blocked.filter(([id]) => id === "w1"), "reading changes no cut").toEqual([["w1", ["ads.test"]]]);

    emit({ type: "webview.event", id: "w1", event: "loading", loading: true });
    expect(stopped.value, "a new load starts its counts again").toEqual({});
    emit({ type: "webview.event", id: "w1", event: "loading", loading: false });
    await settle();
    expect(stopped.value).toEqual({ t1: { page: "news.test", total: 3 } });

    setPaused("w1", true);
    expect(stopped.value, "paused: the page blocks nothing, so the count goes").toEqual({});
    setPaused("w1", false);
    noteStopped("w1", h.originsResult as never);
    expect(stopped.value).toEqual({ t1: { page: "news.test", total: 3 } });

    h.originsFail = true;
    emit({ type: "webview.event", id: "w1", event: "loaded" });
    await settle();
    expect(stopped.value, "an engine that can't count leaves it as it was").toEqual({ t1: { page: "news.test", total: 3 } });

    settings.value = { labsXray: false };
    expect(stopped.value, "the switch off forgets every count").toEqual({});
    noteStopped("w1", h.originsResult as never);
    expect(stopped.value).toEqual({});
  });
});

describe("X-ray background receipt ownership", () => {
  const result = (n: number) => ({ top: "https://news.test", other: 0, since: 1, complete: true, origins: [{ origin: "https://px.ads.test", count: n, failed: n, kinds: ["image"] }] });
  const loaded = async () => { emit({ type: "webview.event", id: "w1", event: "loaded" }); await settle(); };
  const begin = () => emit({ type: "webview.event", id: "w1", event: "loading", loading: true });
  const finish = async (n: number, i = 0) => { h.originReplies[i](result(n)); await settle(); };
  const ready = async () => {
    settings.value = { labsXray: false };
    resetXrayCutsForTests();
    h.blocked.length = 0; h.refuse.clear(); h.originsCalls.length = 0; h.originsFail = false;
    h.storedPaused = []; h.storedEverywhere = []; h.storedLet = {};
    h.originReplies.length = 0; h.originsDeferred = true;
    startXrayCuts();
    await settle();
    settings.value = { labsXray: true };
    await settle();
  };
  const clean = () => {
    settings.value = { labsXray: false };
    h.originsDeferred = false;
  };

  it("does not bring the old document's count back while the same address reloads", async () => {
    await ready();
    try {
      const saves = h.saved.length;
      await loaded();
      expect(h.originReplies).toHaveLength(1);
      begin();
      await finish(11);
      expect(stopped.value).toEqual({});
      await loaded();
      await finish(2, 1);
      expect(stopped.value).toEqual({ t1: { page: "news.test", total: 2 } });
      expect(h.saved).toHaveLength(saves);
    } finally { clean(); }
  });

  it("does not overwrite a newer completion with an older reply even at the same address", async () => {
    await ready();
    try {
      await loaded();
      begin();
      await loaded();
      expect(h.originReplies).toHaveLength(2);
      await finish(2, 1);
      await finish(11);
      expect(stopped.value).toEqual({ t1: { page: "news.test", total: 2 } });
    } finally { clean(); }
  });

  it("retires the pending count on Off then On rather than restoring it", async () => {
    await ready();
    try {
      await loaded();
      settings.value = { labsXray: false };
      settings.value = { labsXray: true };
      await finish(11);
      expect(stopped.value).toEqual({});
      await loaded();
      await finish(2, 1);
      expect(stopped.value).toEqual({ t1: { page: "news.test", total: 2 } });
    } finally { clean(); }
  });

  it("rejects a count from a retired tab after a WebView is reassigned", async () => {
    await ready();
    const oldPages = pages.peek();
    const oldTabs = tabs.peek();
    try {
      await loaded();
      tabs.value = { ...oldTabs, tabs: oldTabs.tabs.map((t) => t.id === "t1" ? { ...t, id: "t4" } : t) };
      const { t1, ...rest } = oldPages;
      pages.value = { ...rest, t4: t1 };
      await finish(11);
      expect(stopped.value).toEqual({});
      await loaded();
      await finish(2, 1);
      expect(stopped.value).toEqual({ t4: { page: "news.test", total: 2 } });
    } finally {
      clean();
      tabs.value = oldTabs;
      pages.value = oldPages;
    }
  });

  it("captures the completion after this event's other listeners, not before them", async () => {
    await ready();
    const oldPages = pages.peek();
    try {
      emit({ type: "webview.event", id: "w1", event: "loaded" });
      pages.value = { ...oldPages, t1: { ...oldPages.t1, loading: false, loadCompletion: 1 } };
      await settle();
      await finish(3);
      expect(stopped.value).toEqual({ t1: { page: "news.test", total: 3 } });
      await loaded();
      // A local completion may be observed even if this listener missed the corresponding host event.
      pages.value = { ...pages.peek(), t1: { ...pages.peek().t1, loadCompletion: 2 } };
      await finish(11, 1);
      expect(stopped.value).toEqual({ t1: { page: "news.test", total: 3 } });
    } finally {
      clean();
      pages.value = oldPages;
    }
  });

  it("keeps the ordinary completion and ignores unrelated page events", async () => {
    await ready();
    try {
      await loaded();
      emit({ type: "webview.event", id: "w2", event: "loading", loading: true });
      emit({ type: "webview.event", id: "w1", event: "title", title: "Fictional title" });
      await finish(3);
      expect(stopped.value).toEqual({ t1: { page: "news.test", total: 3 } });
      expect(h.originsCalls).toEqual(["w1"]);
    } finally { clean(); }
  });
});
