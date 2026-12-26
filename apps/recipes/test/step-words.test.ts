// The templates in a step, said in words, and an edit of those words carried back to the template.
import { describe, expect, it } from "vitest";
import { type WordsFor, editShown, keptSlice, pathProblem, pathWords, pieceAt, piecesOf, rewriteSteps, shownOf } from "../src/stepWords";

const W: WordsFor = { inputs: [{ name: "url", label: "Page address" }, { name: "steps", label: "Shadowed" }], steps: ["Collect activity", "Open page"] };
const show = (kept: string) => shownOf(piecesOf(kept, W));
const edit = (kept: string, next: string, caret: number | null, o: { was?: { start: number; end: number }; as?: string } = {}) => editShown(piecesOf(kept, W), next, W, { caret, ...o });

describe("in words", () => {
  it("names inputs, dates and results", () => {
    expect(show("Read {{url}} on {{ today }}: {{steps.0.output.text}}")).toBe("Read [Page address] on [Today’s date]: [Result of step 1: Collect activity]");
    expect(["inputs.url", "steps.1.output.tabId", "steps.1.output", "steps.0.output.notes.0.title", "steps.0.error", "steps.removed.output.text", "gone"].map((p) => pathWords(p, W))).toEqual([
      "Page address", "Tab ID from step 2: Open page", "Everything from step 2: Open page", "Notes, number 1, title from step 1: Collect activity",
      "Problem of step 1: Collect activity", "Result of a step that was removed", "Not in this recipe: gone",
    ]);
  });
  it("leaves text that only looks like one alone", () => {
    for (const t of ["[Page address]", "{{}}", "{{a b}}", "{ {url} }", ""]) expect(show(t)).toBe(t);
  });
});

describe("editing what is shown", () => {
  it("keeps every template as it was written", () => {
    const kept = "A {{ url }} b {{inputs.url}}";
    const shown = show(kept);
    expect(edit(kept, `${shown}!`, shown.length + 1).kept).toBe(`${kept}!`);
    expect(edit(kept, `x${shown}`, 1).kept).toBe(`x${kept}`);
    expect(edit(kept, shown, null).kept).toBe(kept);
  });
  it("types a bracket beside a template without breaking it", () => {
    expect(edit("{{url}}", "[[Page address]", 1).kept).toBe("[{{url}}");
    expect(edit("{{url}}", "[Page address]]", 15).kept).toBe("{{url}}]");
  });
  it("takes a template out whole, by any part of it, and never leaves half of its words", () => {
    expect(edit("a {{url}} b", "a [Page address b", 15)).toEqual({ kept: "a  b", caret: 2 });
    expect(edit("a {{url}} b", "a [", 3, { was: { start: 3, end: 18 } })).toEqual({ kept: "a ", caret: 2 });
    expect(edit("{{url}}b", "[b", 1, { was: { start: 0, end: 14 } })).toEqual({ kept: "[b", caret: 1 });
  });
  it("keeps the templates after a word that was put right behind the caret", () => {
    const next = "the [Page address] now";
    expect(edit("teh {{url}} now", next, next.length).kept).toBe("the {{url}} now");
  });
  it("puts what is typed in the middle of one after it", () => {
    expect(edit("{{url}} b", "[Pagex address] b", 6)).toEqual({ kept: "{{url}}x b", caret: 15 });
  });
  it("puts in a template, over what was selected, with the caret after its words", () => {
    expect(edit("Hi there", "Hi [Today’s date]", 17, { was: { start: 3, end: 8 }, as: "{{today}}" })).toEqual({ kept: "Hi {{today}}", caret: 17 });
  });
  it("still takes a template typed by hand", () => {
    const { kept, caret } = edit("See {{url}", "See {{url}}", 11);
    expect([kept, show(kept), caret]).toEqual(["See {{url}}", "See [Page address]", 18]);
  });
  it("copies templates, and steps over them as over one letter", () => {
    const p = piecesOf("a{{url}}b", W); // a[Page address]b
    expect(keptSlice(p, 0, 1)).toBe("a");
    expect(keptSlice(p, 5, 16)).toBe("{{url}}b");
    expect([pieceAt(p, 1, "after"), pieceAt(p, 15, "before"), pieceAt(p, 4, "in"), pieceAt(p, 1, "in")]).toEqual([{ start: 1, end: 15 }, { start: 1, end: 15 }, { start: 1, end: 15 }, null]);
  });
});

describe("a step's use of others", () => {
  it("is rewritten in place, and nothing else is", () => {
    const to = (n: number) => [1, 0, undefined][n];
    expect(rewriteSteps("{{steps.0.output.text}} {{ steps.1.output }} {{steps.2.output.text}} {{step.0}} steps.0.output {{url}}", to))
      .toBe("{{steps.1.output.text}} {{ steps.0.output }} {{steps.removed.output.text}} {{step.0}} steps.0.output {{url}}");
  });
  it("is said to be wrong when there is nothing there yet", () => {
    expect(pathProblem("steps.0.output.text", 1, W)).toBeNull();
    expect(pathProblem("steps.1.output.text", 1, W)).toContain("its own result");
    expect(pathProblem("steps.1.output.text", 0, W)).toBe("uses the result of step 2, which runs after it");
    expect(pathProblem("steps.5.output", 1, W)).toContain("step 6, which is not in this recipe");
    expect(pathProblem("steps.removed.output", 1, W)).toContain("was removed");
    expect(pathProblem("gone", 1, W)).toContain("“gone”");
    expect([pathProblem("today", 0, W), pathProblem("url", 0, W), pathProblem("inputs.url", 0, W)]).toEqual([null, null, null]);
  });
});
