import { afterEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

vi.mock("../pages", async (original) => ({
  ...(await original<typeof import("../pages")>()), startPageEffects: () => [],
}));

import { ready as init } from "../mini";
import { activeTab, boot, flushTabs, readSettings, settings, tabs } from "../state";
import { Main } from "./Main";

afterEach(() => vi.restoreAllMocks());

it.each([
  ["bare website", "docs.example/guide?p=2#start", "https://docs.example/guide?p=2#start"],
  ["dotted host and port", "docs.example:8443/guide", "https://docs.example:8443/guide"],
  ["local suffix keeps the address parser's HTTP convention", "docs.test/guide", "http://docs.test/guide"],
  ["exact explicit intranet route", "http://team-intranet:8080/Guide", "http://team-intranet:8080/Guide"],
  ["at sign outside the authority", "https://docs.example/@team?q=a@b", "https://docs.example/@team?q=a@b"],
  ["internal route", "mini://bookmarks", "mini://bookmarks"],
  ["empty setting", "", "mini://newtab"],
  ["default setting", "mini://newtab", "mini://newtab"],
  ["ordinary text", "meeting notes", "mini://newtab"],
  ["unsupported protocol", "mailto:reader@example.invalid", "mini://newtab"],
  ["unknown internal route", "mini://other", "mini://newtab"],
  ["explicit userinfo", "https://reader:dummy@docs.example/guide", "mini://newtab"],
  ["bare userinfo", "reader@docs.example/guide", "mini://newtab"],
  ["ambiguous single label and colon", "custom:1234", "mini://newtab"],
])("opens the right first tab for %s without rewriting Home", async (_case, homePage, expected) => {
  await flushTabs(); // Never let a previous case's optimistic open write back after clearing the fake store.
  localStorage.clear();
  const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("No external requests in the fixture"));
  await init();
  await boot({ wipePrivate: false });
  const configured = readSettings({ homePage, searchEngine: "google" });
  settings.value = configured;
  const root = document.createElement("div");
  document.body.appendChild(root);
  try {
    await act(async () => { render(h(Main, {}), root); });
    await act(async () => { await flushTabs(); });
    expect(activeTab.peek()?.url).toBe(expected);
    expect(tabs.peek().tabs).toHaveLength(1);
    expect(settings.peek()).toBe(configured);
    expect(settings.peek().homePage).toBe(homePage || "mini://newtab");
    expect(fetch).not.toHaveBeenCalled();

    if (homePage === "docs.example/guide?p=2#start") {
      const first = activeTab.peek()?.id;
      await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "t", ctrlKey: true })); });
      await act(async () => { await flushTabs(); });
      expect(activeTab.peek()?.url).toBe("mini://newtab");
      expect(tabs.peek().tabs.find(tab => tab.id === first)?.url).toBe(expected);
      expect(fetch).not.toHaveBeenCalled();
    }
  } finally {
    act(() => { render(null, root); });
    root.remove();
    await flushTabs();
  }
});
