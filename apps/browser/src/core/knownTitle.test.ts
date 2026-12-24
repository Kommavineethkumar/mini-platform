import { describe, expect, it } from "vitest";
import { knownTitle } from "./knownTitle";
import type { BookmarksState, HistoryEntry } from "./types";
import { pageTitle } from "./url";

const U = "https://food.example/soup";
const visit = (title: string, extra: Partial<HistoryEntry> = {}): HistoryEntry => ({ url: U, title, visitedAt: 1, by: "you", ...extra });
const saved = (title: string, extra: object = {}): BookmarksState => ({ folders: [], items: [{ id: "b", url: U, title, folder: null, addedAt: 1, ...extra }] });
const none = saved("x", { url: "https://other.example/" });

describe("a title this computer already knows", () => {
  it("is the newest visit's, before the bookmark's", () => {
    expect(knownTitle(U, { history: [visit("Old soup"), visit("Soup")], bookmarks: saved("My soup") })).toBe("Soup");
    expect(knownTitle(U, { history: [], bookmarks: saved("My soup") })).toBe("My soup");
    expect(knownTitle(U, { history: [visit("Bread", { url: "https://food.example/bread" })], bookmarks: none })).toBe("");
  });
  it("comes only from the person's own visits in the same profile", () => {
    expect(knownTitle(U, { history: [visit("Work soup", { profile: "project-work" }), visit("Agent soup", { by: "agent" })], bookmarks: none })).toBe("");
    expect(knownTitle(U, { history: [visit("Work soup", { profile: "project-work" })], bookmarks: none, profile: "project-work" })).toBe("Work soup");
  });
  it("never from a bookmark saved in a private tab, or a title that only repeats the address", () => {
    expect(knownTitle(U, { history: [], bookmarks: saved("My soup", { private: true }) })).toBe("");
    for (const t of ["", "  ", U, "food.example", "food.example/soup"]) expect(knownTitle(U, { history: [visit(t)], bookmarks: saved(t) })).toBe("");
    expect(knownTitle("mini://history", { history: [visit("x", { url: "mini://history" })], bookmarks: none })).toBe("");
  });
});

describe("a tab whose page never said its title", () => {
  it("is named by its address, so tabs on one site can be told apart", () => {
    expect(pageTitle({ title: "", url: "https://www.food.example/soup?size=2" })).toBe("food.example/soup?size=2");
    expect(pageTitle({ title: "", url: "https://food.example/" })).toBe("food.example");
    expect(pageTitle({ title: "Soup", url: U })).toBe("Soup");
    expect(pageTitle({ title: "", url: "file:///tmp/a.html" })).toBe("file:///tmp/a.html");
  });
});
