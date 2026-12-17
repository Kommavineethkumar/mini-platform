// The Notebook's find box: lines holding every word of the query, any case; an empty query keeps all.
import { describe, expect, it } from "vitest";
import { matchNotebook } from "../src/ui/Notebook";

const lines = [{ text: "I prefer short answers" }, { text: "The staging server is called Orion" }, { text: "Short meetings only" }];

describe("matchNotebook", () => {
  it("keeps every line for an empty or blank query", () => {
    expect(matchNotebook(lines, "")).toHaveLength(3);
    expect(matchNotebook(lines, "   ")).toHaveLength(3);
  });
  it("matches every word, in any case and order", () => {
    expect(matchNotebook(lines, "SHORT").map((l) => l.text)).toEqual(["I prefer short answers", "Short meetings only"]);
    expect(matchNotebook(lines, "answers short").map((l) => l.text)).toEqual(["I prefer short answers"]);
    expect(matchNotebook(lines, "orion nope")).toEqual([]);
  });
});
