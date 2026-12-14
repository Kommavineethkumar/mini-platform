// BRW-06: the per-site zoom store's rules.
import { describe, expect, it } from "vitest";
import { SITE_ZOOM_MAX, cleanZoom, parseSiteZooms, tabKeepsSiteZoom, withSiteZoom, zoomForUrl } from "./siteZoom";

it("round-trips zoom keys for ports explicit under the opposite scheme", () => {
  const http443 = "http://docs.example:443/notes";
  const https80 = "https://docs.example:80/notes";
  const bare = "https://docs.example/notes";
  const stored = withSiteZoom(withSiteZoom(withSiteZoom({}, http443, 1.25), https80, 1.4), bare, 1.1);
  const restored = parseSiteZooms(JSON.parse(JSON.stringify(stored)));
  expect(restored).toEqual({ "docs.example:443": 1.25, "docs.example:80": 1.4, "docs.example": 1.1 });
  expect([zoomForUrl(restored, http443), zoomForUrl(restored, https80), zoomForUrl(restored, bare)]).toEqual([1.25, 1.4, 1.1]);
});

describe("site zoom store", () => {
  it("keys by host name, so every page of a site shares one zoom, and 100% is no entry", () => {
    let m = withSiteZoom({}, "https://Docs.Example.com/a/b?c=1", 1.25);
    expect(m).toEqual({ "docs.example.com": 1.25 });
    expect(zoomForUrl(m, "http://docs.example.com/other")).toBe(1.25);
    expect(zoomForUrl(m, "https://example.com/")).toBe(1);
    expect(zoomForUrl(m, "https://docs.example.com:8443/")).toBe(1);
    m = withSiteZoom(m, "https://docs.example.com/", 1);
    expect(m).toEqual({});
  });

  it("keeps whole percents from 30 to 300", () => {
    expect(cleanZoom(1.1000000001)).toBe(1.1);
    expect(cleanZoom(9)).toBe(3);
    expect(cleanZoom(0.01)).toBe(0.3);
  });

  it("ignores pages with no site and leaves the store as it was when nothing changes", () => {
    const m = { "a.example": 1.5 };
    expect(withSiteZoom(m, "mini://history", 2)).toBe(m);
    expect(withSiteZoom(m, "https://a.example/x", 1.5)).toBe(m);
    expect(withSiteZoom(m, "https://b.example/", 1)).toBe(m);
    expect(zoomForUrl(m, "mini://bookmarks")).toBe(1);
  });

  it("moves a change to the newest place and drops the oldest past the limit", () => {
    let m: Record<string, number> = {};
    for (let i = 0; i < SITE_ZOOM_MAX; i++) m = withSiteZoom(m, `https://s${i}.example/`, 1.1);
    m = withSiteZoom(m, "https://s0.example/", 1.2);
    expect(Object.keys(m).at(-1)).toBe("s0.example");
    m = withSiteZoom(m, "https://new.example/", 1.3);
    expect(Object.keys(m)).toHaveLength(SITE_ZOOM_MAX);
    expect(m["s1.example"]).toBeUndefined();
    expect(m["s0.example"]).toBe(1.2);
  });

  it("reads back only what the Browser would have written", () => {
    expect(parseSiteZooms({ "a.example": 1.5, "B.example": 2, "c.example": "2", "d.example": 1, "e.example": 50, "f g": 2 })).toEqual({ "a.example": 1.5, "e.example": 3 });
    expect(parseSiteZooms(null)).toEqual({});
    expect(parseSiteZooms([1])).toEqual({});
  });

  it("only ordinary tabs keep zoom per site", () => {
    expect(tabKeepsSiteZoom({ private: false, agent: false })).toBe(true);
    expect(tabKeepsSiteZoom({ private: true, agent: false })).toBe(false);
    expect(tabKeepsSiteZoom({ private: false, agent: true })).toBe(false);
    expect(tabKeepsSiteZoom(undefined)).toBe(false);
  });
});
