// Labs, X-ray: the address field's mark for a site with other sites cut. Shown only with the switch on and only for
// the page's own site; private cuts count only in a private tab; a press opens site information.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type Settings, type Tab } from "../core/types";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
vi.mock("../state", () => ({ settings }));
const { cuts, privateCuts, paused, privatePaused, everywhere, privateEverywhere, letThrough, privateLetThrough, stopped } = await import("../xrayCutsState");
const { CutMark, cutMarkLabel } = await import("./CutMark");

const tab = (url: string, isPrivate = false): Tab => ({ id: "t1", url, title: "", pinned: false, private: isPrivate, agent: false, lastActive: 0 }) as Tab;
let root: HTMLDivElement;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  settings.value = { ...DEFAULT_SETTINGS, labsXray: true };
  cuts.value = { "news.test": ["ads.test", "px.test"] };
  privateCuts.value = { "news.test": ["more.test"] };
  paused.value = [];
  privatePaused.value = [];
  everywhere.value = [];
  privateEverywhere.value = [];
  letThrough.value = {};
  privateLetThrough.value = {};
  stopped.value = {};
});
afterEach(() => { render(null, root); root.remove(); });

const mark = () => root.querySelector<HTMLButtonElement>(".cut-mark");

describe("X-ray cut mark in the address field", () => {
  it("counts the sites cut on the page's own site and opens site information", async () => {
    const onOpen = vi.fn();
    await act(() => render(h(CutMark, { tab: tab("https://www.news.test/story"), onOpen }), root));
    expect(mark()?.getAttribute("aria-label")).toBe("2 sites cut on news.test. Cuts on this page");
    expect(mark()?.textContent).toBe("2");
    mark()?.click();
    expect(onOpen).toHaveBeenCalledWith(mark());
  });

  it("adds private cuts only in a private tab, and follows a cut as it changes", async () => {
    await act(() => render(h(CutMark, { tab: tab("https://news.test/", true), onOpen: () => {} }), root));
    expect(mark()?.textContent).toBe("3");
    await act(() => { cuts.value = {}; privateCuts.value = {}; });
    expect(mark()).toBeNull();
  });

  it("shows nothing with the switch off, for another site, or for a page that is not a web page", async () => {
    await act(() => render(h(CutMark, { tab: tab("https://other.test/"), onOpen: () => {} }), root));
    expect(mark()).toBeNull();
    await act(() => render(h(CutMark, { tab: tab("mini://newtab"), onOpen: () => {} }), root));
    expect(mark()).toBeNull();
    settings.value = { ...DEFAULT_SETTINGS, labsXray: false };
    await act(() => render(h(CutMark, { tab: tab("https://news.test/"), onOpen: () => {} }), root));
    expect(mark()).toBeNull();
    expect(cutMarkLabel(1, "a.test")).toBe("1 site cut on a.test. Cuts on this page");
  });

  it("strikes the shield through while this site's cuts are paused; a private pause shows only in a private tab", async () => {
    paused.value = ["news.test"];
    await act(() => render(h(CutMark, { tab: tab("https://news.test/"), onOpen: () => {} }), root));
    expect(mark()?.getAttribute("aria-label")).toBe("2 sites cut on news.test, paused. Cuts on this page");
    expect(mark()?.querySelector(".ask-mark-p.no")).not.toBeNull();
    await act(() => { paused.value = []; privatePaused.value = ["news.test"]; });
    expect(mark()?.getAttribute("aria-label")).toBe("2 sites cut on news.test. Cuts on this page");
    expect(mark()?.querySelector(".ask-mark-p.no")).toBeNull();
    await act(() => render(h(CutMark, { tab: tab("https://news.test/", true), onOpen: () => {} }), root));
    expect(mark()?.getAttribute("aria-label")).toBe("3 sites cut on news.test, paused. Cuts on this page");
  });

  it("counts sites cut on every site on every site where they hold, private ones only in a private tab", async () => {
    everywhere.value = ["doubleclick.net", "ads.test"];
    privateEverywhere.value = ["facebook.net"];
    await act(() => render(h(CutMark, { tab: tab("https://news.test/"), onOpen: () => {} }), root));
    expect(mark()?.getAttribute("aria-label"), "ads.test is cut both ways and counts once").toBe("3 sites cut on news.test, 2 of them on every site. Cuts on this page");
    await act(() => render(h(CutMark, { tab: tab("https://shop.test/"), onOpen: () => {} }), root));
    expect(mark()?.textContent, "another site shows the shield too").toBe("2");
    await act(() => render(h(CutMark, { tab: tab("https://www.youtube.com/"), onOpen: () => {} }), root));
    expect(mark()?.textContent, "Google's own pages spare doubleclick.net").toBe("1");
    await act(() => render(h(CutMark, { tab: tab("https://shop.test/", true), onOpen: () => {} }), root));
    expect(mark()?.textContent).toBe("3");
    expect(cutMarkLabel(1, "a.test", false, 1)).toBe("1 site cut on a.test, on every site. Cuts on this page");
    settings.value = { ...DEFAULT_SETTINGS, labsXray: false };
    await act(() => render(h(CutMark, { tab: tab("https://shop.test/"), onOpen: () => {} }), root));
    expect(mark()).toBeNull();
  });

  it("leaves out a site cut on every site where it is let through, a private one only in a private tab", async () => {
    cuts.value = {};
    privateCuts.value = {};
    everywhere.value = ["doubleclick.net", "facebook.net"];
    letThrough.value = { "news.test": ["doubleclick.net"] };
    privateLetThrough.value = { "news.test": ["facebook.net"] };
    await act(() => render(h(CutMark, { tab: tab("https://news.test/"), onOpen: () => {} }), root));
    expect(mark()?.getAttribute("aria-label")).toBe("1 site cut on news.test, on every site. Cuts on this page");
    await act(() => render(h(CutMark, { tab: tab("https://shop.test/"), onOpen: () => {} }), root));
    expect(mark()?.textContent, "it stays cut on every other site").toBe("2");
    await act(() => render(h(CutMark, { tab: tab("https://news.test/", true), onOpen: () => {} }), root));
    expect(mark(), "a private tab adds its own, and nothing is left cut").toBeNull();
  });
  it("says how many of this page's requests to the cut sites didn't go through, only for the page they were counted on", async () => {
    stopped.value = { t1: { page: "news.test", total: 14 } };
    await act(() => render(h(CutMark, { tab: tab("https://news.test/a"), onOpen: () => {} }), root));
    expect(mark()?.getAttribute("aria-label")).toBe("2 sites cut on news.test, 14 requests to them didn't go through on this page. Cuts on this page");
    expect(mark()?.textContent, "the shield still counts sites").toBe("2");
    paused.value = ["news.test"];
    await act(() => render(h(CutMark, { tab: tab("https://news.test/a"), onOpen: () => {} }), root));
    expect(mark()?.getAttribute("aria-label"), "paused: nothing is stopped").toBe("2 sites cut on news.test, paused. Cuts on this page");
    paused.value = [];
    cuts.value = { "news.test": ["ads.test"], "shop.test": ["ads.test"] };
    await act(() => render(h(CutMark, { tab: tab("https://shop.test/"), onOpen: () => {} }), root));
    expect(mark()?.getAttribute("aria-label"), "a count from another site's page is not shown").toBe("1 site cut on shop.test. Cuts on this page");
  });
});
