// A slip, an accent or a plural in what is typed, for the things whose app gives its whole list.
import { describe, expect, it } from "vitest";
import { hitsFromBookmarks, hitsFromHistory, hitsFromRecentFiles, hitsFromTabs, matches } from "./crossSearch";
import { hitsFromDocuments, hitsFromRoutines } from "./crossSources";

const tabs = { tabs: [{ id: "1", title: "Résumé tips", url: "https://a.test" }, { id: "2", title: "Budget 2027", url: "https://b.test" }, { id: "3", title: "Budget secret", url: "https://c.test", private: true }] };
const got = (hits: { title: string; close?: string }[]) => hits.map((h) => (h.close ? `${h.title} (${h.close})` : h.title));

describe("found kindly", () => {
  it("reads accents and number either way", () => {
    expect(got(hitsFromTabs(tabs, "resume tip", "b"))).toEqual(["Résumé tips"]);
    expect(got(hitsFromTabs(tabs, "budgets", "b"))).toEqual(["Budget 2027"]);
    expect(matches("cafés", "The cafe")).toBe(true);
  });
  it("forgives one slip in a tab, a bookmark, an open file, a PDF and a routine, and marks it", () => {
    expect(got(hitsFromTabs(tabs, "budgte", "b"))).toEqual(["Budget 2027 (budget)"]);
    expect(got(hitsFromBookmarks({ bookmarks: [{ id: "1", title: "Pasta recipes", url: "https://p.test", private: true }] }, "recipies", "b"))).toEqual(["Pasta recipes (recipes)"]);
    expect(got(hitsFromRecentFiles({ files: [{ path: "plans/budget.md" }] }, "budgte", "e"))).toEqual(["budget.md (budget)"]);
    expect(got(hitsFromDocuments({ documents: [{ path: "a/x.pdf", title: "Annual report" }] }, "anual report", "r"))).toEqual(["Annual report (annual report)"]);
    expect(got(hitsFromRoutines({ routines: [{ id: "1", label: "Morning digest" }] }, "mornign", "c", 0))).toEqual(["Morning digest (morning)"]);
  });
  it("keeps what is private marked, and a private tab out", () => {
    expect(hitsFromBookmarks({ bookmarks: [{ id: "1", title: "Budget", url: "https://p.test", private: true }] }, "budgte", "b")[0]?.facts).toEqual({ private: true });
    expect(got(hitsFromTabs(tabs, "secrte", "b"))).toEqual([]);
  });
  it("guesses at nothing in a list the app already searched", () => {
    expect(got(hitsFromHistory({ entries: [{ url: "https://b.test", title: "Budget 2027" }] }, "budgte", "b"))).toEqual([]);
  });
});
