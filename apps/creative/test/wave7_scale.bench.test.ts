import { describe, expect, it } from "vitest";
import { boardOf, removalOf, type Entry, type Item } from "../src/model";

function makeSessionEntries(cardCount: number, votesPerCard: number): Entry<Item>[] {
  const lanes = ["ideas", "questions", "next"] as const;
  const entries: Entry<Item>[] = [];
  const laneOf = (c: number) => {
    const lane = lanes[c % lanes.length];
    if (lane === undefined) throw new Error(`no lane for card ${c}`);
    return lane;
  };
  for (let c = 0; c < cardCount; c++) {
    const cid = `c_${c}`;
    entries.push({
      id: cid,
      value: {
        t: "card",
        lane: laneOf(c),
        text: `Live brainstorm card #${c} from massive session`,
        by: { id: `u_${c % 50}`, name: `User ${c % 50}` },
        at: 1_730_000_000_000 + c * 10,
      },
    });
    for (let v = 0; v < votesPerCard; v++) {
      const uid = `u_${(c + v) % 200}`;
      entries.push({
        id: `v_${cid}_${uid}`,
        value: {
          t: "vote",
          card: cid,
          by: { id: uid, name: `User ${uid}` },
          at: 1_730_000_100_000 + c * 10 + v,
        },
      });
    }
  }
  return entries;
}

describe("Wave 7 Creative ultra-scale boardOf and removalOf benchmark", () => {
  it("benchmarks boardOf x 50 calls and removalOf x 200 calls on a 2,000-entry session", () => {
    const entries = makeSessionEntries(400, 4); // 400 cards + 1,600 votes = 2,000 entries

    const tBoard0 = performance.now();
    let totalCards = 0;
    for (let i = 0; i < 50; i++) {
      const b = boardOf(entries, "brainstorm", "u_1", true);
      totalCards = b.cards;
    }
    const boardAvgMs = (performance.now() - tBoard0) / 50;

    const tRem0 = performance.now();
    let remTotal = 0;
    for (let i = 0; i < 200; i++) {
      remTotal += removalOf(entries, `c_${i}`).length;
    }
    const remAvgUs = ((performance.now() - tRem0) * 1000) / 200;

    console.log(
      `[WAVE7 GUARD creative 2000 entries] boardOfAvg=${boardAvgMs.toFixed(3)}ms (cards=${totalCards}) | removalOfAvg=${remAvgUs.toFixed(1)}us (totalOps=${remTotal})`,
    );
    expect(totalCards).toBe(400);
    expect(remTotal).toBe(1000);
    // Repeat boardOf on same entries array must return cached Board reference in O(1)
    expect(boardOf(entries, "brainstorm", "u_1", true)).toBe(boardOf(entries, "brainstorm", "u_1", true));
    // Permanent Wave 7 regression guards (baseline was boardOfAvg=2.132ms, removalOfAvg=40.4us):
    expect(boardAvgMs).toBeLessThan(0.5);
    expect(remAvgUs).toBeLessThan(20);
  });
});
