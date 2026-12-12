// Look again (Labs): the sites signed in to through Mini. The site a sign-in covers, reading the stored list (malformed, doubled
// and expired entries dropped), and a visit renewing a site's place at most once a day.
import { describe, expect, it } from "vitest";
import {
  MAX_SIGNED_IN, SIGNED_IN_KEEP_MS, SIGNED_IN_TOUCH_MS, readSignedInList, signedInEntryFor, signedInSiteOf, touchSignedIn, withSignedIn, withoutSignedIn,
} from "./lookAgainSignedIn";

const DAY = 24 * 60 * 60 * 1000;

describe("signedInSiteOf", () => {
  it("files a sign-in under its site: lower case, no port, no www, no sign-in label", () => {
    expect(signedInSiteOf("News.Example")).toBe("news.example");
    expect(signedInSiteOf("www.news.example:8443")).toBe("news.example");
    expect(signedInSiteOf("login.news.example")).toBe("news.example");
    expect(signedInSiteOf("accounts.paper.co.uk")).toBe("paper.co.uk");
    expect(signedInSiteOf("members.news.example")).toBe("members.news.example");
  });
  it("keeps a two-label host and an address as they are", () => {
    expect(signedInSiteOf("my.example")).toBe("my.example");
    expect(signedInSiteOf("192.168.1.10:8080")).toBe("192.168.1.10");
    expect(signedInSiteOf("[::1]:8080")).toBe("[::1]");
  });
  it("refuses what is not a host", () => {
    for (const h of ["", " ", "a b.example", "news..example", "https://news.example/", "[", "<x>.example"]) expect(signedInSiteOf(h)).toBeNull();
  });
});

describe("the stored list", () => {
  const now = 100 * DAY;
  it("drops malformed, doubled, unnormalised and expired entries and sorts newest first", () => {
    const raw = { v: 1, sites: [
      { host: "a.example", at: now - DAY }, { host: "b.example", at: now - 2 }, { host: "a.example", at: now - 1 }, { host: "WWW.c.example", at: now },
      { host: "old.example", at: now - SIGNED_IN_KEEP_MS - 1 }, { host: 3, at: now }, { at: now }, null, "x", { host: "d.example", at: Number.NaN },
    ] };
    expect(readSignedInList(raw, now)).toEqual([{ host: "b.example", at: now - 2 }, { host: "a.example", at: now - DAY }]);
    expect(readSignedInList(undefined, now)).toEqual([]);
    expect(readSignedInList({ sites: "no" }, now)).toEqual([]);
  });
  it("a time from the future is read as now", () => {
    expect(readSignedInList({ v: 1, sites: [{ host: "a.example", at: now + DAY }] }, now)).toEqual([{ host: "a.example", at: now }]);
  });
  it("adds a site first, once, within the cap, and takes one off", () => {
    let list = withSignedIn([], "a.example", 1);
    list = withSignedIn(list, "b.example", 2);
    list = withSignedIn(list, "a.example", 3);
    expect(list).toEqual([{ host: "a.example", at: 3 }, { host: "b.example", at: 2 }]);
    expect(withoutSignedIn(list, "a.example")).toEqual([{ host: "b.example", at: 2 }]);
    const many = Array.from({ length: MAX_SIGNED_IN + 5 }, (_, i) => ({ host: `s${i}.example`, at: i }));
    expect(withSignedIn(many, "new.example", 9)).toHaveLength(MAX_SIGNED_IN);
  });
});

describe("a visit", () => {
  const list = [{ host: "news.example", at: 10 * DAY }];
  it("finds the site for its own pages and its subdomains, never a look-alike", () => {
    expect(signedInEntryFor(list, "news.example")?.host).toBe("news.example");
    expect(signedInEntryFor(list, "www.news.example")?.host).toBe("news.example");
    expect(signedInEntryFor(list, "live.news.example")?.host).toBe("news.example");
    expect(signedInEntryFor(list, "badnews.example")).toBeUndefined();
    expect(signedInEntryFor(list, "news.example.evil")).toBeUndefined();
  });
  it("renews the site's place at most once a day", () => {
    expect(touchSignedIn(list, "live.news.example", 10 * DAY + SIGNED_IN_TOUCH_MS - 1)).toBeNull();
    expect(touchSignedIn(list, "live.news.example", 11 * DAY)).toEqual([{ host: "news.example", at: 11 * DAY }]);
    expect(touchSignedIn(list, "other.example", 20 * DAY)).toBeNull();
  });
});
