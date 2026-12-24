// Another app opens the Browser at a moment of a video (`{ url: "…#t=754" }`): one tab per page while the lab is on, and the time
// follows the tab to its pane. With it off, an address is only an address.
import { beforeEach, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
type T = Record<string, unknown>;
const tabs = signal<{ tabs: T[] }>({ tabs: [] }), owners = signal<T>({}), pages = signal<T>({}), momentsOn = signal(true);
const activate = vi.fn(), openTab = vi.fn(async () => "new"), openBrowserView = vi.fn(), showMoment = vi.fn(async () => "there"), showPassage = vi.fn(async () => "found");
vi.mock("./pages", () => ({ owners, pages, takePageCommitted: vi.fn() }));
vi.mock("./state", () => ({ tabs, refreshTabs: async () => {} }));
vi.mock("./tabActions", () => ({ activate, openTab }));
vi.mock("./momentsOpen", () => ({ momentsOn }));
vi.mock("./momentOpen", () => ({ showMoment }));
vi.mock("./passageOpen", () => ({ showPassage }));
vi.mock("./mini", () => ({ mini: { kv: { async get() { throw new Error("none"); }, async set() {} } }, openBrowserView, viewInstance: () => "main" }));
const { handleViewParams } = await import("./viewHandoff");
const page = "https://films.example/watch", url = `${page}#t=754`;
beforeEach(() => { vi.clearAllMocks(); momentsOn.value = true; owners.value = {}; pages.value = {}; tabs.value = { tabs: [{ id: "a", url: page, private: false, agent: false, lastActive: 1 }] }; });

it("brings the tab with that page forward, and its video to the time", async () => {
  await handleViewParams({ url });
  expect(openTab).not.toHaveBeenCalled(); expect(activate).toHaveBeenCalledWith("a"); expect(showMoment).toHaveBeenCalledExactlyOnceWith("a", 754);
});
it("opens a tab when none shows it, or only a private or an agent's one", async () => {
  tabs.value = { tabs: [{ id: "p", url: page, private: true, agent: false, lastActive: 1 }, { id: "g", url: page, private: false, agent: true, lastActive: 1 }] };
  await handleViewParams({ url });
  expect(openTab).toHaveBeenCalledWith(url); expect(showMoment).toHaveBeenCalledExactlyOnceWith("new", 754);
});
it("passes the time to the pane that shows the tab, which takes it from there", async () => {
  owners.value = { a: { instance: "other", at: Date.now(), wvId: "w" } };
  await handleViewParams({ url });
  expect(openBrowserView).toHaveBeenCalledWith({ view: "main", params: { tabId: "a", routedTo: "other", moment: 754 }, instance: "other" }); expect(showMoment).not.toHaveBeenCalled();
  owners.value = {}; await handleViewParams({ tabId: "a", moment: 754 });
  expect(showMoment).toHaveBeenCalledExactlyOnceWith("a", 754);
});
it("goes to the words when it is given some, and reads no time twice or from anything else", async () => {
  await handleViewParams({ url, quote: "the words" }); expect(showPassage).toHaveBeenCalledOnce();
  await handleViewParams({ url }, { resume: true });
  await handleViewParams({ tabId: "a", moment: "754" }); await handleViewParams({ tabId: "a", moment: -1 }); await handleViewParams({ url: page });
  expect(showMoment).not.toHaveBeenCalled();
});
it("with the lab off, opens the address as it always did", async () => {
  momentsOn.value = false;
  await handleViewParams({ url }); await handleViewParams({ tabId: "a", moment: 754 });
  expect(openTab).toHaveBeenCalledExactlyOnceWith(url); expect(showMoment).not.toHaveBeenCalled();
});
