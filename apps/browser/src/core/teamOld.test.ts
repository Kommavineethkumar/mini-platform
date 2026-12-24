import { describe, expect, it } from "vitest";
import type { CollabEntry } from "@mini/types";
import { teamAnswer } from "./teamAnswer";
import { teamFinds } from "./teamFind";
import { OLD_WHY_MAX, cleanOldWhy, newestPage, oldMark, teamOldProblem, teamOldRows, type TeamOldRow } from "./teamOld";
import type { TeamRow } from "./teamPages";
import { searchTeam, searchWords } from "./teamSearch";

const asha = { id: "u_asha", name: "Asha" }, ben = { id: "u_ben", name: "Ben" };
const prices = { url: "https://shop.example/prices", title: "Prices" }, now2 = { url: "https://shop.example/prices-2027", title: "Prices 2027" };
const mark = (over: object = {}) => ({ v: 1, ...prices, why: "Last year’s prices", to: now2, at: 1_000, by: ben, ...over });
const entry = (id: string, value: unknown, by = (value as { by: { id: string } }).by.id): CollabEntry<unknown> => ({ id, value, by, seq: 1, at: 1 });
const row = (id: string, url: string, to?: string, over: Partial<TeamOldRow> = {}): TeamOldRow => ({ v: 1, url, title: url, ...(to ? { to: { url: to, title: to } } : {}), at: 1, by: ben, id, mine: false, pending: false, ...over });

describe("what is believed", () => {
  it("takes a mark, with or without words and a newer page, and leaves other ids to the rest of the room", () => {
    expect(teamOldProblem("o:mark1", mark())).toBeNull();
    expect(teamOldProblem("o:mark1", mark({ why: undefined, to: undefined }))).toBeNull();
    expect(teamOldProblem("p:page1", mark())).toBeUndefined();
  });
  it.each([
    ["an address with a sign-in", mark({ url: "https://me:pw@shop.example/prices" })], ["no web page", mark({ url: "javascript:alert(1)" })], ["this computer", mark({ url: "http://localhost:3000/" })],
    ["a newer page with a sign-in", mark({ to: { ...now2, url: "https://shop.example/?access_token=abc" } })], ["a newer page that runs something", mark({ to: { url: "javascript:alert(1)", title: "x" } })],
    ["a newer page that is the old one", mark({ to: { url: "https://www.shop.example/prices/", title: "Prices" } })], ["empty words", mark({ why: "" })], ["two lines", mark({ why: "a\nb" })],
    ["too many words", mark({ why: "a".repeat(OLD_WHY_MAX + 1) })], ["no writer", mark({ by: undefined })], ["no time", mark({ at: "now" })],
  ])("refuses %s", (_what, value) => { expect(teamOldProblem("o:mark1", value)).toEqual(expect.any(String)); });
  it("keeps the last word on each page, and none in somebody else's name", () => {
    const got = teamOldRows([entry("o:old01", mark()), entry("o:new01", mark({ url: "https://www.shop.example/prices/", at: 2_000, by: asha })), entry("o:fake1", mark({ url: "https://b.example/", at: 3_000 }), "u_vic"), entry("o:other", mark({ url: "https://c.example/", at: 10 }))], "u_asha");
    expect(got.map((r) => [r.id, r.mine])).toEqual([["o:new01", true], ["o:other", false]]);
  });
  it("has one plain line of words", () => { expect(cleanOldWhy("  Prices are \n from 2025 ")).toBe("Prices are from 2025"); });
});

describe("which page is meant", () => {
  it("is the same page at any address the team would get for it", () => {
    const rows = [row("o:mark1", prices.url)];
    expect(oldMark(rows, "https://www.shop.example/prices/?access_token=abc")?.id).toBe("o:mark1");
    for (const url of ["https://shop.example/", "https://shop.example/prices-2027", "mini://history", "", "about:blank"]) expect(oldMark(rows, url)).toBeUndefined();
  });
  it("leads to the newest page when the newer one was replaced too, and nowhere when they go round", () => {
    const a = row("o:a", "https://a.example/", "https://b.example/"), b = row("o:b", "https://b.example/", "https://c.example/");
    expect(newestPage([a], a)?.url).toBe("https://b.example/");
    expect(newestPage([a, b], a)?.url).toBe("https://c.example/");
    expect(newestPage([a, row("o:b", "https://b.example/")], a)?.url).toBe("https://b.example/");
    expect(newestPage([a, b, row("o:c", "https://c.example/", "https://a.example/")], a)).toBeUndefined();
    expect(newestPage([a], row("o:x", "https://x.example/"))).toBeUndefined();
  });
});

describe("where else it is said", () => {
  const page: TeamRow = { v: 1, id: "p:1", ...prices, at: 1, by: asha, mine: true, read: false, readers: [], pending: false };
  it("in the address bar, before anything else about the page", () => {
    const [found] = teamFinds([page], [], [], [row("o:mark1", prices.url)]);
    expect(JSON.stringify(found)).toContain("Out of date · ");
    expect(JSON.stringify(teamFinds([page], []))).not.toContain("Out of date");
  });
  it("in the search on the Team side, by the words, either page or who said it", () => {
    const old = [row("o:mark1", prices.url, now2.url, { title: "Prices", why: "Last year’s prices" })];
    const hits = (typed: string) => searchTeam({ pages: [], passages: {}, groups: [], links: [], sites: [], watches: [], old }, searchWords(typed));
    for (const typed of ["last year", "prices-2027", "ben prices"]) expect(hits(typed)).toMatchObject({ count: 1, old: [{ id: "o:mark1" }] });
    expect(hits("ferry").count).toBe(0);
  });
  it("to an agent that asks for the team's pages", () => {
    const { v: _v, id: _id, mine: _m, read: _r, readers: _rs, pending: _p, ...shared } = page;
    const got = teamAnswer({ me: "u_asha", place: "Harbour", readAt: 5, entries: [entry("p:page1", { v: 1, ...shared }), entry("o:mark1", mark()), entry("o:mark2", mark({ url: "https://b.example/", title: "B", why: undefined, to: undefined }))] }, 10);
    expect(got.pages).toHaveLength(2);
    expect(got.pages[0]).toMatchObject({ url: prices.url, sharedBy: "you", readingList: true, outOfDate: { by: "Ben", why: "Last year’s prices", useInstead: now2 } });
    expect(got.pages[1]).toMatchObject({ url: "https://b.example/", outOfDate: { by: "Ben" } });
    expect(got.pages[1]?.outOfDate).toEqual({ by: "Ben" });
  });
});
