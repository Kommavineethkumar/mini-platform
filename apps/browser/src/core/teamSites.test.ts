import { describe, expect, it } from "vitest";
import type { CollabEntry } from "@mini/types";
import { SITE_NOTE_MAX, cleanSiteNote, notesOn, runOut, siteName, siteOffer, stillOn, teamSiteProblem, teamSiteRows, untilOf, untilWords, type TeamSiteRow } from "./teamSites";

const asha = { id: "u_asha", name: "Asha" }, ben = { id: "u_ben", name: "Ben" };
const note = (over: object = {}) => ({ v: 1, site: "https://staging.example.com", text: "Resets every night at 2", at: 1_000, by: ben, ...over });
const entry = (id: string, value: unknown, by = (value as { by: { id: string } }).by.id): CollabEntry<unknown> => ({ id, value, by, seq: 1, at: 1 });
const row = (id: string, site: string, over: Partial<TeamSiteRow> = {}): TeamSiteRow => ({ v: 1, site, text: "x", at: 1, by: ben, id, mine: false, pending: false, ...over });

describe("what goes", () => {
  it("is the site alone: no path, no sign-in, no code in the address", () => {
    expect(siteOffer({ url: "https://me:pw@staging.example.com:8443/orders/77?token=abc#x" })).toEqual({ site: "https://staging.example.com:8443", nearby: false });
    expect(siteOffer({ url: "http://192.168.1.20/printer" })).toEqual({ site: "http://192.168.1.20", nearby: true });
  });
  it("is nothing from a private tab, this computer, or a page that is not on the web", () => {
    expect(siteOffer({ url: "https://a.example/", private: true })).toBe("private");
    expect(siteOffer({ url: "http://localhost:3000/" })).toBe("here");
    expect(siteOffer({ url: "mini://history" })).toBe("notWeb");
  });
  it("is one plain line of words", () => {
    expect(cleanSiteNote("  Ask Priya \n before you deploy ")).toBe("Ask Priya before you deploy");
    expect(cleanSiteNote("a".repeat(500))).toHaveLength(SITE_NOTE_MAX);
  });
});

describe("what is believed", () => {
  it("takes a note, and leaves other ids to the rest of the room", () => {
    expect(teamSiteProblem("s:note1", note())).toBeNull();
    expect(teamSiteProblem("s:note1", note({ until: 5 }))).toBeNull();
    expect(teamSiteProblem("p:page1", note())).toBeUndefined();
  });
  it.each([
    ["a path", note({ site: "https://staging.example.com/a" })], ["a sign-in", note({ site: "https://me:pw@staging.example.com" })], ["no site", note({ site: "javascript:alert(1)" })],
    ["this computer", note({ site: "http://localhost:3000" })], ["no words", note({ text: "" })], ["two lines", note({ text: "a\nb" })], ["too long", note({ text: "a".repeat(SITE_NOTE_MAX + 1) })],
    ["no writer", note({ by: undefined })], ["a wrong end", note({ until: "soon" })],
  ])("refuses %s", (_what, value) => { expect(teamSiteProblem("s:note1", value)).toEqual(expect.any(String)); });
  it("lists them newest first, and none in somebody else's name", () => {
    const got = teamSiteRows([entry("s:old01", note()), entry("s:new01", note({ at: 2_000, by: asha })), entry("s:fake1", note(), "u_vic"), entry("p:page1", note())], "u_asha");
    expect(got.map((r) => [r.id, r.mine])).toEqual([["s:new01", true], ["s:old01", false]]);
  });
});

describe("which notes a page has", () => {
  const rows = [row("s:site1", "https://www.example.com"), row("s:stag1", "https://staging.example.com"), row("s:port1", "http://10.0.0.5:8080"), row("s:gone1", "https://example.com", { until: 10 })];
  const on = (url: string, now = 20) => notesOn(rows, url, now).map((r) => r.id);
  it("those of its site, and of the site it is a part of", () => {
    expect(on("https://example.com/a?b")).toEqual(["s:site1"]);
    expect(on("http://www.example.com/")).toEqual(["s:site1"]);
    expect(on("https://staging.example.com/x")).toEqual(["s:site1", "s:stag1"]);
    expect(on("http://10.0.0.5:8080/x")).toEqual(["s:port1"]);
  });
  it("none of a site that only looks alike, another port, or no site at all", () => {
    for (const url of ["https://notexample.com/", "https://example.com.evil.test/", "http://10.0.0.5/", "mini://newtab", "about:blank", "https://"]) expect(on(url)).toEqual([]);
  });
  it("one that has run out no more", () => { expect(on("https://example.com/", 9)).toEqual(["s:site1", "s:gone1"]); });
  it("names the site as people do", () => { expect([siteName("https://www.example.com"), siteName("http://10.0.0.5:8080")]).toEqual(["example.com", "10.0.0.5:8080"]); });
});

describe("how long a note stands", () => {
  const now = new Date(2026, 11, 24, 15, 30).getTime();
  it("ends with a day", () => {
    expect(untilOf("always", now)).toBeUndefined();
    expect(untilOf("today", now)).toBe(new Date(2026, 11, 25).getTime());
    expect(untilOf("week", now)).toBe(new Date(2027, 0, 1).getTime());
  });
  it("says until when", () => {
    expect(untilWords(undefined, now)).toBe("");
    expect(untilWords(untilOf("today", now), now)).toBe("until the end of today");
    expect(untilWords(untilOf("week", now), now)).toContain("31");
  });
  it("lets only my own go once they ran out", () => {
    const rows = [row("s:mine1", "https://a.example", { mine: true, until: 5 }), row("s:mine2", "https://a.example", { mine: true }), row("s:bens1", "https://a.example", { until: 5 })];
    expect(runOut(rows, 6)).toEqual(["s:mine1"]);
    expect(stillOn({ until: 6 }, 6)).toBe(false);
  });
});
