// Card stacks (Labs): which cards are in a stack, how a lane is drawn with them, what the top card says, and that a
// card's delete takes its place in a stack (so Undo brings the stack back).
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { boardOf, itemProblem, removalOf, STACK_NAME_MAX, stackId, stackNameId, voteId, type CardView, type Entry, type Item } from "../src/model";
import { laneWithStacks, moreLikeThis, namedText, NO_STACKS, spreadText, stackChoices, stackedText, stackFacts, stackNamesOf, stacksLab, stacksOf, STACKS_SETTING, themesOf, themesText, unnamedText, unstackedText } from "../src/stacks";

const me = { id: "me", name: "Rico" };
const card = (id: string, lane = "ideas", at = 1): Entry<Item> => ({ id, value: { t: "card", text: `Card ${id}`, lane, by: me, at } });
const link = (c: string, onto: string, at = 10, id = stackId(c)): Entry<Item> => ({ id, value: { t: "stack", card: c, onto, by: me, at } });
const naming = (c: string, name: string, at = 20, id = stackNameId(c)): Entry<Item> => ({ id, value: { t: "stackname", card: c, name, by: me, at } });
const vote = (c: string, who: string): Entry<Item> => ({ id: voteId(c, who), value: { t: "vote", card: c, by: { id: who, name: who }, at: 1 } });
const stacksIn = (list: Entry<Item>[]) => stacksOf(list, boardOf(list, "brainstorm", me.id));
const ids = (cards: readonly CardView[]) => cards.map((c) => c.id);

describe("card stacks, the switch", () => {
  it("is Creative's own setting, off by default", () => {
    const s = manifest.settings.find((x) => x.key === STACKS_SETTING);
    expect(s).toMatchObject({ type: "boolean", default: false, title: "Labs: Card stacks" });
    expect(stacksLab({})).toBe(false);
    expect(stacksLab({ labsStacks: "on" })).toBe(false);
    expect(stacksLab({ labsStacks: true })).toBe(true);
  });

  it("takes a link only between two different cards", () => {
    expect(itemProblem({ t: "stack", card: "a", onto: "b", by: me, at: 1 })).toBeNull();
    expect(itemProblem({ t: "stack", card: "a", onto: "a", by: me, at: 1 })).toBe("Choose another card to stack this one on.");
    expect(itemProblem({ t: "stack", card: "", onto: "b", by: me, at: 1 })).not.toBeNull();
  });
});

describe("reading stacks", () => {
  it("puts cards under their top card, in the order they were stacked", () => {
    const s = stacksIn([card("a"), card("b"), card("c"), link("c", "a", 5), link("b", "a", 9)]);
    expect(s.piles.get("a")).toEqual(["c", "b"]);
    expect(s.under.get("b")).toBe("a");
    expect(s.under.has("a")).toBe(false);
  });

  it("follows a card stacked onto a stacked card up to the top", () => {
    const s = stacksIn([card("a"), card("b"), card("c"), link("b", "a", 5), link("c", "b", 6)]);
    expect(s.under.get("c")).toBe("a");
    expect(s.piles.get("a")).toEqual(["b", "c"]);
  });

  it("makes no stack from two cards stacked on each other, or across lanes, or onto a deleted card", () => {
    expect(stacksIn([card("a"), card("b"), link("a", "b"), link("b", "a")])).toBe(NO_STACKS);
    expect(stacksIn([card("a"), card("b", "shortlist"), link("b", "a")])).toBe(NO_STACKS);
    expect(stacksIn([card("b"), link("b", "a")])).toBe(NO_STACKS);
  });

  it("goes by the newest link when there are two for one card", () => {
    const s = stacksIn([card("a"), card("b"), card("c"), link("c", "a", 5), link("c", "b", 8, "other")]);
    expect(s.under.get("c")).toBe("b");
  });
});

describe("drawing a lane with stacks", () => {
  const list = [card("a"), card("b"), card("c"), card("d"), link("c", "a", 5), link("d", "a", 6), vote("a", "x"), vote("c", "y"), vote("d", "y")];
  const board = boardOf(list, "brainstorm", me.id);
  const lane = board.lanes[0]?.cards ?? [];
  const s = stacksOf(list, board);

  it("shows only the top card of a closed stack, and the pile right under it when it is open", () => {
    expect(ids(laneWithStacks(lane, s, new Set()))).toEqual(["a", "b"]);
    expect(ids(laneWithStacks(lane, s, new Set(["a"])))).toEqual(["a", "c", "d", "b"]);
    expect(laneWithStacks(lane, NO_STACKS, new Set())).toBe(lane);
  });

  it("counts the cards under the top card and the votes of the whole stack", () => {
    const views = new Map(lane.map((c) => [c.id, c]));
    const [top, b] = [views.get("a"), views.get("b")];
    if (!top || !b) throw new Error("missing card");
    expect(stackFacts(top, s.piles.get("a"), views)).toEqual({ more: 2, votes: 3 });
    expect(stackFacts(b, s.piles.get("b"), views)).toBeUndefined();
    expect(moreLikeThis(2)).toBe("2 more like this");
  });

  it("offers other top cards in the lane to stack onto, nearest first", () => {
    const five = [card("p"), card("q"), card("r"), card("s"), card("t")];
    const cards = boardOf(five, "brainstorm", me.id).lanes[0]?.cards ?? [];
    const order = ids(cards);
    const mid = order[2] ?? "";
    const got = ids(stackChoices(cards, mid, NO_STACKS));
    expect(got).toHaveLength(4);
    expect(got).not.toContain(mid);
    expect(got.slice(0, 2).sort()).toEqual([order[1], order[3]].sort());
    expect(ids(stackChoices(lane, "b", s))).toEqual(["a"]);
    expect(stackChoices(cards, mid, NO_STACKS, 2)).toHaveLength(2);
  });

  it("says what happened in plain words", () => {
    expect(stackedText("Card c", "Card a")).toBe("Stacked Card c with Card a");
    expect(unstackedText("Card c")).toBe("Took Card c out of its stack");
    expect(spreadText(1)).toBe("Took 1 card out of the stack");
    expect(spreadText(3)).toBe("Took 3 cards out of the stack");
  });
});

describe("deleting a stacked card", () => {
  it("takes its place in the stack with it, so Undo puts it back", () => {
    const list = [card("a"), card("b"), link("b", "a")];
    expect(removalOf(list, "b").map((o) => o.id)).toEqual(["b", stackId("b")]);
    expect(removalOf(new Set(list), "b").map((o) => o.id)).toEqual(["b", stackId("b")]);
  });

  it("frees the cards under a deleted top card", () => {
    const list = [card("b"), card("c"), link("b", "a"), link("c", "a")];
    expect(stacksIn(list)).toBe(NO_STACKS);
  });
});

describe("naming a stack", () => {
  it("takes a short name for a card, and nothing longer", () => {
    expect(itemProblem({ t: "stackname", card: "a", name: "Team time", by: me, at: 1 })).toBeNull();
    expect(itemProblem({ t: "stackname", card: "a", name: "x".repeat(STACK_NAME_MAX + 1), by: me, at: 1 })).toBe(`Give the stack a name of up to ${STACK_NAME_MAX} characters.`);
    expect(itemProblem({ t: "stackname", card: "", name: "Team time", by: me, at: 1 })).not.toBeNull();
  });

  it("reads the newest name of each card that tops a stack, and none for a card with nothing under it", () => {
    const list = [card("a"), card("b"), card("c"), link("b", "a"), naming("a", "Old name", 20, "x1"), naming("a", "Team time", 30), naming("c", "Alone")];
    const s = stacksIn(list);
    const names = stackNamesOf(list, s);
    expect([...names]).toEqual([["a", "Team time"]]);
    expect(stackNamesOf(list, NO_STACKS).size).toBe(0);
  });

  it("lists the stacks as themes, most votes first, then the biggest, named or by their top card", () => {
    const list = [
      card("a"), card("b"), card("c"), card("d"), card("e"), card("f"),
      link("b", "a"), link("d", "c"), link("e", "c"), link("f", "c", 11),
      vote("a", "x"), vote("b", "y"), vote("c", "z"), naming("c", "Team time"),
    ];
    const board = boardOf(list, "brainstorm", me.id);
    const s = stacksOf(list, board);
    const themes = themesOf(board, s, stackNamesOf(list, s));
    expect(themes.map((t) => [t.top, t.name, t.named, t.cards, t.votes])).toEqual([["a", "Card a", false, 2, 2], ["c", "Team time", true, 4, 1]]);
    expect(themesOf(board, NO_STACKS, new Map())).toEqual([]);
  });

  it("copies the themes as a section, and leaves the votes out while they are hidden", () => {
    const themes = [{ top: "a", name: "Team time", named: true, lane: "Ideas", cards: 3, votes: 2 }];
    expect(themesText(themes, false)).toBe("\n## Themes\n\n- Team time (Ideas): 3 cards, 2 votes\n");
    expect(themesText(themes, true)).toBe("\n## Themes\n\n- Team time (Ideas): 3 cards\n");
    expect(themesText([], false)).toBe("");
    expect(namedText("Team time")).toBe("Named the stack Team time");
    expect(unnamedText).toBe("Took the stack's name off");
  });

  it("goes with its card when the card is deleted, so Undo brings the name back", () => {
    const list = [card("a"), card("b"), link("b", "a"), naming("a", "Team time")];
    expect(removalOf(list, "a").map((o) => o.id)).toEqual(["a", stackNameId("a")]);
    expect(removalOf(new Set(list), "a").map((o) => o.id)).toEqual(["a", stackNameId("a")]);
  });
});
