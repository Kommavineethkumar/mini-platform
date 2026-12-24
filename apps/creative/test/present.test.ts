// Present a board (Labs): the show's stored shape, the paths to start from, what each stop shows, and the room's answer.
import { describe, expect, it } from "vitest";
import { boardOf, validItem, type Card, type Entry, type Item } from "../src/model";
import {
  addReaction, asideOf, endShow, MAX_STOPS, moveStop, moveTo, pathKinds, presentingText, presentLab, SHOW_ID, showOf, showProblem, sizeOf, startShow, stepText,
  stopLine, stopSaid, suggestPath, topAnswered, viewOf, warmth,
} from "../src/present";
import { stacksOf } from "../src/stacks";

const ana = { id: "ana", name: "Ana" };
const ben = { id: "ben", name: "Ben" };
const card = (id: string, text: string, lane: string, by = ana, at = 1): Entry<Item> => ({ id, value: { t: "card", text, lane, by, at } as Card });
const vote = (cardId: string, who: { id: string; name: string }): Entry<Item> => ({ id: `v:${cardId}:${who.id}`, value: { t: "vote", card: cardId, by: who, at: 2 } as Item });

const entries: Entry<Item>[] = [
  card("a", "Hack week", "ideas"),
  card("b", "Customer day", "ideas", ben),
  card("c", "Fewer meetings", "shortlist"),
  vote("b", ana), vote("b", ben), vote("c", ana),
];
const board = boardOf(entries, "brainstorm", "ana");

describe("the stored show", () => {
  const show = startShow([{ k: "card", id: "a" }, { k: "lane", id: "shortlist" }], ana, 100);

  it("is stored only under its own id, with only its own keys", () => {
    expect(showProblem(show as unknown as Record<string, unknown>)).toBeNull();
    expect(validItem(SHOW_ID, show)).toBeNull();
    expect(validItem("elsewhere", show)).not.toBeNull();
    expect(validItem(SHOW_ID, { t: "card", text: "x", lane: "ideas", by: ana, at: 1 })).not.toBeNull();
    expect(validItem(SHOW_ID, { ...show, extra: 1 })).not.toBeNull();
    expect(validItem(SHOW_ID, { ...show, stops: [] })).not.toBeNull();
    expect(validItem(SHOW_ID, { ...show, step: 2 })).not.toBeNull();
    expect(validItem(SHOW_ID, { ...show, stops: [{ k: "slide", id: "a" }] })).not.toBeNull();
    expect(validItem(SHOW_ID, { ...show, stops: [{ k: "card", id: "a", text: "smuggled" }] })).not.toBeNull();
  });

  it("starts on its first stop, moves within its path and keeps the path when it ends", () => {
    expect(show).toMatchObject({ t: "show", step: 0, on: true, starts: 100, by: ana });
    expect(moveTo(show, 5, ben, 200)).toMatchObject({ step: 1, by: ben, at: 200 });
    expect(moveTo(show, -3, ben, 200).step).toBe(0);
    const over = endShow(moveTo(show, 1, ana, 150), ana, 300);
    expect(over).toMatchObject({ on: false, step: 1, stops: show.stops });
    expect(startShow(Array.from({ length: 60 }, (_, i) => ({ k: "card" as const, id: `x${i}` })), ana, 1).stops).toHaveLength(MAX_STOPS);
  });

  it("is read back from the room", () => {
    expect(showOf([...entries, { id: SHOW_ID, value: show }])).toEqual(show);
    expect(showOf(entries)).toBeNull();
  });
});

describe("paths to start from", () => {
  it("goes card by card, lane by lane, or by the most votes", () => {
    expect(suggestPath(board, "cards")).toEqual([{ k: "card", id: "a" }, { k: "card", id: "b" }, { k: "card", id: "c" }]);
    expect(suggestPath(board, "lanes").map((s) => s.id)).toEqual(["ideas", "shortlist"]);
    expect(suggestPath(board, "votes")).toEqual([{ k: "card", id: "b" }, { k: "card", id: "c" }]);
  });

  it("never orders by votes while they are hidden", () => {
    expect(suggestPath(board, "votes", undefined, true)).toEqual([]);
    expect(pathKinds(board, true)).toEqual(["cards", "lanes"]);
    expect(pathKinds(board, false)).toContain("votes");
  });

  it("makes a stack one stop, counting the votes of the cards in it", () => {
    const stacked = [...entries, card("d", "Hackathon", "ideas"), { id: "s:d", value: { t: "stack", card: "d", onto: "a", by: ana, at: 3 } as Item }, vote("d", ben), vote("d", ana), vote("d", { id: "cy", name: "Cy" })];
    const b2 = boardOf(stacked, "brainstorm", "ana");
    const stacks = stacksOf(stacked, b2);
    expect(stacks.piles.get("a")).toEqual(["d"]);
    expect(suggestPath(b2, "cards", stacks)[0]).toEqual({ k: "stack", id: "a" });
    expect(suggestPath(b2, "votes", stacks)[0]).toEqual({ k: "stack", id: "a" });
    const v = viewOf({ k: "stack", id: "a" }, b2, stacks);
    expect(v?.cards.map((c) => c.id)).toEqual(["a", "d"]);
  });

  it("moves a stop up or down, and leaves it where it is at either end", () => {
    const p = suggestPath(board, "cards");
    expect(moveStop(p, 2, -1).map((s) => s.id)).toEqual(["a", "c", "b"]);
    expect(moveStop(p, 0, -1)).toEqual(p);
    expect(moveStop(p, 2, 1)).toEqual(p);
  });
});

describe("what a stop shows", () => {
  it("draws a card, a lane, or says the stop is gone", () => {
    expect(viewOf({ k: "card", id: "b" }, board)).toMatchObject({ k: "card", title: "Customer day", lane: "Ideas", spot: "b", cards: [{ id: "b", by: "Ben", byId: "ben" }] });
    const lane = viewOf({ k: "lane", id: "ideas" }, board);
    expect(lane).toMatchObject({ k: "lane", spot: null });
    expect(lane?.cards.map((c) => c.id)).toEqual(["a", "b"]);
    expect(viewOf({ k: "card", id: "gone" }, board)).toBeNull();
    expect(viewOf({ k: "lane", id: "gone" }, board)).toBeNull();
  });

  it("says each stop in plain words", () => {
    const v = viewOf({ k: "card", id: "b" }, board);
    expect(stepText(2, 8)).toBe("Stop 3 of 8");
    expect(stopSaid(v, 0, 3)).toBe("Stop 1 of 3: Customer day, by Ben, in Ideas.");
    expect(stopSaid(null, 1, 3)).toBe("Stop 2 of 3. This stop is no longer on the board.");
    expect(stopLine(viewOf({ k: "lane", id: "ideas" }, board))).toBe("Ideas · 2 cards");
    expect(presentingText("Ana", false)).toBe("Ana is presenting");
    expect(presentingText("Ana", true)).toBe("You are presenting");
    expect(sizeOf("short")).toBe("short");
    expect(sizeOf("x".repeat(300))).toBe("long");
  });
});

describe("the room's answer", () => {
  it("counts reactions per stop and names the stops answered most", () => {
    let t = addReaction(new Map(), "card:a", 2);
    t = addReaction(t, "card:b", 5);
    t = addReaction(t, "lane:x", 0);
    expect(topAnswered(t, 3)).toEqual([{ key: "card:b", n: 5 }, { key: "card:a", n: 2 }]);
    expect(warmth(0, 4)).toBe(0);
    expect(warmth(100, 4)).toBe(1);
  });

  it("hears who is exploring on their own only from its own key", () => {
    expect(asideOf({ "creative.show": { aside: true } })).toBe(true);
    expect(asideOf({ "creative.show": { aside: "yes" } })).toBe(false);
    expect(asideOf(null)).toBe(false);
  });

  it("is off unless the setting is exactly true", () => {
    expect(presentLab({ labsPresent: true })).toBe(true);
    expect(presentLab({ labsPresent: "true" })).toBe(false);
    expect(presentLab(null)).toBe(false);
  });
});
