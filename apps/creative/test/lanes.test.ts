// Your own lanes (laneItems.ts): what a session's lanes are, worked out from its room, and what each change writes.
import { describe, expect, it } from "vitest";
import { addLane, bringLaneBack, changeLane, laneCopies, laneEntryId, layoutOf, moveLane, newLaneId, removeLane, takerOf, LANE_LIMITS, type LaneWrite } from "../src/laneItems";
import { boardOf, LANES, storedCard, validItem, type Card, type Entry, type Item } from "../src/model";

const by = { id: "me", name: "Rico" };
const card = (id: string, lane: string, at = 1): Entry<Item> => ({ id, value: { t: "card", text: id, lane, by, at } });
/** The room after some writes. */
const withWrites = (entries: Entry<Item>[], ...writes: (LaneWrite | null)[]): Entry<Item>[] => {
  const m = new Map(entries.map((e) => [e.id, e.value]));
  for (const w of writes) if (w) { expect(validItem(w.id, w.value)).toBeNull(); m.set(w.id, w.value); }
  return [...m].map(([id, value]) => ({ id, value }));
};
const names = (e: Entry<Item>[]) => layoutOf(e, "brainstorm").lanes.map((l) => l.title);
const lay = (e: Entry<Item>[]) => layoutOf(e, "brainstorm");
const inLanes = (e: Entry<Item>[]) => Object.fromEntries(boardOf(e, "brainstorm", "me").lanes.map((l) => [l.lane.title, l.cards.map((c) => c.id)]));

describe("your own lanes", () => {
  it("leaves a session nobody changed as its kind has it, with the very same lanes", () => {
    expect(lay([card("a", "ideas")]).lanes).toBe(LANES.brainstorm);
    expect(lay([]).own).toBe(false);
  });
  it("renames and colours a lane, and keeps its id", () => {
    const e = withWrites([], changeLane(lay([]), "ideas", { title: "  Wild   thoughts " }, by, 5), );
    const f = withWrites(e, changeLane(lay(e), "ideas", { color: "teal" }, by, 6));
    expect(lay(f).lanes[0]).toEqual({ id: "ideas", title: "Wild thoughts", add: "Add to Wild thoughts", hint: "Cards for Wild thoughts go here.", color: "teal" });
    expect(changeLane(lay(f), "ideas", { title: "Wild thoughts" }, by, 7)).toBeNull();
    expect(changeLane(lay(f), "ideas", { title: "x".repeat(LANE_LIMITS.title + 1) }, by, 7)).toBeNull();
  });
  it("adds a lane where it was asked for, moves one, and keeps the order when there is no room between two", () => {
    let e = withWrites([], ...addLane(lay([]), { id: "own-aaaaaaa", title: "Later" }, by, 1, 1));
    expect(names(e)).toEqual(["Ideas", "Later", "Shortlist", "Decided"]);
    e = withWrites(e, ...moveLane(lay(e), "decided", 0, by, 2));
    expect(names(e)).toEqual(["Decided", "Ideas", "Later", "Shortlist"]);
    // The same gap, many times over: the numbers between two lanes run out, and every lane gets a fresh place.
    for (let i = 0; i < 90; i++) { const [, , last] = lay(e).lanes; e = withWrites(e, ...moveLane(lay(e), last?.id ?? "", 1, by, 3 + i)); expect(new Set(names(e)).size).toBe(4); expect(names(e)[0]).toBe("Decided"); }
    expect(moveLane(lay(e), "decided", 0, by, 200)).toEqual([]);
  });
  it("holds at most eight lanes", () => {
    let e: Entry<Item>[] = [];
    for (let i = 0; i < 9; i++) e = withWrites(e, ...addLane(lay(e), { id: `own-aaaaaa${i}`, title: `Lane ${i}` }, by, i));
    expect(names(e)).toHaveLength(8);
  });
  it("shows a removed lane's cards in the lane before it without writing them, and gives back the ones nobody moved", () => {
    const cards = [card("a", "ideas"), card("b", "shortlist"), card("c", "shortlist", 2)], b0 = cards[1]?.value;
    const to = takerOf(lay(cards), "shortlist")?.id ?? "";
    const gone = withWrites(cards, removeLane(lay(cards), "shortlist", to, by, 9));
    expect(inLanes(gone)).toEqual({ Ideas: ["a", "b", "c"], Decided: [] });
    const b = boardOf(gone, "brainstorm", "me").lanes[0]?.cards.find((c) => c.id === "b")?.card as Card;
    expect(b.lane).toBe("ideas");
    expect(storedCard(b)).toBe(b0);
    // Someone adds to it a moment too late, and moves one on.
    const late = withWrites([...gone.filter((e) => e.id !== "c"), card("c", "decided", 2), card("d", "shortlist", 12)]);
    expect(inLanes(late)).toEqual({ Ideas: ["a", "b", "d"], Decided: ["c"] });
    expect(inLanes(withWrites(late, bringLaneBack(lay(late), "shortlist", by, 13)))).toEqual({ Ideas: ["a"], Shortlist: ["b", "d"], Decided: ["c"] });
  });
  it("follows cards through lanes that were removed one after another, and always keeps a lane", () => {
    let e = [card("a", "decided")];
    e = withWrites(e, removeLane(lay(e), "decided", "shortlist", by, 1));
    e = withWrites(e, removeLane(lay(e), "shortlist", "ideas", by, 2));
    expect(inLanes(e)).toEqual({ Ideas: ["a"] });
    expect(takerOf(lay(e), "ideas")).toBeNull();
    // Two people take the last two off at the same moment, each into the other.
    const both = withWrites([card("a", "decided")], removeLane(lay([]), "ideas", "shortlist", by, 1), removeLane(lay([]), "shortlist", "ideas", by, 1), removeLane(lay([]), "decided", "shortlist", by, 1));
    expect(inLanes(both)).toEqual({ Ideas: ["a"] });
  });
  it("copies the lanes to another session, and none when they are the kind's own", () => {
    const e = withWrites([card("a", "ideas")], ...addLane(lay([]), { id: newLaneId(), title: "Later", color: "red" }, by, 1), removeLane(lay([]), "shortlist", "ideas", by, 1));
    const copy = laneCopies(e, "brainstorm", by, 5).map((w) => ({ id: w.id, value: w.value }));
    expect(names(copy)).toEqual(["Ideas", "Decided", "Later"]);
    expect(laneCopies([card("a", "ideas")], "brainstorm", by, 5)).toEqual([]);
  });
  it("refuses what is not a lane, and a lane in another place", () => {
    const v = { t: "lane", title: "A", color: "", pos: 1, gone: "", by, at: 1 } as const;
    expect(validItem(laneEntryId("ideas"), v)).toBeNull();
    for (const bad of [{ ...v, color: "mauve" }, { ...v, title: " " }, { ...v, pos: Number.NaN }, { ...v, gone: "nowhere" }, { ...v, gone: "ideas" }, { ...v, extra: 1 }]) expect(validItem(laneEntryId("ideas"), bad)).not.toBeNull();
    expect(validItem("elsewhere", v)).not.toBeNull();
    expect(validItem(laneEntryId("kitchen"), v)).not.toBeNull();
    expect(validItem(laneEntryId("ideas"), card("a", "ideas").value)).not.toBeNull();
  });
});
