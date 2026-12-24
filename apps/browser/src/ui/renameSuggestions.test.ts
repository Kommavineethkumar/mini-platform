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

it("offers the site's name last, unless the title already says it", () => {
  expect(renameSuggestions("Pull requests", "https://github.com/pulls")).toEqual(["Github"]);
  expect(renameSuggestions("Pull requests · GitHub", "https://github.com/pulls")).toEqual(["Pull requests", "GitHub"]);
  expect(renameSuggestions("A - B - C - D", "https://news.bbc.co.uk/x")).toEqual(["A", "B", "Bbc"]);
  expect(renameSuggestions("", "https://en.wikipedia.org/wiki/Tea")).toEqual(["Wikipedia"]);
});

it("offers no site for an address, this computer or one of Mini's own pages", () => {
  for (const url of ["http://192.168.1.4:8080/", "http://localhost:3000/", "http://[::1]/", "mini://history", ""]) {
    expect(renameSuggestions("Dashboard", url)).toEqual([]);
  }
});
