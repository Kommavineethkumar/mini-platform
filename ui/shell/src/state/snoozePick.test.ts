// "Pick a time…" (flow TAB-08): the picker's logic. Times are local, like the clock the person sees.
import { describe, expect, it } from "vitest";
import { PICK_MAX_AHEAD_MS, checkPick, dateValue, defaultPick, parsePick, pickSaid, pickWords, timeValue } from "./snoozePick";

// Thursday, December 10 2026, 3:42 PM local time.
const NOW = new Date(2026, 11, 10, 15, 42).getTime();

describe("snooze picker", () => {
  it("writes a moment as the date and time fields' values", () => {
    expect(dateValue(NOW)).toBe("2026-12-10");
    expect(timeValue(NOW)).toBe("15:42");
    expect(timeValue(new Date(2026, 0, 5, 7, 3).getTime())).toBe("07:03");
  });

  it("starts at tomorrow 9:00, across a month and a year's end too", () => {
    expect(defaultPick(NOW)).toEqual({ date: "2026-12-11", time: "09:00" });
    expect(defaultPick(new Date(2026, 11, 31, 23, 59).getTime())).toEqual({ date: "2027-01-01", time: "09:00" });
  });

  it("reads the fields back as one local moment", () => {
    expect(parsePick("2026-12-12", "14:30")).toBe(new Date(2026, 11, 12, 14, 30).getTime());
    expect(parsePick("2026-12-12", "14:30:00")).toBe(new Date(2026, 11, 12, 14, 30).getTime()); // a field with seconds
    expect(parsePick("2026-12-12", "")).toBeNull();
    expect(parsePick("", "09:00")).toBeNull();
    expect(parsePick("2026-02-30", "09:00")).toBeNull(); // no February 30
    expect(parsePick("2026-13-01", "09:00")).toBeNull();
    expect(parsePick("2026-12-12", "24:00")).toBeNull();
    expect(parsePick("12/12/2026", "9:00")).toBeNull();
  });

  it("refuses a time in the past with a plain line, and one more than a year away", () => {
    const past = checkPick("2026-12-10", "15:00", NOW);
    expect(past).toEqual({ ok: false, why: "past", line: "That time has already passed. Pick a later one." });
    // This very minute has passed too: a snooze must end at least a minute ahead.
    expect(checkPick("2026-12-10", "15:42", NOW).ok).toBe(false);
    expect(checkPick("2026-12-09", "20:00", NOW)).toMatchObject({ why: "past" });
    expect(checkPick("2026-12-10", "15:44", NOW)).toEqual({ ok: true, until: new Date(2026, 11, 10, 15, 44).getTime() });
    expect(checkPick("2027-12-11", "09:00", NOW)).toEqual({ ok: false, why: "far", line: "Pick a time within a year." });
    const inAYear = NOW + PICK_MAX_AHEAD_MS - 60_000;
    expect(checkPick(dateValue(inAYear), timeValue(inAYear), NOW).ok).toBe(true);
    expect(checkPick("2026-12-12", "", NOW)).toEqual({ ok: false, why: "empty", line: "Choose a date and a time." });
  });

  it("says the moment in the person's own clock, and beside its fields the day it is and how far off", () => {
    const t = new Date(2026, 11, 12, 14, 30).getTime();
    const words = pickWords(t);
    // The runtime's own locale and zone decide the words: the same formatter, asked here, must agree.
    expect(words).toBe(new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }).format(t));
    expect(words).toContain("12");
    const said = (...d: [number, number, number, number]) => pickSaid(new Date(2026, ...d).getTime(), NOW).replace(/\u202f/g, " ");
    // NOW is Thursday, December 10 at 15:42.
    expect(said(11, 10, 16, 27)).toMatch(/^Today at .*, in 45 min$/);
    expect(said(11, 10, 16, 42)).toMatch(/^Today at .*, in 1 hour$/);
    expect(said(11, 10, 20, 42)).toMatch(/^Today at .*, in 5 hours$/);
    expect(said(11, 11, 9, 0)).toMatch(/^Tomorrow at 9:00[^,]*$/);
    expect(said(11, 12, 9, 0)).toMatch(/^Saturday at .*, in 2 days$/);
    expect(said(11, 26, 9, 0)).toMatch(/^Saturday at .*, in 16 days$/);
  });
});

it("distinguishes an imminent snooze from the past and accepts a full minute", () => {
  const soon = { ok: false, why: "soon", line: "Choose a time at least a minute from now." };
  expect(checkPick("2026-12-10", "15:43", NOW + 31_000)).toEqual(soon);
  expect(checkPick("2026-12-11", "00:00", new Date(2026, 11, 10, 23, 59, 31).getTime())).toEqual(soon);
  expect(checkPick("2026-12-10", "15:42", NOW)).toMatchObject({ why: "past" });
  expect(checkPick("2026-12-10", "15:43", NOW)).toEqual({ ok: true, until: NOW + 60_000 });
});
