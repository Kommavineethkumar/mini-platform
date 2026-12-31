// @vitest-environment happy-dom
// Tabs with one name are told apart by their addresses; every other row stays as it is.
import { expect, it } from "vitest";
import type { SbEntry } from "./sidebarModel";
import { placeOf, twinPlaces } from "./twinTabs";

const tab = (id: string, title: string, url?: string, over: Partial<SbEntry> = {}): SbEntry => ({ appId: "browser", id, kind: "tab", title, ...(url ? { url } : {}), ...over });
const places = (...list: SbEntry[]) => [...twinPlaces(list).values()];

it("writes an address the way a person reads it", () => {
  expect(placeOf("https://www.example.com/")).toBe("example.com");
  expect(placeOf("https://example.com/caf%C3%A9?q=1#top")).toBe("example.com/café?q=1#top");
  expect(placeOf("https://example.com/%E0%A4%A")).toBe("example.com/%E0%A4%A");
  expect(placeOf(`https://example.com/${"a".repeat(300)}`)).toHaveLength(120);
  for (const none of [undefined, "", "about:blank", "mini:newtab", "not a url"]) expect(placeOf(none)).toBe("");
});

it("gives one to each tab that shares its name with a tab somewhere else", () => {
  expect(places(tab("a", "Inbox", "https://mail.example/a"), tab("b", "inbox ", "https://mail.example/b"), tab("c", "News", "https://news.example/"))).toEqual(["mail.example/a", "mail.example/b"]);
});

it("gives none where it tells nothing, or where the row is not to be named", () => {
  expect(places(tab("a", "Inbox", "https://mail.example/a"), tab("b", "Inbox", "https://mail.example/a"))).toEqual([]);
  expect(places(tab("a", "New tab"), tab("b", "New tab"))).toEqual([]);
  expect(places(tab("a", "Inbox", "https://mail.example/a", { private: true }), tab("b", "Inbox", "https://mail.example/b"))).toEqual([]);
});
