// What a new note can start from (src/ui/starters.ts): today's date, and the caret where the person writes first.
import { expect, it } from "vitest";
import { extractActionItemLines, titleOf } from "../src/core";
import { homeOf } from "@mini/types/region";
import { FIRST_STARTERS, MORE_STARTERS } from "../src/ui/starters";

const thursday = new Date(2026, 11, 24, 10);
const start = (id: string, now = thursday) => {
  const s = [...FIRST_STARTERS, ...MORE_STARTERS].find((x) => x.id === id);
  if (!s) throw new Error(id);
  const { text, caret } = s.make(now, "en-GB");
  return { title: titleOf(text), before: text.slice(0, caret).split("\n").pop(), text };
};

it("dates the note and puts the caret where the writing starts", () => {
  expect(start("meeting")).toMatchObject({ title: "Meeting · Thursday 24 December", before: "With: " });
  expect(start("week")).toMatchObject({ title: "Week of 21 December", before: "- [ ] " });
  expect(start("project")).toMatchObject({ title: "Project:", before: "# Project: " });
  expect(start("project").text).toContain("Started 24 December 2026");
  expect(start("todo").before).toBe("- [ ] ");
  expect(start("journal").before).toBe("");
});

it("names the week by its Monday, on a Monday, a Sunday and over the new year", () => {
  expect(start("week", new Date(2026, 11, 21, 0, 5)).title).toBe("Week of 21 December");
  expect(start("week", new Date(2026, 11, 27, 23, 55)).title).toBe("Week of 21 December");
  expect(start("week", new Date(2027, 0, 1)).title).toBe("Week of 28 December");
});

it("leaves no mark of its own in the text, and nothing open to do yet", () => {
  for (const s of [...FIRST_STARTERS, ...MORE_STARTERS]) {
    const { text } = s.make(thursday, "en-GB");
    expect(text).not.toContain("|");
    expect(extractActionItemLines(text)).toEqual([]);
  }
});

it("names the week by its Sunday where the person's weeks begin on one", () => {
  const at = globalThis as { miniHome?: unknown }, was = at.miniHome, week = FIRST_STARTERS.find((x) => x.id === "week");
  at.miniHome = homeOf({ country: "US" });
  try { expect(titleOf(week?.make(new Date(2026, 11, 20, 9)).text ?? "")).toMatch(/^Week of .*20/); } finally { at.miniHome = was; }
});
