// Dates go by "Where you are" (Settings, General): a page has it as `miniHome`.
import { installHome } from "@mini/types/homeBoot";
import { homeOf } from "@mini/types/region";
import { expect, it } from "vitest";
import { noteText } from "./collect/note";
import { savedWords } from "./core/agentStorageRows";
import { defaultFolderName } from "./core/bookmarks";
import { historyText } from "./core/noteText";
import { reportWhen } from "./core/xrayReport";

const at = new Date(2026, 11, 4, 14, 5);

function said(country: string): unknown[] {
  installHome(globalThis, homeOf({ country }));
  return [
    / on (.*)\.\n/.exec(noteText("Course", { title: "Course", url: "https://fernhill.example/", at }, []))?.[1],
    savedWords(new Date(2026, 1, 3).getTime(), at.getTime()),
    defaultFolderName(undefined, at),
    historyText([{ url: "https://fernhill.example/", title: "Fernhill", visitedAt: at.getTime() } as Parameters<typeof historyText>[0][number]]).split("\n")[0],
    reportWhen(at),
  ];
}

it("puts the day first in India and the month first in the United States", () => {
  expect(said("IN")).toEqual(["4 December 2026", "3 Feb 2026", "Open tabs, 4 Dec 2026", "## Fri 4 Dec", "4 Dec 2026 at 14:05"]);
  expect(said("US")).toEqual(["December 4, 2026", "Feb 3, 2026", "Open tabs, Dec 4, 2026", "## Fri, Dec 4", "Dec 4, 2026 at 14:05"]);
});
