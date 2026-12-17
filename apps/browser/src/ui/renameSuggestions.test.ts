import { expect, it } from "vitest";
import { renameSuggestions } from "./renameSuggestions";

it("offers each part of a title split by a dash, pipe or dot", () => {
  expect(renameSuggestions("Quarterly report – Google Docs")).toEqual(["Quarterly report", "Google Docs"]);
  expect(renameSuggestions("Inbox (3) | Mail · Example")).toEqual(["Inbox (3)", "Mail", "Example"]);
});

it("offers the first few words of a long title with no separator, and nothing for a short one", () => {
  expect(renameSuggestions("How to plant tomatoes in a small city garden")).toEqual(["How to plant tomatoes"]);
  expect(renameSuggestions("Weather")).toEqual([]);
  expect(renameSuggestions("   ")).toEqual([]);
});

it("drops repeats and keeps at most three", () => {
  expect(renameSuggestions("A - a - B - C - D")).toEqual(["A", "B", "C"]);
  expect(renameSuggestions("Docs - Docs - Home")).toEqual(["Docs", "Home"]);
});
