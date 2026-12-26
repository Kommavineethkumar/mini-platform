// Dates go by "Where you are" (Settings, General): a page has it as `miniHome`.
import { installHome } from "@mini/types/homeBoot";
import { homeOf } from "@mini/types/region";
import { expect, it } from "vitest";
import { chatExportDate } from "../src/core/chat-export";
import { dateText, readText } from "../src/core/document/show";
import { sourceLine } from "../src/core/memory/inject";
import type { MemoryItem } from "../src/core/memory/types";
import { dayWords } from "../src/ui/appMentions";

const at = Date.UTC(2026, 11, 24, 12, 5), pasted = { type: "fact", text: "x", author: "import", createdAt: at, source: { via: "paste", at } } as unknown as MemoryItem;

function said(country: string): unknown[] {
  installHome(globalThis, homeOf({ country }));
  return [
    chatExportDate({ createdAt: at, updatedAt: at + 86_400_000 }, 0),
    dateText("2026-12-24", 0),
    readText(at, 0),
    sourceLine(pasted).split(" · ")[1],
    dayWords("2027-01-08", new Date(2026, 11, 24)),
    dayWords("2028-01-07", new Date(2026, 11, 24)),
  ];
}

it("puts the day first in India and the month first in the United States", () => {
  expect(said("IN")).toEqual(["24 December 2026 to 25 December 2026", "Thu 24 Dec 2026", "24 Dec 2026, 12:05", "24 Dec", "Fri 8 Jan", "Fri 7 Jan 2028"]);
  expect(said("US")).toEqual(["December 24, 2026 to December 25, 2026", "Thu, Dec 24, 2026", "Dec 24, 2026, 12:05", "Dec 24", "Fri, Jan 8", "Fri, Jan 7, 2028"]);
});
