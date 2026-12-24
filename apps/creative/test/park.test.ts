// Parking lot (Labs): which cards are parked, how their tickets are numbered, and the words the session hears.
import { describe, expect, it } from "vitest";
import { itemProblem, validEntry, type Entry, type Item } from "../src/model";
import { backSaid, drawOne, lastCall, lastCallText, laneTitle, parkedSummary, parkedText, parkId, parkLab, parkSaid, ticketNo, ticketsOf, withoutParked } from "../src/park";
import { takenUp } from "../src/sessionInStep";

const by = { id: "me", name: "Rico" };
const ben = { id: "ben", name: "Ben" };
const card = (id: string, text: string, lane = "ideas", at = 1): Entry<Item> => ({ id, value: { t: "card", text, lane, by, at } });
const park = (cardId: string, at: number, who = by): Entry<Item> => ({ id: parkId(cardId), value: { t: "park", card: cardId, by: who, at } });
const lanes = [{ id: "ideas", title: "Ideas", add: "", hint: "" }, { id: "next", title: "Next steps", add: "", hint: "" }];

describe("parking lot", () => {
  it("is on only when the setting is exactly true", () => {
    expect(parkLab({ labsPark: true })).toBe(true);
    expect(parkLab({ labsPark: "true" })).toBe(false);
    expect(parkLab(undefined)).toBe(false);
  });

  it("numbers tickets in the order cards were parked, and drops a parking whose card is gone", () => {
    const list = [card("c1", "One"), card("c2", "Two", "next"), park("c2", 10, ben), park("c1", 20), park("gone", 5)];
    const t = ticketsOf(list);
    expect(t.map((x) => [x.id, x.no, x.by])).toEqual([["c2", 1, "Ben"], ["c1", 2, "Rico"]]);
    expect(withoutParked(list, t).map((e) => e.id)).toEqual(["p:c2", "p:c1", "p:gone"]);
  });

  it("gives back the same list when nothing is parked", () => {
    const list = [card("c1", "One")];
    expect(withoutParked(list, ticketsOf(list))).toBe(list);
  });

  it("keeps a parking only in its card's own place", () => {
    expect(validEntry(parkId("c1"), { t: "park", card: "c1", by, at: 1 })).toBeNull();
    expect(validEntry("p:other", { t: "park", card: "c1", by, at: 1 })).toBe("A parked card has its own place in a session.");
    expect(itemProblem({ t: "park", card: "c1", by, at: 1, extra: 1 })).toBe("The parked card cannot be read.");
    expect(itemProblem({ t: "park", card: "", by, at: 1 })).toBe("The parking does not say which card it is for.");
    expect(itemProblem({ t: "park", card: "c1", at: 1 })).toBe("The card does not say who wrote it.");
  });

  it("counts a parked card as taken up by people", () => {
    expect(takenUp([park("c1", 1)], "c1")).toBe(true);
  });

  it("says it in plain words", () => {
    expect(ticketNo(3)).toBe("No. 03");
    expect(ticketNo(12)).toBe("No. 12");
    expect(parkedText(1)).toBe("1 card parked");
    expect(parkedText(4)).toBe("4 cards parked");
    expect(parkSaid("Weekly   demo", 3)).toBe("Parked: Weekly demo. 3 cards parked.");
    expect(backSaid({ no: 2, card: { t: "card", text: "Weekly demo", lane: "ideas", by, at: 1 } }, "Ideas")).toBe("No. 02 is back in Ideas: Weekly demo.");
    expect(lastCallText(1)).toBe("The session ends soon. 1 card is still parked.");
    expect(lastCallText(2)).toBe("The session ends soon. 2 cards are still parked.");
    expect(laneTitle(lanes, "next")).toBe("Next steps");
    expect(laneTitle(lanes, "elsewhere")).toBe("Ideas");
  });

  it("knows the session's last minutes", () => {
    expect(lastCall(undefined, 0)).toBe(false);
    expect(lastCall(10 * 60_000, 0)).toBe(false);
    expect(lastCall(10 * 60_000, 6 * 60_000)).toBe(true);
    expect(lastCall(10 * 60_000, 10 * 60_000)).toBe(false);
  });

  it("draws one ticket at random, and none from an empty lot", () => {
    expect(drawOne(["a", "b", "c"], () => 0.5)).toBe("b");
    expect(drawOne(["a", "b", "c"], () => 0.999999)).toBe("c");
    expect(drawOne([], () => 0.5)).toBeNull();
  });

  it("lists parked cards in the summary under their own heading", () => {
    const t = ticketsOf([card("c1", "One\nmore", "next"), park("c1", 1)]);
    expect(parkedSummary(t, lanes)).toBe("\n## Parked for later\n\n- One more (Next steps)\n");
    expect(parkedSummary([], lanes)).toBe("");
  });
});
