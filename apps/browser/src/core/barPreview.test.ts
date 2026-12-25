// The bar knows the pane, the Browser's dry runs (core/barPreview.ts): what each of the Browser's own actions would do, worked
// out only from what the view holds, with the one sentence the bar shows. Private tabs never reach that sentence.
import { describe, expect, it } from "vitest";
import { browserDryRun, type BrowserDryContext } from "./barPreview";

const NOW = Date.UTC(2026, 11, 10, 12);
const ctx = (over: Partial<BrowserDryContext> = {}): BrowserDryContext => ({
  tab: { id: "t1", url: "https://harbour.dev/blog/launch", title: "Launch week: what we learned", private: false },
  reader: null,
  loading: false,
  bookmarks: { folders: [{ id: "f1", name: "Reading" }], items: [{ id: "b1", url: "https://harbour.dev/blog/launch", title: "Launch week", folder: null, addedAt: 1 }] },
  tabs: [
    { url: "https://harbour.dev/blog/launch", title: "Launch week", private: false },
    { url: "https://secret.example/a", title: "Secret plans", private: true, snoozedUntil: NOW - 1000 },
    { url: "https://news.example/a", title: "Harbour story", private: false, snoozedUntil: NOW - 1000 },
    { url: "https://news.example/b", title: "", private: false, snoozedUntil: NOW - 5 },
    { url: "https://news.example/c", title: "Later one", private: false, snoozedUntil: NOW + 3_600_000 },
  ],
  newTabProfile: "Personal",
  blocked: () => null,
  now: NOW,
  ...over,
});
const ask = (action: string, input: Record<string, string | number | boolean> = {}) => ({ action, input });

describe("open an address", () => {
  it("opens a new tab in the new-tab profile and counts tabs already on that page", () => {
    const r = browserDryRun(ask("browser.open.v1", { url: "https://www.harbour.dev/blog/launch/" }), ctx({ newTabProfile: "Acme launch" }));
    expect(r?.run).toEqual({ kind: "open", url: "https://www.harbour.dev/blog/launch/", profile: "Acme launch", already: 1 });
    expect(r?.label).toBe("A new tab would open at harbour.dev/blog/launch, in Acme launch");
  });
  it("draws nothing until an address is typed, and refuses what the action would refuse", () => {
    expect(browserDryRun(ask("browser.open.v1", { url: "  " }), ctx())).toBeNull();
    expect(browserDryRun(ask("browser.open.v1", { url: "harbour.dev" }), ctx())?.run).toMatchObject({ kind: "refused" });
    const blocked = browserDryRun(ask("browser.open.v1", { url: "https://bad.example" }), ctx({ blocked: () => ({ title: "bad.example is blocked", text: "Your organisation doesn't allow this site in the Browser." }) }));
    expect(blocked?.run).toMatchObject({ kind: "refused", problem: "bad.example is blocked. Your organisation doesn't allow this site in the Browser." });
    expect(blocked?.label).toBe("The Browser would refuse this address: bad.example is blocked. Your organisation doesn't allow this site in the Browser");
  });
  it("never counts a private tab as already showing the page", () => {
    const r = browserDryRun(ask("browser.open.v1", { url: "https://secret.example/a" }), ctx());
    expect(r?.run).toMatchObject({ already: 0 });
  });
});

describe("Reader", () => {
  it("would open for a web page, close when open, and wait while the page loads", () => {
    expect(browserDryRun(ask("browser.reader.toggle.v1"), ctx())?.label).toBe("Reader would show “Launch week: what we learned” as an article, if it reads like one");
    expect(browserDryRun(ask("browser.reader.toggle.v1"), ctx({ reader: "open" }))?.run).toMatchObject({ state: "close" });
    expect(browserDryRun(ask("browser.reader.toggle.v1"), ctx({ loading: true }))?.run).toMatchObject({ state: "loading" });
    expect(browserDryRun(ask("browser.reader.toggle.v1"), ctx({ tab: { id: "t2", url: "mini://newtab", title: "New tab", private: false } }))?.run).toMatchObject({ state: "none" });
    expect(browserDryRun(ask("browser.reader.toggle.v1"), ctx({ tab: null }))?.label).toBe("Reader needs a web page in front");
  });
  it("keeps a private tab's title out of the sentence the bar shows", () => {
    const r = browserDryRun(ask("browser.reader.toggle.v1"), ctx({ tab: { id: "p", url: "https://secret.example/a", title: "Secret plans", private: true } }));
    expect(r?.label).toBe("Reader would show this private tab as an article, if it reads like one");
    expect(r?.label).not.toContain("Secret");
    expect(browserDryRun(ask("browser.reader.toggle.v1"), ctx({ reader: "open", tab: { id: "p", url: "https://secret.example/a", title: "Secret plans", private: true } }))?.label).not.toContain("Secret");
  });
});

describe("bookmarks", () => {
  it("a new address is bookmarked, into a folder found by name or made for it", () => {
    const into = browserDryRun(ask("browser.bookmark.add.v1", { url: "news.example/a", title: "Harbour story", folder: "reading" }), ctx());
    expect(into?.run).toEqual({ kind: "bookmark", url: "https://news.example/a", title: "Harbour story", state: "new", folder: "Reading", newFolder: false, was: null });
    expect(into?.label).toBe("news.example/a would be bookmarked in “Reading”");
    expect(browserDryRun(ask("browser.bookmark.add.v1", { url: "https://news.example/a", folder: "Later" }), ctx())?.run).toMatchObject({ folder: "Later", newFolder: true, title: "https://news.example/a" });
  });
  it("an address already bookmarked changes nothing, or changes its one bookmark", () => {
    const same = browserDryRun(ask("browser.bookmark.add.v1", { url: "https://harbour.dev/blog/launch" }), ctx());
    expect(same?.run).toMatchObject({ state: "same" });
    expect(same?.label).toBe("harbour.dev/blog/launch is already bookmarked, so nothing would change");
    const moved = browserDryRun(ask("browser.bookmark.add.v1", { url: "https://harbour.dev/blog/launch", title: "Launch notes", folder: "Reading" }), ctx());
    expect(moved?.run).toMatchObject({ state: "update", title: "Launch notes", folder: "Reading", was: { title: "Launch week", folder: null } });
  });
  it("refuses what is not a web address", () => {
    expect(browserDryRun(ask("browser.bookmark.add.v1", { url: "javascript:alert(1)" }), ctx())?.run).toMatchObject({ kind: "refused" });
  });
});

describe("snoozed tabs and a new tab", () => {
  it("names the snoozed tabs that are due, never a private one, and counts the rest", () => {
    const r = browserDryRun(ask("browser.snooze.wake.v1"), ctx());
    expect(r?.run).toEqual({ kind: "wake", due: ["Harbour story", "news.example"], later: 1, next: NOW + 3_600_000 });
    expect(r?.label).toBe("2 snoozed tabs would come back");
    const none = browserDryRun(ask("browser.snooze.wake.v1"), ctx({ tabs: [{ url: "https://a.example", title: "A", private: false, snoozedUntil: NOW + 10 }] }));
    expect(none?.label).toBe("No snoozed tab is due yet, so none would come back");
    expect(browserDryRun(ask("browser.snooze.wake.v1"), ctx({ tabs: [] }))?.label).toBe("No tab is snoozed, so nothing would come back");
  });
  it("a new tab opens on the start page in the new-tab profile", () => {
    expect(browserDryRun(ask("browser.tab.new.v1"), ctx())).toEqual({ run: { kind: "newtab", profile: "Personal" }, label: "A new tab would open on the start page, in Personal" });
  });
  it("draws nothing for any other action, the agent's included", () => {
    for (const a of ["browser.navigate.v1", "browser.click.v1", "browser.bookmarks.import.undo.v1", "notes.create.v1"]) expect(browserDryRun(ask(a, { url: "https://a.example" }), ctx())).toBeNull();
  });
  it("keeps every label within the bar's 120 characters", () => {
    const long = "x".repeat(400);
    for (const r of [
      browserDryRun(ask("browser.open.v1", { url: `https://${long}.example/` }), ctx({ newTabProfile: long })),
      browserDryRun(ask("browser.bookmark.add.v1", { url: `https://${long}.example/`, folder: long }), ctx()),
      browserDryRun(ask("browser.reader.toggle.v1"), ctx({ tab: { id: "t", url: "https://a.example", title: long, private: false } })),
      browserDryRun(ask("browser.snooze.wake.v1"), ctx({ tabs: [{ url: "https://a.example", title: long, private: false, snoozedUntil: 1 }] })),
    ]) expect(r?.label.length).toBeLessThanOrEqual(120);
  });
});
