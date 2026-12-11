// Tidy loose tabs (flow TAB-07): the local proposal's rule (same site first, then shared words in titles), the person's
// edits, the Browser call's input, and what Undo takes back.
import { describe, expect, it } from "vitest";
import type { SbEntry } from "./sidebarModel";
import {
  groupInput, keptStacks, leftLoose, movedFrom, NO_EDITS, proposeTidy, renameStack, stackName, tidiedWords, tidyable,
  titleWords, toggleStack, toggleTab, undoBatches, TIDY_APP, TIDY_MAX_STACKS, TIDY_MAX_TABS, TIDY_UNGROUP_MAX,
} from "./tidyProposal";

const tab = (id: string, title: string, url?: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: TIDY_APP, id, kind: "tab", title, url, ...extra });
const ids = (l: readonly SbEntry[]) => l.map((t) => t.id);

const LOOSE: SbEntry[] = [
  tab("a", "Pull request 12", "https://github.com/x/y/pull/12"),
  tab("b", "Flights to Bengaluru", "https://flights.example/q"),
  tab("c", "Issues · mini", "https://www.github.com/x/y/issues"),
  tab("d", "Bengaluru hotels, cheap", "https://hotels.example/b"),
  tab("e", "Weather today", "https://weather.example/"),
  tab("f", "Bengaluru trip notes", "https://notes.example/1"),
];

describe("which tabs Tidy may move", () => {
  it("takes loose Browser tabs only", () => {
    expect(tidyable(tab("a", "x"))).toBe(true);
    expect(tidyable(tab("a", "x", undefined, { appId: "dev.mini.editor" }))).toBe(false);
    expect(tidyable(tab("a", "x", undefined, { kind: "task" }))).toBe(false);
    expect(tidyable(tab("a", "x", undefined, { group: { id: "g", title: "Mine" } }))).toBe(false);
    expect(tidyable(tab("a", "x", undefined, { pinned: true }))).toBe(false);
    expect(tidyable(tab("a", "x", undefined, { private: true }))).toBe(false);
    expect(tidyable(tab("a", "x", undefined, { redacted: true }))).toBe(false);
    expect(tidyable(tab("a", "x", undefined, { state: { agent: true } }))).toBe(false);
  });
});

describe("title words", () => {
  it("lower-cases, drops short, filler and number words, and keeps each once in order", () => {
    expect(titleWords("The Bengaluru trip: Flights to BENGALURU 2026 · Page")).toEqual(["bengaluru", "trip", "flights"]);
    expect(titleWords("Café menü — Zürich")).toEqual(["café", "menü", "zürich"]);
    expect(titleWords("")).toEqual([]);
  });
});

describe("the proposal", () => {
  it("groups by site first, then by shared title words, and leaves the rest loose", () => {
    const p = proposeTidy(LOOSE);
    expect(p.stacks.map((s) => [s.id, s.name, s.why, ids(s.tabs)])).toEqual([
      ["words:bengaluru", "Bengaluru", "words", ["b", "d", "f"]],
      ["site:github.com", "Github", "site", ["a", "c"]],
    ]);
    expect(ids(p.left)).toEqual(["e"]);
  });

  it("is the same every time for the same tabs", () => {
    expect(proposeTidy(LOOSE)).toEqual(proposeTidy(LOOSE));
  });

  it("names a word stack by every word its tabs share, at most three", () => {
    const p = proposeTidy([tab("a", "Ring buffer design, part 1"), tab("b", "Ring buffer design notes"), tab("c", "Lunch")]);
    expect(p.stacks.map((s) => s.name)).toEqual(["Ring buffer design"]);
  });

  it("picks the word most tabs share, then the longer word, then the first by letters", () => {
    const p = proposeTidy([tab("a", "Rust async"), tab("b", "Rust traits"), tab("c", "Rust macros"), tab("d", "async await")]);
    expect(p.stacks.map((s) => [s.name, ids(s.tabs)])).toEqual([["Rust", ["a", "b", "c"]]]);
    expect(ids(p.left)).toEqual(["d"]);
    const tie = proposeTidy([tab("a", "zeta alpha"), tab("b", "zeta alpha")]);
    expect(tie.stacks.map((s) => s.id)).toEqual(["words:alpha"]);
  });

  it("never puts a site's tab in a word stack, and never proposes a stack of one", () => {
    const p = proposeTidy([tab("a", "Docs one", "https://a.dev/1"), tab("b", "Docs two", "https://a.dev/2"), tab("c", "Docs three", "https://b.dev/")]);
    expect(p.stacks.map((s) => ids(s.tabs))).toEqual([["a", "b"]]);
    expect(ids(p.left)).toEqual(["c"]);
  });

  it("gives two stacks two names: a clash falls back to the site's address", () => {
    const p = proposeTidy([
      tab("a", "Mail", "https://mail.google.com/1"), tab("b", "Mail 2", "https://mail.google.com/2"),
      tab("c", "Doc", "https://docs.google.com/1"), tab("d", "Doc 2", "https://docs.google.com/2"),
    ]);
    expect(p.stacks.map((s) => s.name)).toEqual(["Google", "mail.google.com"]);
  });

  it("leaves out the tabs it may not move, and proposes nothing for nothing", () => {
    const p = proposeTidy([tab("a", "Same", "https://x.dev/1", { pinned: true }), tab("b", "Same", "https://x.dev/2"), tab("c", "Other")]);
    expect(p.stacks).toEqual([]);
    expect(ids(p.left)).toEqual(["b", "c"]);
    expect(proposeTidy([])).toEqual({ stacks: [], left: [] });
  });

  it("stays within what the Browser takes in one call", () => {
    const many = Array.from({ length: 30 }, (_, i) => [tab(`a${i}`, "x", `https://s${i}.dev/1`), tab(`b${i}`, "y", `https://s${i}.dev/2`)]).flat();
    expect(proposeTidy(many).stacks).toHaveLength(TIDY_MAX_STACKS);
    const big = Array.from({ length: 70 }, (_, i) => tab(`t${i}`, `Page ${i}`, `https://one.dev/${i}`));
    const p = proposeTidy(big);
    expect(p.stacks[0]?.tabs).toHaveLength(TIDY_MAX_TABS);
    expect(p.left).toHaveLength(10);
  });

  it("gives each stack a colour the Browser accepts", () => {
    for (const s of proposeTidy(LOOSE).stacks) expect(s.color).toMatch(/^#[0-9a-f]{6}$/i);
  });
});

describe("the person's edits", () => {
  const p = proposeTidy(LOOSE);

  it("keeps every stack and tab with no edits", () => {
    expect(keptStacks(p, NO_EDITS).map((g) => [g.name, g.tabIds])).toEqual([["Bengaluru", ["b", "d", "f"]], ["Github", ["a", "c"]]]);
    expect(leftLoose(p, NO_EDITS)).toBe(1);
  });

  it("renames a stack, and an emptied name falls back to the proposed one", () => {
    const first = p.stacks[0];
    if (!first) throw new Error("no stack");
    const e = renameStack(NO_EDITS, "words:bengaluru", "  Trip  ");
    expect(stackName(first, e)).toBe("Trip");
    expect(stackName(first, renameStack(NO_EDITS, "words:bengaluru", "   "))).toBe("Bengaluru");
    expect(renameStack(NO_EDITS, "x", "a".repeat(60)).names.x).toHaveLength(40);
  });

  it("drops a tab and takes it back", () => {
    const e = toggleTab(NO_EDITS, "d");
    expect(keptStacks(p, e)[0]?.tabIds).toEqual(["b", "f"]);
    expect(leftLoose(p, e)).toBe(2);
    expect(toggleTab(e, "d").dropTabs.size).toBe(0);
  });

  it("drops a whole stack, and a stack with no tab left is not made", () => {
    const e = toggleStack(NO_EDITS, "site:github.com");
    expect(keptStacks(p, e).map((g) => g.name)).toEqual(["Bengaluru"]);
    expect(leftLoose(p, e)).toBe(3);
    expect(toggleStack(e, "site:github.com").dropStacks.size).toBe(0);
    const empty = toggleTab(toggleTab(NO_EDITS, "a"), "c");
    expect(keptStacks(p, empty).map((g) => g.name)).toEqual(["Bengaluru"]);
  });
});

describe("the Browser call", () => {
  const groups = [{ id: "1", name: "Trip", color: "#5e6ad2", tabIds: ["b", "d"] }, { id: "2", name: "Code", color: "#1a73e8", tabIds: ["a"] }];

  it("sends names, colours and tab ids only, and joins two stacks given one name", () => {
    expect(groupInput(groups)).toEqual({ groups: [{ name: "Trip", tabIds: ["b", "d"], color: "#5e6ad2" }, { name: "Code", tabIds: ["a"], color: "#1a73e8" }] });
    expect(groupInput([...groups, { id: "3", name: "trip", color: "#000000", tabIds: ["d", "f"] }]).groups[0]).toEqual({ name: "Trip", tabIds: ["b", "d", "f"], color: "#5e6ad2" });
  });

  it("reads which tabs moved from the Browser's answer", () => {
    const out = { tabs: [{ id: "b", group: "Trip" }, { id: "d", group: null }, { id: "a", group: "code" }], applied: { grouped: 2, skipped: [{ id: "d", reason: "pinned" }] } };
    expect(movedFrom(groups, out)).toEqual([{ id: "b", group: "Trip" }, { id: "a", group: "Code" }]);
    expect(movedFrom(groups, { applied: { skipped: [{ id: "b", reason: "not_found" }] } })).toEqual([{ id: "d", group: "Trip" }, { id: "a", group: "Code" }]);
    expect(movedFrom(groups, null)).toHaveLength(3);
  });

  it("undoes only the tabs still in the stack Tidy put them in", () => {
    const moved = [{ id: "b", group: "Trip" }, { id: "d", group: "Trip" }, { id: "a", group: "Code" }];
    const listed = { tabs: [{ id: "b", group: "trip" }, { id: "d", group: "Elsewhere" }] };
    expect(undoBatches(moved, listed)).toEqual({ ids: [["b"]], kept: 2 });
    expect(undoBatches(moved, null)).toEqual({ ids: [], kept: 3 });
    const lots = Array.from({ length: 150 }, (_, i) => ({ id: `t${i}`, group: "G" }));
    const r = undoBatches(lots, { tabs: lots.map((m) => ({ id: m.id, group: "G" })) });
    expect(r.ids.map((b) => b.length)).toEqual([TIDY_UNGROUP_MAX, 50]);
  });

  it("says what it did", () => {
    expect(tidiedWords(7, 3)).toBe("Tidied 7 tabs into 3 stacks");
    expect(tidiedWords(1, 1)).toBe("Tidied 1 tab into 1 stack");
  });
});
