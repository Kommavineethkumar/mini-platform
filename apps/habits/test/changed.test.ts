// What is said when who shared a habit does it another way, and what the person's own takes over from it.
import { describe, expect, it } from "vitest";
import { type Change, changedNote, changedWords, changeOf, detailsOf, seenNext } from "../src/changed";
import type { HabitView } from "../src/core";
import type { Person, SharedHabit } from "../src/together";

const READ: SharedHabit = { name: "Read", every: "day", days: [], times: 0, amount: 1, unit: "" };
const own = (o: Partial<HabitView> = {}) => ({ id: "h1", ...READ, howOften: "Every day", status: "active", ...o }) as HabitView;
const people = [{ id: "asha", name: "Asha", me: false }, { id: "me", name: "Ben", me: true }] as Person[];
const change = (now: Partial<SharedHabit>, o: { seen?: SharedHabit; made?: boolean; own?: HabitView; from?: string } = {}) =>
  changeOf({ made: o.made ?? false, seen: "seen" in o ? o.seen : READ }, o.own ?? own(), { habit: { ...READ, ...now }, from: o.from ?? "asha", people });
const said = (c: Change | undefined) => (c ? [changedWords(c).theirs, changedWords(c).yours, changedNote(c)] : null);

describe("a shared habit that is another way now", () => {
  it("is said in words, by who changed it", () => {
    expect(said(change({ amount: 8, unit: "pages" }))).toEqual(["Asha now keeps it every day, 8 pages.", "Yours is every day.", "Asha changed how often it is"]);
    expect(said(change({ name: "Read a book" }))).toEqual(["Asha now calls it Read a book.", "", "Asha changed its name"]);
    expect(said(change({ every: "days", days: ["mon", "tue", "wed", "thu", "fri"] }, { from: "me" }))).toEqual(["You now keep it Monday to Friday, on another computer.", "Yours is every day.", "you changed how often it is on another computer"]);
    expect(said(change({ every: "week", times: 1 }, { from: "gone" }))?.[0]).toBe("Someone now keeps it once a week.");
  });
  it("is nothing to who shared it, before it is known, when it did not change, or when theirs is so already", () => {
    const weekly = { every: "week" as const, times: 3 };
    expect(change(weekly, { made: true })).toBeUndefined(); expect(change(weekly, { seen: undefined })).toBeUndefined(); expect(change({})).toBeUndefined(); expect(change(weekly, { own: own(weekly) })).toBeUndefined(); expect(change(weekly, { own: own({ status: "stopped" }) })).toBeUndefined();
    // Left over from another kind of "how often", or in another order, it is the same.
    expect(change({ times: 3, days: ["mon"] })).toBeUndefined(); expect(change({ every: "days", days: ["thu", "mon"] }, { seen: { ...READ, every: "days", days: ["mon", "thu"] } })).toBeUndefined();
  });
  it("becomes what is known when there is nothing to ask", () => {
    const weekly: SharedHabit = { ...READ, every: "week", times: 3 };
    expect(seenNext({ made: false }, own(), READ)).toBe(true); expect(seenNext({ made: false, seen: READ }, own(), READ)).toBe(false); expect(seenNext({ made: false, seen: READ }, own(), weekly)).toBe(false); expect(seenNext({ made: false, seen: READ }, own(weekly), weekly)).toBe(true); expect(seenNext({ made: true }, own(), weekly)).toBe(false);
  });
  it("is taken over only in what changed", () => {
    const c = change({ name: "Read a book" }) as Change; expect(detailsOf(c, { ...READ, name: "Read a book", amount: 3 })).toEqual({ name: "Read a book" });
    const d = change({ every: "days", days: ["mon"] }) as Change; expect(detailsOf(d, { ...READ, every: "days", days: ["mon"] })).toEqual({ every: "days", days: ["mon"], amount: 1, unit: "" }); expect(detailsOf(d, READ)).toEqual({ every: "day", amount: 1, unit: "" });
  });
});
