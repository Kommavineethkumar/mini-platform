// Several votes on a card (Labs): a person's votes on a card are one stored vote with a count, up to 3, counted the
// same with the lab on or off; the helpers say what the buttons do.
import { describe, expect, it } from "vitest";
import { addVoteLabel, canAddVote, coinsLab, coinsSaid, mineOn, voteLabel, yourVotesText } from "../src/coins";
import { catchUpOf } from "../src/catchUp";
import { boardOf, itemProblem, veil, VOTE_STACK_MAX, votesLeft, votesUsed, type Item } from "../src/model";

const me = { id: "me", name: "Rico" };
const cardIn = (b: ReturnType<typeof boardOf>, id: string) => {
  const c = b.lanes.flatMap((l) => l.cards).find((x) => x.id === id);
  if (!c) throw new Error(`no card ${id}`);
  return c;
};
const ben = { id: "ben", name: "Ben" };
type E = { id: string; value: Item };
const card = (id: string, text: string, at: number): E => ({ id, value: { t: "card", text, lane: "ideas", by: me, at } as Item });
const vote = (card: string, by: typeof me, at: number, n?: number): E => ({ id: `v:${card}:${by.id}`, value: (n === undefined ? { t: "vote", card, by, at } : { t: "vote", card, by, at, n }) as Item });

describe("a vote's count", () => {
  it("takes 1 to 3, or none", () => {
    expect(itemProblem({ t: "vote", card: "c1", by: me, at: 1 })).toBeNull();
    for (const n of [1, 2, 3]) expect(itemProblem({ t: "vote", card: "c1", by: me, at: 1, n })).toBeNull();
    for (const n of [0, 4, 1.5, "2", -1]) expect(itemProblem({ t: "vote", card: "c1", by: me, at: 1, n })).toBe(`Put between 1 and ${VOTE_STACK_MAX} votes on a card.`);
  });

  it("counts on the board, once per person, with what each put on", () => {
    const b = boardOf([card("c1", "Weekly demo", 1), card("c2", "Cake", 2), vote("c1", me, 3, 3), vote("c1", ben, 4), vote("c2", ben, 5, 2)], "brainstorm", "me");
    const c1 = cardIn(b, "c1");
    const c2 = cardIn(b, "c2");
    expect(c1.votes).toBe(4);
    expect(c1.voters).toEqual(["Rico", "Ben"]);
    expect(c1.mine).toBe(true);
    expect(c1.mineN).toBe(3);
    expect(c2.votes).toBe(2);
    expect(c2.mineN).toBeUndefined();
    expect(b.votes).toBe(6);
  });

  it("goes by votes when sorted by them", () => {
    const b = boardOf([card("c1", "A", 1), card("c2", "B", 2), vote("c1", me, 3), vote("c1", ben, 4), vote("c2", ben, 5, 3)], "brainstorm", "me", true);
    expect((b.lanes[0]?.cards ?? []).map((c) => c.id)).toEqual(["c2", "c1"]);
  });

  it("spends a person's votes as many as they put on", () => {
    const b = boardOf([card("c1", "A", 1), card("c2", "B", 2), vote("c1", me, 3, 2), vote("c2", me, 4)], "brainstorm", "me");
    expect(votesUsed(b)).toBe(3);
    expect(votesLeft(b, { votes: 5, hidden: false })).toBe(2);
    expect(votesLeft(b, { votes: 3, hidden: false })).toBe(0);
  });

  it("keeps only this person's count while the votes are hidden", () => {
    const b = veil(boardOf([card("c1", "A", 1), vote("c1", me, 3, 2), vote("c1", ben, 4, 3)], "brainstorm", "me"));
    const c1 = cardIn(b, "c1");
    expect(c1.votes).toBe(0);
    expect(c1.voters).toEqual([]);
    expect(c1.mineN).toBe(2);
    expect(votesUsed(b)).toBe(2);
  });

  it("counts each vote in catch-up", () => {
    const entries = [card("c1", "A", 1), vote("c1", ben, 10, 3)];
    const b = boardOf(entries, "brainstorm", "me");
    const got = catchUpOf(entries, b, "me", 5, false);
    expect(got?.voteCount).toBe(3);
    expect(got?.votes.get("c1")).toBe(3);
  });
});

describe("the helpers", () => {
  it("reads the setting", () => {
    expect(coinsLab({ labsCoins: true })).toBe(true);
    expect(coinsLab({ labsCoins: "yes" })).toBe(false);
    expect(coinsLab(null)).toBe(false);
  });

  it("knows how many of mine are on a card", () => {
    expect(mineOn({ mine: false })).toBe(0);
    expect(mineOn({ mine: true })).toBe(1);
    expect(mineOn({ mine: true, mineN: 3 })).toBe(3);
  });

  it("adds only with a limit, votes left, a vote already given and room for more", () => {
    const limit = { votes: 5, hidden: false };
    expect(canAddVote({ mine: true }, limit, 2)).toBe(true);
    expect(canAddVote({ mine: true, mineN: 2 }, limit, 1)).toBe(true);
    expect(canAddVote({ mine: true, mineN: 3 }, limit, 2)).toBe(false);
    expect(canAddVote({ mine: true }, limit, 0)).toBe(false);
    expect(canAddVote({ mine: false }, limit, 2)).toBe(false);
    expect(canAddVote({ mine: true }, { votes: 0, hidden: false }, null)).toBe(false);
  });

  it("says what the buttons do in plain words", () => {
    expect(voteLabel(0, "Cake", "2 votes")).toBe("Vote for Cake, 2 votes");
    expect(voteLabel(1, "Cake", "2 votes")).toBe("Take back your vote for Cake, 2 votes");
    expect(voteLabel(3, "Cake", "4 votes")).toBe("Take back one of your 3 votes for Cake, 4 votes");
    expect(addVoteLabel(2, "Cake")).toBe("Put another vote on Cake, you have 2 on it");
    expect(yourVotesText(1)).toBe("1 of your votes");
    expect(yourVotesText(2)).toBe("2 of your votes");
    expect(coinsSaid(0, "Cake")).toBe("Took back your vote for Cake");
    expect(coinsSaid(1, "Cake")).toBe("1 of your votes is on Cake");
    expect(coinsSaid(3, "Cake")).toBe("3 of your votes are on Cake");
  });
});
