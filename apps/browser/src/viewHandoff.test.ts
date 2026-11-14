import { beforeEach, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
const tabs = signal<any>({ tabs: [{ id: "a", url: "https://a.example/" }] });
const owners = signal<any>({}), pages = signal<any>({});
const activate = vi.fn(), openTab = vi.fn(), takePage = vi.fn(), openBrowserView = vi.fn();
vi.mock("./pages", () => ({ owners, pages, takePage }));
vi.mock("./state", () => ({ tabs, refreshTabs: async () => {} }));
vi.mock("./tabActions", () => ({ activate, openTab }));
let currentInstance = "main";
vi.mock("./mini", () => ({ openBrowserView, viewInstance: () => currentInstance }));
const { handleViewParams } = await import("./viewHandoff");
beforeEach(() => { vi.clearAllMocks(); owners.value = {}; pages.value = {}; currentInstance = "main"; });
it.each([{ tabId: "a", moveTab: true }, { tabId: "a", adoptFrom: "other" }])("adopts a warm handoff %j", async (params) => {
  await handleViewParams(params); expect(activate).toHaveBeenCalledWith("a"); expect(takePage).toHaveBeenCalledWith("a");
});
it("focuses the owning pane on a normal agent return", async () => {
  owners.value = { a: { instance: "other", at: Date.now() } };
  await handleViewParams({ tabId: "a" });
  expect(openBrowserView).toHaveBeenCalledWith({ view: "main", instance: "other", params: { tabId: "a", routedTo: "other" } });
  expect(takePage).not.toHaveBeenCalled();
});
it("focuses an existing URL or opens a new personal tab", async () => {
  await handleViewParams({ url: "https://a.example/" }); expect(activate).toHaveBeenCalledWith("a");
  await handleViewParams({ url: "https://new.example/" }); expect(openTab).toHaveBeenCalledWith("https://new.example/");
});

it("adopts when the recorded owner has expired", async () => {
  owners.value = { a: { instance: "gone", at: Date.now() - 9000 } };
  await handleViewParams({ tabId: "a" });
  expect(takePage).toHaveBeenCalledWith("a"); expect(openBrowserView).not.toHaveBeenCalled();
});

it("takes the tab after the shell falls back from a missing target, without re-routing forever", async () => {
  owners.value = { a: { instance: "gone", at: Date.now() } };
  await handleViewParams({ tabId: "a", routedTo: "gone", routedFallback: true });
  expect(takePage).toHaveBeenCalledWith("a"); expect(openBrowserView).not.toHaveBeenCalled();
});

it("does not steal a live pop-out window's tab if routed params reach another pane without fallback", async () => {
  owners.value = { a: { instance: "pop_win_2", at: Date.now() } };
  await handleViewParams({ tabId: "a", routedTo: "pop_win_2" });
  expect(takePage).not.toHaveBeenCalled(); expect(openBrowserView).not.toHaveBeenCalled();
});
