// The one condition a routine that waits for something can have.
import { describe, expect, it } from "vitest";
import { describeWhen } from "../src/core";
import { startWords } from "../src/routineWords";
import { HOUR_STARTS, countHour } from "../src/eventCap";
import { fitsOnly, onlyFor, onlyProblem, onlyWords } from "../src/eventOnly";

const PAGE = "browser.bookmarked", MOVED = "teamboard.task.moved";
const page = { url: "https://docs.example.com/x", title: "Invoice March", folder: "Work" };
const fits = (field: string, value: string, payload: Record<string, unknown> = page, event = PAGE) => fitsOnly(event, { field, value }, payload);

describe("does it fit", () => {
  it("a site takes its subdomains and no look-alike", () => {
    expect([fits("url:site", "example.com"), fits("url:site", "docs.example.com"), fits("url:site", "https://www.example.com/a")]).toEqual([true, true, true]);
    expect([fits("url:site", "ample.com"), fits("url:site", "other.example.com"), fits("url:site", "example.com.evil.test")]).toEqual([false, false, false]);
    expect([fits("url:site", "example.com", { url: "https://example.com@evil.test/" }), fits("url:site", "example.com", { url: "https://evil.test/?example.com" })]).toEqual([false, false]);
  });
  it("words and folders do not care for capitals, and who it comes from is part of a name", () => {
    expect([fits("title:has", "invoice"), fits("folder:same", "WORK"), fits("folder:same", "wor")]).toEqual([true, true, false]);
    expect(fits("from:has", "sam", { title: "Offer", from: "Sam Lee" }, "platform.item.handed")).toBe(true);
  });
  it("none is every time, and one that can't be read is never every time", () => {
    expect([fitsOnly(PAGE, undefined, page), fitsOnly(PAGE, null, page)]).toEqual([true, true]);
    for (const bad of [3, "x", {}, { field: "nope", value: "x" }, { field: "title:has", value: " " }, { field: "constructor", value: "x" }, { field: "column:same", value: "Work" }]) expect(fitsOnly(PAGE, bad, page), JSON.stringify(bad)).toBe(false);
    expect([fits("title:has", "x", {}), fits("title:has", "x", { title: { x: 1 } })]).toEqual([false, false]);
  });
});

it("is kept tidy, said in words, and refused in words when it is empty", () => {
  expect(onlyFor(PAGE, { field: "url:site", value: " HTTPS://www.Example.com:8080/a?b " })).toEqual({ field: "url:site", value: "example.com" });
  expect(onlyFor("acme.sent", { field: "title:has", value: "x" })).toBeUndefined();
  expect(onlyWords(MOVED, { field: "column:same", value: " Review\n" })).toBe(": Review");
  expect(describeWhen({ schedule: { kind: "event" }, triggerOnEvent: PAGE, eventOnly: { field: "url:site", value: "example.com" } })).toBe("Runs when a page is bookmarked on example.com");
  expect(startWords({ schedule: { kind: "daily", at: "09:00" }, triggerOnEvent: PAGE, eventOnly: { field: "folder:same", value: "Travel" } })).toBe("Every day at 09:00, and when a page is bookmarked in the folder Travel");
  expect([onlyProblem(PAGE, "", ""), onlyProblem(PAGE, "url:site", "two words"), onlyProblem(PAGE, "folder:same", " ")]).toEqual([null, "Type the site, like example.com.", "Fill in “Bookmark folder”, or choose every time."]);
});

it("a routine that starts too often is stopped, and an hour that is over counts for nothing", () => {
  const T = 1_800_000_000_000;
  let starts: number[] | null = null;
  for (let i = 0; i < HOUR_STARTS; i++) starts = countHour(starts, T + i * 1000);
  expect(starts).toHaveLength(HOUR_STARTS);
  expect(countHour(starts, T + 90_000)).toBeNull();
  expect(countHour(starts, T + 60 * 60_000 + 30_000)).toHaveLength(HOUR_STARTS - 30);
  for (const bad of [null, "x", [null, "1", T + 5]]) expect(countHour(bad, T)).toEqual([T]); // one in the future is a clock put back
});
