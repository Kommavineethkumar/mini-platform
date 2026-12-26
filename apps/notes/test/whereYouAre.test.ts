// Dates go by "Where you are" (Settings, General): a page has it as `miniHome`, and a worker as `miniCountry`.
import { installHome } from "@mini/types/homeBoot";
import { homeOf } from "@mini/types/region";
import { expect, it } from "vitest";
import { longDay, shortDay } from "../src/gothrough/model";
import { meetingFacts, meetingOf } from "../src/meeting/model";
import { nextWords } from "../src/runs/Schedule";
import { openAnswer, openAsk, openTodos } from "../src/todos/list";
import { movedWords, wordsWithDay } from "../src/todos/move";
import { unchangedAnswer } from "../src/unchanged";

const NOW = new Date(2026, 11, 14, 9).getTime(), TODAY = "2026-12-14";
const note = { id: "n1", text: "Home\n\n- [ ] Pay the deposit 2026-12-25", pinned: false, createdAt: NOW, updatedAt: NOW };
const start = new Date(2026, 11, 25, 10).getTime(), meeting = { key: "k", title: "Review", start, end: start + 3_600_000 };

function said(country: string): unknown[] {
  installHome(globalThis, homeOf({ country }));
  return inWorker();
}
function inWorker(): unknown[] {
  return [
    longDay(NOW),
    shortDay(new Date(2026, 11, 3).getTime(), NOW),
    meetingFacts(meeting, meetingOf(meeting, start)).day,
    nextWords(new Date(2026, 11, 25, 8).getTime(), NOW).split(" at ")[0],
    openAnswer(openTodos([note], openAsk({}, NOW), TODAY), 5).todos[0]?.said,
    [wordsWithDay("Pay rent", "2026-12-25", TODAY), wordsWithDay("Pay rent", "2028-03-01", TODAY)],
    movedWords("Pay rent Dec 25", TODAY, "2026-12-28"),
    unchangedAnswer([{ id: "a", title: "Old", updatedAt: new Date(2026, 1, 3).getTime() }], { days: 90, before: NOW, limit: 5 }).text,
  ];
}

it("puts the day first in India and the month first in the United States", () => {
  expect(said("IN")).toEqual(["14 December 2026", "3 Dec", "25 December 2026", "25 Dec", "Pay the deposit, due 25 Dec", ["Pay rent 25 Dec", "Pay rent 1 Mar 2028"], "Pay rent Dec 28", "- [[Old]], last changed 3 Feb 2026"]);
  expect(said("US")).toEqual(["December 14, 2026", "Dec 3", "December 25, 2026", "Dec 25", "Pay the deposit, due Dec 25", ["Pay rent Dec 25", "Pay rent Mar 1, 2028"], "Pay rent Dec 28", "- [[Old]], last changed Feb 3, 2026"]);
});

it("is the same in a worker, which is told the country alone", () => {
  const here = globalThis as { miniHome?: unknown; miniCountry?: string };
  for (const country of ["IN", "US"]) {
    const page = said(country);
    delete here.miniHome;
    here.miniCountry = country;
    expect(inWorker()).toEqual(page);
    delete here.miniCountry;
  }
});
