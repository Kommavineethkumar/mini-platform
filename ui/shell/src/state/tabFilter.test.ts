import { describe, expect, it } from "vitest";
import type { SbEntry } from "./sidebarModel";
import { filterLens, filterLine, foldText, haystackOf, queryWords, tabMatches } from "./tabFilter";

const tab = (title: string, url?: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "browser", id: title, kind: "tab", title, url, ...extra });

describe("foldText and queryWords", () => {
  it("folds case and accents", () => {
    expect(foldText("Café Équipe ÅNGSTRÖM")).toBe("cafe equipe angstrom");
  });
  it("splits a query into folded words and ignores blank space", () => {
    expect(queryWords("  Git   Hub ")).toEqual(["git", "hub"]);
    expect(queryWords("   ")).toEqual([]);
    expect(queryWords("")).toEqual([]);
  });
});

describe("tabMatches", () => {
  it("finds a row by its title, ignoring case and accents", () => {
    expect(tabMatches(tab("Café menu"), "cafe")).toBe(true);
    expect(tabMatches(tab("cafe menu"), "CAFÉ")).toBe(true);
    expect(tabMatches(tab("Flights to SFO"), "sfo")).toBe(true);
    expect(tabMatches(tab("Flights to SFO"), "lax")).toBe(false);
  });
  it("finds a tab by its site, as the row shows it (no www)", () => {
    const t = tab("Pull requests", "https://www.github.com/mini/pulls");
    expect(tabMatches(t, "github")).toBe(true);
    expect(tabMatches(t, "github.com")).toBe(true);
    expect(tabMatches(t, "www")).toBe(false);
    // Not by the rest of the address: the path is not what the row shows.
    expect(tabMatches(t, "pulls")).toBe(false);
  });
  it("needs every word, each in the title or the site", () => {
    const t = tab("Mini roadmap", "https://docs.example.com/x");
    expect(tabMatches(t, "mini example")).toBe(true);
    expect(tabMatches(t, "roadmap docs")).toBe(true);
    expect(tabMatches(t, "mini github")).toBe(false);
  });
  it("matches everything with a blank query", () => {
    expect(tabMatches(tab("Anything"), "  ")).toBe(true);
  });
  it("finds a redacted row only by its placeholder title, never by where it points", () => {
    const hidden = tab("Hidden tab", "https://bank.example/secret", { redacted: true });
    expect(haystackOf(hidden)).toBe("hidden tab");
    expect(tabMatches(hidden, "bank")).toBe(false);
    expect(tabMatches(hidden, "hidden")).toBe(true);
  });
  it("finds rows that are not tabs by their title only", () => {
    const chat: SbEntry = { appId: "agent", id: "c", kind: "chat", title: "Trip plan", url: "https://maps.example.com" };
    expect(tabMatches(chat, "trip")).toBe(true);
    expect(tabMatches(chat, "maps")).toBe(false);
  });
});

describe("filterLens", () => {
  const rows = [tab("Docs", "https://docs.example.com"), tab("Mail", "https://mail.example.com"), tab("Spec", "https://github.com/spec")];
  const earlier = [tab("Old docs"), tab("Recipe")];
  const sunk = [tab("Sunk docs")];
  const of = (r: SbEntry) => r;

  it("leaves everything in place with no query", () => {
    const f = filterLens({ rows, earlier, sunk }, " ", of);
    expect(f.active).toBe(false);
    expect(f.hits).toEqual(rows);
    expect(f.earlierHits).toEqual([]);
    expect(f.sunkHits).toEqual([]);
    expect(f.line).toBe("");
    expect(f.total).toBe(6);
  });
  it("keeps each group's order and counts across all three groups", () => {
    const f = filterLens({ rows, earlier, sunk }, "doc", of);
    expect(f.active).toBe(true);
    expect(f.hits.map((r) => r.title)).toEqual(["Docs"]);
    expect(f.earlierHits.map((r) => r.title)).toEqual(["Old docs"]);
    expect(f.sunkHits.map((r) => r.title)).toEqual(["Sunk docs"]);
    expect([f.shown, f.total]).toEqual([3, 6]);
    expect(f.line).toBe("3 of 6 tabs match");
  });
  it("is stable: matches stay in the order they were in", () => {
    const f = filterLens({ rows, earlier: [], sunk: [] }, "example", of);
    expect(f.hits.map((r) => r.title)).toEqual(["Docs", "Mail"]);
  });
  it("prefers exact Browser titles over words split across a title and site while preserving ties", () => {
    const group = ["Team 2", "Téam 1", "Team 10", "Team 1"].map(name => tab(name, "https://127.0.0.1"));
    const tabs = { rows: group, earlier: [], sunk: [] };
    const query = " team   1 ";
    expect(filterLens(tabs, query, of, true).hits.map(r => r.title)).toEqual(["Téam 1", "Team 1", "Team 2", "Team 10"]);
    expect(filterLens(tabs, query, of).hits.map(r => r.title)).toEqual(["Team 2", "Téam 1", "Team 10", "Team 1"]);
  });
  it("says plainly when nothing matches", () => {
    const f = filterLens({ rows, earlier, sunk }, "zzz", of);
    expect(f.shown).toBe(0);
    expect(f.line).toBe("No tabs match");
  });
  it("words the line", () => {
    expect(filterLine(0, 4)).toBe("No tabs match");
    expect(filterLine(1, 4)).toBe("1 of 4 tabs match");
  });
});
