import { describe, expect, it } from "vitest";
import { dataLines, lastsWords, siteDetail, siteOfOrigin, sizeWords, storedLines, xrayOf, xraySummary } from "./xray";

const o = (origin: string, count: number, kinds: string[] = ["script"], failed = 0) => ({ origin, count, failed, kinds });

describe("X-ray, first step: other sites of a page", () => {
  it("groups origins into sites, leaves out the page's own site, most requests first", () => {
    const x = xrayOf({ top: "https://news.test", other: 0, since: 1, complete: true, origins: [
      o("https://cdn.news.test", 9, ["image"]),
      o("https://px.ads.test", 3, ["image"], 1),
      o("https://ads.test", 4, ["script"]),
      o("https://fonts.example", 2, ["font"]),
      o("wss://live.chat.example", 1, ["websocket"]),
    ] });
    expect(x.sites.map((s) => [s.site, s.count])).toEqual([["ads.test", 7], ["fonts.example", 2], ["chat.example", 1]]);
    const ads = x.sites[0]!;
    expect(ads).toEqual({ site: "ads.test", count: 7, failed: 1, kinds: ["image", "script"], origins: ["https://px.ads.test", "https://ads.test"] });
    expect(x.requests).toBe(10);
    expect(xraySummary(x)).toBe("3 other sites, 10 requests");
  });

  it("knows sites under country codes and ignores what is not a web origin", () => {
    expect(siteOfOrigin("https://news.bbc.co.uk")).toBe("bbc.co.uk");
    expect(siteOfOrigin("wss://live.a.test")).toBe("a.test");
    expect(siteOfOrigin("data:x")).toBe("");
    const x = xrayOf({ top: "https://www.bbc.co.uk", other: 0, since: 0, complete: true, origins: [o("https://static.bbc.co.uk", 5)] });
    expect(x.sites).toEqual([]);
    expect(xraySummary(x)).toBe("No other sites so far");
  });

  it("says when there were more sites than the host keeps, and one request reads as one", () => {
    const x = xrayOf({ top: "https://a.test", other: 7, since: 0, complete: false, origins: [o("https://b.test", 1)] });
    expect(xraySummary(x)).toBe("1+ other sites, 1 request");
    expect(x.complete).toBe(false);
  });

  it("puts a site's requests in plain words", () => {
    expect(siteDetail({ site: "a", count: 2, failed: 0, kinds: ["script", "image"], origins: [] })).toBe("scripts and images");
    expect(siteDetail({ site: "a", count: 2, failed: 2, kinds: ["xhr", "fetch", "font", "image"], origins: [] })).toBe("data, fonts and more, 2 failed");
    expect(siteDetail({ site: "a", count: 1, failed: 0, kinds: [], origins: [] })).toBe("requests");
  });
});

describe("X-ray, kept on this device", () => {
  it("says cookies and storage in plain words, and nothing for what the engine could not read", () => {
    expect(lastsWords(1)).toBe("1 day");
    expect(lastsWords(45)).toBe("45 days");
    expect(lastsWords(400)).toBe("about 13 months");
    expect(lastsWords(800)).toBe("about 2 years");
    expect(sizeWords(1)).toBe("1 byte");
    expect(sizeWords(2048)).toBe("2 kB");
    const none = { top: null, cookies: null, local: null, session: null };
    expect(storedLines(none)).toEqual([]);
    const c = { count: 2, session: 2, longestDays: 0, domains: [], otherDomains: 0 };
    expect(storedLines({ ...none, cookies: c, session: { keys: 1, bytes: 10, partial: true } })).toEqual(["2 cookies, all gone when you quit", "Over 10 bytes in storage for this tab (1 entry)"]);
    expect(storedLines({ ...none, cookies: { ...c, count: 0 } })).toEqual(["No cookies for these sites"]);
  });

  it("lists the other data each site keeps, the page's own site first, and counts the rest", () => {
    const none = { top: null, cookies: null, local: null, session: null };
    expect(dataLines(none)).toEqual([]);
    expect(dataLines({ ...none, data: null })).toEqual([]);
    const sites = [
      { domain: "px.ads.test", own: false, kinds: ["httpCache"], bytes: 9000 },
      { domain: "news.test", own: true, kinds: ["databases"], bytes: null },
      { domain: "www.news.test", own: true, kinds: ["workers", "caches", "unknown"], bytes: 3 * 1024 * 1024 },
      ...["a", "b", "c", "d"].map((x) => ({ domain: `${x}.test`, own: false, kinds: ["databases"], bytes: 10 })),
    ];
    expect(dataLines({ ...none, data: { sites, otherDomains: 1 } })).toEqual([
      "news.test (this site): databases, a worker that can run with the page closed and offline files, 3.0 MB",
      "ads.test: cached files, 9 kB",
      "a.test: databases, 10 bytes",
      "b.test: databases, 10 bytes",
      "c.test: databases, 10 bytes",
      "and 2 more sites",
    ]);
  });
});
