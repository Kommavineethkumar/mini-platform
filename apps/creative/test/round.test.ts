// Writing round (Labs): the round's rules as pure functions. Which cards go face down, how a pile and the round's count read,
// and what a round may hold in a session's room.
import { describe, expect, it } from "vitest";
import { itemProblem, validEntry, type Entry, type Item } from "../src/model";
import {
  clockText, countText, downOf, finished, isFaceDown, leftText, MAX_ROUND_MS, newRound, overText, pilesOf, pileText, ROUND_ID,
  roundCount, roundLab, roundOf, roundOn, withoutDown, type Round,
} from "../src/round";

const me = { id: "me", name: "Rico" };
const ben = { id: "ben", name: "Ben" };
const asha = { id: "asha", name: "Asha" };
const round: Round = { t: "round", starts: 1000, ends: 61_000, by: me, at: 1000 };
const card = (id: string, by: typeof me | undefined, at: number, lane = "ideas"): Entry<Item> =>
  ({ id, value: by ? { t: "card", text: `Card ${id}`, lane, by, at } : { t: "card", text: `Card ${id}`, lane, at, fromApp: { app: "builder", at } } });

describe("writing round", () => {
  it("is on only when the setting is exactly true", () => {
    expect(roundLab({ labsRound: true })).toBe(true);
    expect(roundLab({ labsRound: "true" })).toBe(false);
    expect(roundLab(undefined)).toBe(false);
  });

  it("is stored only under its own id, with its own keys and times that make sense", () => {
    expect(itemProblem(round)).toBeNull();
    expect(validEntry(ROUND_ID, round)).toBeNull();
    expect(validEntry("c1", round)).not.toBeNull();
    expect(validEntry(ROUND_ID, card("c1", me, 5).value)).not.toBeNull();
    expect(itemProblem({ ...round, ends: round.starts })).not.toBeNull();
    expect(itemProblem({ ...round, ends: round.starts + MAX_ROUND_MS + 1 })).not.toBeNull();
    expect(itemProblem({ ...round, extra: 1 })).not.toBeNull();
    expect(itemProblem({ ...round, by: undefined })).not.toBeNull();
  });

  it("is on from its start until its end, and finishing it early ends it now", () => {
    expect(roundOn(round, 999)).toBe(false);
    expect(roundOn(round, 1000)).toBe(true);
    expect(roundOn(round, 61_000)).toBe(false);
    expect(roundOn(null, 5000)).toBe(false);
    const done = finished(round, ben, 20_000);
    expect(done).toEqual({ t: "round", starts: 1000, ends: 20_000, by: ben, at: 20_000 });
    expect(finished(round, ben, 500).ends).toBe(1001);
    expect(newRound(5, me, 100)).toEqual({ t: "round", starts: 100, ends: 300_100, by: me, at: 100 });
  });

  it("turns face down only other people's cards written during the round", () => {
    expect(isFaceDown(card("a", ben, 2000).value as never, round, "me")).toBe(true);
    expect(isFaceDown(card("b", me, 2000).value as never, round, "me")).toBe(false);
    expect(isFaceDown(card("c", ben, 500).value as never, round, "me")).toBe(false);
    expect(isFaceDown(card("d", undefined, 2000).value as never, round, "me")).toBe(false);
    expect(isFaceDown(card("e", ben, 61_000).value as never, round, "me")).toBe(false);
  });

  it("leaves face-down cards out of the board while the round is on, in the order they were written", () => {
    const entries = [card("x", ben, 3000), card("y", asha, 2000, "decided"), card("z", me, 2500), { id: ROUND_ID, value: round }];
    expect(roundOf(entries)).toBe(round);
    const down = downOf(entries, round, "me", 5000);
    expect(down.map((d) => d.id)).toEqual(["y", "x"]);
    expect(withoutDown(entries, down).map((e) => e.id)).toEqual(["z", ROUND_ID]);
    expect(downOf(entries, round, "me", 70_000)).toEqual([]);
    expect(withoutDown(entries, [])).toBe(entries);
  });

  it("says how many cards a pile holds and from whom, never what they say", () => {
    const piles = pilesOf([
      { id: "a", lane: "ideas", by: "Ben", at: 1 }, { id: "b", lane: "ideas", by: "Asha", at: 2 },
      { id: "c", lane: "ideas", by: "Ben", at: 3 }, { id: "d", lane: "decided", by: "Kim", at: 4 },
    ]);
    expect(piles.get("ideas")).toEqual({ n: 3, from: ["Ben", "Asha"] });
    expect(pileText(piles.get("ideas") ?? { n: 0, from: [] })).toBe("3 cards face down, from Ben and Asha");
    expect(pileText({ n: 1, from: ["Kim"] })).toBe("1 card face down, from Kim");
    expect(pileText({ n: 4, from: ["A", "B", "C"] })).toBe("4 cards face down, from A, B and C");
  });

  it("counts the round's cards by people, and reads the time left in words and as a clock", () => {
    const entries = [card("x", ben, 3000), card("y", asha, 2000), card("z", ben, 2500), card("old", me, 10), card("app", undefined, 2000)];
    const c = roundCount(entries, round);
    expect(c).toEqual({ cards: 3, people: 2 });
    expect(countText(c)).toBe("3 cards from 2 people");
    expect(countText({ cards: 1, people: 1 })).toBe("1 card from 1 person");
    expect(countText({ cards: 0, people: 0 })).toBe("No cards yet");
    expect(overText(c)).toBe("The round is over. 3 cards from 2 people turned over.");
    expect(overText({ cards: 0, people: 0 })).toBe("The round is over. Nobody wrote a card.");
    expect(leftText(4 * 60_000 + 1)).toBe("5 min left");
    expect(leftText(60_000)).toBe("1 min left");
    expect(leftText(59_000)).toBe("1 min left");
    expect(leftText(35_000)).toBe("40 sec left");
    expect(leftText(1)).toBe("10 sec left");
    expect(leftText(0)).toBe("Time is up");
    expect(clockText(299_001)).toBe("5:00");
    expect(clockText(7000)).toBe("0:07");
  });
});
