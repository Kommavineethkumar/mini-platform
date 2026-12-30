// Build-alongs (Labs): the pure rules behind the panel, what a room may hold, and the words people read.
import { describe, expect, it } from "vitest";
import {
  ALONG_ID, alongLab, alongMeId, alongOf, alongProblem, alongShowId, behindBy, behindCount, behindText, moveTo, namesText, newAlong, placeAt,
  stepsFrom, stepsText, stepTally, stonesOf, tallyText, type AlongMe,
} from "../src/along";
import { itemProblem, validEntry, type Entry, type Item } from "../src/model";

const host = { id: "h", name: "Tomás" };
const ben = { id: "b", name: "Ben" };
const asha = { id: "a", name: "Asha" };
const steps = stepsFrom("Sketch the page\nAdd an email field — one field only\nAdd a Join button");

const me = (p: typeof ben, done: number, stuck: number | null = null): AlongMe => ({ t: "alongme", done, stuck, by: p, at: 1 });

describe("the lab switch", () => {
  it("is on only when exactly true", () => {
    expect(alongLab({ labsBuildAlong: true })).toBe(true);
    expect(alongLab({ labsBuildAlong: "true" })).toBe(false);
    expect(alongLab(undefined)).toBe(false);
  });
});

describe("steps from what the host typed", () => {
  it("takes one step per line, drops list marks and blank lines, and keeps a tip after a dash", () => {
    expect(stepsFrom("1. Sketch\n\n- Field — one only\n• Button -- says Join\n")).toEqual([
      { text: "Sketch" }, { text: "Field", tip: "one only" }, { text: "Button", tip: "says Join" },
    ]);
  });
  it("takes the dash a keyboard has, and leaves a word with a hyphen whole", () => {
    expect(stepsFrom("Fold it - keep the crease sharp\nMake a sign-up field")).toEqual([
      { text: "Fold it", tip: "keep the crease sharp" }, { text: "Make a sign-up field" },
    ]);
  });
  it("keeps at most 12 steps and writes them back the same way", () => {
    expect(stepsFrom(Array.from({ length: 20 }, (_, i) => `Step ${i}`).join("\n"))).toHaveLength(12);
    expect(stepsFrom(stepsText(steps))).toEqual(steps);
  });
});

describe("what a room may hold", () => {
  const a = newAlong("Sign-up page", steps, host, 10);
  it("accepts a build-along, a place and a try under their own ids only", () => {
    expect(itemProblem(a)).toBeNull();
    expect(validEntry(ALONG_ID, a)).toBeNull();
    expect(validEntry("other", a)).not.toBeNull();
    expect(validEntry(alongMeId("b"), me(ben, 1))).toBeNull();
    expect(validEntry(alongMeId("a"), me(ben, 1))).not.toBeNull();
    const show = { t: "alongshow", step: 1, text: "A single email field", by: ben, at: 3 };
    expect(validEntry(alongShowId("b", 1), show)).toBeNull();
    expect(validEntry(alongShowId("b", 2), show)).not.toBeNull();
    expect(validEntry(ALONG_ID, { t: "card", text: "x", lane: "ideas", by: ben, at: 1 })).not.toBeNull();
  });
  it("refuses extra keys, a step out of range and an empty list", () => {
    expect(alongProblem({ ...a, extra: 1 })).not.toBeNull();
    expect(alongProblem({ ...a, step: 3 })).not.toBeNull();
    expect(alongProblem({ ...a, steps: [] })).not.toBeNull();
    expect(alongProblem({ ...a, steps: [{ text: "two\nlines" }] })).not.toBeNull();
    expect(alongProblem({ ...me(ben, 1), stuck: 99 })).not.toBeNull();
    expect(itemProblem({ t: "alongshow", step: 0, text: "", by: ben, at: 1 })).not.toBeNull();
  });
});

describe("moving the room", () => {
  it("moves within the steps, stops a wait and keeps the host", () => {
    const a = { ...newAlong("x", steps, host, 10), wait: true };
    const b = moveTo(a, 5, 20);
    expect(b.step).toBe(2);
    expect(b.wait).toBe(false);
    expect(b.since).toBe(20);
    expect(b.by).toEqual(host);
    expect(moveTo(b, -3, 30).step).toBe(0);
  });
  it("clears being stuck once the step is done", () => {
    expect(placeAt(me(ben, 1, 1), 2, ben, 5, 3).stuck).toBeNull();
    expect(placeAt(me(ben, 1, 1), 1, ben, 5, 3).stuck).toBe(1);
    expect(placeAt(undefined, 9, ben, 5, 3).done).toBe(3);
  });
});

describe("how the room stands", () => {
  const a = moveTo(newAlong("x", steps, host, 10), 2, 20);
  const places = new Map([["b", me(ben, 0, 0)], ["a", me(asha, 3)]]);
  it("puts each person on the stone they are working on, and finished people at the end", () => {
    const { stones, finished } = stonesOf(a, places, [{ id: "z", name: "Zoe" }, host]);
    expect(stones[0].on.map((p) => p.id)).toEqual(["b", "z"]);
    expect(stones[0].stuck).toBe(1);
    expect(finished.map((p) => p.id)).toEqual(["a"]);
  });
  it("counts who is behind and who has done the host's step", () => {
    expect(behindBy(a, 0)).toBe(2);
    expect(behindBy(a, 3)).toBe(0);
    expect(behindCount(a, places)).toBe(1);
    expect(stepTally(a, places)).toEqual({ done: 1, of: 2 });
  });
  it("reads a place past the steps as finished", () => {
    const short = { ...a, steps: steps.slice(0, 1), step: 0 };
    const room: Entry<Item>[] = [{ id: ALONG_ID, value: short }, { id: alongMeId("b"), value: me(ben, 3) }];
    expect(alongOf(room).places.get("b")?.done).toBe(1);
  });
});

describe("words", () => {
  it("says it plainly", () => {
    expect(behindText(0)).toBeNull();
    expect(behindText(1)).toBe("You're 1 step behind");
    expect(tallyText({ done: 0, of: 0 })).toBe("Nobody is following yet");
    expect(tallyText({ done: 2, of: 5 })).toBe("2 of 5 have done this step");
    expect(tallyText({ done: 3, of: 3 })).toBe("All 3 have done this step");
    expect(namesText([ben, asha, host])).toBe("Ben, Asha and 1 more");
  });
});
