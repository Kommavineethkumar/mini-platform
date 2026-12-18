// Weigh up a choice (Labs): the pure model. A question, reasons and places are separate entries under their own ids; the
// view weighs reasons, averages places and measures disagreement; the hints, the words and the summary follow from it.
import { describe, expect, it } from "vitest";
import {
  canDecide, currentDecision, decideIdProblem, decideLab, decisionId, decisionsText, DEFAULT_QUESTION, DIFFER_SPREAD, leanText, namesText,
  newDecision, nudge, placeAt, placeText, reasonId, recordText, spotId, spotText, viewOf, zoneOf, type Decision,
} from "../src/decide";
import { itemProblem, validEntry, type Entry, type Item } from "../src/model";

function must<T>(x: T | null | undefined): T {
  if (x === null || x === undefined) throw new Error("missing");
  return x;
}

const ana = { id: "ana", name: "Ana" }, ben = { id: "ben", name: "Ben" }, cy = { id: "cy", name: "Cy" };
const choices = [{ card: "c1", text: "The barn" }, { card: "c2", text: "The rooftop" }];
const q = (done: Decision["done"] = null, at = 1): Decision => ({ t: "decision", q: "Which venue?", choices, done, by: ana, at });
const D = decisionId("k1");
const reason = (key: string, card: string, side: "for" | "against", by = ben, big = false, at = 10): Entry<Item> =>
  ({ id: reasonId(D, key), value: { t: "reason", d: D, card, side, text: `${side} ${key}`, big, by, at } });
const spot = (card: string, by: { id: string; name: string }, impact: number, effort: number, at = 20): Entry<Item> =>
  ({ id: spotId(D, card, by.id), value: { t: "spot", d: D, card, impact, effort, by, at } });
const text = (id: string) => ({ c1: "The barn", c2: "The rooftop" } as Record<string, string>)[id];

describe("weigh up a choice: entries", () => {
  it("is off unless the setting is true", () => {
    expect(decideLab({})).toBe(false);
    expect(decideLab({ labsDecide: true })).toBe(true);
    expect(decideLab(null)).toBe(false);
  });

  it("accepts a well-formed question, reason and place, and rejects stray keys", () => {
    expect(itemProblem(q())).toBeNull();
    expect(itemProblem(reason("r1", "c1", "for").value)).toBeNull();
    expect(itemProblem(spot("c1", ana, 70, 30).value)).toBeNull();
    expect(itemProblem({ ...q(), extra: 1 })).not.toBeNull();
    expect(itemProblem({ ...q(), choices: [choices[0]] })).not.toBeNull();
    expect(itemProblem(q({ card: "nope", by: ana, at: 2 }))).not.toBeNull();
    expect(itemProblem({ ...(spot("c1", ana, 70, 30).value as object), impact: 101 })).not.toBeNull();
  });

  it("keeps each kind under its own ids", () => {
    expect(validEntry(D, q())).toBeNull();
    expect(validEntry("dc:x", reason("r1", "c1", "for").value)).not.toBeNull();
    expect(validEntry("card-1", q())).not.toBeNull();
    const s = spot("c1", ana, 50, 50);
    expect(validEntry(s.id, s.value)).toBeNull();
    expect(validEntry(spotId(D, "c1", "ben"), s.value)).not.toBeNull();
    expect(decideIdProblem(reasonId("dc:other", "r"), reason("r", "c1", "for").value)).not.toBeNull();
  });

  it("finds the newest question", () => {
    const older = { id: decisionId("a"), value: { ...q(), at: 1 } as Item };
    const newer = { id: decisionId("b"), value: { ...q(), at: 5 } as Item };
    expect(currentDecision([newer, older])?.id).toBe(decisionId("b"));
    expect(currentDecision([])).toBeNull();
  });
});

describe("weigh up a choice: the view", () => {
  it("weighs reasons, with one that matters a lot counting double, and tips the balance", () => {
    const v = must(viewOf([{ id: D, value: q() }, reason("r1", "c1", "for"), reason("r2", "c1", "for", ana, true), reason("r3", "c1", "against", cy)], D, "ben", text));
    const barn = must(v.choices[0]);
    expect(barn.pros).toHaveLength(2);
    expect(barn.cons).toHaveLength(1);
    expect(barn.weight).toBe(2);
    expect(barn.tilt).toBeCloseTo(2 / 6);
    expect(must(barn.pros[0]).mine).toBe(true);
    expect(leanText(barn)).toBe("Leans for · 2 for, 1 against");
    expect(leanText(must(v.choices[1]))).toBe("No reasons yet");
    expect(v.people).toEqual(["Ben", "Ana", "Cy"]);
  });

  it("averages places, measures how far apart people are and names the corner", () => {
    const v = must(viewOf([{ id: D, value: q() }, spot("c1", ana, 80, 20), spot("c1", ben, 60, 40), spot("c2", ana, 90, 90), spot("c2", ben, 10, 10)], D, "ana", text));
    const [barn, roof] = v.choices;
    expect(must(barn).center).toEqual({ impact: 70, effort: 30 });
    expect(must(barn).zone).toBe("quick");
    expect(must(barn).spread).toBeLessThan(DIFFER_SPREAD);
    expect(must(barn).mine).toEqual(expect.objectContaining({ impact: 80, effort: 20 }));
    expect(spotText(must(barn))).toBe("Quick win · placed by 2 · people agree");
    expect(must(roof).spread).toBeGreaterThan(DIFFER_SPREAD);
    expect(spotText(must(roof))).toContain("people differ");
    expect(v.hint?.kind).toBe("differ");
    expect(v.hint?.text).toContain("The rooftop");
  });

  it("points at a blind spot, then at a choice clearly ahead, and says nothing once decided", () => {
    const blind = must(viewOf([{ id: D, value: q() }, reason("a", "c1", "for"), reason("b", "c1", "for"), reason("c", "c2", "against")], D, "", text));
    expect(blind.hint).toEqual(expect.objectContaining({ kind: "blind", card: "c1" }));
    const ahead = must(viewOf([{ id: D, value: q() }, reason("a", "c1", "for"), reason("b", "c1", "for", ana, true), reason("f", "c1", "for"), reason("c", "c1", "against"), reason("d", "c2", "against"), reason("e", "c2", "for")], D, "", text));
    expect(ahead.hint).toEqual(expect.objectContaining({ kind: "ahead", card: "c1" }));
    const done = must(viewOf([{ id: D, value: q({ card: "c1", by: ana, at: 3 }) }, reason("a", "c1", "for"), reason("b", "c1", "for"), reason("c", "c2", "against")], D, "", text));
    expect(done.hint).toBeNull();
  });

  it("keeps a deleted card's words from when the question was put", () => {
    const v = must(viewOf([{ id: D, value: q() }], D, "", (id) => (id === "c1" ? "The big barn" : undefined)));
    expect(must(v.choices[0]).text).toBe("The big barn");
    expect(v.choices[1]).toEqual(expect.objectContaining({ text: "The rooftop", gone: true }));
  });
});

describe("weigh up a choice: words and moves", () => {
  it("names people the short way", () => {
    expect(namesText(["Ana"])).toBe("Ana");
    expect(namesText(["Ana", "Ben", "Cy"])).toBe("Ana, Ben and Cy");
    expect(namesText(["Ana", "Ben", "Cy", "Di"])).toBe("Ana, Ben and 2 others");
  });

  it("records the decision and writes it into the summary", () => {
    const rows = [{ id: D, value: q({ card: "c1", by: ana, at: 3 }) }, reason("a", "c1", "for", ben, true), reason("b", "c1", "against", cy), spot("c1", ana, 80, 20)];
    const v = must(viewOf(rows, D, "", text));
    expect(recordText(v)).toBe("1 for, 1 against · Quick win · weighed by Ben, Cy and Ana");
    const sum = decisionsText(rows, text);
    expect(sum).toContain("## Decisions");
    expect(sum).toContain("- Which venue? Decided: The barn (1 for, 1 against · Quick win · weighed by Ben, Cy and Ana).");
    expect(sum).toContain("  - For: for a");
    expect(sum).toContain("  - Against: against b");
    expect(decisionsText([{ id: D, value: q() }], text)).toContain("Which venue? Still open.");
    expect(decisionsText([], text)).toBe("");
  });

  it("puts a question with a default and at most six choices", () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ card: `c${i}`, text: `Card ${i}` }));
    const d = newDecision("  ", many, ana, 5);
    expect(d.q).toBe(DEFAULT_QUESTION);
    expect(d.choices).toHaveLength(6);
    expect(itemProblem(d)).toBeNull();
  });

  it("lets whoever put it, or whoever runs the session, decide", () => {
    expect(canDecide(q(), "ana", false)).toBe(true);
    expect(canDecide(q(), "ben", false)).toBe(false);
    expect(canDecide(q(), "ben", true)).toBe(true);
  });

  it("moves a place with the keys and the pointer, inside the square", () => {
    expect(nudge({ impact: 50, effort: 50 }, "ArrowUp", false)).toEqual({ impact: 55, effort: 50 });
    expect(nudge({ impact: 95, effort: 50 }, "ArrowUp", true)).toEqual({ impact: 100, effort: 50 });
    expect(nudge({ impact: 50, effort: 50 }, "ArrowLeft", true)).toEqual({ impact: 50, effort: 30 });
    expect(nudge({ impact: 50, effort: 50 }, "a", false)).toBeNull();
    expect(placeAt(0, 0)).toEqual({ impact: 100, effort: 0 });
    expect(placeAt(1.2, 0.75)).toEqual({ impact: 25, effort: 100 });
    expect(zoneOf(80, 80)).toBe("bet");
    expect(zoneOf(20, 20)).toBe("extra");
    expect(placeText(80, 10)).toBe("high impact, low effort: Quick win");
  });
});
