// Look again, "Show what it said before" (pure part): which added paragraph rewrote which removed one, and what each passage said.
import { describe, expect, it } from "vitest";
import { meaningfulChanges } from "./lookAgain";
import { NEW_LINE, beforeOf, beforeSaid, beforeText, likeness, rewritePairs } from "./lookAgainBefore";

const text = (...ps: string[]) => ps.join("\n\n");
const pairsOf = (before: string[], after: string[]) => {
  const prev = text(...before), latest = text(...after);
  const { entries } = meaningfulChanges(prev, latest);
  return { entries, pairs: rewritePairs(prev, latest, entries) };
};
const KEEP1 = "The harbour office is open every day of the week for questions.";
const KEEP2 = "Bicycles travel free on every sailing when there is room on deck.";

describe("rewritePairs", () => {
  it("pairs a paragraph that took another's place, with nothing kept between them", () => {
    const { entries, pairs } = pairsOf(
      [KEEP1, "Viewings by appointment only, call the agent.", KEEP2],
      [KEEP1, "Viewings on Saturday morning, book a slot with the agent.", KEEP2],
    );
    expect(entries.map((e) => e.kind)).toEqual(["removed", "added"]);
    expect(pairs).toEqual({ 1: 0 });
    expect(beforeOf(entries, 1, pairs)).toEqual({ kind: "rewrote", text: "Viewings by appointment only, call the agent.", removed: 0 });
  });

  it("does not pair a removed paragraph with an added one elsewhere on the page", () => {
    const { entries, pairs } = pairsOf(
      ["The old notice about winter sailings is no longer needed here.", KEEP1, KEEP2],
      [KEEP1, KEEP2, "A new café opens at the pier next month for all travellers."],
    );
    expect(entries.map((e) => e.kind)).toEqual(["removed", "added"]);
    expect(pairs).toEqual({});
    expect(beforeOf(entries, 1, pairs)).toEqual({ kind: "new" });
  });

  it("pairs several in order when each pair is alike, and by likeness otherwise", () => {
    const same = pairsOf(
      [KEEP1, "Step one: open the harbour app on your phone.", "Step two: pick the sailing you want today.", KEEP2],
      [KEEP1, "Step one: open the harbour app on your phone or tablet.", "Step two: pick the sailing you want to take.", KEEP2],
    );
    expect(same.entries.map((e) => e.kind)).toEqual(["removed", "removed", "added", "added"]);
    expect(same.pairs).toEqual({ 2: 0, 3: 1 });

    // One paragraph split in two: the closer half gets it, the other is new.
    const split = pairsOf(
      [KEEP1, "Tickets are sold at the pier kiosk from seven in the morning.", KEEP2],
      [KEEP1, "Ferries to the outer islands leave from berth four this winter.", "Tickets are sold at the pier kiosk from six in the morning.", KEEP2],
    );
    expect(split.entries.map((e) => e.kind)).toEqual(["removed", "added", "added"]);
    expect(split.pairs).toEqual({ 2: 0 });
    expect(beforeOf(split.entries, 1, split.pairs)).toEqual({ kind: "new" });
  });

  it("leaves a changed figure to its own before text", () => {
    const { entries, pairs } = pairsOf(
      [KEEP1, "Day return fare €22, children under 12 travel free.", KEEP2],
      [KEEP1, "Day return fare €24, children under 12 travel free.", KEEP2],
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].kind).toBe("changed");
    expect(pairs).toEqual({});
    expect(beforeOf(entries, 0, pairs)).toEqual({ kind: "changed", text: "Day return fare €22, children under 12 travel free." });
  });

  it("says nothing for a removed paragraph or one out of range", () => {
    const { entries, pairs } = pairsOf([KEEP1, "This paragraph goes away for good now.", KEEP2], [KEEP1, KEEP2]);
    expect(beforeOf(entries, 0, pairs)).toBeUndefined();
    expect(beforeOf(entries, 5, pairs)).toBeUndefined();
  });
});

describe("words", () => {
  it("likeness is 1 for the same words and 0 for none shared", () => {
    expect(likeness("A b c", "c B a")).toBe(1);
    expect(likeness("one two", "three four")).toBe(0);
    expect(likeness("", "x")).toBe(0);
  });

  it("cuts a long before text on a word, and says it to screen readers", () => {
    const long = "word ".repeat(400);
    const cut = beforeText(long, 50);
    expect(cut.length).toBeLessThanOrEqual(50);
    expect(cut.endsWith("…")).toBe(true);
    expect(beforeSaid({ kind: "changed", text: "Day return €22" })).toBe(" Before: Day return €22");
    expect(beforeSaid({ kind: "new" })).toBe(" It is new.");
    expect(beforeSaid(undefined)).toBe("");
    expect(NEW_LINE).not.toMatch(/—/);
  });
});
