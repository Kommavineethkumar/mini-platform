import { describe, expect, it } from "vitest";
import { cleanName, focusRows, nextChange, nextSpot, parseSharing, people, peopleWords, runningUntil, shareIn, spotProblem, type SpotEntry } from "../src/inFocus";

const NOW = Date.UTC(2026, 11, 24, 9, 0, 20), MIN = 60_000;
const entry = (by: string, name: string, until: number, id = by): SpotEntry => ({ id, by, value: { name, until, from: "pc" } });

describe("what is written", () => {
  const sharing = { from: "pc", places: ["w:a"] }, off = { from: "pc", places: [] };
  const spot = (until: number, from = "pc", name = "Asha") => ({ name, until, from });
  const next = (o: Partial<Parameters<typeof nextSpot>[0]>) => nextSpot({ sharing, place: "w:a", until: null, name: "Asha", mine: undefined, now: NOW, ...o });
  const END = NOW + 25 * MIN;

  it("holds a name, an end and which computer, and nothing else", () => {
    expect(next({ until: END })).toEqual({ name: "Asha", until: END, from: "pc" });
  });
  it("follows the block: a new end, none while paused or over, and nothing to do when it is so already", () => {
    expect(next({ until: END, mine: spot(END) })).toBeNull();
    expect(next({ until: END + 5 * MIN, mine: spot(END) })).toEqual(spot(END + 5 * MIN));
    expect(next({ mine: spot(END) })).toBe("remove");
    expect(next({})).toBeNull();
  });
  it("is taken away when the choice is off here, even when it is on in another place", () => {
    expect(next({ sharing: off, until: END, mine: spot(END) })).toBe("remove");
    expect(next({ sharing: { from: "pc", places: ["w:b"] }, until: END, mine: spot(END) })).toBe("remove");
    expect(next({ sharing: off, until: END })).toBeNull();
  });
  it("two computers of one person settle on the later end, and neither takes the other's away", () => {
    const laptop = spot(END + 10 * MIN, "laptop");
    expect(next({ until: END, mine: laptop })).toBeNull();
    expect(next({ mine: laptop })).toBeNull();
    expect(next({ sharing: off, mine: laptop })).toBeNull();
    expect(nextSpot({ sharing: { from: "laptop", places: ["w:a"] }, place: "w:a", until: END + 10 * MIN, name: "Asha", mine: spot(END), now: NOW })).toEqual(laptop);
    // One left by a closed computer is cleared up once it is over.
    expect(next({ mine: spot(NOW - 1, "laptop") })).toBe("remove");
  });
  it("reads the end of a running block only", () => {
    const endsAt = new Date(END).toISOString();
    expect(runningUntil({ status: "active", endsAt }, NOW)).toBe(END);
    expect(runningUntil({ status: "active", endsAt }, END)).toBeNull();
    for (const s of [undefined, null, "x", { status: "paused", endsAt }, { status: "completed", endsAt }, { status: "active", endsAt: "soon" }, { status: "active" }]) expect(runningUntil(s, NOW)).toBeNull();
  });
  it("keeps the choice for each place, off until it is switched on", () => {
    expect(parseSharing(undefined).places).toEqual([]);
    expect(parseSharing({ from: "NOT A TAG", places: ["w:a"] }).places).toEqual([]);
    const on = shareIn(parseSharing(undefined), "w:a", true, "pc");
    expect(on).toEqual({ from: "pc", places: ["w:a"] });
    expect(shareIn(on, "w:a", true, "other")).toBe(on);
    expect(shareIn(shareIn(on, "w:b", true, "other"), "w:a", false, "other")).toEqual({ from: "pc", places: ["w:b"] });
  });
  it("refuses anything that is not a person's entry", () => {
    expect(spotProblem("u", { name: "Asha", until: NOW, from: "pc" })).toBeNull();
    for (const bad of [null, [], "x", {}, { name: 1, until: NOW, from: "pc" }, { name: "A", until: "soon", from: "pc" }, { name: "A", until: 1.5, from: "pc" }, { name: "A", until: NOW, from: "" }, { name: "x".repeat(201), until: NOW, from: "pc" }]) expect(spotProblem("u", bad)).not.toBeNull();
  });
});

describe("what everyone sees", () => {
  it("one line for people who end in the same minute, soonest first", () => {
    const at = NOW + 30 * MIN;
    const rows = focusRows([entry("c", "Cara", at + 20 * MIN), entry("b", "Ben", at + 25_000), entry("a", "Asha", at)], "x", NOW);
    expect(rows.map((r) => [peopleWords(r), r.join])).toEqual([["Asha and Ben", 30], ["Cara", 50]]);
  });
  it("shows no entry that is over, not its writer's own, or further away than any block", () => {
    expect(focusRows([entry("a", "Asha", NOW), entry("b", "Ben", NOW + 30 * MIN, "a"), entry("c", "Cara", NOW + 999 * MIN)], "x", NOW)).toEqual([]);
  });
  it("offers to join while a whole block of 15 minutes fits, never on your own line alone", () => {
    const until = Date.UTC(2026, 11, 24, 9, 30, 5), left = (now: number) => focusRows([entry("a", "Asha", until)], "x", now)[0]?.join;
    expect(left(Date.UTC(2026, 11, 24, 9, 15, 59))).toBe(15);
    expect(left(Date.UTC(2026, 11, 24, 9, 16, 0))).toBeNull();
    expect(focusRows([entry("a", "Asha", until)], "a", NOW)).toMatchObject([{ me: true, names: [], join: null }]);
  });
  it("knows when a line next changes by itself", () => {
    const until = Date.UTC(2026, 11, 24, 9, 30, 5);
    expect(nextChange([entry("a", "Asha", until)], NOW)).toBe(Date.UTC(2026, 11, 24, 9, 16));
    expect(nextChange([entry("a", "Asha", until)], Date.UTC(2026, 11, 24, 9, 16))).toBe(until);
    expect(nextChange([entry("a", "Asha", until)], until)).toBeNull();
  });
  it("names up to three, then counts, and drops characters that turn text round", () => {
    const say = (me: boolean, ...names: string[]) => peopleWords({ me, names });
    expect(say(true)).toBe("You");
    expect(say(true, "Asha")).toBe("You and Asha");
    expect(say(false, "Asha", "Ben", "Cara")).toBe("Asha, Ben and Cara");
    expect(say(true, "Asha", "Ben", "Cara")).toBe("You, Asha and 2 others");
    expect(people({ me: true, names: ["Asha"] })).toEqual([{ text: "You" }, { text: " and " }, { text: "Asha", name: true }]);
    expect(cleanName("\u202EahsA\n Rao ")).toBe("ahsA Rao");
    expect(cleanName(" \u200F ")).toBe("Someone");
  });
});
