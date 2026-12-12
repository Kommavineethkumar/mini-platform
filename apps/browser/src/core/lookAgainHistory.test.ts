// Look again (Labs) on the History page: which rows are looked up, the words, and what a click does.
import { describe, expect, it } from "vitest";
import { HISTORY_FORGET_TIP, HISTORY_LOOKUPS, forgetTip, historyForgetLabel, historyForgetQuestion, historyLookups, historyOpensAtChange, historyRowTitle } from "./lookAgainHistory";

const you = (url: string, profile?: string) => ({ url, by: "you" as const, ...(profile ? { profile } : {}) });

describe("historyLookups", () => {
  it("looks up each page once, in order, in the profile it was visited in", () => {
    expect(historyLookups([you("https://a.example/x#top"), you("https://a.example/x"), you("https://a.example/x", "project-k"), you("https://b.example/")], [])).toEqual([
      { url: "https://a.example/x" },
      { url: "https://a.example/x", profile: "project-k" },
      { url: "https://b.example/" },
    ]);
  });

  it("leaves out Agent visits, sign-in and account addresses, the never-store list and pages that are not on the web", () => {
    const rows = [
      { url: "https://fares.example/", by: "agent" as const },
      you("https://shop.example/login"),
      you("https://mail.google.com/mail/u/0/"),
      you("https://kept.example/never"),
      you("mini://history"),
      you("https://news.example/story"),
    ];
    expect(historyLookups(rows, ["kept.example"])).toEqual([{ url: "https://news.example/story" }]);
  });

  it("stops at the cap", () => {
    const rows = Array.from({ length: HISTORY_LOOKUPS + 5 }, (_, i) => you(`https://a.example/${i}`));
    expect(historyLookups(rows, [])).toHaveLength(HISTORY_LOOKUPS);
    expect(historyLookups(rows, [], 3).map((p) => p.url)).toEqual(["https://a.example/0", "https://a.example/1", "https://a.example/2"]);
  });
});

describe("a row with a chip", () => {
  const c = { since: new Date(2026, 11, 8, 10, 0).getTime(), added: 1, removed: 1, changed: 0 };
  const now = new Date(2026, 11, 9, 10, 0).getTime();

  it("opens at the change on a plain click only", () => {
    expect(historyOpensAtChange(c, {})).toBe(true);
    expect(historyOpensAtChange(c, { alt: true })).toBe(false);
    expect(historyOpensAtChange(c, { meta: true })).toBe(false);
    expect(historyOpensAtChange(c, { shift: true })).toBe(false);
    expect(historyOpensAtChange(undefined, {})).toBe(false);
    expect(historyOpensAtChange({ ...c, added: 0, removed: 0 }, {})).toBe(false);
  });

  it("says what a click and an Option-click do; a row without one keeps its address", () => {
    expect(historyRowTitle("https://a.example/", c, now)).toBe("https://a.example/\n2 changes since yesterday. Click opens the page at the change; Option-click opens it as it is now.");
    expect(historyRowTitle("https://a.example/", undefined, now)).toBe("https://a.example/");
  });
});

describe("forgetting a row's page", () => {
  it("names the page and asks once, saying the visit stays and what unseen changes go with it", () => {
    expect(historyForgetLabel("Harbour story")).toBe("Forget what Mini kept of Harbour story");
    expect(historyForgetQuestion(0)).toBe("Forget the text Mini kept of this page? The visit stays in History. This can't be undone.");
    expect(historyForgetQuestion(1)).toBe("Forget the text Mini kept of this page? The visit stays in History. The change you haven't looked at yet will go too. This can't be undone.");
    expect(historyForgetQuestion(3)).toMatch(/ The 3 changes you haven't looked at yet will go too\. /);
  });

  it("on the Bookmarks page says the bookmark stays", () => {
    expect(historyForgetQuestion(2, "bookmarks")).toBe("Forget the text Mini kept of this page? The bookmark stays. The 2 changes you haven't looked at yet will go too. This can't be undone.");
    expect(forgetTip("bookmarks")).toBe("Mini forgets the text it kept of this page. The bookmark stays.");
    expect(forgetTip()).toBe(HISTORY_FORGET_TIP);
  });
});
