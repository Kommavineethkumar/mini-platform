import { describe, expect, it } from "vitest";
import type { CollabEntry } from "@mini/types";
import {
  GROUP_NAME_MAX, TEAM_GROUP_PAGES_MAX, arrivals, arrivedWords, canShareGroup, cleanGroupName, groupEntryId, groupPageEntryId, missingTabs, sitesWords,
  teamGroupProblem, teamGroupRows, unshared, type TeamGroupRow,
} from "./teamGroups";
import { restoreTabs, tabsReducer, type TabAction } from "./tabs";
import type { Group, Tab, TabsState } from "./types";

const asha = { id: "u_asha", name: "Asha" }, ben = { id: "u_ben", name: "Ben" };
const set = (over: object = {}) => ({ v: 1, name: "Trip", at: 1_000, by: asha, ...over });
const page = (url: string, over: object = {}) => ({ v: 1, url, title: "A page", at: 1_000, by: asha, ...over });
const entry = (id: string, value: unknown, by = (value as { by: { id: string } }).by.id): CollabEntry<unknown> => ({ id, value, by, seq: 1, at: 1 });
const row = (pages: [string, string, typeof asha?][], over: Partial<TeamGroupRow> = {}): TeamGroupRow =>
  ({ v: 1, name: "Trip", at: 1, by: asha, id: "gtrip", mine: false, pending: false, pages: pages.map(([id, url, by = ben], i) => ({ v: 1, id, url, title: `Page ${id}`, at: i, by, mine: false, pending: false })), ...over });
const run = (s: TabsState, ...actions: TabAction[]) => actions.reduce(tabsReducer, s);
const open = (id: string, url: string, extra: object = {}) => ({ type: "open", id, url, title: id, now: 1, ...extra }) as TabAction;
const trip = () => run({ tabs: [], groups: [], activeId: null, rev: 0 }, open("a", "https://a.example/one"), { type: "createGroup", id: "gtrip", name: "Trip", tabId: "a", color: "#123" } as TabAction, open("b", "https://b.example/", { group: "gtrip" }), open("x", "https://x.example/"));
const urls = (s: TabsState, group = "gtrip") => s.tabs.filter((t) => t.group === group).map((t) => t.url);
const need = <T>(v: T | undefined): T => { if (v === undefined) throw new Error("missing"); return v; };

describe("what is believed of an entry", () => {
  it("takes a set and its pages, and leaves other ids to the reading list", () => {
    expect(teamGroupProblem(groupEntryId("gtrip"), set())).toBeNull();
    expect(teamGroupProblem(groupPageEntryId("gtrip", "page1"), page("https://a.example/"))).toBeNull();
    expect(teamGroupProblem("p:abcd", set())).toBeUndefined();
  });

  it.each([
    ["no name", "g:gtrip", set({ name: "" })],
    ["a name that is too long", "g:gtrip", set({ name: "x".repeat(GROUP_NAME_MAX + 1) })],
    ["a name with a line break", "g:gtrip", set({ name: "a\nb" })],
    ["an id that is not one", "g:a b", set()],
    ["an address with a sign-in", "t:gtrip:page1", page("https://me:pw@a.example/")],
    ["an address with a token", "t:gtrip:page1", page("https://a.example/?access_token=abc")],
    ["a page of this computer", "t:gtrip:page1", page("file:///etc/passwd")],
    ["a page with no group", "t:page1", page("https://a.example/")],
  ])("refuses %s", (_, id, value) => { expect(teamGroupProblem(id, value)).toMatch(/not a (page of a )?shared tab group/); });

  it("lists the sets newest first with their pages in order, and only what the writer wrote as themselves", () => {
    const rows = teamGroupRows([
      entry("t:gtrip:pg02", page("https://b.example/", { at: 20, by: ben })),
      entry("t:gtrip:pg01", page("https://a.example/", { at: 10 })),
      entry("t:gtrip:pg03", page("https://www.a.example", { at: 30 })),
      entry("t:gtrip:pg04", page("https://forged.example/", { at: 5 }), "u_ben"),
      entry("t:gone1:pg05", page("https://lost.example/")),
      entry("g:gtrip", set()),
      entry("g:gnew1", set({ name: "New", at: 2_000, by: ben })),
      entry("g:gfake", set({ name: "Fake" }), "u_ben"),
    ], "u_ben");
    expect(rows.map((r) => [r.name, r.mine])).toEqual([["New", true], ["Trip", false]]);
    expect(need(rows[1]).pages.map((p) => [p.id, p.url, p.mine])).toEqual([["pg01", "https://a.example/", false], ["pg02", "https://b.example/", true]]);
  });

  it("shows no more pages than a set may hold", () => {
    const many = Array.from({ length: TEAM_GROUP_PAGES_MAX + 5 }, (_, i) => entry(`t:gtrip:page${i}`, page(`https://s${i}.example/`, { at: i })));
    expect(teamGroupRows([entry("g:gtrip", set()), ...many], undefined)[0]?.pages).toHaveLength(TEAM_GROUP_PAGES_MAX);
  });
});

describe("what a person could still share", () => {
  const tab = (id: string, url: string, over: Partial<Tab> = {}): Tab => ({ id, url, title: id, group: "gtrip", pinned: false, private: false, lastActive: 1, openedAt: 1, ...over }) as Tab;

  it("offers each page once, cleaned, without what the team has, private tabs, an agent's or other groups'", () => {
    const got = unshared("gtrip", [
      tab("a", "https://me:pw@a.example/x?access_token=s&day=5"), tab("a2", "https://www.a.example/x?day=5"), tab("b", "https://b.example/"),
      tab("p", "https://p.example/", { private: true }), tab("g", "https://g.example/", { agent: true }), tab("o", "https://o.example/", { group: null }),
      tab("n", "about:blank"), tab("n2", "mini://start"), tab("h", "mini://history"), tab("l", "http://localhost:3000/"),
    ], row([["pg01", "https://b.example/"]]));
    expect(got.offers.map((o) => [o.url, o.cut])).toEqual([["https://a.example/x?day=5", true]]);
    expect(got.left).toBe(2);
  });

  it("never offers a group an agent works in", () => {
    const g = { id: "gtrip", name: "Trip" } as Group;
    expect(canShareGroup(g, [tab("a", "https://a.example/")])).toBe(true);
    expect(canShareGroup(g, [tab("a", "https://a.example/"), tab("g", "https://g.example/", { agent: true })])).toBe(false);
    expect(canShareGroup({ ...g, id: "a b" }, [])).toBe(false);
  });
});

describe("a group that keeps step", () => {
  const team = row([["pg01", "https://a.example/one"], ["pg02", "https://c.example/"]]);
  const hand = (r: TeamGroupRow, over: object = {}) => ({ type: "teamPages", groupId: r.id, pages: r.pages, now: 9, ...over }) as TabAction;

  it("takes the team's pages it lacks as sleeping tabs, each once, and leaves the front tab", () => {
    const s = run(trip(), hand(team, { follow: true }));
    expect(urls(s)).toEqual(["https://a.example/one", "https://b.example/", "https://c.example/"]);
    expect(s.tabs.find((t) => t.id === "tm_pg02")).toMatchObject({ sleeping: true, group: "gtrip" });
    expect(s.activeId).toBe(trip().activeId);
    expect(run(s, hand(team))).toBe(s);
    expect(arrivals(s.groups[0], team, s.tabs)).toEqual([]);
  });

  it("does not bring back a page the person closed, and takes the next one", () => {
    const s = run(trip(), hand(team, { follow: true }), { type: "close", id: "tm_pg02" } as TabAction);
    const next = row([["pg01", "https://a.example/one"], ["pg02", "https://c.example/"], ["pg03", "https://d.example/"]]);
    expect(arrivals(s.groups[0], next, s.tabs).map((p) => p.id)).toEqual(["pg03"]);
    expect(urls(run(s, hand(next)))).toEqual(["https://a.example/one", "https://b.example/", "https://d.example/"]);
  });

  it("adds nothing to a group that never joined, that was closed, or that left", () => {
    expect(run(trip(), hand(team))).toEqual(trip());
    const s = run(trip(), hand(team, { follow: true })), more = row([["pg09", "https://z.example/"]]);
    const closed = run(s, ...s.tabs.filter((t) => t.group === "gtrip").map((t) => ({ type: "close", id: t.id }) as TabAction));
    expect(urls(run(closed, hand(more)))).toEqual([]);
    expect(urls(run(s, { type: "leaveTeam", groupId: "gtrip" }, hand(more)))).toEqual(urls(s));
  });

  it("still follows after a restart", () => {
    const s = restoreTabs(JSON.parse(JSON.stringify(run(trip(), hand(team, { follow: true })))), "shared");
    expect(s.groups[0]?.team).toEqual(["pg01", "pg02"]);
  });

  it("keeps the way back to the note its links came from while it is shared, handed pages, saved and left", () => {
    const from = { appId: "dev.mini.notes", view: "main", params: { noteId: "n_1" }, title: "Trip plan" };
    const s = run(trip(), { type: "setGroupFrom", id: "gtrip", from }, hand(team, { follow: true }), hand(row([["pg09", "https://z.example/"]])));
    expect(s.groups[0]).toMatchObject({ team: ["pg01", "pg02", "pg09"], from });
    expect(restoreTabs(JSON.parse(JSON.stringify(s)), "shared").groups[0]).toMatchObject({ team: ["pg01", "pg02", "pg09"], from });
    const left = run(s, { type: "leaveTeam", groupId: "gtrip" }).groups[0];
    expect(left?.team).toBeUndefined();
    expect(left?.from).toEqual(from);
  });

  it("knows a page by its address, whatever its sign-in", () => {
    const s = run(trip(), open("t", "https://me:pw@c.example/", { group: "gtrip" }));
    expect(missingTabs(team.pages, "gtrip", s.tabs)).toEqual([]);
  });
});

describe("words", () => {
  it("names the sites", () => {
    const at = (...hosts: string[]) => sitesWords(hosts.map((h) => ({ url: `https://${h}/` })));
    expect([at(), at("a.example", "www.a.example"), at("a.example", "b.example"), at("a.example", "b.example", "c.example", "d.example")]).toEqual(["", "a.example", "a.example and b.example", "a.example, b.example and 2 more"]);
  });
  it("says what arrived and from whom", () => {
    const { pages } = row([["pg01", "https://a.example/"], ["pg02", "https://b.example/", asha]]);
    expect(arrivedWords(pages.slice(0, 1), "Trip")).toBe("Ben added “Page pg01” to Trip.");
    expect(arrivedWords(pages, "Trip")).toBe("The team added 2 pages to Trip.");
  });
  it("cleans a name", () => { expect(cleanGroupName("  Ferry \n plans ")).toBe("Ferry plans"); });
});
