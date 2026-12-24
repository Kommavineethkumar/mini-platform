import { describe, expect, it } from "vitest";
import type { CollabEntry } from "@mini/types";
import { TEAM_PAGES_MAX, WHY_MAX, cleanWhy, findTeamPage, isNew, markedReads, readersWords, teamOffer, teamPagesProblem, teamRows, teamUrl, type TeamEntry, type TeamPage } from "./teamPages";

const asha = { id: "u_asha", name: "Asha" }, ben = { id: "u_ben", name: "Ben" }, cleo = { id: "u_cleo", name: "Cleo" };
const page = (over: Partial<TeamPage> = {}): TeamPage => ({ v: 1, url: "https://tides.example/tables", title: "Tide tables", at: 1_000, by: asha, ...over });
const entry = (id: string, value: TeamEntry, by = value.by.id): CollabEntry<TeamEntry> => ({ id, value, by, seq: 1, at: 1 });

describe("what may leave this computer", () => {
  it("takes out a name and password and every part that signs somebody in", () => {
    expect(teamUrl("https://me:pw@a.example/x?id=4&access_token=abc")).toBe("https://a.example/x?id=4");
    expect(teamUrl("https://a.example/x?csrf_token=1&resetPasswordCode=2&X-Amz-Security-Token=3&user_otp=4&page=2")).toBe("https://a.example/x?page=2");
    expect(teamUrl("https://a.example/x?ticket=ST-1856339-aA5Yuvrxzpv8Tau1cYQ7&t=eyJhbGciOi.J9&page=2")).toBe("https://a.example/x?page=2");
    expect(teamUrl("https://a.example/cb#id_token=abc&state=1")).toBe("https://a.example/cb");
    expect(teamUrl("https://a.example/app#/room?invite_token=abc")).toBe("https://a.example/app");
  });
  it("leaves ordinary parts alone", () => {
    for (const url of ["https://a.example/help?ticket=4512", "https://a.example/s?q=laptop&sort=price#reviews", "https://a.example/doc#/chapter?n=2"]) expect(teamUrl(url)).toBe(url);
  });
  it("refuses a private tab, a page that is not on the web, and one only this computer can open", () => {
    expect(teamOffer({ url: "https://a.example/", title: "A", private: true })).toBe("private");
    expect(teamOffer({ url: "mini://history", title: "History" })).toBe("notWeb");
    expect(teamOffer({ url: "file:///home/me/x.html", title: "x" })).toBe("notWeb");
    // Half typed: every letter on the way to an address is asked about.
    for (const url of ["https://", "https:", "http://[", "https://exa mple.com"]) expect(teamOffer({ url, title: "" }), url).toBe("notWeb");
    for (const url of ["http://localhost:5173/", "http://app.localhost/", "http://127.0.0.1:80/", "http://[::1]/", "http://0.0.0.0/"]) expect(teamOffer({ url, title: "x" })).toBe("here");
  });
  it("says what the person should look at before adding", () => {
    expect(teamOffer({ url: "https://a.example/x?token=1", title: "A" })).toMatchObject({ url: "https://a.example/x", cut: true, code: false, nearby: false });
    expect(teamOffer({ url: "https://drive.example/d/1aB2cD3eF4gH5iJ6kL7mN8/edit", title: "Budget" })).toMatchObject({ cut: false, code: true });
    expect(teamOffer({ url: "https://news.example/2026/the-harbour-opens-after-14-years-of-work", title: "Harbour" })).toMatchObject({ code: false });
    for (const url of ["http://192.168.1.4/", "http://10.0.0.2/", "http://wiki/", "http://printer.local/", "http://nas.lan/"]) expect(teamOffer({ url, title: "x" })).toMatchObject({ nearby: true });
    expect(teamOffer({ url: "https://a.example/", title: "A" })).toMatchObject({ nearby: false, cut: false });
  });
  it("keeps a reason to one plain line", () => {
    expect(cleanWhy("  Read \n this\u202e first ")).toBe("Read this first");
    expect(cleanWhy("x".repeat(WHY_MAX + 50))).toHaveLength(WHY_MAX);
  });
});

describe("what is believed of what comes in", () => {
  it("takes a page and a list of read pages, and nothing else", () => {
    expect(teamPagesProblem("p:abcd", page({ why: "For Friday" }))).toBeNull();
    expect(teamPagesProblem("r:u_ben", { v: 1, read: ["p:abcd"], by: ben })).toBeNull();
    for (const bad of [page({ url: "javascript:alert(1)" }), page({ url: "https://a.example/?token=1" }), page({ url: "http://localhost/" }), page({ title: "two\nlines" }), page({ why: "" }), page({ why: "x".repeat(WHY_MAX + 1) }), page({ at: Number.NaN }), { ...page(), by: undefined }, null, "x"]) expect(teamPagesProblem("p:abcd", bad)).not.toBeNull();
    expect(teamPagesProblem("r:u_ben", { v: 1, read: ["https://a.example"], by: ben })).not.toBeNull();
    expect(teamPagesProblem("x:abcd", page())).not.toBeNull();
  });
  it("leaves out a page or a read mark in somebody else's name", () => {
    const rows = teamRows([entry("p:aaaa", page()), entry("p:bbbb", page({ url: "https://b.example/", by: asha }), "u_ben"), entry("r:u_cleo", { v: 1, read: ["p:aaaa"], by: cleo }, "u_ben"), entry("r:u_cleo2", { v: 1, read: ["p:aaaa"], by: cleo })], "u_ben");
    expect(rows.map((r) => r.id)).toEqual(["p:aaaa"]);
    expect(rows[0]?.readers).toEqual([]);
  });
  it("shows a page two people added once, as the first of them did, newest pages first", () => {
    const rows = teamRows([entry("p:late", page({ at: 2_000, by: ben })), entry("p:early", page({ at: 1_000 })), entry("p:other", page({ at: 3_000, url: "https://b.example/" }))], "u_ben");
    expect(rows.map((r) => [r.id, r.mine])).toEqual([["p:other", false], ["p:early", false]]);
  });
});

describe("reading", () => {
  const rows = (me: string) => teamRows([entry("p:aaaa", page()), entry("r:u_ben", { v: 1, read: ["p:aaaa"], by: ben }), entry("r:u_asha", { v: 1, read: ["p:aaaa"], by: asha })], me);
  it("is new for a teammate until they say they read it, and never for who added it", () => {
    expect(rows("u_cleo").map(isNew)).toEqual([true]);
    expect(rows("u_ben").map(isNew)).toEqual([false]);
    expect(rows("u_asha").map(isNew)).toEqual([false]);
  });
  it("names the other readers, without the person who added it", () => {
    expect(rows("u_cleo")[0]?.readers).toEqual([ben]);
    expect(rows("u_ben")[0]?.readers).toEqual([]);
    expect(readersWords([])).toBe("");
    expect(readersWords([ben])).toBe("Read by Ben");
    expect(readersWords([ben, cleo])).toBe("Read by Ben and Cleo");
    expect(readersWords([ben, cleo, asha])).toBe("Read by Ben, Cleo and Asha");
    expect(readersWords([ben, cleo, asha, { id: "x", name: "Dev" }])).toBe("Read by Ben, Cleo and 2 others");
  });
  it("keeps my marks to pages still on the list", () => {
    const live = new Set(["p:aaaa", "p:bbbb"]);
    const one = markedReads({ v: 1, read: ["p:gone", "p:aaaa"], by: ben }, ben, "p:bbbb", true, live);
    expect(one.read).toEqual(["p:aaaa", "p:bbbb"]);
    expect(markedReads(one, ben, "p:aaaa", false, live).read).toEqual(["p:bbbb"]);
    expect(TEAM_PAGES_MAX).toBeLessThanOrEqual(500);
  });
  it("finds the page in front however its address is written", () => {
    expect(findTeamPage(rows("u_ben"), "https://www.tides.example/tables/?access_token=mine")?.id).toBe("p:aaaa");
    expect(findTeamPage(rows("u_ben"), "https://tides.example/other")).toBeUndefined();
    expect(findTeamPage([], "https://tides.example/tables")).toBeUndefined();
  });
});
