// X-ray (Labs), the report: what the panel shows, as text the person copies. Sites, counts and sizes only.
import { describe, expect, it } from "vitest";
import { agentFigureLine, agentFigureOf, reportFileName, reportSaved, reportWhen, xrayReport, type ReportInput } from "./xrayReport";
import type { AgentSiteStore } from "../agentStorage";
import { xrayOf } from "./xray";
import { layersOf } from "./xrayLayers";
import { NO_STOPPED } from "./xrayStopped";
import { watchBase, watchDelta } from "./xrayWatch";
import { loadShotOf, savedOf } from "./xrayBefore";

const o = (origin: string, count: number, kinds = ["script"], failed = 0) => ({ origin, count, failed, kinds });
const now = new Date(2026, 11, 12, 14, 5);
const none = { here: [], everywhere: [], letThrough: [], paused: false };
const base = (over: Partial<ReportInput> = {}): ReportInput => ({ page: "news.test", now, x: null, layers: null, cuts: none, stops: NO_STOPPED, stored: null, ...over });

describe("X-ray report", () => {
  it("names the saved file for the page's site and the time, with nothing of an address in it", () => {
    expect(reportFileName("news.test", now)).toBe("x-ray-news.test-2026-12-12-1405.txt");
    expect(reportFileName("", now)).toBe("x-ray-page-2026-12-12-1405.txt");
    expect(reportFileName("../Shop.Test/a?b=c", new Date(2026, 0, 3, 9, 7))).toBe("x-ray-shop.test-a-b-c-2026-01-03-0907.txt");
    expect(reportFileName("...", now)).toBe("x-ray-page-2026-12-12-1405.txt");
    const long = reportFileName(`${"a".repeat(99)}.b`, now);
    expect(long).toBe(`x-ray-${"a".repeat(99)}-2026-12-12-1405.txt`);
    expect(reportSaved("x-ray-news.test-2026-12-12-1405.txt")).toBe("Saving as x-ray-news.test-2026-12-12-1405.txt. It has sites, counts and sizes only.");
  });

  it("says when, in this computer's own time", () => {
    expect(reportWhen(now)).toBe("12 Dec 2026 at 14:05");
    expect(reportWhen(new Date(2026, 0, 3, 9, 7))).toBe("3 Jan 2026 at 09:07");
  });

  it("lists every other site by company, with each company's sites, and no address", () => {
    const x = xrayOf({ top: "https://news.test/story?id=secret", other: 2, since: 1, complete: false, origins: [
      o("https://securepubads.g.doubleclick.net", 6), o("https://www.google-analytics.com", 3, ["fetch"]), o("https://cdn.unknown.test:8443", 4, ["image"], 1), o("https://img.news.test", 9, ["image"]),
    ] });
    const text = xrayReport(base({ x }));
    expect(text.split("\n").slice(0, 2)).toEqual([
      "X-ray of news.test, 12 Dec 2026 at 14:05",
      "Sites and counts since the page loaded, as this computer's engine counted them. No addresses, page text, cookie names or stored values.",
    ]);
    expect(text).toContain("Other sites this page reached\n3+ other sites, 13 requests.\nFrom 1 company Mini knows, and 1 other site.\n");
    expect(text).toContain("- Google: ads and analytics, 2 sites, 9 requests\n  - doubleclick.net: scripts, 6 requests\n  - google-analytics.com: data, 3 requests\n");
    expect(text).toContain("- unknown.test: images, 1 failed, 4 requests\n");
    expect(text).toContain("- and requests to 2 more origins the engine counted together\n");
    expect(text).toContain("This computer's engine may miss some requests.");
    expect(text).not.toContain("secret");
    expect(text).not.toContain("https://");
    expect(text).not.toContain("8443");
    expect(text).not.toContain("—");
  });

  it("marks the page's own company and says when nothing was read", () => {
    const x = xrayOf({ top: "https://youtube.com", other: 0, since: 1, complete: true, origins: [o("https://doubleclick.net", 2)] });
    expect(xrayReport(base({ page: "youtube.com", x }))).toContain("- Google: ads, same owner as this site, 2 requests\n");
    expect(xrayReport(base())).toContain("Other sites this page reached\nNot read.\n");
    expect(xrayReport(base({ page: "" }))).toMatch(/^X-ray of this page, /);
  });

  it("adds scripts by layer when the panel read them", () => {
    const layers = layersOf([
      { seq: 1, url: "https://news.test/app.js", type: "script", ts: 5, bytes: 2048 },
      { seq: 2, url: "https://securepubads.g.doubleclick.net/t.js", type: "script", ts: 6, bytes: 6144 },
      { seq: 3, url: "https://x.unknown.test/a.js?u=me", type: "script", ts: 7 },
    ], "https://news.test", 1);
    const text = xrayReport(base({ layers }));
    expect(text).toContain("Scripts by layer\n3 scripts, 2 of them from other sites.\n- This site: 1 script · 2 kB\n- Ads: 1 script · 6 kB (doubleclick.net)\n- Sites Mini doesn't know: 1 script (unknown.test)\n");
    expect(text).not.toContain("u=me");
    expect(xrayReport(base())).not.toContain("Scripts by layer");
  });

  it("lists the cuts in force and what they stopped, or that they are paused", () => {
    const cuts = { here: ["doubleclick.net"], everywhere: ["hotjar.com"], letThrough: ["unknown.test"], paused: false };
    const stops = { total: 5, trackers: 5, sites: [{ site: "doubleclick.net", count: 3 }, { site: "hotjar.com", count: 2 }] };
    const text = xrayReport(base({ cuts, stops }));
    expect(text).toContain("Cut on news.test\nCut here: doubleclick.net (Google, ads)\n");
    expect(text).toMatch(/Cut on every site: hotjar\.com \(Hotjar, [a-z ]+\)\n/);
    expect(text).toContain("Cut on every site but let through here: unknown.test\n");
    expect(text).toContain("5 requests to cut sites didn't go through on this page, all to sites Mini knows as trackers.\n- doubleclick.net: 3 requests\n- hotjar.com: 2 requests\n");
    const paused = xrayReport(base({ cuts: { ...cuts, paused: true }, stops }));
    expect(paused).toContain("Cut on news.test, paused\n");
    expect(paused).toContain("Paused: pages of news.test load from these sites again.");
    expect(paused).not.toContain("didn't go through");
    expect(xrayReport(base())).not.toContain("Cut on");
  });

  it("says what this device keeps, as counts, never a name or a value", () => {
    const stored = {
      top: "https://news.test",
      cookies: { count: 5, session: 1, longestDays: 400, otherDomains: 0, domains: [{ domain: ".news.test", count: 3, session: 1, longestDays: 30, own: true }, { domain: "ads.test", count: 2, session: 0, longestDays: 400, own: false }] },
      data: { sites: [{ domain: "news.test", own: true, kinds: ["databases"], bytes: 2048 }], otherDomains: 0 },
      local: { keys: 2, bytes: 3000 }, session: null,
    };
    const text = xrayReport(base({ stored }));
    expect(text).toContain("Kept on this device\n5 cookies, the longest lasts about 13 months\n3 kB in this site's storage (2 entries)\n- news.test (this site): 3 cookies, the longest lasts 30 days\n- ads.test: 2 cookies, the longest lasts about 13 months\n- news.test (this site): databases, 2 kB\n");
    expect(xrayReport(base({ stored: { top: null, cookies: null, local: null, session: null } }))).toContain("Kept on this device\nNothing Mini can see.\n");
  });

  it("adds what Watch saw while it is on, after the other sites, and leaves it out otherwise", () => {
    const first = xrayOf({ top: "https://news.test", other: 0, since: 1, complete: true, origins: [o("https://ads.test", 3)] });
    const later = xrayOf({ top: "https://news.test/?q=me", other: 0, since: 1, complete: true, origins: [o("https://ads.test", 5), o("https://chat.test/w?id=7", 2)] });
    const delta = watchDelta(watchBase(first, 1), later);
    const text = xrayReport(base({ x: later, watch: { forMs: 42_000, delta, seen: { "chat.test": 6000 }, restarted: false } }));
    expect(text).toContain("\n\nWatching, for 42 seconds\n1 new site and 4 more requests while watching.\nNew sites, in the order they turned up:\n- chat.test: about 6 seconds in, 2 requests\nMore requests to sites it had already reached:\n- ads.test: 2 more\n");
    expect(text.indexOf("Watching, for")).toBeGreaterThan(text.indexOf("Other sites this page reached"));
    expect(text).not.toContain("id=7");
    expect(text).not.toContain("q=me");
    expect(xrayReport(base({ x: later }))).not.toContain("Watching");
    expect(xrayReport(base({ x: later, watch: null }))).not.toContain("Watching");
  });
  it("adds what the newest cut changed when there is a comparison, and nothing else of the page's address", () => {
    const at = (since: number, blocked: string[], urls: [string, number][]) => loadShotOf(urls.map(([url, bytes], i) => ({ seq: i, url, type: "script", ts: since + 1, bytes })), { page: "news.test", address: "https://news.test/story?id=7", since, blocked });
    const saved = savedOf(at(1, [], [["https://news.test/app.js", 2048], ["https://ads.test/a.js", 4096]]), at(9, ["ads.test"], [["https://news.test/app.js", 2048]]));
    const text = xrayReport(base({ saved }));
    expect(text).toContain("\n\nWhat your cut changed\nads.test sent 1 request, 4 kB on the load before your cut. This time it sent nothing. That's 4 kB less from them.\nWhole page: 2 requests, 6 kB before; 1 request, 2 kB now.\n");
    expect(text).not.toContain("id=7");
    expect(text).not.toContain("a.js");
    expect(xrayReport(base({ saved: null }))).not.toContain("What your cut changed");
  });
  describe("agent storage in Kept on this device", () => {
    const store: AgentSiteStore = { site: { token: { value: "s3cret-value", at: 1 } }, pages: { "/cart": { note: { value: { a: 1 }, at: 2 } } } };
    const engine = { top: null, cookies: null, local: { keys: 2, bytes: 3000 }, session: null };

    it("is its own named line, after the engine's own figures and before the cookie list", () => {
      const figure = agentFigureOf(true, { store, failed: false });
      expect(figure).toMatchObject({ entries: 2 });
      const line = agentFigureLine(figure);
      expect(line).toMatch(/^Agent storage: [\d.]+ (bytes?|kB) \(2 entries\)$/);
      const text = xrayReport(base({ stored: engine, agentStorage: figure }));
      expect(text).toContain(`Kept on this device\n3 kB in this site's storage (2 entries)\n${line}\n`);
    });

    it("is said even where the engine cannot show its own figures, and then there is no 'Nothing Mini can see'", () => {
      const text = xrayReport(base({ stored: null, agentStorage: agentFigureOf(true, { store, failed: false }) }));
      expect(text).toContain("Kept on this device\nAgent storage: ");
      expect(text).not.toContain("Nothing Mini can see");
    });

    it("says nothing when nothing is saved, so an empty report still reads 'Nothing Mini can see'", () => {
      const empty: AgentSiteStore = { site: {}, pages: {} };
      expect(agentFigureLine(agentFigureOf(true, { store: empty, failed: false }))).toBeNull();
      const text = xrayReport(base({ stored: { top: null, cookies: null, local: null, session: null }, agentStorage: agentFigureOf(true, { store: empty, failed: false }) }));
      expect(text).toContain("Kept on this device\nNothing Mini can see.\n");
      expect(text).not.toContain("Agent storage");
    });

    it("never shows or counts agent storage for a private tab or a page that is not on the web", () => {
      expect(agentFigureOf(false, { store, failed: false })).toBeNull();
      expect(agentFigureOf(false, { store: null, failed: true })).toBeNull();
      const text = xrayReport(base({ stored: engine, agentStorage: agentFigureOf(false, { store, failed: false }) }));
      expect(text).not.toContain("Agent storage");
      expect(text).not.toMatch(/Couldn't read what agents saved/);
    });

    it("says plainly when it could not be read, and says nothing before the first read", () => {
      expect(agentFigureOf(true, { store: null, failed: true })).toBe("failed");
      expect(agentFigureLine("failed")).toBe("Couldn't read what agents saved for this site.");
      expect(agentFigureOf(true, { store: null, failed: false })).toBeNull();
      expect(agentFigureLine(null)).toBeNull();
    });

    it("carries sizes and counts only: never a key, a value or a page path", () => {
      const text = xrayReport(base({ stored: engine, agentStorage: agentFigureOf(true, { store, failed: false }) }));
      for (const secret of ["token", "s3cret-value", "note", "/cart"]) expect(text).not.toContain(secret);
    });
  });
});
