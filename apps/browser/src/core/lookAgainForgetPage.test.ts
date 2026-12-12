// Look again (Labs), forget one page: what the site panel says about a kept page, the question before forgetting it (unseen
// changes named) and nothing for a page with no copy.
import { describe, expect, it } from "vitest";
import { KEEP_MS, type Snapshot } from "./lookAgain";
import { FORGOT_PAGE_TEXT, forgetPageQuestion, keptPageFacts, keptPageLine } from "./lookAgainForgetPage";

const DAY = 24 * 60 * 60 * 1000;
const at = (iso: string) => new Date(iso).getTime();
const para = (s: string) => `${s} ${"lorem ipsum dolor sit amet ".repeat(3)}`.trim();

describe("keptPageFacts", () => {
  it("is null for a page with no copy", () => {
    expect(keptPageFacts(undefined)).toBeNull();
  });

  it("dates the last reading and when it goes, with no unseen changes for a settled page", () => {
    const seen = at("2026-12-08T09:00:00");
    const s: Snapshot = { url: "https://news.example/a", latest: { text: para("One"), at: seen - DAY, seen } };
    expect(keptPageFacts(s)).toEqual({ lastRead: seen, goesAt: seen + KEEP_MS, unseen: 0 });
  });

  it("counts the changes the person has not looked at yet", () => {
    const s: Snapshot = {
      url: "https://news.example/a",
      prev: { text: [para("One"), para("Two")].join("\n\n"), at: 1, seen: 2 },
      latest: { text: [para("One"), para("Two"), para("Three new")].join("\n\n"), at: 10, seen: 10 },
      pending: true,
    };
    expect(keptPageFacts(s)?.unseen).toBe(1);
  });
});

describe("the words", () => {
  const now = at("2026-12-10T15:00:00");
  it("says when the page was last read and when its copy goes", () => {
    expect(keptPageLine({ lastRead: at("2026-12-09T08:00:00"), goesAt: at("2027-01-08T08:00:00"), unseen: 0 }, now, "en-GB"))
      .toBe("Mini kept this page's text on this device, last read yesterday. It goes on 8 Jan unless you visit again.");
    expect(keptPageLine({ lastRead: at("2026-12-10T09:41:00"), goesAt: at("2027-01-09T09:41:00"), unseen: 0 }, now, "en-GB"))
      .toMatch(/^Mini kept this page's text on this device, last read at 0?9:41\. It goes on 9 Jan unless you visit again\.$/);
  });

  it("asks before forgetting, and names unseen changes that go with it", () => {
    expect(forgetPageQuestion({ lastRead: 0, goesAt: 0, unseen: 0 })).toBe("Forget what Mini kept of this page? This can't be undone.");
    expect(forgetPageQuestion({ lastRead: 0, goesAt: 0, unseen: 1 })).toContain("The change you haven't looked at yet will go too.");
    expect(forgetPageQuestion({ lastRead: 0, goesAt: 0, unseen: 3 })).toContain("The 3 changes you haven't looked at yet will go too.");
  });

  it("uses no em dashes", () => {
    for (const t of [FORGOT_PAGE_TEXT, forgetPageQuestion({ lastRead: 0, goesAt: 0, unseen: 2 })]) expect(t).not.toContain("—");
  });
});
