import { describe, expect, it } from "vitest";
import type { CollabEntry } from "@mini/types";
import { addressSuggestions, enterPick, pasteAndGo, resolveCommit } from "./omnibox";
import { teamFinds } from "./teamFind";
import { LINK_NAME_MAX, linkFor, linkName, linkSuggestions, linksTo, teamLinkProblem, teamLinkRows, type TeamLinkRow } from "./teamLinks";
import type { TeamRow } from "./teamPages";
import type { Tab } from "./types";

const asha = { id: "u_asha", name: "Asha" }, ben = { id: "u_ben", name: "Ben" };
const link = (over: object = {}) => ({ v: 1, url: "https://books.example/handbook", title: "Staff handbook", at: 1_000, by: ben, ...over });
const entry = (id: string, value: unknown, by = (value as { by: { id: string } }).by.id): CollabEntry<unknown> => ({ id, value, by, seq: 1, at: 1 });
const row = (name: string, url = `https://${name}.example/`, over: Partial<TeamLinkRow> = {}): TeamLinkRow => ({ v: 1, id: `l:${name}`, name, url, title: `The ${name}`, at: 1, by: ben, mine: false, pending: false, ...over });
const links = [row("book-room"), row("handbook", "https://books.example/handbook"), row("holidays"), row("old-handbook")];
const tab = (over: Partial<Tab> = {}): Tab => ({ id: "t", url: "https://here.example/", title: "Here", pinned: false, private: false, agent: false, lastActive: 1, ...over });
const ask = (text: string, over: Partial<Tab> = {}, more: Partial<Parameters<typeof addressSuggestions>[2]> = {}) => addressSuggestions(text, tab(over), { tabs: [], history: [], bookmarks: [], engine: "duckduckgo", links, ...more });

describe("a short name", () => {
  it.each([
    ["Handbook", "handbook"], [" go/Handbook ", "handbook"], ["http://go/handbook", "handbook"], ["Book a room!", "book-a-room"], ["q3_plan.v2", "q3-plan-v2"], ["--a--b--", "a-b"],
    ["Überblick", "überblick"], ["கையேடு", "கையேடு"], ["go", "go"], ["!!!", ""], ["", ""],
  ])("%s becomes %s, and stays that", (typed, name) => { expect(linkName(typed)).toBe(name); expect(linkName(name)).toBe(name); });
  it("has an end", () => { expect(linkName("a".repeat(99))).toHaveLength(LINK_NAME_MAX); expect(linkName(`${"a".repeat(LINK_NAME_MAX - 1)} b`)).toBe("a".repeat(LINK_NAME_MAX - 1)); });
});

describe("what is believed", () => {
  it("takes a link, and leaves other ids to the rest of the room", () => {
    expect(teamLinkProblem("l:handbook", link())).toBeNull();
    expect(teamLinkProblem("p:page1", link())).toBeUndefined();
  });
  it.each([
    ["a name nobody can type", "l:Hand Book", link()], ["no name", "l:", link()], ["a script", "l:a", link({ url: "javascript:alert(1)" })], ["this computer", "l:a", link({ url: "http://localhost:3000/" })],
    ["a sign-in in the address", "l:a", link({ url: "https://a.example/?access_token=x" })], ["no writer", "l:a", link({ by: undefined })],
  ])("refuses %s", (_what, id, value) => { expect(teamLinkProblem(id, value)).toEqual(expect.any(String)); });
  it("lists them by name, and none in somebody else's name", () => {
    const got = teamLinkRows([entry("l:zoo", link()), entry("l:handbook", link({ by: asha })), entry("l:fake", link(), "u_vic"), entry("s:site1", link())], "u_asha");
    expect(got.map((r) => [r.name, r.mine])).toEqual([["handbook", true], ["zoo", false]]);
  });
  it("knows the names a page has", () => { expect(linksTo(links, "https://books.example/handbook#top").map((r) => r.name)).toEqual(["handbook"]); });
});

describe("go/… in the address bar", () => {
  const titles = (text: string, over?: Partial<Tab>) => ask(text, over).filter((r) => r.kind === "team").map((r) => r.title);
  const opens = (text: string, over?: Partial<Tab>, mods = {}) => { const rows = ask(text, over); return resolveCommit(text, enterPick(text, rows, 0, false, "duckduckgo"), mods, "duckduckgo"); };

  it("opens the page of the name on Enter, and shows which page that is", () => {
    expect(ask("go/handbook")[0]).toMatchObject({ kind: "team", title: "go/handbook", sub: "The handbook · books.example", label: "From the team" });
    for (const text of ["go/handbook", "GO/Handbook/", " http://go/handbook "]) expect(opens(text)).toEqual({ kind: "open", url: "https://books.example/handbook", beside: false });
    expect(opens("go/handbook", {}, { alt: true })).toMatchObject({ url: "https://books.example/handbook", beside: true });
  });
  it("offers the names that fit what is typed so far, and Enter takes the highlighted first row", () => {
    expect(titles("go/")).toEqual(["go/book-room", "go/handbook", "go/holidays", "go/old-handbook"]);
    expect(titles("go/h")).toEqual(["go/handbook", "go/holidays", "go/old-handbook"]);
    expect(titles("go/handbook")).toEqual(["go/handbook", "go/old-handbook"]);
    expect(opens("go/hand")).toMatchObject({ url: "https://books.example/handbook" });
    expect(ask("go/hand").at(-1)?.kind).toBe("search");
    // Nothing typed yet, or only the middle of a name: the search leads and is what Enter does.
    for (const text of ["go/", "go/room"]) { expect(ask(text)[0]?.kind).toBe("search"); expect(opens(text)).toMatchObject({ url: `https://duckduckgo.com/?q=${encodeURIComponent(text)}` }); }
    expect(titles("go/room")).toEqual(["go/book-room"]);
  });
  it("leaves everything else as it was: other words, real addresses, paths, a name nobody gave, a forced search", () => {
    for (const text of ["handbook", "go handbook", "go/handbook/leave", "go/handbook leave", "go/nothing", "go.example/handbook", "gopher/handbook", "https://go.example/handbook", "@go/handbook"]) expect(ask(text)).toEqual(ask(text, {}, { links: [] }));
    expect(opens("go/handbook", {}, { shift: true })).toMatchObject({ url: "https://duckduckgo.com/?q=go%2Fhandbook" });
    expect(linkSuggestions("go/handbook", [])).toEqual([]);
  });
  it("works in a private tab, since nothing is told, and not in one an agent works in", () => {
    expect(titles("go/handbook", { private: true })).toEqual(["go/handbook", "go/old-handbook"]);
    expect(titles("go/handbook", { agent: true })).toEqual([]);
  });
  it("opens one that was copied out of a message", () => {
    expect(pasteAndGo(" go/handbook\n", "duckduckgo", links)).toEqual({ kind: "go", url: "https://books.example/handbook" });
    expect(pasteAndGo("go/nothing", "duckduckgo", links)).toEqual({ kind: "go", url: "https://duckduckgo.com/?q=go%2Fnothing" });
    expect(linkFor("read go/handbook", links)).toBeUndefined();
  });
  it("is found without go/ too, among the team's pages under everything else", () => {
    const listed: TeamRow = { v: 1, id: "p:1", url: "https://books.example/handbook", title: "Rules", why: "New part on leave", at: 1, by: ben, mine: false, read: false, readers: [], pending: false };
    const rows = ask("handbook", {}, { team: teamFinds([listed], [], links) });
    expect(rows.filter((r) => r.kind === "team").map((r) => `${r.title} (${r.sub})`).sort()).toEqual(["Rules (books.example · Ben: New part on leave)", "The old-handbook (old-handbook.example · go/old-handbook)"]);
    expect(enterPick("handbook", rows, 0, false, "duckduckgo")?.kind).toBe("search");
  });
});
