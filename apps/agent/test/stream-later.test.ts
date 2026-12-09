// Come back to it (core/stream/later.ts): the stored list (one per note, soonest first, bounded), what is due and what waits,
// the times on offer, reading a companion's `Follow up:` line, and the words for a time. Local dates throughout, so the cases
// hold in any time zone.
import { describe, expect, it } from "vitest";
import { followUpFrom, laterChoices, MAX_AHEAD_MS, parseWhen, putLater, readLater, splitLater, dropLater, whenLabel, type Later } from "../src/core/stream/later";

/** 2026-12-09 is a Wednesday. */
const t = (d: number, h: number, m = 0, month = 11, y = 2026) => new Date(y, month, d, h, m).getTime();
const WED_10 = t(9, 10);

describe("the list of entries sent forward", () => {
  it("reads leniently: one per note (the last kept), soonest first, malformed rows and bad companions dropped", () => {
    const raw = [
      { noteId: "n_b", at: 300, setAt: 1 },
      { noteId: "n_a", at: 200, setAt: 1, by: { botId: "bot_1", botName: "Scout" } },
      { noteId: "n_b", at: 100, setAt: 2 },
      { noteId: "", at: 1, setAt: 1 },
      { noteId: "n_c", at: "soon", setAt: 1 },
      { noteId: "n_d", at: 50, setAt: 1, by: { botId: 3 } },
      null,
      "x",
    ];
    expect(readLater(raw)).toEqual([
      { noteId: "n_d", at: 50, setAt: 1 },
      { noteId: "n_b", at: 100, setAt: 2 },
      { noteId: "n_a", at: 200, setAt: 1, by: { botId: "bot_1", botName: "Scout" } },
    ]);
    expect(readLater(undefined)).toEqual([]);
    expect(readLater({ noteId: "n_a" })).toEqual([]);
  });

  it("replaces a note's time, drops one, and past the limit keeps the ones chosen last", () => {
    const list: Later[] = [{ noteId: "n_a", at: 500, setAt: 1 }, { noteId: "n_b", at: 100, setAt: 2 }];
    expect(putLater(list, { noteId: "n_a", at: 50, setAt: 3 })).toEqual([{ noteId: "n_a", at: 50, setAt: 3 }, { noteId: "n_b", at: 100, setAt: 2 }]);
    expect(dropLater(list, "n_b")).toEqual([{ noteId: "n_a", at: 500, setAt: 1 }]);
    expect(putLater(list, { noteId: "n_c", at: 900, setAt: 3 }, 2).map((l) => l.noteId)).toEqual(["n_b", "n_c"]);
  });

  it("splits into what is back now and what still waits, leaving out notes that went", () => {
    const list: Later[] = [{ noteId: "n_a", at: 100, setAt: 1 }, { noteId: "n_gone", at: 90, setAt: 1 }, { noteId: "n_b", at: 300, setAt: 1 }, { noteId: "n_c", at: 200, setAt: 1 }];
    const { due, waiting } = splitLater(list, 200, (id) => id !== "n_gone");
    expect(due.map((l) => l.noteId)).toEqual(["n_a", "n_c"]);
    expect(waiting.map((l) => l.noteId)).toEqual(["n_b"]);
  });
});

describe("the times on offer", () => {
  it("offers later today, tomorrow morning, next Monday and a month on", () => {
    expect(laterChoices(WED_10)).toEqual([
      { id: "today", label: "Later today", at: t(9, 13) },
      { id: "tomorrow", label: "Tomorrow morning", at: t(10, 9) },
      { id: "week", label: "Next week", at: t(14, 9) },
      { id: "month", label: "In a month", at: t(9, 9, 0, 12) },
    ]);
  });

  it("leaves out later today in the evening, and next week when that is tomorrow", () => {
    const sunday = t(13, 20);
    expect(laterChoices(sunday).map((c) => c.id)).toEqual(["tomorrow", "month"]);
  });

  it("holds a month on to the month's last day", () => {
    const jan31 = t(31, 10, 0, 0, 2027);
    expect(laterChoices(jan31).find((c) => c.id === "month")?.at).toBe(t(28, 9, 0, 1, 2027));
  });
});

describe("reading a companion's suggested time", () => {
  it("understands the usual phrases, read from when the reply was written", () => {
    const cases: [string, number][] = [
      ["later today", t(9, 13)],
      ["this evening", t(9, 19)],
      ["Tonight.", t(9, 19)],
      ["tomorrow", t(10, 9)],
      ["**Tomorrow morning**", t(10, 9)],
      ["tomorrow evening", t(10, 19)],
      ["next week", t(14, 9)],
      ["Friday", t(11, 9)],
      ["on Fri", t(11, 9)],
      ["next wednesday", t(16, 9)],
      ["Monday evening", t(14, 19)],
      ["this weekend", t(12, 9)],
      ["in 2 hours", t(9, 12)],
      ["in three days", t(12, 9)],
      ["in a week", t(16, 9)],
      ["in a couple of weeks", t(23, 9)],
      ["in a month", t(9, 9, 0, 12)],
      ["next month", t(9, 9, 0, 12)],
      ["2026-12-24", t(24, 9)],
    ];
    for (const [phrase, at] of cases) expect([phrase, parseWhen(phrase, WED_10)]).toEqual([phrase, at]);
  });

  it("refuses what it does not understand, what is past, and what is too far", () => {
    for (const p of ["", "soon", "when you have time", "2026-02-30", "2026-12-01", "in 100 hours", "in 0 days", "2030-01-01", "x".repeat(80)]) expect([p, parseWhen(p, WED_10)]).toEqual([p, undefined]);
    // late in the evening, later today is not a time
    expect(parseWhen("later today", t(9, 21))).toBeUndefined();
    expect(parseWhen("tonight", t(9, 20))).toBeUndefined();
    expect((parseWhen("in 13 months", WED_10) ?? Number.POSITIVE_INFINITY) - WED_10).toBeLessThanOrEqual(MAX_AHEAD_MS);
  });

  it("takes the last Follow up line out of a reply and keeps its time when understood", () => {
    expect(followUpFrom("Friday is a holiday\n\nMove it.\n\nFollow up: tomorrow", WED_10)).toEqual({ text: "Friday is a holiday\n\nMove it.", followUpAt: t(10, 9) });
    expect(followUpFrom("Point\n**Follow-up:** next week", WED_10)).toEqual({ text: "Point", followUpAt: t(14, 9) });
    expect(followUpFrom("Point\n- follow up: *Friday*", WED_10)).toEqual({ text: "Point", followUpAt: t(11, 9) });
    // not understood: the line still goes, so it is never shown raw, and nothing is suggested
    expect(followUpFrom("Point\n\nFollow up: when you feel like it", WED_10)).toEqual({ text: "Point" });
    expect(followUpFrom("No suggestion here", WED_10)).toEqual({ text: "No suggestion here" });
  });
});

describe("the words for a time", () => {
  const time = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  it("says later today, tomorrow, the weekday within a week, else the date", () => {
    expect(whenLabel(t(9, 13), WED_10)).toBe(`later today at ${time(t(9, 13))}`);
    expect(whenLabel(t(10, 9), WED_10)).toBe(`tomorrow at ${time(t(10, 9))}`);
    expect(whenLabel(t(14, 9), WED_10)).toBe(`on ${new Date(t(14, 9)).toLocaleDateString(undefined, { weekday: "long" })} at ${time(t(14, 9))}`);
    expect(whenLabel(t(9, 9, 0, 12), WED_10)).toContain("2027");
    expect(whenLabel(WED_10 - 1, WED_10)).toBe("now");
  });
});
