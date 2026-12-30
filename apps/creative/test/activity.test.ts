// What's happening (Labs): the pure part. Two sights of a session become happenings, a burst folds into one sentence,
// and coming back or arriving late is told as one line.
import { describe, expect, it } from "vitest";
import {
  activityLab, agoText, awayText, foldIn, happeningsBetween, happeningText, historyOf, MERGE_MS, sightOf, soFarText, whoText,
  writingOf, writingText, type Happening,
} from "../src/activity";
import { boardOf, type Entry, type Item } from "../src/model";

const me = { id: "me", name: "Rico" };
const kenji = { id: "k", name: "Kenji" };
const asha = { id: "a", name: "Asha" };
const card = (id: string, text: string, lane: string, by = kenji, at = 1000): Entry<Item> => ({ id, value: { t: "card", text, lane, by, at } as Item });
const vote = (id: string, c: string, by = asha, at = 1000): Entry<Item> => ({ id, value: { t: "vote", card: c, by, at } as Item });
const lanes = (id: string) => ({ ideas: "Ideas", next: "Next" } as Record<string, string>)[id];
const tell = (now: number, veiled = false) => ({ me: me.id, veiled, laneTitle: lanes, now });

describe("the switch", () => {
  it("is on only when the setting is exactly true", () => {
    expect(activityLab({ labsActivity: true })).toBe(true);
    expect(activityLab({ labsActivity: "true" })).toBe(false);
    expect(activityLab(undefined)).toBe(false);
  });
});

describe("happenings between two sights", () => {
  it("tells a card someone else added, with its lane, and never my own", () => {
    const a = sightOf([], [me, kenji]);
    const b = sightOf([card("c1", "Bring snacks", "ideas"), card("c2", "Mine", "ideas", me)], [me, kenji]);
    const hs = happeningsBetween(a, b, tell(2000));
    expect(hs.map(happeningText)).toEqual(["Kenji added “Bring snacks” to Ideas"]);
  });

  it("tells comings and goings of others, not mine", () => {
    const hs = happeningsBetween(sightOf([], [me, kenji]), sightOf([], [asha]), tell(2000));
    expect(hs.map(happeningText)).toEqual(["Asha joined", "Kenji left"]);
  });

  it("tells a vote, but not while votes are hidden", () => {
    const a = sightOf([card("c1", "Bring snacks", "ideas")], [me]);
    const b = sightOf([card("c1", "Bring snacks", "ideas"), vote("v1", "c1")], [me]);
    expect(happeningsBetween(a, b, tell(2000)).map(happeningText)).toEqual(["Asha voted for “Bring snacks”"]);
    expect(happeningsBetween(a, b, tell(2000, true))).toEqual([]);
  });

  it("tells a move without a name, since a move is not signed", () => {
    const a = sightOf([card("c1", "Bring snacks", "ideas")], []);
    const b = sightOf([card("c1", "Bring snacks", "next")], []);
    expect(happeningsBetween(a, b, tell(2000)).map(happeningText)).toEqual(["“Bring snacks” moved to Next"]);
  });

  it("tells a raised hand, a spotlight and a timer from someone else's live session", () => {
    const entries = [card("c1", "Bring snacks", "ideas")];
    const a = sightOf(entries, [me, kenji], { hands: [], spotlight: null, timer: null, host: kenji });
    const b = sightOf(entries, [me, kenji], { hands: [kenji], spotlight: "c1", timer: { startedAt: 5000, endsAt: 5000 + 300_000 }, host: kenji });
    expect(happeningsBetween(a, b, tell(6000)).map(happeningText)).toEqual(["Kenji raised a hand", "Kenji put “Bring snacks” on screen", "Kenji started a 5 min timer"]);
  });

  it("says a card turned up long after it was written came in late", () => {
    const b = sightOf([card("c1", "Bring snacks", "ideas", kenji, 1000)], []);
    expect(happeningsBetween(sightOf([], []), b, tell(60_000)).map(happeningText)).toEqual(["“Bring snacks” came in from Kenji in Ideas"]);
  });
});

describe("cards put in with names off", () => {
  const unsigned: Entry<Item> = { id: "u", value: { t: "card", text: "Drop the standup", lane: "ideas", anon: true, at: 2000 } as Item };
  it("are from someone, never from an app, live and in what came before", () => {
    const hs = happeningsBetween(sightOf([], []), sightOf([unsigned], []), tell(2000));
    expect(hs.map(happeningText)).toEqual(["Someone added “Drop the standup” to Ideas"]);
    expect(historyOf([unsigned], boardOf([unsigned], "brainstorm", me.id), tell(3000)).map(happeningText)).toEqual(["Someone added “Drop the standup” to Ideas"]);
  });
  it("are not told to the person who wrote them", () => {
    const mine = new Set(["u"]);
    expect(happeningsBetween(sightOf([], []), sightOf([unsigned], []), { ...tell(2000), mine })).toEqual([]);
    expect(historyOf([unsigned], boardOf([unsigned], "brainstorm", me.id), { ...tell(3000), mine })).toEqual([]);
  });
});

describe("folding a burst", () => {
  const h = (key: string, at: number, who = kenji, lane = "Ideas"): Happening => ({ key, kind: "card", who: [who], count: 1, lane, card: key, words: key, at, first: at });

  it("counts a burst up in place, keeping its first key so the line does not flicker", () => {
    const log = foldIn(foldIn([], [h("a", 0)]), [h("b", 1000), h("c", 2000, asha)]);
    expect(log).toHaveLength(1);
    expect(log[0]?.key).toBe("a");
    expect(happeningText(log[0] as Happening)).toBe("Kenji and Asha added 3 cards to Ideas");
  });

  it("drops the lane once the burst spans two, and starts afresh after a pause", () => {
    expect(happeningText(foldIn([h("a", 0)], [h("b", 100, kenji, "Next")])[0] as Happening)).toBe("Kenji added 2 cards");
    expect(foldIn([h("a", 0)], [h("b", MERGE_MS + 1)])).toHaveLength(2);
  });

  it("keeps a hand on its own", () => {
    const hand: Happening = { key: "h", kind: "hand", who: [asha], count: 1, at: 10, first: 10 };
    expect(foldIn([hand], [{ ...hand, key: "h2", who: [kenji], at: 20 }])).toHaveLength(2);
  });
});

describe("arriving late and coming back", () => {
  const entries = [card("c1", "Bring snacks", "ideas", kenji, 100), card("c2", "Music", "ideas", asha, 200), vote("v1", "c1", asha, 300), card("c3", "Mine", "ideas", me, 400)];
  const board = boardOf(entries, "brainstorm", me.id);

  it("tells what is there so far, from other people", () => {
    expect(soFarText(entries, board, me.id, false)).toBe("So far: 2 cards and 1 vote, from Kenji and Asha");
    expect(soFarText(entries, board, me.id, true)).toBe("So far: 2 cards, from Kenji and Asha");
    expect(soFarText([], boardOf([], "brainstorm", me.id), me.id, false)).toBeNull();
  });

  it("keeps the session's history as past happenings, folded by when they were written", () => {
    const past = historyOf(entries, board, { me: me.id, veiled: false, laneTitle: lanes });
    expect(past.every((p) => p.past)).toBe(true);
    expect(past.map(happeningText)).toEqual(["Kenji and Asha added 2 cards to Ideas", "Asha voted for “Bring snacks”"]);
  });

  it("sums up what came in while I was away in one sentence", () => {
    const list: Happening[] = [
      { key: "1", kind: "card", who: [kenji], count: 3, at: 1, first: 1 },
      { key: "2", kind: "vote", who: [asha], count: 2, at: 2, first: 2 },
      { key: "3", kind: "joined", who: [asha], count: 1, at: 3, first: 3 },
    ];
    expect(awayText(list)).toBe("While you were away: 3 cards and 2 votes, from Kenji and Asha");
    expect(awayText([list[2] as Happening])).toBe("While you were away: Asha joined");
    expect(awayText([])).toBeNull();
  });
});

describe("words", () => {
  it("names people briefly", () => {
    expect(whoText([kenji])).toBe("Kenji");
    expect(whoText([kenji, asha, me])).toBe("Kenji, Asha and Rico");
    expect(whoText([kenji, asha, me, { id: "x", name: "X" }])).toBe("4 people");
  });
  it("says how long ago, briefly", () => {
    expect(agoText(0, 5000)).toBe("now");
    expect(agoText(0, 40_000)).toBe("40 s");
    expect(agoText(0, 180_000)).toBe("3 min");
    expect(agoText(0, 7_200_000)).toBe("2 hr");
  });
  it("reads where someone is writing from their presence", () => {
    expect(writingOf("lane:ideas")).toEqual({ lane: "ideas" });
    expect(writingOf("card:c1")).toEqual({ card: "c1" });
    expect(writingOf("something else")).toBeNull();
    expect(writingOf(undefined)).toBeNull();
    expect(writingText([kenji])).toBe("Kenji is writing");
    expect(writingText([kenji, asha])).toBe("Kenji and Asha are writing");
  });
});
