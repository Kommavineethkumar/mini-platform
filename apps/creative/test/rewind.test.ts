// Rewind (Labs): the session's span, the board as it was at a moment, the ticks, the moments and the words.
import { describe, expect, it } from "vitest";
import type { Entry, Item } from "../src/model";
import { asOf, momentNear, momentsOf, placeOf, rewindLab, sinceText, spanOf, spokenText, tallyAt, TICKS, ticksOf, timeAt } from "../src/rewind";
import type { Round } from "../src/round";

const ben = { id: "ben", name: "Ben" };
const asha = { id: "asha", name: "Asha" };
const card = (id: string, at: number, by = ben): Entry<Item> => ({ id, value: { t: "card", text: id, lane: "ideas", by, at } });
const vote = (id: string, cardId: string, at: number): Entry<Item> => ({ id, value: { t: "vote", card: cardId, by: asha, at } });
const rules: Entry<Item> = { id: "rules", value: { t: "rules", votes: 3, hidden: true, by: ben, at: 99_999 } };

describe("rewind", () => {
  it("is on only when the setting is exactly true", () => {
    expect(rewindLab({ labsRewind: true })).toBe(true);
    expect(rewindLab({ labsRewind: "true" })).toBe(false);
    expect(rewindLab(null)).toBe(false);
  });

  it("spans from the first card to now, and needs two cards", () => {
    expect(spanOf([card("a", 1000)], 5000)).toBeNull();
    expect(spanOf([card("a", 1000), card("b", 2000)], 5000)).toEqual({ from: 1000, to: 5000 });
    // A clock behind the last entry still covers it.
    expect(spanOf([card("a", 1000), card("b", 9000)], 5000)).toEqual({ from: 1000, to: 9000 });
  });

  it("leaves out what happened later, keeps the rules, and gives back the same list when nothing is later", () => {
    const list = [card("a", 1000), card("b", 3000), vote("v", "a", 4000), rules];
    expect(asOf(list, 2000).map((e) => e.id)).toEqual(["a", "rules"]);
    expect(asOf(list, 3500).map((e) => e.id)).toEqual(["a", "b", "rules"]);
    expect(asOf(list, 5000)).toBe(list);
  });

  it("draws each tick as tall as the cards written in its slice", () => {
    const list = [card("a", 0), card("b", 1), card("c", 2), card("d", 999)];
    const ticks = ticksOf(list, { from: 0, to: 1000 }, 10);
    expect(ticks).toHaveLength(10);
    expect(ticks[0]).toBe(1);
    expect(ticks[9]).toBeCloseTo(1 / 3);
    expect(ticks.slice(1, 9).every((h) => h === 0)).toBe(true);
    expect(ticksOf(list, { from: 0, to: 1000 })).toHaveLength(TICKS);
  });

  it("marks the round and the first vote, in order, and finds one near a moment", () => {
    const span = { from: 0, to: 48_000 };
    const round: Round = { t: "round", starts: 10_000, ends: 20_000, by: ben, at: 10_000 };
    const m = momentsOf([card("a", 0), vote("v1", "a", 30_000), vote("v2", "a", 25_000)], span, round);
    expect(m.map((x) => x.text)).toEqual(["The writing round started", "The writing round ended", "The first vote"]);
    expect(m[2].where).toBeCloseTo(25 / 48);
    expect(momentNear(m, span, 25_400)?.text).toBe("The first vote");
    expect(momentNear(m, span, 27_000)).toBeNull();
  });

  it("counts the cards and the people on the board at a moment", () => {
    const list = [card("a", 1000), card("b", 2000, asha), card("c", 3000), vote("v", "a", 2500)];
    expect(tallyAt(list, 2500)).toEqual({ cards: 2, people: 2 });
    expect(tallyAt(list, 500)).toEqual({ cards: 0, people: 0 });
  });

  it("says where you are in plain words, short and spoken", () => {
    const span = { from: 0, to: 4 * 60 * 60_000 };
    expect(sinceText(span, 0)).toBe("The start");
    expect(sinceText(span, 30_000)).toBe("Under a minute in");
    expect(sinceText(span, 12 * 60_000 + 5000)).toBe("12 min in");
    expect(sinceText(span, 65 * 60_000)).toBe("1 h 5 min in");
    expect(sinceText(span, 120 * 60_000)).toBe("2 h in");
    expect(sinceText(span, span.to)).toBe("Now");
    expect(spokenText(span, 60_000, { cards: 1, people: 1 }, null)).toBe("1 minute in. 1 card from 1 person.");
    expect(spokenText(span, 61 * 60_000, { cards: 9, people: 3 }, { at: 0, where: 0, text: "The first vote" }))
      .toBe("1 hour 1 minute in. 9 cards from 3 people. The first vote.");
    expect(spokenText(span, span.to, { cards: 0, people: 0 }, null)).toBe("Now. No cards yet.");
  });

  it("turns a moment into a place on the line and back", () => {
    const span = { from: 1000, to: 3000 };
    expect(placeOf(span, 2000)).toBe(0.5);
    expect(placeOf(span, 0)).toBe(0);
    expect(timeAt(span, 0.25)).toBe(1500);
    expect(timeAt(span, 2)).toBe(3000);
  });
});
