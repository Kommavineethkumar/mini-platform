// The dates of a school term or a season, pasted by somebody who organises it: what comes back, and dates in figures.
import { afterEach, describe, expect, it, vi } from "vitest";
import { rowRepeats } from "../src/fromPage";
import * as locale from "../src/locale";
import type { Stored } from "../src/model";
import { readPasted } from "../src/pasted";
import { manySaid, rowEvent } from "../src/sentMany";

const now = new Date(2026, 11, 28, 20, 0).getTime(), host = { id: "u1", name: "Rico" };
const paste = (text: string, stored: Stored[] = []) => readPasted(text, { now, weekStart: 1, stored });
const rows = (text: string) => paste(text).many.rows.map((r) => [r.title, r.date, r.last, r.start]);
afterEach(() => { vi.restoreAllMocks(); });

it("a term's dates: each on its own day, whatever way it is written", () => {
  const all = paste("Parents evening Wed 13 January 6pm - 8pm\nHalf term 15-19 February\nBake sale 29/1 3.15pm\nHalf term 15/2 - 19/2\nBring 2 bags");
  expect(all.many.rows.map((r) => [r.title, r.date, r.last, r.start])).toEqual([
    ["Parents evening", "2027-01-13", "", "18:00"], ["Half term", "2027-02-15", "2027-02-19", ""], ["Bake sale", "2027-01-29", "", "15:15"], ["Half term", "2027-02-15", "2027-02-19", ""],
  ]);
  expect(manySaid(all.many)).toContain("Left out, with no day that could be read: “Bring 2 bags”.");
});

describe("what comes back", () => {
  it("is an event that repeats, from its first day to its last", () => {
    const [meeting, swimming] = paste("Volunteers meeting every Tuesday 7pm from 4 January\nSwimming Tuesdays 2pm, 12 January to 16 March").many.rows;
    if (!meeting || !swimming) throw new Error("no rows");
    expect(rowRepeats(meeting, now)).toBe("Every week.");
    expect(rowEvent(meeting, { host, from: undefined })).toMatchObject({ title: "Volunteers meeting", start: new Date(2027, 0, 5, 19).getTime(), repeat: "weekly" });
    expect(rowEvent(swimming, { host, from: undefined })).toMatchObject({ title: "Swimming", start: new Date(2027, 0, 12, 14).getTime(), repeat: "weekly", until: "2027-03-16" });
  });
  it("on two weekdays is a row for each, and one that is over is left out", () => {
    const { many } = paste("Choir every Tue and Thu 4pm until 25 March\nOld club every Monday until 3 March 2025");
    expect(many.rows.map((r) => [r.title, r.date, r.start, r.until])).toEqual([["Choir", "2026-12-29", "16:00", "2027-03-25"], ["Choir", "2026-12-31", "16:00", "2027-03-25"]]);
    expect(many.past).toBe(1);
  });
  it("opens as the list by itself too, since the form would read it as one day", () => {
    expect(paste("Choir every Thursday 4pm").list).toBe(true);
    expect(paste("Bake sale 29/1 3.15pm")).toMatchObject({ list: true, count: 1 });
    expect(paste("Bake sale 29 January 3.15pm")).toMatchObject({ list: false, count: 1 });
  });
});

describe("dates in figures", () => {
  it("go by one that can be read one way only, or by its weekday", () => {
    vi.spyOn(locale, "localeDayFirst").mockReturnValue(false);
    expect(rows("Quiz 5/2 7.30pm\nBake sale 29/1")).toEqual([["Quiz", "2027-02-05", "", "19:30"], ["Bake sale", "2027-01-29", "", ""]]);
    expect(rows("Fri 5/2 Disco\n4/5 Sports day")).toEqual([["Disco", "2027-02-05", "", ""], ["Sports day", "2027-05-04", "", ""]]);
    vi.mocked(locale.localeDayFirst).mockReturnValue(true);
    expect(rows("Quiz 5/2 7.30pm\nBake sale 1/29")).toEqual([["Quiz", "2027-05-02", "", "19:30"], ["Bake sale", "2027-01-29", "", ""]]);
  });
  it("else by how this person writes them, and the row says how each was read", () => {
    vi.spyOn(locale, "localeDayFirst").mockReturnValue(true);
    const [day] = paste("4/5 Sports day\n5/6 Fair").many.rows;
    expect(day).toMatchObject({ date: "2027-05-04" });
    expect(day?.check).toMatch(/^Read as .*May 4.*\.$/);
    vi.mocked(locale.localeDayFirst).mockReturnValue(false);
    expect(paste("4/5 Sports day\n5/6 Fair").many.rows[0]).toMatchObject({ date: "2027-04-05" });
  });
  it("one that is no day is never put on the day of the line above", () => {
    const { many } = paste("Mon 11 January\n10:00 Rehearsal\n31/02 11:00 Club");
    expect(many.rows.map((r) => [r.title, r.date])).toEqual([["Rehearsal", "2027-01-11"]]);
    expect(many.unread).toEqual(["31/02 11:00 Club"]);
  });
});
