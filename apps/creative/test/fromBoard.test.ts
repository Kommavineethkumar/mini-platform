// The board comes back (Trail, Labs; src/fromBoard.ts). What changed on the board a session was put on, worked out by words
// against the session's own cards: stickies added in its frames, and cards moved from one frame to another. Brought in as one
// step that can be taken back. What this device remembers is the card words it has seen (hashed) and what was set aside.
import { CARD_ID } from "../src/landing";
import { describe, expect, it } from "vitest";
import type { WorkBoardNote } from "@mini/sdk";
import {
  BOARD_BACK_LIMITS, boardBackPlan, boardBackWords, bringInOps, keepBoardBack, moveKey, readBoardBack, seenKey, sessionCardsOf, takeBackOps, wordsKey,
} from "../src/fromBoard";
import type { Card, Item } from "../src/model";

const ME = { id: "u1", name: "Asha" };
const note = (id: string, text: string, lane: string, at: number): WorkBoardNote => ({ id, text, lane, at });
const card = (text: string, lane: string, extra: Partial<Card> = {}): Card => ({ t: "card", text, lane, by: ME, at: 1, ...extra });
const cards = [{ id: "c1", text: "Free trial for teams", lane: "ideas" }, { id: "c2", text: "Pricing page", lane: "ideas" }];

describe("what changed on the board", () => {
  it("a sticky no card has is new, in the lane its frame is named for; a card in another frame moved there", () => {
    const plan = boardBackPlan([
      note("n1", "free trial  for teams", "Ideas", 10),
      note("n2", "Pricing page", "Shortlist", 20),
      note("n3", "Ask the shop", "Ideas", 30),
      note("n4", "Partner with schools", "Decided", 5),
    ], cards, "brainstorm");
    expect(plan.added).toEqual([
      { note: "n3", text: "Ask the shop", lane: "ideas", laneTitle: "Ideas" },
      { note: "n4", text: "Partner with schools", lane: "decided", laneTitle: "Decided" },
    ]);
    expect(plan.moved).toEqual([{ key: moveKey("n2", "shortlist"), card: "c2", text: "Pricing page", from: "ideas", to: "shortlist", toTitle: "Shortlist" }]);
    expect(boardBackWords(plan)).toBe("2 new cards and 1 card moved");
    expect(boardBackWords({ added: plan.added.slice(0, 1), moved: [] })).toBe("1 new card");
    expect(boardBackWords({ added: [], moved: [...plan.moved, ...plan.moved] })).toBe("2 cards moved");
  });

  it("nothing changed: the same words in the same frames; the board's cut words still match a long card", () => {
    const long = "w".repeat(400);
    const plan = boardBackPlan([note("n1", "Free trial for teams", "Ideas", 1), note("n2", `${"w".repeat(299)}…`, "Ideas", 2)], [...cards, { id: "c3", text: long, lane: "ideas" }], "brainstorm");
    expect(plan).toEqual({ added: [], moved: [] });
  });

  it("a renamed frame brings its new stickies into the first lane, and moves nothing; the same words twice come once", () => {
    const plan = boardBackPlan([note("n1", "Pricing page", "Maybe later", 1), note("n2", "Ask the shop", "Maybe later", 2), note("n3", "Ask the shop", "Ideas", 3)], cards, "brainstorm");
    expect(plan.moved).toEqual([]);
    expect(plan.added).toEqual([{ note: "n2", text: "Ask the shop", lane: "ideas", laneTitle: "Ideas" }]);
  });

  it("two cards alike, one moved, is one move; a card that stayed is matched first", () => {
    const twins = [{ id: "a", text: "Same", lane: "ideas" }, { id: "b", text: "Same", lane: "ideas" }];
    const plan = boardBackPlan([note("n1", "Same", "Ideas", 1), note("n2", "Same", "Decided", 2)], twins, "brainstorm");
    expect(plan.added).toEqual([]);
    expect(plan.moved.map((m) => [m.card, m.to])).toEqual([["b", "decided"]]);
  });

  it("what the session had (deleted or rewritten here) and what was set aside are not offered again", () => {
    const notes = [note("n1", "Old words", "Ideas", 1), note("n2", "Pricing page", "Shortlist", 2), note("n3", "Set aside", "Ideas", 3)];
    const plan = boardBackPlan(notes, cards, "brainstorm", { seen: new Set([seenKey("old  WORDS")]), aside: new Set([moveKey("n2", "shortlist"), "n3"]) });
    expect(plan).toEqual({ added: [], moved: [] });
    // Moved again, to another lane: offered again.
    expect(boardBackPlan([note("n2", "Pricing page", "Decided", 4)], cards, "brainstorm", { seen: new Set(), aside: new Set([moveKey("n2", "shortlist")]) }).moved).toHaveLength(1);
  });

  it("the session's cards are people's cards only, never one an app wrote", () => {
    const entries = [
      { id: "c1", value: card("Mine", "ideas") },
      { id: "c2", value: card("What changed in Tally", "ideas", { by: undefined, fromApp: { app: "builder", at: 1 } }) },
      { id: "v1", value: { t: "vote", card: "c1", by: ME } },
    ];
    expect(sessionCardsOf(entries)).toEqual([{ id: "c1", text: "Mine", lane: "ideas" }]);
    expect(wordsKey("  Hello\n  World… ")).toBe("hello world");
  });
});

describe("bringing it in, as one step", () => {
  const plan = boardBackPlan([note("n1", "Ask the shop", "Ideas", 1), note("n2", "Pricing page", "Shortlist", 2), note("n3", "Later", "Ideas", 3)], cards, "brainstorm");
  const room = new Map<string, Item>([["c1", card("Free trial for teams", "ideas")], ["c2", card("Pricing page", "ideas", { label: "idea" })]]);
  let n = 0;
  const newId = () => `new${++n}`;

  it("writes the ticked new cards (by whoever brings them in, in the board's order) and moves; the way back undoes exactly that", () => {
    const out = bringInOps(plan, new Set(["n1", moveKey("n2", "shortlist")]), (id) => room.get(id), ME, 100, newId);
    expect(out.ops).toEqual([
      { op: "set", id: "new1", value: { t: "card", text: "Ask the shop", lane: "ideas", by: ME, at: 100 } },
      { op: "set", id: "c2", value: card("Pricing page", "shortlist", { label: "idea" }), base: card("Pricing page", "ideas", { label: "idea" }) },
    ]);
    expect([out.added.map((c) => c.id), out.moved.map((m) => m.card)]).toEqual([["new1"], ["c2"]]);
    const after = new Map(room);
    for (const op of out.ops) if (op.op === "set") after.set(op.id, op.value);
    const now = { entries: () => [...after].map(([id, value]) => ({ id, value })), get: (id: string) => { const value = after.get(id); return value && { id, value }; } } as unknown as Parameters<typeof takeBackOps>[0];
    expect(takeBackOps(now, out, ME.id)).toEqual({ ops: [{ op: "del", id: "new1" }, { op: "set", id: "c2", value: card("Pricing page", "ideas", { label: "idea" }), base: card("Pricing page", "shortlist", { label: "idea" }) }], kept: 0 });
  });

  it("two people who bring in the same sticky at the same moment make one card, and it stays when one of them takes it back", () => {
    const amy = { id: "amy", name: "Amy" }, both = new Map(room);
    const mine = bringInOps(plan, new Set(["n1"]), (id) => both.get(id), ME, 100), hers = bringInOps(plan, new Set(["n1"]), (id) => both.get(id), amy, 101);
    for (const op of [...mine.ops, ...hers.ops]) if (op.op === "set") both.set(op.id, op.value);
    expect([...both.values()].filter((v) => v.t === "card" && v.text === "Ask the shop")).toHaveLength(1);
    expect(mine.added[0]?.id).toMatch(CARD_ID); // a link can lead to it
    const now = { entries: () => [...both].map(([id, value]) => ({ id, value })), get: (id: string) => { const value = both.get(id); return value && { id, value }; } } as unknown as Parameters<typeof takeBackOps>[0];
    expect(takeBackOps(now, mine, ME.id)).toEqual({ ops: [], kept: 1 });
  });

  it("a card someone moved or deleted here meanwhile is left as it is", () => {
    const moved = new Map(room);
    moved.set("c2", card("Pricing page", "decided"));
    expect(bringInOps(plan, new Set([moveKey("n2", "shortlist")]), (id) => moved.get(id), ME, 1, newId).ops).toEqual([]);
    expect(bringInOps(plan, new Set([moveKey("n2", "shortlist")]), () => undefined, ME, 1, newId).ops).toEqual([]);
  });
});

describe("what this device remembers", () => {
  it("reads strictly and keeps the newest sessions, each with a bounded list", () => {
    expect(readBoardBack(null).size).toBe(0);
    expect(readBoardBack({ sessions: [{ session: "s1", seen: ["a", 2], aside: "x" }, { session: "" }, null] }).get("s1")).toEqual({ seen: ["a"], aside: [] });
    let kept: unknown;
    for (let i = 0; i < BOARD_BACK_LIMITS.sessions + 3; i++) kept = keepBoardBack(kept, `s${i}`, ["a"], []);
    const all = readBoardBack(kept);
    expect(all.size).toBe(BOARD_BACK_LIMITS.sessions);
    expect(all.has("s0")).toBe(false);
    const big = keepBoardBack(kept, "s1", Array.from({ length: 700 }, (_, i) => `k${i}`), ["x", "x"]);
    expect(readBoardBack(big).get("s1")?.seen).toHaveLength(BOARD_BACK_LIMITS.seen);
    expect(readBoardBack(big).get("s1")?.aside).toEqual(["x"]);
    expect([...readBoardBack(big).keys()].at(-1)).toBe("s1");
  });
});
