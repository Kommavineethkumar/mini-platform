import { describe, expect, it } from "vitest";
import { findGroups, foundText, groupWrites, groupedText, stem, wordsOf } from "../src/clusters";
import type { Board, CardView } from "../src/model";
import { NO_STACKS, type Stacks } from "../src/stacks";

const by = { id: "me", name: "Rico" };
const view = (id: string, text: string, votes = 0): CardView => ({ id, card: { t: "card", text, lane: "ideas", by, at: 1 } as CardView["card"], votes, mine: true, voters: [] });
const board = (...lanes: [string, CardView[]][]): Board =>
  ({ lanes: lanes.map(([id, cards]) => ({ lane: { id, title: id } as Board["lanes"][number]["lane"], cards })), cards: 0, votes: 0 });

describe("words", () => {
  it("cuts plurals and common endings, and drops words that say nothing", () => {
    expect(stem("teams")).toBe("team");
    expect(stem("stories")).toBe("story");
    expect(stem("boxes")).toBe("box");
    expect(stem("planning")).toBe("plann");
    expect([...wordsOf("A better idea: the Hack week for our teams!").entries()]).toEqual([["hack", "Hack"], ["week", "week"], ["team", "teams"]]);
  });
});

describe("find groups", () => {
  it("groups cards that share a word, names the group, and keeps the first card on top", () => {
    const b = board(["ideas", [view("c1", "Hack week"), view("c2", "Hackathon in spring"), view("c3", "Book club"), view("c4", "Book swap at lunch"), view("c5", "Ship log")]]);
    const found = findGroups(b, NO_STACKS, new Map());
    expect(found.map((f) => [f.top, f.joins, f.name])).toEqual([["c1", ["c2"], "Hack"], ["c3", ["c4"], "Book"]]);
    expect(foundText(found.length)).toBe("2 groups found");
  });

  it("adds a second word every card shares, and puts the card with the most votes on top", () => {
    const b = board(["ideas", [view("c1", "Team lunch on Fridays"), view("c2", "Fridays team lunch rota", 3), view("c3", "Garden")]]);
    const [f] = findGroups(b, NO_STACKS, new Map());
    expect(f?.top).toBe("c2");
    expect(f?.name).toBe("Fridays team");
  });

  it("never groups across lanes, and leaves out a word that is on nearly every card", () => {
    const b = board(
      ["ideas", [view("a1", "Coffee chat"), view("a2", "Coffee machine"), view("a3", "Coffee beans"), view("a4", "Coffee mugs"), view("a5", "Coffee rota")]],
      ["later", [view("b1", "Coffee tasting")]],
    );
    expect(findGroups(b, NO_STACKS, new Map())).toEqual([]);
  });

  it("brings a stack along, keeps its name and writes no new one", () => {
    const stacks: Stacks = { under: new Map([["c2", "c1"]]), piles: new Map([["c1", ["c2"]]]) };
    const b = board(["ideas", [view("c1", "Onboarding guide"), view("c2", "Welcome pack"), view("c3", "Onboarding buddy"), view("c4", "Other")]]);
    const [f] = findGroups(b, stacks, new Map([["c1", "First week"]]));
    expect(f).toMatchObject({ top: "c1", joins: ["c3"], cards: ["c1", "c2", "c3"], name: "First week", named: true });
    if (!f) throw new Error("no group");
    expect(groupWrites(f, stacks, by, 9)).toEqual([{ id: "s:c3", value: { t: "stack", card: "c3", onto: "c1", by, at: 9 } }]);
  });

  it("moves a joining stack's own cards onto the new top and names the group", () => {
    const stacks: Stacks = { under: new Map([["c3", "c2"]]), piles: new Map([["c2", ["c3"]]]) };
    const b = board(["ideas", [view("c1", "Garden party"), view("c2", "Garden beds"), view("c3", "Tomatoes"), view("c4", "x"), view("c5", "y")]]);
    const [f] = findGroups(b, stacks, new Map());
    expect(f?.top).toBe("c2");
    if (!f) throw new Error("no group");
    const w = groupWrites(f, stacks, by, 5);
    expect(w.map((x) => x.id)).toEqual(["s:c1", "sn:c2"]);
    expect(groupedText([f])).toBe("Grouped 3 cards as Garden");
  });

  it("offers at most a few groups, the biggest first", () => {
    const cards = ["alpha one", "alpha two", "beta one", "beta two", "beta three", "gamma x", "gamma y", "delta x", "delta y", "omega a", "omega b", "sigma a", "sigma b", "kappa a", "kappa b", "nothing here", "else there"];
    const b = board(["ideas", cards.map((t, i) => view(`c${i}`, t))]);
    const found = findGroups(b, NO_STACKS, new Map());
    expect(found).toHaveLength(6);
    expect(found[0]?.name).toBe("Beta");
  });
});
