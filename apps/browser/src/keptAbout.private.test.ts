// "Kept about this page" is a place tab data leaves the Browser (docs/design/cross-app-flow.md): a private tab is refused
// before anything of it is read, and a public tab's hand-off carries exactly the address and the title. The payload is
// built by the real `openKeptAbout`; only the shell call and the toast are stand-ins.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";

const PRIVATE_URL = "https://private.example/diary?token=PRIVATE-URL-MARKER";
const PRIVATE_TITLE = "PRIVATE-TITLE-MARKER";
const OWN = { profile: "PRIVATE-PROFILE-MARKER", wvId: 987654, engine: "PRIVATE-ENGINE-MARKER", cookie: "PRIVATE-COOKIE-MARKER" };

const tabs = signal<{ tabs: Array<Record<string, unknown>>; activeId?: string }>({ tabs: [] });
const send = vi.fn(), openView = vi.fn(), call = vi.fn(), quietToast = vi.fn();
vi.mock("./mini", () => ({ mini: { intents: { send }, ui: { openView }, call } }));
vi.mock("./state", () => ({ tabs }));
vi.mock("./live", () => ({ quietToast }));
const { KEPT_ABOUT_FOLLOW_MS, keptAboutParams, openKeptAbout, resetKeptAboutFollow } = await import("./keptAbout");

const everythingSent = () => JSON.stringify([send.mock.calls, openView.mock.calls, call.mock.calls]);
/** What was read from the private tab, by field name. */
let read: string[] = [];
const watched = (tab: Record<string, unknown>) => new Proxy(tab, { get: (t, key) => { read.push(String(key)); return t[key as string]; } });

afterEach(() => { resetKeptAboutFollow(); vi.useRealTimers(); });
beforeEach(() => {
  resetKeptAboutFollow();
  vi.resetAllMocks();
  read = [];
  tabs.value = { tabs: [
    { id: "TAB-ID-MARKER", url: "https://public.example/post?page=2#comments", title: "Public post", ...OWN },
    watched({ id: "priv", url: PRIVATE_URL, title: PRIVATE_TITLE, private: true, ...OWN }),
    { id: "start", url: "mini://newtab", title: "New tab", ...OWN },
  ] };
});

describe("a private tab", () => {
  it("hands nothing to Notes and has neither its address nor its title read", () => {
    openKeptAbout("priv");
    expect(send).not.toHaveBeenCalled();
    expect(openView).not.toHaveBeenCalled();
    expect(call).not.toHaveBeenCalled();
    expect(quietToast).toHaveBeenCalledTimes(1);
    expect(quietToast).toHaveBeenCalledWith("Private pages are not shared with other apps.");
    expect(read).not.toContain("url");
    expect(read).not.toContain("title");
    for (const marker of [PRIVATE_URL, "PRIVATE-URL-MARKER", PRIVATE_TITLE]) expect(JSON.stringify(quietToast.mock.calls) + everythingSent()).not.toContain(marker);
  });

  it("gives no params even when asked directly", () => {
    expect(keptAboutParams({ url: PRIVATE_URL, title: PRIVATE_TITLE, private: true })).toBeNull();
  });
});

describe("a public tab's hand-off", () => {
  it("opens Notes' panel beside the tab with exactly the address (no fragment) and the title, none of the tab's own state", () => {
    openKeptAbout("TAB-ID-MARKER");
    expect(openView).toHaveBeenCalledTimes(1);
    expect(openView).toHaveBeenCalledWith({ app: "dev.mini.notes", view: "about", slot: "sidebar-panel", params: { url: "https://public.example/post?page=2", title: "Public post" } });
    expect(Object.keys(openView.mock.calls[0][0].params).sort()).toEqual(["title", "url"]);
    expect(send).not.toHaveBeenCalled();
    expect(call).not.toHaveBeenCalled();
    expect(quietToast).not.toHaveBeenCalled();
    for (const marker of Object.values(OWN)) expect(everythingSent()).not.toContain(String(marker));
    expect(everythingSent()).not.toContain("TAB-ID-MARKER");
  });

  it("leaves out a query that looks like it carries a password, key or token", () => {
    expect(keptAboutParams({ url: "https://public.example/reset?token=abc123&next=/home#x", title: "Reset" })).toEqual({ url: "https://public.example/reset", title: "Reset" });
    expect(keptAboutParams({ url: "https://user:pw@public.example/a", title: "A" })).toEqual({ url: "https://public.example/a", title: "A" });
  });

  it("names a page with no title by its site", () => {
    expect(keptAboutParams({ url: "https://www.public.example/a", title: "  " })).toEqual({ url: "https://www.public.example/a", title: "public.example" });
  });
});

describe("a page that is not on the web, or a tab that is gone", () => {
  it("opens nothing", () => {
    openKeptAbout("start");
    expect(openView).not.toHaveBeenCalled();
    expect(quietToast).toHaveBeenCalledWith("Only pages on the web can be looked up in Notes.");
    openKeptAbout("closed");
    expect(openView).not.toHaveBeenCalled();
    expect(quietToast).toHaveBeenCalledTimes(1);
  });
});

describe("an open panel follows the tab in front", () => {
  const front = (activeId: string, list = tabs.value.tabs) => { tabs.value = { tabs: list, activeId }; };
  const later = () => vi.advanceTimersByTime(KEPT_ABOUT_FOLLOW_MS + 10);
  const follows = () => openView.mock.calls.slice(1).map((c) => c[0]);

  it("tells the panel the new page once the tab settles, only if it is open, never opening it or taking the focus", () => {
    vi.useFakeTimers();
    front("TAB-ID-MARKER");
    openKeptAbout("TAB-ID-MARKER");
    later();
    expect(follows()).toEqual([]); // the same page: nothing to say
    // The tab moves on, through a redirect: one message, for where it landed.
    front("TAB-ID-MARKER", [{ ...tabs.value.tabs[0]!, url: "https://public.example/redirect" }, ...tabs.value.tabs.slice(1)]);
    vi.advanceTimersByTime(100);
    front("TAB-ID-MARKER", [{ ...tabs.value.tabs[0]!, url: "https://public.example/next#top", title: "Next" }, ...tabs.value.tabs.slice(1)]);
    later();
    expect(follows()).toEqual([{ app: "dev.mini.notes", view: "about", slot: "sidebar-panel", params: { url: "https://public.example/next", title: "Next" }, ifOpen: true }]);
    // Another tab in front that is not on the web: nothing.
    front("start");
    later();
    expect(follows()).toHaveLength(1);
  });

  it("passes over a private tab without reading its address or title", () => {
    vi.useFakeTimers();
    front("TAB-ID-MARKER");
    openKeptAbout("TAB-ID-MARKER");
    read = [];
    front("priv");
    later();
    expect(follows()).toEqual([]);
    expect(read).not.toContain("url");
    expect(read).not.toContain("title");
    expect(everythingSent()).not.toContain("PRIVATE");
  });

  it("does nothing before the person opened the panel from here", () => {
    vi.useFakeTimers();
    front("TAB-ID-MARKER");
    front("TAB-ID-MARKER", [{ ...tabs.value.tabs[0]!, url: "https://public.example/other" }, ...tabs.value.tabs.slice(1)]);
    later();
    expect(openView).not.toHaveBeenCalled();
  });
});
