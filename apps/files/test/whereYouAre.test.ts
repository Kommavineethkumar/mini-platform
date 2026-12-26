// Dates go by "Where you are" (Settings, General): a page has it as `miniHome`.
import { installHome } from "@mini/types/homeBoot";
import { homeOf } from "@mini/types/region";
import { expect, it } from "vitest";
import { noteText, noteWith } from "../../browser/src/collect/note";
import { dayLabel, shortDay } from "../src/photos/moments";
import { sharedSection } from "../src/shelf/teamHere";
import { savedNote } from "../src/story/origin";
import { dayWords } from "../src/story/words";
import { largeFiles } from "../src/tidy";

const NOW = new Date(2026, 11, 24, 9).getTime(), taken = Date.UTC(2026, 4, 2, 10, 15), file = { v: 1, id: "f1", name: "Plan.pdf", size: 10, by: { id: "a", name: "Asha" }, at: NOW, updatedAt: new Date(2026, 11, 4, 9).getTime(), version: 1, sha256: "", pieces: 1, copy: "" } as const;
/** The day the Browser's note says, read back from the note as it is written here. */
function readBack(): number[] {
  const page = (day: number) => ({ title: "Course", url: "https://fernhill.example/", at: new Date(2026, 11, day) }), first = noteText("Course", page(4), [{ name: "a.pdf", said: "", leaf: "" }]);
  return [first, noteWith(first, page(5), [{ name: "b.pdf", said: "", leaf: "" }])].map((text, i) => new Date(savedNote(text, i ? "b.pdf" : "a.pdf")?.at ?? 0).getDate());
}

function said(country: string): unknown[] {
  installHome(globalThis, homeOf({ country }));
  return [
    dayWords(new Date(2026, 11, 4).getTime(), NOW),
    dayWords(new Date(2025, 11, 4).getTime(), NOW),
    [dayLabel(taken, 2026), dayLabel(taken, 2027), shortDay(taken)],
    sharedSection({ me: "b", name: "Studio", on: "2026-12-05", files: [{ ...file }] }, "plan", NOW)?.title,
    largeFiles({ path: "", minMb: 1, limit: 5 }, [{ path: "a.mov", name: "a.mov", bytes: 5_000_000, modifiedAt: new Date(2026, 1, 3).getTime() }], true, NOW).text.match(/[A-Z]\w+ \d+, 2026|\d+ \w+ 2026/)?.[0],
    readBack(),
  ];
}

it("puts the day first in India and the month first in the United States", () => {
  expect(said("IN")).toEqual(["on 4 December", "on 4 December 2025", ["Saturday 2 May", "Saturday 2 May 2026", "2 May"], "Shared in Studio, as of 5 Dec", "3 February 2026", [4, 5]]);
  expect(said("US")).toEqual(["on December 4", "on December 4, 2025", ["Saturday, May 2", "Saturday, May 2, 2026", "May 2"], "Shared in Studio, as of Dec 5", "February 3, 2026", [4, 5]]);
});
