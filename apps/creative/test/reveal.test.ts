// Reveal together (Labs): who is writing, "I'm done", the shared count and the cards written apart that say the same thing,
// as pure functions.
import { describe, expect, it } from "vitest";
import { itemProblem, type Entry, type Item } from "../src/model";
import {
  allDone, countAt, COUNT_MS, DRAFT_KEY, draftOf, draftPeople, echoesOf, echoesSaid, echoText, endSoon, finisherOf, ghostText,
  personText, revealLab, stripText, writingByLane, type Draft, type Echo,
} from "../src/reveal";
import type { Round } from "../src/round";

/** The first echo, or a failing test. */
const first = (e: readonly Echo[]): Echo => { const x = e[0]; if (!x) throw new Error("no echo"); return x; };

const me = { id: "me", name: "Rico" };
const ben = { id: "ben", name: "Ben" };
const asha = { id: "asha", name: "Asha" };
const round: Round = { t: "round", starts: 1000, ends: 61_000, by: me, at: 1000 };
const shared = (d: Draft | Record<string, unknown>) => ({ [DRAFT_KEY]: d });
const card = (id: string, by: typeof me | undefined, text: string, at: number, lane = "ideas"): Entry<Item> =>
  ({ id, value: by ? { t: "card", text, lane, by, at } : { t: "card", text, lane, at, fromApp: { app: "builder", at } } });

describe("reveal together", () => {
  it("is on only when the setting is exactly true", () => {
    expect(revealLab({ labsReveal: true })).toBe(true);
    expect(revealLab({ labsReveal: 1 })).toBe(false);
    expect(revealLab(null)).toBe(false);
  });

  it("reads what a window shares strictly", () => {
    expect(draftOf(shared({ r: 1000, lane: "ideas", done: false }))).toEqual({ r: 1000, lane: "ideas", done: false });
    expect(draftOf(shared({ r: 1000, lane: null, done: true }))).toEqual({ r: 1000, lane: null, done: true });
    expect(draftOf(shared({ r: -1, lane: null, done: true }))).toBeNull();
    expect(draftOf(shared({ r: 1000, lane: "", done: false }))).toBeNull();
    expect(draftOf(shared({ r: 1000, lane: "x".repeat(41), done: false }))).toBeNull();
    expect(draftOf(shared({ r: 1000, lane: null, done: "yes" }))).toBeNull();
    expect(draftOf({ other: 1 })).toBeNull();
    expect(draftOf(undefined)).toBeNull();
  });

  it("shows who is writing, where and who is done, and counts another round's state as quiet", () => {
    const people = draftPeople([
      { id: "ben", name: "Ben", hue: 2, live: shared({ r: 1000, lane: "ideas", done: false }) },
      { id: "asha", name: "Asha", hue: 3, live: shared({ r: 1000, lane: null, done: true }) },
      { id: "kim", name: "Kim", hue: 4, live: shared({ r: 50, lane: "ideas", done: false }) },
      { id: "me", name: "Rico", hue: 1 },
    ], me, { r: 1000, lane: "shortlist", done: false }, round);
    expect(people.map((p) => [p.id, p.state, p.lane, p.me])).toEqual([
      ["me", "writing", "shortlist", true], ["ben", "writing", "ideas", false], ["asha", "done", null, false], ["kim", "quiet", null, false],
    ]);
    expect(people[0]?.hue).toBeNull();
    expect([...writingByLane(people)]).toEqual([["ideas", 1]]);
    expect(stripText(people)).toBe("2 writing · 1 of 4 done");
    expect(people.map(personText).slice(0, 2)).toEqual(["You: writing", "Ben: writing"]);
  });

  it("counts a person with two windows once, writing over done", () => {
    const people = draftPeople([
      { id: "ben", name: "Ben", hue: 2, live: shared({ r: 1000, lane: null, done: true }) },
      { id: "ben", name: "Ben", hue: 2, live: shared({ r: 1000, lane: "ideas", done: false }) },
    ], me, null, round);
    expect(people.find((p) => p.id === "ben")?.state).toBe("writing");
    expect(people).toHaveLength(2);
  });

  it("ends the round itself only when at least two people are here and all are done", () => {
    const done = (id: string) => ({ id, name: id, hue: 1, live: shared({ r: 1000, lane: null, done: true }) });
    expect(allDone(draftPeople([], me, { r: 1000, lane: null, done: true }, round))).toBe(false);
    expect(allDone(draftPeople([done("ben")], me, { r: 1000, lane: null, done: true }, round))).toBe(true);
    expect(allDone(draftPeople([done("ben")], me, { r: 1000, lane: null, done: false }, round))).toBe(false);
    expect(stripText(draftPeople([done("ben")], me, { r: 1000, lane: null, done: true }, round))).toBe("Everyone is done");
  });

  it("lets one window end it: whoever started the round if here, otherwise whoever sorts first", () => {
    const here = draftPeople([{ id: "ben", name: "Ben", hue: 1 }, { id: "asha", name: "Asha", hue: 2 }], me, null, round);
    expect(finisherOf(here, round)).toBe("me");
    expect(finisherOf(here.filter((p) => p.id !== "me"), round)).toBe("asha");
    expect(finisherOf([], round)).toBeNull();
    // Whoever runs the session comes first; once they have left, the round still ends.
    expect(finisherOf(here, round, "ben")).toBe("ben");
    expect(finisherOf(here, round, "gone")).toBe("me");
  });

  it("ends on the shared count, never later than the round was going to end", () => {
    expect(endSoon(round, ben, 10_000)).toEqual({ t: "round", starts: 1000, ends: 10_000 + COUNT_MS, by: ben, at: 10_000 });
    expect(endSoon(round, ben, 59_000).ends).toBe(61_000);
    expect(itemProblem(endSoon(round, ben, 10_000))).toBeNull();
    expect(endSoon(round, ben, 0).ends).toBeGreaterThan(round.starts);
  });

  it("counts 3, 2, 1 in the last three seconds only", () => {
    expect(countAt(round, 57_000)).toBeNull();
    expect(countAt(round, 58_000)).toBe(3);
    expect(countAt(round, 58_001)).toBe(3);
    expect(countAt(round, 59_500)).toBe(2);
    expect(countAt(round, 60_999)).toBe(1);
    expect(countAt(round, 61_000)).toBeNull();
    expect(countAt(null, 60_000)).toBeNull();
  });

  it("finds cards written apart by different people that say the same thing", () => {
    const entries = [
      card("a", asha, "Make onboarding shorter", 2000),
      card("b", ben, "Shorter onboarding emails", 3000, "shortlist"),
      card("c", asha, "Onboarding is too long", 4000),
      card("d", me, "Pricing page is confusing", 5000),
      card("e", me, "Pricing feels unclear", 6000),
      card("f", ben, "Dark mode", 7000),
      card("g", ben, "Onboarding before the round", 500),
      card("h", undefined, "Onboarding from an app", 2500),
    ];
    const echoes = echoesOf(entries, round);
    // The pricing cards are one person's: no echo. The card from before the round and the app's card are not the round's.
    expect(echoes).toHaveLength(1);
    expect(echoes[0]?.cards.sort()).toEqual(["a", "b", "c"]);
    expect(echoes[0]?.names).toEqual(["Asha", "Ben"]);
    expect(echoes[0]?.people).toBe(2);
    expect(echoText(first(echoes))).toBe("Asha and Ben both wrote about onboarding");
    expect(echoText(first(echoes), "Asha")).toBe("You and Ben both wrote about onboarding");
    expect(echoesSaid(echoes)).toBe("Written apart, the same idea came up: Asha and Ben both wrote about onboarding.");
    expect(echoesSaid([])).toBe("");
  });

  it("names nobody it cannot name", () => {
    const three = [card("a", asha, "Faster checkout", 2000), card("b", ben, "Checkout faster please", 3000), card("c", me, "Checkout too slow", 4000)];
    expect(echoText(first(echoesOf(three, round)))).toBe("Asha, Ben and Rico all wrote about checkout");
    const many = ["p", "q", "r", "s"].map((id, i) => card(id, { id, name: id.toUpperCase() }, "Checkout is slow", 2000 + i));
    expect(echoText(first(echoesOf(many, round)))).toMatch(/^4 people wrote about checkout/);
    const anon = [card("x", asha, "Faster checkout", 2000), { id: "y", value: { t: "card", text: "Checkout faster", lane: "ideas", at: 3000, anon: true } } as unknown as Entry<Item>];
    expect(echoText(first(echoesOf(anon, round)))).toMatch(/^2 people wrote about checkout/);
  });

  it("says what a lane's ghost means", () => {
    expect(ghostText(1)).toBe("Someone is writing here");
    expect(ghostText(3)).toBe("3 people are writing here");
  });
});
