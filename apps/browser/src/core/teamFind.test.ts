import { describe, expect, it } from "vitest";
import { addressSuggestions, enterPick, resolveCommit } from "./omnibox";
import { completion } from "./suggest";
import { teamFinds } from "./teamFind";
import type { TeamGroupRow } from "./teamGroups";
import type { TeamRow } from "./teamPages";
import type { Tab } from "./types";

const ben = { id: "u_ben", name: "Ben" }, asha = { id: "u_asha", name: "Asha" };
const row = (id: string, url: string, title: string, over: Partial<TeamRow> = {}): TeamRow => ({ v: 1, id, url, title, at: 1, by: ben, mine: false, read: false, readers: [], pending: false, ...over });
const group: TeamGroupRow = { v: 1, id: "g1", name: "Ferries", at: 1, by: ben, mine: false, pending: false, pages: [
  { v: 1, id: "a", url: "https://tides.example/tables", title: "Tide tables", at: 1, by: ben, mine: false, pending: false },
  { v: 1, id: "b", url: "https://ferry.example/winter", title: "Winter timetable", at: 1, by: ben, mine: false, pending: false },
] };
const team = teamFinds([
  row("p:1", "https://tides.example/tables", "Tide tables", { why: "For the Friday sailing" }),
  row("p:2", "https://names.example/", "Names we like", { by: asha, mine: true }),
], [group]);
const tab = (over: Partial<Tab> = {}): Tab => ({ id: "t", url: "https://here.example/", title: "Here", pinned: false, private: false, agent: false, lastActive: 1, ...over });
const ask = (text: string, over: Partial<Tab> = {}, more: Partial<Parameters<typeof addressSuggestions>[2]> = {}) =>
  addressSuggestions(text, tab(over), { tabs: [], history: [], bookmarks: [], engine: "duckduckgo", team, ...more });
const found = (rows: ReturnType<typeof ask>) => rows.filter((r) => r.kind === "team").map((r) => `${r.title} (${r.sub})`);

describe("the team's pages in the address bar", () => {
  it("finds a page by its title, its address, who added it, why, and the group it is in", () => {
    expect(found(ask("tide"))).toEqual(["Tide tables (tides.example · Ben: For the Friday sailing)"]);
    expect(found(ask("friday sailing"))).toEqual(["Tide tables (tides.example · Ben: For the Friday sailing)"]);
    expect(found(ask("names.ex"))).toEqual(["Names we like (names.example · You)"]);
    expect(found(ask("ferries"))).toEqual(["Winter timetable (ferry.example · Ferries)"]);
    expect(found(ask("ben tide"))).toHaveLength(1);
    expect(found(ask("sardines"))).toEqual([]);
  });

  it("puts them last and changes nothing about Enter or Tab, whatever a teammate called a page", () => {
    const rows = ask("tide tables"), without = ask("tide tables", {}, { team: undefined });
    expect(rows.slice(0, without.length)).toEqual(without);
    expect(rows.at(-1)).toMatchObject({ kind: "team", label: "From the team" });
    expect(rows.some((r) => r.kind === "team" && r.top)).toBe(false);
    expect(enterPick("tide tables", rows, 0, false, "duckduckgo")?.kind).toBe("search");
    expect(completion("tid", rows.at(-1))).toBeNull();
    // Picked, it opens as any page does.
    const at = rows.length - 1;
    expect(resolveCommit("tide tables", enterPick("tide tables", rows, at, true, "duckduckgo"), {}, "duckduckgo")).toEqual({ kind: "open", url: "https://tides.example/tables", beside: false });
  });

  it("does not say a page twice that is listed as the person's own", () => {
    const rows = ask("tide", {}, { bookmarks: [{ id: "b", url: "https://tides.example/tables", title: "Tides", folder: null, addedAt: 1 }] });
    expect(rows.map((r) => r.kind)).toEqual(["bookmark", "search"]);
  });

  it("shows three at most, the best first", () => {
    const many = teamFinds([1, 2, 3, 4, 5].map((n) => row(`p:${n}`, `https://x${n}.example/`, n === 4 ? "Harbour" : `The harbour ${n}`)), []);
    const rows = ask("harbour", {}, { team: many }).filter((r) => r.kind === "team");
    expect(rows).toHaveLength(3);
    expect(rows[0]?.title).toBe("Harbour");
  });

  it("stays out of private tabs, an agent's tabs, the tab search and an empty field", () => {
    expect(found(ask("tide", { private: true }))).toEqual([]);
    expect(found(ask("tide", { agent: true }))).toEqual([]);
    expect(found(ask("@tabs tide"))).toEqual([]);
    expect(found(ask(""))).toEqual([]);
  });
});
