// Find on the board (Labs): which cards a search finds and in what order, the people it names, the words it lights, and
// how the bar counts and steps. The switch is Creative's own setting, off by default.
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { boardOf, stackId, type Entry, type Item } from "../src/model";
import { countWords, FIND_SETTING, type FindHit, findHits, findLab, findWords, foldText, hitSaid, landedSaid, matchRanges, newHits, peopleFound, perLane, startAt, stepAt } from "../src/find";
import { stacksOf } from "../src/stacks";

const rico = { id: "me", name: "Rico" };
const ana = { id: "ana", name: "Ana Díaz" };
const card = (id: string, text: string, lane = "ideas", by = rico, at = 1, label?: "risk" | "idea"): Entry<Item> =>
  ({ id, value: { t: "card", text, lane, by, at, ...(label ? { label } : {}) } });
const board = (list: Entry<Item>[]) => boardOf(list, "brainstorm", rico.id);

describe("find, the switch", () => {
  it("is Creative's own setting, off by default", () => {
    const s = manifest.settings.find((x) => x.key === FIND_SETTING);
    expect(s).toMatchObject({ type: "boolean", default: false, title: "Labs: Find on the board" });
    expect(findLab({})).toBe(false);
    expect(findLab({ labsFind: "yes" })).toBe(false);
    expect(findLab({ labsFind: true })).toBe(true);
  });
});

describe("finding cards", () => {
  const list = [
    card("a", "Price the café plan", "ideas", rico, 1),
    card("b", "Ask Ana about pricing", "shortlist", rico, 2),
    card("c", "Weekly demo", "ideas", ana, 3, "risk"),
    card("d", "Ship it", "decided", rico, 4),
  ];

  it("folds case, accents and spaces", () => {
    expect(foldText("  Café   PLAN ")).toBe("cafe plan");
    expect(findWords("plan  Plan cafe")).toEqual(["plan", "cafe"]);
  });

  it("finds by words, in reading order, lane by lane", () => {
    expect(findHits(board(list), "pric").map((h) => h.id)).toEqual(["a", "b"]);
    expect(findHits(board(list), "cafe").map((h) => h.id)).toEqual(["a"]);
    expect(findHits(board(list), "   ")).toEqual([]);
  });

  it("finds by who wrote it, the label and the lane, and says when the words did not", () => {
    const byAna = findHits(board(list), "diaz");
    expect(byAna.map((h) => h.id)).toEqual(["c"]);
    expect(byAna[0]).toMatchObject({ by: "Ana Díaz", laneTitle: "Ideas", inText: false });
    expect(findHits(board(list), "risk").map((h) => h.id)).toEqual(["c"]);
    expect(findHits(board(list), "decided").map((h) => h.id)).toEqual(["d"]);
    expect(findHits(board(list), "ask ana")[0]?.inText).toBe(true);
  });

  it("needs every word, anywhere in the card", () => {
    expect(findHits(board(list), "plan price").map((h) => h.id)).toEqual(["a"]);
    expect(findHits(board(list), "plan demo")).toEqual([]);
  });

  it("finds a card tucked in a stack, with the stack's top card", () => {
    const stacked = [card("x", "Logo ideas"), card("y", "Logo colours"), { id: stackId("y"), value: { t: "stack", card: "y", onto: "x", by: rico, at: 5 } } as Entry<Item>];
    const b = board(stacked);
    const hits = findHits(b, "colours", stacksOf(stacked, b));
    expect(hits).toEqual([expect.objectContaining({ id: "y", top: "x" })]);
  });

  it("counts the matches in each lane", () => {
    const b = board(list);
    expect([...perLane(b, findHits(b, "i"))]).toEqual([["ideas", 2], ["shortlist", 1], ["decided", 1]]);
  });
});

describe("people a search names", () => {
  it("names writers and people here whose name holds the search, most cards first", () => {
    const list = [card("a", "One", "ideas", ana), card("b", "Two", "ideas", ana), card("c", "Three")];
    expect(peopleFound(board(list), ["Rico", "Anabel"], "an")).toEqual([{ name: "Ana Díaz", cards: 2 }, { name: "Anabel", cards: 0 }]);
    expect(peopleFound(board(list), [], "a")).toEqual([]);
    expect(peopleFound(board(list), [], "diaz")).toEqual([{ name: "Ana Díaz", cards: 2 }]);
  });
});

describe("lit words", () => {
  it("maps each word back to the text, accents and all, joining overlaps", () => {
    expect(matchRanges("Price the café plan", "cafe")).toEqual([[10, 14]]);
    expect(matchRanges("Plan a plan", "plan")).toEqual([[0, 4], [7, 11]]);
    expect(matchRanges("pricing", "pric icing")).toEqual([[0, 7]]);
    expect(matchRanges("anything", "")).toEqual([]);
  });
});

describe("the bar's count and steps", () => {
  const hits = [{ id: "a" }, { id: "b" }, { id: "c" }].map((h, i) => ({ ...h, lane: i, laneTitle: "Ideas", by: "Rico", inText: true }));

  it("starts at the match in view if it still matches", () => {
    expect(startAt(hits, "b")).toBe(1);
    expect(startAt(hits, "z")).toBe(0);
    expect(startAt([], null)).toBe(-1);
  });

  it("steps round the ends", () => {
    expect(stepAt(2, 3, 1)).toBe(0);
    expect(stepAt(0, 3, -1)).toBe(2);
    expect(stepAt(-1, 3, -1)).toBe(2);
    expect(stepAt(0, 0, 1)).toBe(-1);
  });

  it("says how many in a few words", () => {
    expect(countWords(-1, 0, false)).toBe("");
    expect(countWords(-1, 0, true)).toBe("No cards match");
    expect(countWords(-1, 1, true)).toBe("1 card");
    expect(countWords(1, 3, true)).toBe("2 of 3");
  });

  it("tells which cards just came to match", () => {
    expect(newHits(null, hits)).toEqual([]);
    expect(newHits(new Set(["a"]), hits)).toEqual(["b", "c"]);
    expect(landedSaid(1)).toBe("A new card matches");
    expect(landedSaid(2)).toBe("2 new cards match");
  });

  it("says where a match is as the view arrives", () => {
    expect(hitSaid({ ...(hits[0] as FindHit), top: "z" }, 0, 3, "Logo colours")).toBe("1 of 3, in Ideas, in a stack: Logo colours, by Rico");
  });
});
