import { describe, expect, it } from "vitest";
import { cleanWords, comingRows, draftTime, dueRow, entryId, inValue, minutesLeft, movedValue, movedWords, newDraft, nextPlanChange, noMorePlans, overOf, planKey, planLengths, planProblem, planRows, PLANS_ALL, whenInLine, whenWords, type InEntry } from "../src/focusTogether";
import { clashOf, clashWords } from "../src/nextEvent";

const MIN = 60_000, at = (h: number, m = 0, s = 0, day = 3) => new Date(2026, 5, day, h, m, s).getTime();
const NOW = at(14, 0, 20), START = at(15);
const e = (by: string, o: Partial<InEntry["value"]> & { tag?: string; id?: string; at?: number; pending?: true } = {}): InEntry => {
  const { tag = "p1", id, at: when = NOW - 1000, pending, ...v } = o;
  return { id: id ?? entryId(tag, by), by, at: when, value: { start: START, minutes: 45, words: "", name: by, ...v }, ...(pending ? { pending } : {}) };
};
const must = <T,>(v: T | undefined): T => { if (v === undefined) throw new Error("Nothing there"); return v; };
const clock = (ms: number) => { const d = new Date(ms); return `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`; };

describe("what is in the room", () => {
  it("takes a plan as it is written, and nothing else", () => {
    const good = inValue({ start: START, minutes: 45, words: "Writing hour" }, "Asha");
    expect(planProblem("p1:asha", good)).toBeNull();
    expect(planProblem("P 1:asha", good)).toBe("id");
    for (const [bad, why] of [[null, "not a plan"], [[], "not a plan"], [{ ...good, start: START + 1 }, "start"], [{ ...good, start: "soon" }, "start"], [{ ...good, minutes: 14 }, "minutes"], [{ ...good, minutes: 181 }, "minutes"], [{ ...good, minutes: 20.5 }, "minutes"],
      [{ ...good, words: "x".repeat(61) }, "words"], [{ ...good, words: " two\nlines " }, "words"], [{ ...good, words: "\u202Eback" }, "words"], [{ ...good, name: 3 }, "name"]] as const) expect(planProblem("p1:a", bad)).toBe(why);
  });
  it("keeps the words to one line that fits, never half a character", () => {
    expect(cleanWords("  Writing \n hour\u202E ")).toBe("Writing hour");
    const long = cleanWords(`${"a".repeat(59)}😀😀`);
    expect(long).toBe("a".repeat(59));
    expect(planProblem("p:a", { ...inValue({ start: START, minutes: 45, words: long }, "n".repeat(500)) })).toBeNull();
  });
});

describe("who is in", () => {
  it("is what each person says for themselves, in the order they said it, the proposer first", () => {
    const [row, ...rest] = planRows([e("ben", { at: 2 }), e("asha", { at: 1 }), e("me", { at: 3, pending: true })], "me", NOW);
    expect(rest).toEqual([]);
    expect(row).toMatchObject({ start: START, end: START + 45 * MIN, names: ["asha", "ben"], me: true, first: false, waiting: true });
    expect(planRows([e("me", { at: 1 }), e("ben", { at: 2 })], "me", NOW)[0]?.first).toBe(true);
  });
  it("stays with those who are left when the proposer is out, and is gone with the last one", () => {
    expect(planRows([e("ben")], "ben", NOW)).toMatchObject([{ me: true, names: [], first: true }]);
    expect(planRows([], "ben", NOW)).toEqual([]);
  });
  it("nobody can speak for someone else, or change the time or the words of a plan others are in", () => {
    const rows = planRows([e("asha"), e("mallory", { id: "p1:ben" }), e("mallory", { start: START + 30 * MIN }), e("eve", { words: "Drinks" })], "ben", NOW);
    expect(rows.map((r) => [r.names, r.start, r.words, r.me])).toEqual([[["asha"], START, "", false], [["eve"], START, "Drinks", false], [["mallory"], START + 30 * MIN, "", false]]);
  });
  it("leaves out what is over, what is absurdly far off, and what steers the text round a name", () => {
    expect(planRows([e("a", { start: at(13, 15) }), e("b", { start: at(9, 0, 0, 9) })], "me", NOW)).toEqual([]);
    expect(planRows([e("a", { name: "Asha\u202E" })], "me", NOW)[0]?.names).toEqual(["Asha"]);
  });
});

describe("when the time comes", () => {
  const rows = planRows([e("me"), e("asha")], "me", NOW);
  it("is due for those who are in from its start, for as long as a block still fits", () => {
    expect(dueRow(rows, START - 1, null)).toBeUndefined();
    expect(dueRow(rows, START, null)?.names).toEqual(["asha"]);
    expect(dueRow(rows, START + 35 * MIN + 59_000, null)).toBeDefined();
    expect(dueRow(rows, START + 36 * MIN, null)).toBeUndefined();
    expect(dueRow(planRows([e("asha")], "me", NOW), START, null)).toBeUndefined();
    expect(comingRows(rows, START)).toEqual([]);
  });
  it("is answered by any block begun since, and not by one that was on already", () => {
    expect(dueRow(rows, START + 5 * MIN, START + 20_000)).toBeUndefined();
    expect(dueRow(rows, START + 5 * MIN, START - 10 * MIN)).toBeDefined();
  });
  it("everyone ends in the same minute, whenever they start", () => {
    const row = must(rows[0]);
    for (const t of [START + 3_000, START + 10 * MIN + 41_000, START + 35 * MIN]) expect(Math.floor((t + minutesLeft(row, t) * MIN) / MIN)).toBe(Math.floor(row.end / MIN));
    expect(minutesLeft(row, START + 10 * MIN)).toBe(35);
  });
  it("of two that overlap, the one that began last is offered", () => {
    expect(dueRow(planRows([e("me", { minutes: 90 }), e("me", { tag: "p2", start: START + 30 * MIN })], "me", NOW), START + 31 * MIN, null)?.tag).toBe("p2");
  });
  it("names the next moment a line changes by itself", () => {
    expect(nextPlanChange([], NOW)).toBeNull();
    expect(nextPlanChange(rows, NOW)).toBe(START);
    expect(nextPlanChange(rows, START)).toBe(START + MIN);
    expect(nextPlanChange(rows, START + MIN)).toBe(START + 36 * MIN);
    expect(nextPlanChange(planRows([e("me", { start: at(9, 0, 0, 4) })], "me", NOW), NOW)).toBe(at(0, 0, 0, 4));
  });
});

it("takes away only one's own, an hour after the end", () => {
  const old = [e("me"), e("asha"), e("me", { tag: "p2", pending: true })];
  expect(overOf(old, "me", START + 100 * MIN)).toEqual([]);
  expect(overOf(old, "me", START + 105 * MIN)).toEqual(["p1:me"]);
});

it("a person can have a few proposed, and a place some more", () => {
  const mine = Array.from({ length: 3 }, (_, i) => e("me", { tag: `m${i}`, start: START + i * 60 * MIN }));
  expect(noMorePlans(planRows(mine.slice(1), "me", NOW))).toBeNull();
  expect(noMorePlans(planRows(mine, "me", NOW))).toBe("mine");
  expect(noMorePlans(planRows(mine, "asha", NOW))).toBeNull();
  // Being in other people's plans is no proposal.
  expect(noMorePlans(planRows(mine.flatMap((x) => [x, { ...x, id: x.id.replace("me", "asha"), by: "asha", at: NOW }]), "asha", NOW))).toBeNull();
  expect(noMorePlans(planRows(Array.from({ length: PLANS_ALL }, (_, i) => e(`u${i}`, { tag: `t${i}` })), "me", NOW))).toBe("all");
});

describe("proposing", () => {
  it("begins at the next round half hour with the person's own length", () => {
    expect(newDraft(NOW, 50)).toEqual({ time: "14:30", tomorrow: false, minutes: 50, words: "" });
    expect(newDraft(at(14, 20), 5)).toMatchObject({ time: "14:30", minutes: 15 });
    expect(newDraft(at(14, 21), 25)).toMatchObject({ time: "15:00" });
    expect(newDraft(at(23, 40), 25)).toMatchObject({ time: "00:00", tomorrow: true });
  });
  it("reads a time that has passed as tomorrow's, without forgetting what was chosen", () => {
    expect(draftTime({ time: "15:00", tomorrow: false }, NOW)).toEqual({ start: START, tomorrow: false, passed: false });
    expect(draftTime({ time: "15:00", tomorrow: true }, NOW)).toEqual({ start: at(15, 0, 0, 4), tomorrow: true, passed: false });
    expect(draftTime({ time: "14:00", tomorrow: false }, NOW)).toEqual({ start: at(14, 0, 0, 4), tomorrow: true, passed: true });
    for (const time of ["", "25:00", "soon"]) expect(draftTime({ time, tomorrow: false }, NOW)).toBeNull();
  });
  it("offers a few lengths and the person's own, none that is no block", () => {
    expect(planLengths([50, 25, 5, 200, 20.5])).toEqual([15, 25, 45, 50, 60, 90]);
  });
  it("says the day as the reader has it", () => {
    expect(whenWords(START, NOW, clock)).toBe("15:00");
    expect(whenWords(at(9, 0, 0, 4), NOW, clock)).toBe("Tomorrow at 9:00");
    expect(whenWords(at(9, 0, 0, 4), at(0, 0, 1, 4), clock)).toBe("9:00");
    expect(whenInLine(at(9, 0, 0, 4), NOW, clock)).toBe("tomorrow at 9:00");
    expect(whenWords(at(1, 0, 0, 5), NOW, clock)).toMatch(/^(?!Tomorrow).+ at 1:00$/);
  });
});

it("finds the event at that time, the person's own before the team's", () => {
  const ev = (title: string, start: string, end: string, more = {}) => ({ title, start: `2026-06-03T${start}`, end: `2026-06-03T${end}`, ...more });
  const during = (...events: unknown[]) => clashOf({ events }, true, START, START + 45 * MIN);
  expect(during(ev("Before", "14:00", "15:00", { yours: true }), ev("After", "15:45", "16:00", { yours: true }))).toBeUndefined();
  expect(clashWords(must(during(ev("Standup", "14:30", "15:10", { yours: true }))), clock)).toBe("You have Standup at 14:30.");
  expect(clashWords(must(during(ev("All hands", "15:00", "16:00"), ev("", "15:30", "16:00", { busy: true }))), clock)).toBe("You have something on your schedule at 15:30.");
  expect(clashWords(must(during(ev("All hands", "15:00", "16:00"))), clock)).toBe("All hands is on the team schedule at 15:00.");
  expect(during(ev("Not theirs", "15:00", "16:00", { yours: false }), null, ev("Bad", "soon", "later"))).toBeUndefined();
  expect(clashOf(null, true, START, START + 1)).toBeUndefined();
  // A birthday or a trip has no hour, so it is not "at 00:00", and does not hide what is.
  const days = { title: "Trip", start: "2026-06-02T00:00", end: "2026-06-05T00:00", yours: true };
  expect(during(days)).toBeUndefined();
  expect(during(days, ev("Standup", "15:30", "16:00", { yours: true }))?.title).toBe("Standup");
});

describe("a plan that was moved", () => {
  const terms = (start: number, minutes = 45, words = "") => ({ start, minutes, words }), FOUR = at(16), FIVE = at(17);
  it("keeps what it was for as long as somebody may be in for that, the last few, and never what it is", () => {
    const mine = inValue(terms(START), "me");
    expect(movedValue(mine, terms(FOUR), "me", false)).toEqual(inValue(terms(FOUR), "me"));
    const once = movedValue(mine, terms(FOUR), "me", true);
    expect(once).toEqual({ ...inValue(terms(FOUR), "me"), was: [terms(START)] });
    // Nobody went along yet, and it is moved again: the others are still in for the first time.
    expect(movedValue(once, terms(FIVE), "me", false).was).toEqual([terms(START)]);
    expect(movedValue(once, terms(FIVE), "me", true).was).toEqual([terms(START), terms(FOUR)]);
    expect(movedValue(once, terms(START), "me", false)).toEqual(mine);
    let v = mine;
    for (let i = 1; i <= 6; i++) v = movedValue(v, terms(START + i * MIN), "me", true);
    expect(v.was?.map((w) => (w.start - START) / MIN)).toEqual([3, 4, 5]);
    expect(planProblem("p1:me", v)).toBeNull();
    for (const was of [3, [1], [terms(START + 1)], [terms(START, 5)], Array.from({ length: 4 }, () => terms(START))]) expect(planProblem("p1:me", { ...mine, was })).toBe("was");
  });
  it("is told on the line of whoever is still in for what it was, by its newest move, and only while there is something to go along with", () => {
    const moved = e("asha", { start: FOUR, was: [terms(START)] });
    const [old, now] = planRows([e("me"), e("ben"), moved], "me", NOW);
    expect(old).toMatchObject({ start: START, names: ["ben"], moved: { by: "asha", name: "asha", start: FOUR, key: planKey("p1", terms(FOUR)) } });
    expect(now).toMatchObject({ key: planKey("p1", terms(FOUR)), names: ["asha"] });
    expect(now?.moved).toBeUndefined();
    expect(planRows([e("me"), moved, e("ben", { start: FIVE, was: [terms(START)], at: NOW })], "me", NOW)[0]?.moved?.by).toBe("ben");
    // My own move is no news to me, another plan's tag is another plan, and one that has begun is not to be joined any more.
    expect(planRows([e("ben"), e("me", { start: FOUR, was: [terms(START)] })], "me", NOW)[0]?.moved).toBeUndefined();
    expect(planRows([e("me"), e("asha", { tag: "p2", start: FOUR, was: [terms(START)] })], "me", NOW)[0]?.moved).toBeUndefined();
    expect(planRows([e("me", { start: FOUR }), e("asha", { was: [terms(FOUR)] })], "me", START + MIN).find((r) => r.me)?.moved).toBeUndefined();
  });
  it("is said in a few words", () => {
    const from = terms(START, 45, "Writing");
    expect(movedWords(from, terms(FOUR, 45, "Writing"), NOW, clock)).toBe("moved it to 16:00");
    expect(movedWords(from, terms(at(9, 0, 0, 4), 60, "Writing"), NOW, clock)).toBe("moved it to tomorrow at 9:00, for 60 min");
    expect(movedWords(from, terms(START, 60, "Writing"), NOW, clock)).toBe("made it 60 min");
    expect(movedWords(from, terms(START), NOW, clock)).toBe("changed what it is for");
  });
});
