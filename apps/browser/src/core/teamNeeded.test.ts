import { describe, expect, it } from "vitest";
import { isDay, isNeeded, neededFirst, neededNow, neededProblem, neededWords, toReadBy } from "./teamNeeded";
import { teamPagesProblem, type TeamRow } from "./teamPages";

// A Tuesday evening, where the reader is.
const now = new Date(2026, 11, 22, 21, 30).getTime();
const row = (id: string, over: Partial<TeamRow> = {}): TeamRow => ({ v: 1, id, url: `https://${id}.example/`, title: id, at: now - 1_000, by: { id: "u_ben", name: "Ben" }, mine: false, read: false, readers: [], pending: false, ...over });

describe("the day", () => {
  it("is a real calendar day and nothing else", () => {
    expect(["2026-12-26", "2028-02-29"].map(isDay)).toEqual([true, true]);
    expect(["2026-02-29", "2026-13-01", "2026-1-1", "", "tomorrow", 5, undefined].some(isDay)).toBe(false);
    const page = (needed: unknown) => teamPagesProblem("p:tides", { v: 1, url: "https://tides.example/", title: "Tides", needed, at: 1, by: { id: "u", name: "U" } });
    expect(page("2026-12-26")).toBeNull();
    expect(page("2026-02-30")).not.toBeNull();
  });

  it("is said as people say it, by the reader's own days", () => {
    expect(neededWords("2026-12-22", now)).toBe("Needed today");
    expect(neededWords("2026-12-23", now)).toBe("Needed by tomorrow");
    expect(neededWords("2026-12-25", now)).toBe(`Needed by ${new Date(2026, 11, 25).toLocaleDateString(undefined, { weekday: "long" })}`);
    // A week on, its name would be today's.
    expect(neededWords("2026-12-29", now)).toMatch(/^Needed by .*29/);
    expect(neededWords("2027-01-06", now)).toContain("2027");
    expect(neededWords("2026-12-21", now)).toBe("Was needed yesterday");
    expect(neededWords("2026-12-18", now)).toMatch(/^Was needed by .*18/);
    expect(["2026-12-21", "2026-12-22", "2026-12-23"].map((d) => neededNow(d, now))).toEqual([true, true, false]);
  });

  it("cannot be over or a slip of the year, but one the page had already is let be", () => {
    expect(neededProblem("", undefined, now)).toBe("");
    expect(neededProblem("2026-12-22", undefined, now)).toBe("");
    expect(neededProblem("2026-12-21", undefined, now)).toBe("Pick today or a later day.");
    expect(neededProblem("2026-12-21", "2026-12-21", now)).toBe("");
    expect(neededProblem("2062-12-22", undefined, now)).toBe("Pick a day within a year.");
  });
});

describe("the list", () => {
  const rows = [row("plain"), row("later", { needed: "2027-01-10" }), row("soon", { needed: "2026-12-24" }), row("done", { needed: "2026-12-23", read: true }), row("own", { needed: "2026-12-23", mine: true }), row("old", { needed: "2026-12-01" })];

  it("puts what the person is to read by a day first, the soonest on top, and leaves the rest as it was", () => {
    expect(toReadBy(rows, now).map((r) => r.id)).toEqual(["soon", "later"]);
    expect(neededFirst(rows, now).map((r) => r.id)).toEqual(["soon", "later", "plain", "done", "own", "old"]);
    expect(neededFirst(rows.slice(0, 1), now)).toEqual(rows.slice(0, 1));
  });

  it("says the day to who has it to read and to who added it, until a week after it", () => {
    expect(rows.filter((r) => isNeeded(r, now)).map((r) => r.id)).toEqual(["later", "soon", "own"]);
    expect(isNeeded(row("late", { needed: "2026-12-15" }), now)).toBe(true);
    expect(isNeeded(row("late", { needed: "2026-12-14" }), now)).toBe(false);
  });
});
