// Wrap-up (Labs): the pure rules behind the end of a session. Credits only for what is still on the board, a podium
// that never leaks hidden votes, what happens next by the session's kind, and the board's story in time.
import { describe, expect, it } from "vitest";
import { boardOf, veil, voteId, type Entry, type Item } from "../src/model";
import {
  checklistText, creditsOf, creditsText, durationText, fillAt, fillLine, fillOf, madeByText, nextStepsOf, podiumOf, ROLE, whoText,
  wrapUpLab, wrapUpShownKey,
} from "../src/wrapUp";

const T0 = 1_700_000_000_000;
const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("missing"); return x; };
const asha = { id: "a", name: "Asha" }, ben = { id: "b", name: "Ben" }, cy = { id: "c", name: "Cy" };
const card = (id: string, by: { id: string; name: string }, lane: string, at: number, extra: Partial<Extract<Item, { t: "card" }>> = {}): Entry<Item> =>
  ({ id, value: { t: "card", text: `Card ${id}`, lane, by, at: T0 + at, ...extra } });
const vote = (c: string, by: { id: string; name: string }, at: number): Entry<Item> => ({ id: voteId(c, by.id), value: { t: "vote", card: c, by, at: T0 + at } });
const react = (c: string, by: { id: string; name: string }, at: number): Entry<Item> => ({ id: `r:${c}:${by.id}`, value: { t: "react", card: c, kind: "love", by, at: T0 + at } as Item });

const entries: Entry<Item>[] = [
  card("1", asha, "ideas", 0),
  card("2", ben, "ideas", 60_000),
  card("3", asha, "shortlist", 120_000),
  card("4", cy, "decided", 180_000),
  card("5", asha, "decided", 240_000, { label: "action" }),
  vote("2", asha, 300_000), vote("2", cy, 310_000), vote("1", ben, 320_000), vote("2", ben, 330_000),
  vote("4", asha, 340_000), vote("1", cy, 350_000),
  react("2", cy, 360_000),
  // A vote for a card that is gone is nobody's credit.
  vote("gone", cy, 370_000),
];
const board = boardOf(entries, "brainstorm", "a");

describe("a session of one", () => {
  it("credits the one person once: who hosts on this device alone is who wrote the cards", () => {
    const me = { id: "me", name: "You" };
    const mine = [card("1", me, "ideas", 0)];
    const all = creditsOf(mine, boardOf(mine, "brainstorm", "me"), { veiled: false, host: { id: "local", name: "" } });
    expect(all.map((c) => [c.id, c.name])).toEqual([["me", "You"]]);
    expect(all[0]?.roles).toContain(ROLE.host);
    expect(madeByText(all)).toBe("Made by You");
  });
});

describe("the switch", () => {
  it("is on only when the setting is exactly true", () => {
    expect(wrapUpLab({ labsWrapUp: true })).toBe(true);
    expect(wrapUpLab({ labsWrapUp: "true" })).toBe(false);
    expect(wrapUpLab(undefined)).toBe(false);
    expect(wrapUpShownKey("s1")).toBe("creative.wrapup.shown.s1");
  });
});

describe("the numbers", () => {
  it("says how long in plain words", () => {
    expect(durationText(20_000)).toBe("Under a minute");
    expect(durationText(47 * 60_000)).toBe("47 min");
    expect(durationText(65 * 60_000)).toBe("1 hr 5 min");
    expect(durationText(120 * 60_000)).toBe("2 hr");
    expect(durationText(-1)).toBe("");
  });
});

describe("the podium", () => {
  it("puts the three cards with the most votes in order, the earlier card first on a tie", () => {
    const p = podiumOf(board, false);
    expect(p.map((x) => [x.place, x.id, x.votes])).toEqual([[1, "2", 3], [2, "1", 2], [3, "4", 1]]);
    expect(p[0]).toMatchObject({ by: "Ben", lane: "Ideas" });
  });
  it("is empty while the votes are hidden", () => {
    expect(podiumOf(veil(board), true)).toEqual([]);
  });
});

describe("the credits", () => {
  it("credits everyone for what is still on the board, with what stands out said of one person only", () => {
    const credits = creditsOf(entries, board, { veiled: false, host: asha });
    expect(credits.map((c) => c.name)).toEqual(["Asha", "Cy", "Ben"]);
    const [a, c, b] = credits;
    expect(a).toMatchObject({ cards: 3, votes: 2, line: "3 cards · 2 votes" });
    expect(a?.roles).toEqual([ROLE.host, ROLE.first, ROLE.most]);
    expect(b?.roles).toEqual([ROLE.top]);
    expect(c).toMatchObject({ cards: 1, votes: 2, reactions: 1, line: "1 card · 2 votes · 1 reaction" });
    expect(madeByText(credits)).toBe("Made by 3 people");
    expect(creditsText(credits)).toContain("- Ben: 1 card · 2 votes (Wrote the card with the most votes)");
  });

  it("says only that someone voted, and names no top card, while the votes are hidden", () => {
    const credits = creditsOf(entries, veil(board), { veiled: true, host: null });
    expect(credits.find((c) => c.name === "Ben")).toMatchObject({ line: "1 card · Voted", roles: [] });
    expect(credits.flatMap((c) => c.roles)).not.toContain(ROLE.top);
  });

  it("counts the kudos each person was given, and names someone thanked who left nothing else", () => {
    const kd = (id: string, to: { id: string; name: string }): Entry<Item> => ({ id: `kd:${id}`, value: { t: "kudos", to, by: asha, at: T0 + 500_000, stamp: "thanks" } } as Entry<Item>);
    const credits = creditsOf([...entries, kd("1", { id: "b", name: "Ben" }), kd("2", { id: "b", name: "Ben" }), kd("3", { id: "z", name: "Zoe" })], board, { veiled: false, host: asha });
    expect(credits.find((c) => c.name === "Ben")?.line).toBe("1 card · 2 votes · 2 kudos");
    expect(credits.at(-1)).toMatchObject({ name: "Zoe", line: "1 kudos" });
    expect(madeByText(credits)).toBe("Made by 4 people");
  });

  it("credits an app that wrote cards after the people", () => {
    const withApp = [...entries, { id: "app1", value: { t: "card", text: "What changed in Builder", lane: "ideas", at: T0 + 400_000, fromApp: { app: "builder", at: T0 } } } as Entry<Item>];
    const credits = creditsOf(withApp, boardOf(withApp, "brainstorm", "a"), { veiled: false });
    expect(credits[credits.length - 1]).toMatchObject({ name: "Builder", app: "builder", roles: [ROLE.app] });
    expect(madeByText(credits.slice(0, 2))).toBe("Made by Asha and Cy");
  });
});

describe("what happens next", () => {
  it("takes the kind's own lane first, then cards labelled Action, most votes first", () => {
    const next = nextStepsOf(board, "brainstorm", false);
    expect(next.lane).toBe("Decided");
    expect(next.steps.map((s) => s.id)).toEqual(["4", "5"]);
    expect(next.steps[0]?.votes).toBe(1);
    expect(checklistText("Offsite", next.steps)).toBe("## Next steps from Offsite\n\n- [ ] Card 4\n- [ ] Card 5\n");
  });
  it("puts the action items first, with who and by when, and each card once", () => {
    const next = nextStepsOf(board, "brainstorm", false, undefined, [
      { card: "4", text: "Card 4", owner: { id: "b", name: "Ben" }, due: "2027-01-03" }, { card: "1", text: "Card 1", owner: null, due: null }]);
    expect(next.steps.map((s) => s.id)).toEqual(["4", "1", "5"]);
    expect(next.steps.map(whoText)).toEqual(["Ben, by Jan 3", "No one yet", ""]);
    expect(checklistText("Offsite", next.steps)).toContain("- [ ] Card 4 (Ben, by Jan 3)\n- [ ] Card 1 (No one yet)\n- [ ] Card 5\n");
  });
  it("keeps the written order and no counts while the votes are hidden", () => {
    const next = nextStepsOf(veil(board), "brainstorm", true);
    expect(next.steps.map((s) => s.votes)).toEqual([0, 0]);
  });
});

describe("how it filled up", () => {
  it("tells the board's story in time, with moments to jump to", () => {
    const fill = must(fillOf(entries, board, { veiled: false, start: T0 - 60_000, end: T0 + 600_000 }));
    expect(fill.start).toBe(T0 - 60_000);
    expect(fill.end).toBe(T0 + 600_000);
    expect(fill.tiles).toHaveLength(5);
    expect(fill.events.filter((e) => e.kind === "vote")).toHaveLength(6);
    expect(Math.max(...fill.rhythm)).toBe(1);
    expect(fill.moments.map((m) => m.key)).toEqual(["first", "last", "firstVote", "busiest", "lead"]);
    expect(fill.moments.find((m) => m.key === "lead")?.text).toBe("“Card 2” took the lead");
    const mid = fillAt(fill, T0 + 125_000);
    expect([mid.cardCount, mid.voteCount]).toEqual([3, 0]);
    const clock = (at: number) => `t${(at - T0) / 1000}`;
    expect(fillLine(fill, T0 + 125_000, clock)).toBe("t120 · Asha wrote “Card 3” · 3 cards so far");
    expect(fillLine(fill, T0 + 310_000, clock)).toBe("t310 · Cy voted · 5 cards and 2 votes so far");
    expect(fillLine(fill, T0 - 60_000, clock)).toBe("t-60 · Nothing on the board yet");
  });
  it("leaves every vote out while they are hidden, and is nothing for an empty board", () => {
    const fill = must(fillOf(entries, veil(board), { veiled: true }));
    expect(fill.events.every((e) => e.kind === "card")).toBe(true);
    expect(fill.moments.some((m) => m.key === "firstVote" || m.key === "lead")).toBe(false);
    expect(fillOf([], boardOf([], "brainstorm", "a"), { veiled: false })).toBeNull();
  });
});
