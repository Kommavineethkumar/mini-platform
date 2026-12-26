// Another app opens the Browser at a passage (`{ url, quote }`): one tab per page, and the words follow the tab to its pane.
import { beforeEach, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
type T = Record<string, unknown>;
const tabs = signal<{ tabs: T[] }>({ tabs: [] });
const owners = signal<Record<string, unknown>>({}), pages = signal<Record<string, unknown>>({});
const activate = vi.fn(), openTab = vi.fn(async () => "new"), openBrowserView = vi.fn(), showPassage = vi.fn(async () => "found");
vi.mock("./pages", () => ({ owners, pages, takePageCommitted: vi.fn() }));
vi.mock("./state", () => ({ tabs, refreshTabs: async () => {} }));
vi.mock("./tabActions", () => ({ activate, openTab }));
vi.mock("./passageOpen", () => ({ showPassage }));
vi.mock("./mini", () => ({ mini: { kv: { async get() { throw new Error("none"); }, async set() {} } }, openBrowserView, viewInstance: () => "main" }));
const { handleViewParams } = await import("./viewHandoff");

const url = "https://a.example/post";
beforeEach(() => { vi.clearAllMocks(); owners.value = {}; pages.value = {}; tabs.value = { tabs: [{ id: "a", url: `${url}?utm_source=x#top`, private: false, agent: false }] }; });

it("shows the tab already on that page, and brings it to the words", async () => {
  await handleViewParams({ url, quote: "the words" });
  expect(openTab).not.toHaveBeenCalled();
  expect(activate).toHaveBeenCalledWith("a");
  expect(showPassage).toHaveBeenCalledExactlyOnceWith("a", "the words");
});

it("opens a new tab when none shows it, or only a private one does", async () => {
  tabs.value = { tabs: [{ id: "p", url, private: true, agent: false }] };
  await handleViewParams({ url, quote: "the words" });
  expect(openTab).toHaveBeenCalledWith(url);
  expect(showPassage).toHaveBeenCalledExactlyOnceWith("new", "the words");
});

it("passes the words to the pane that shows the tab, instead of looking here", async () => {
  owners.value = { a: { instance: "other", at: Date.now(), wvId: "w" } };
  await handleViewParams({ url, quote: "the words" });
  expect(openBrowserView).toHaveBeenCalledWith({ view: "main", params: { tabId: "a", routedTo: "other", quote: "the words" }, instance: "other" });
  expect(showPassage).not.toHaveBeenCalled();
});

it("looks for nothing without words, on a page that is not on the web, or when the view only resumes", async () => {
  await handleViewParams({ url });
  expect(openTab).toHaveBeenCalledOnce(); // without words the address is matched letter by letter, as before
  await handleViewParams({ url: "file:///etc/passwd", quote: "root" });
  await handleViewParams({ url, quote: "the words" }, { resume: true });
  expect(showPassage).not.toHaveBeenCalled();
});
