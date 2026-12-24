// An event on its way out: the words it is sent as, the way back, and the note written about it (sendOut.ts).
import { describe, expect, it } from "vitest";
import type { ScheduleEvent, Stored } from "../src/model";
import { readEventRef } from "../src/sentIn";
import { NOTES_MAX, eventBack, eventText, noteAbout, noteKey, notesAreNear, occurrenceOn, readNoteIds, whenWords, withNoteId } from "../src/sendOut";

const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
const base: ScheduleEvent = { title: "Launch review", kind: "review", start: at(28, 10), end: at(28, 11), host: { id: "u1", name: "Rico" }, attendees: [{ id: "u2", name: "Asha" }] };
const stored = (value: ScheduleEvent): Stored => ({ id: "e1", value, private: false, readOnly: false });

describe("an event as words", () => {
  it("says when, how it repeats, where to join and its notes, and names nobody", () => {
    const text = eventText({ ...base, repeat: "weekly", link: "https://meet.example.com/x", notes: "Bring the list.\n", from: { app: "dev.mini.notes", title: "Secret plan" } }, false);
    expect(text).toMatch(/^Monday, December 28, 2026, 10:00 – 11:00\nRepeats every week\nhttps:\/\/meet\.example\.com\/x\n\nBring the list\.$/);
    expect(text).not.toMatch(/Rico|Asha|Secret/);
    expect(eventText(base, false)).toBe("Monday, December 28, 2026, 10:00 – 11:00");
  });

  it("says the day it ends on when that is another one", () => {
    expect(whenWords({ start: at(28, 22), end: at(29, 1) }, false)).toBe("Monday, December 28, 2026, 22:00 – 01:00 (ends Tuesday, December 29, 2026)");
    expect(whenWords({ start: at(28, 22), end: at(29, 0) }, false)).not.toContain("ends");
  });

  it("a note about it starts with its name and when it is", () => {
    expect(noteAbout(base, false)).toBe("Launch review\nMonday, December 28, 2026, 10:00 – 11:00\n\n");
  });
});

describe("the way back", () => {
  it("is ids only, and Schedule reads what it sends", () => {
    expect(eventBack("e1")).toEqual({ view: "main", params: { event: "e1" } });
    expect(readEventRef(eventBack("e1", "2026-12-28").params)).toEqual({ event: "e1", day: "2026-12-28" });
  });

  it("finds the day of a series that was named, else the next time, and a single event whenever it was", () => {
    const series = stored({ ...base, repeat: "weekly" });
    expect(occurrenceOn(series, "2027-01-04", at(24, 9))?.day).toBe("2027-01-04");
    expect(occurrenceOn(series, "2027-01-05", at(24, 9))).toBeNull();
    expect(occurrenceOn(series, undefined, at(29, 9))?.day).toBe("2027-01-04");
    expect(occurrenceOn(stored({ ...base, repeat: "weekly", count: 1 }), undefined, new Date(2027, 5, 1).getTime())?.day).toBe("2026-12-28");
    expect(occurrenceOn(stored(base), "2030-01-01", at(24, 9))?.day).toBe("2026-12-28");
  });
});

describe("notes about it", () => {
  it("are offered in sight from half an hour before, and after", () => {
    expect([at(28, 9, 29), at(28, 9, 30), at(28, 10, 30), at(30, 9)].map((t) => notesAreNear(base, t))).toEqual([false, true, true, true]);
  });

  it("are remembered per time of the event, and anything else that was stored is dropped", () => {
    const key = noteKey("e1", "2026-12-28");
    expect(readNoteIds([[key, "n_1"], ["x"], 4, ["a", 5], null])).toEqual([[key, "n_1"]]);
    expect(readNoteIds({})).toEqual([]);
    expect(withNoteId([[key, "n_1"]], key, "n_2")).toEqual([[key, "n_2"]]);
    expect(withNoteId(Array.from({ length: NOTES_MAX }, (_, i) => [`k${i}`, "n"] as [string, string]), key, "n_1")).toHaveLength(NOTES_MAX);
  });
});
