import { describe, expect, it } from "vitest";
import {
  changeEntry, compareRows, findByName, lastSentence, LOG_MAX, markDone, newChore, nextDue, NOTES_MAX, parseLater, parsePast, parseRhythm, putOffTo, readChore, removeEntry, rowOf, soonDays, summaryText, usualGap, withFields, type Chore,
} from "../src/core";
import { addDays, addMonths, addRhythm, agoText, aheadText, dateText, daysBetween, gapText, isDay, localDay, monthsText } from "../src/days";
import { IDEAS, SHARED_IDEAS, STARTERS } from "../src/ideas";

const chore = (x: Partial<Chore> = {}): Chore => ({ v: 1, id: "a", name: "Change the water filter", every: 3, unit: "month", log: [], logNotes: {}, ...x });
const T = "2026-12-24";

describe("days", () => {
  it("adds months to the last day a shorter month has, and leap days", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonths("2026-01-31", 2)).toBe("2026-03-31");
    expect(addMonths("2026-08-31", 6)).toBe("2027-02-28");
    expect(addMonths("2026-12-31", 1)).toBe("2027-01-31");
    expect(addMonths("2026-01-15", -1)).toBe("2025-12-15");
    expect(addRhythm("2028-02-29", 1, "year")).toBe("2029-02-28");
    expect(addRhythm("2028-02-29", 4, "year")).toBe("2032-02-29");
    expect(addRhythm("2026-12-28", 2, "week")).toBe("2027-01-11");
  });
  it("counts days by the calendar, so a clock change neither skips nor repeats one", () => {
    // Every day of a year, whatever the zone's clock does, is one after the day before it.
    for (let d = "2026-01-01"; d < "2027-01-02"; d = addDays(d, 1)) expect(daysBetween(d, addDays(d, 1))).toBe(1);
    expect(localDay(new Date(2026, 2, 29, 0, 30).getTime())).toBe("2026-03-29");
    expect(localDay(new Date(2026, 9, 25, 23, 59).getTime())).toBe("2026-10-25");
  });
  it("knows a day that exists", () => {
    expect([isDay("2028-02-29"), isDay("2027-02-29"), isDay("2026-13-01"), isDay("2026-1-1"), isDay(5), isDay("x")]).toEqual([true, false, false, false, false, false]);
  });
  it("says how long ago and how far ahead in plain words", () => {
    expect([0, 1, 3, 13, 14, 40, 61, 200, 800].map((n) => agoText(addDays(T, -n), T))).toEqual(["today", "yesterday", "3 days ago", "13 days ago", "2 weeks ago", "5 weeks ago", "2 months ago", "6 months ago", "2 years ago"]);
    expect([0, 1, 9, 13, 14].map((n) => aheadText(addDays(T, n), T))).toEqual(["today", "tomorrow", "in 9 days", "in 13 days", "7 Jan"]);
    expect(dateText("2026-11-02", T)).toBe("2 Nov");
    expect(dateText("2025-11-02", T)).toBe("2 Nov 2025");
  });
  it("reads a gap as a rhythm", () => {
    expect([1, 2, 7, 10, 14, 30, 42, 91, 122, 180, 365, 730].map(gapText)).toEqual(["every day", "every 2 days", "every week", "every 10 days", "every 2 weeks", "every month", "every 6 weeks", "every 3 months", "every 4 months", "every 6 months", "every year", "every 2 years"]);
  });
  it("names months that follow each other as a run, also over the new year", () => {
    expect(monthsText([4, 5, 6, 7, 8, 9, 10])).toBe("April to October");
    expect(monthsText([1, 2, 11, 12])).toBe("November to February");
    expect(monthsText([3, 6, 9])).toBe("March, June and September");
    expect(monthsText([4, 5])).toBe("April and May");
    expect(monthsText([7])).toBe("July");
  });
});

describe("when a chore is due", () => {
  it("counts from the day it was really done, never from the date it was due", () => {
    let c = chore({ every: 1, log: ["2026-01-31"] });
    expect(nextDue(c, T)).toBe("2026-02-28");
    c = markDone(c, "2026-03-05").chore;
    expect(nextDue(c, T)).toBe("2026-04-05");
  });
  it("is due and not done yet when nobody knows when it was last done", () => {
    const row = rowOf(chore(), T);
    expect(row).toMatchObject({ status: "due", when: "not done yet", times: 0 });
    expect(row.due).toBeUndefined();
    expect(row.last).toBeUndefined();
  });
  it("says how late it is, calmly", () => {
    expect(rowOf(chore({ log: ["2026-09-21"] }), T)).toMatchObject({ status: "due", when: "due 3 days ago", last: "last done 21 Sep" });
    expect(rowOf(chore({ log: ["2026-09-24"] }), T).when).toBe("due today");
    expect(rowOf(chore({ log: [T] }), T)).toMatchObject({ status: "later", doneToday: true, last: "last done today", when: "due 24 Mar" });
  });
  it("shows under Soon for a time that fits the rhythm", () => {
    expect([soonDays(1, "day"), soonDays(3, "day"), soonDays(1, "week"), soonDays(2, "week"), soonDays(1, "month"), soonDays(3, "month"), soonDays(6, "month"), soonDays(12, "month"), soonDays(1, "year")]).toEqual([0, 1, 1, 2, 4, 7, 14, 21, 21]);
    const each3 = (last: string) => rowOf(newChore("a", { name: "A", rhythm: "3 days", lastDone: last }, T), T).status;
    expect([each3("2026-12-21"), each3("2026-12-22"), each3("2026-12-23")]).toEqual(["due", "soon", "later"]);
    const weekly = (last: string) => rowOf(chore({ every: 1, unit: "week", log: [last] }), T).status;
    expect([weekly("2026-12-17"), weekly("2026-12-18"), weekly("2026-12-19")]).toEqual(["due", "soon", "later"]);
    const yearly = (last: string) => rowOf(chore({ every: 1, unit: "year", log: [last] }), T).status;
    expect([yearly("2026-01-14"), yearly("2026-01-15")]).toEqual(["soon", "later"]);
  });

  describe("only in some months", () => {
    const lawn = (log: string[], x: Partial<Chore> = {}) => chore({ every: 2, unit: "week", months: [4, 5, 6, 7, 8, 9, 10], log, ...x });
    it("waits for the next season, whether or not it was done late in the last", () => {
      expect(nextDue(lawn(["2026-10-25"]), T)).toBe("2027-04-01");
      expect(nextDue(lawn(["2026-09-01"]), T)).toBe("2027-04-01");
      expect(nextDue(lawn([]), T)).toBe("2027-04-01");
      expect(rowOf(lawn([]), T)).toMatchObject({ status: "later", when: "due 1 Apr", season: "April to October" });
    });
    it("is late from the first day of the season, not from last autumn", () => {
      expect(rowOf(lawn(["2026-10-10"]), "2027-04-04").when).toBe("due 3 days ago");
      expect(nextDue(lawn(["2027-04-20"]), "2027-06-01")).toBe("2027-05-04");
      expect(rowOf(lawn([]), "2027-05-02").when).toBe("not done yet");
    });
    it("knows a season that runs over the new year", () => {
      const c = chore({ every: 1, unit: "month", months: [1, 2, 11, 12], log: ["2026-02-20"] });
      expect(nextDue(c, "2026-06-01")).toBe("2026-11-01");
      expect(nextDue(c, "2027-01-10")).toBe("2026-11-01");
    });
    it("never puts it off to a month it is not done in", () => {
      expect(putOffTo({ due: "2026-10-28", months: [4, 5, 6, 7, 8, 9, 10] }, "week", "2026-10-28")).toBe("2027-04-01");
    });
  });

  describe("put off", () => {
    const off = chore({ log: ["2026-09-01"], putOff: { to: "2027-01-12", from: "2026-09-01" } });
    it("moves the date and says so, then is due by its new date", () => {
      expect(rowOf(off, T)).toMatchObject({ status: "later", when: "put off to 12 Jan", putOff: true, due: "2027-01-12" });
      expect(rowOf(off, "2027-01-14")).toMatchObject({ status: "due", when: "due 2 days ago", putOff: false });
    });
    it("ends when it is done, and comes back when that is taken back", () => {
      const done = markDone(off, T).chore;
      expect(nextDue(done, T)).toBe("2027-03-24");
      expect(rowOf(removeEntry(done, T), T).when).toBe("put off to 12 Jan");
    });
    it("stays when the last date is only corrected", () => {
      expect(rowOf(changeEntry(off, "2026-09-01", "2026-09-03", ""), T).when).toBe("put off to 12 Jan");
    });
    it("counts from today, or from a date still ahead", () => {
      expect(putOffTo({ due: "2026-12-01" }, "few-days", T)).toBe("2026-12-27");
      expect(putOffTo({}, "week", T)).toBe("2026-12-31");
      expect(putOffTo({ due: "2027-01-31" }, "month", T)).toBe("2027-02-28");
    });
    it("goes to a day of one's own choosing, but not to one before its own date", () => {
      expect(parseLater(off, "2026-12-26", T)).toBe("2026-12-26");
      expect(() => parseLater(off, T, T)).toThrow("Give a day after today to put it off to.");
      expect(() => parseLater(off, "", T)).toThrow("Give a day after today");
      expect(() => parseLater(chore({ log: [T] }), "2027-01-02", T)).toThrow("is not due before 24 Mar. Pick a day after that.");
    });
  });

  it("is never due while it is paused", () => {
    expect(rowOf(chore({ log: ["2020-01-01"], paused: true }), T)).toMatchObject({ status: "paused", when: "paused" });
  });
});

describe("history", () => {
  it("keeps one entry a day, in order, whenever it is written", () => {
    let c = markDone(chore(), "2026-12-24").chore;
    expect(markDone(c, "2026-12-24")).toMatchObject({ added: false });
    expect(markDone(c, "2026-12-24").chore).toBe(c);
    c = markDone(c, "2026-06-01", "Sam did it").chore;
    expect(c.log).toEqual(["2026-06-01", "2026-12-24"]);
    expect(c.logNotes).toEqual({ "2026-06-01": "Sam did it" });
  });
  it("adds a note to a day that has none, and never writes over one", () => {
    const c = markDone(markDone(chore(), T).chore, T, "New type").chore;
    expect(c.logNotes[T]).toBe("New type");
    expect(() => markDone(c, T, "Other")).toThrow("already marked done on that day, with a note");
  });
  it("moves an entry with its note, and refuses a day that is taken", () => {
    const c = chore({ log: ["2026-06-01", "2026-09-01"], logNotes: { "2026-06-01": "Sam" } });
    expect(changeEntry(c, "2026-06-01", "2026-06-02", "Sam")).toMatchObject({ log: ["2026-06-02", "2026-09-01"], logNotes: { "2026-06-02": "Sam" } });
    expect(changeEntry(c, "2026-06-01", "2026-06-01", "").logNotes).toEqual({});
    expect(() => changeEntry(c, "2026-06-01", "2026-09-01", "")).toThrow("already marked done on that day");
    expect(() => removeEntry(c, "2026-01-01")).toThrow("not marked done on that day");
  });
  it("keeps over ten years of a daily chore and stays well under a stored value's limit", () => {
    let c = chore({ every: 1, unit: "day" });
    const log = Array.from({ length: LOG_MAX }, (_, i) => addDays("2015-01-01", i));
    const logNotes = Object.fromEntries(log.slice(-NOTES_MAX).map((d) => [d, "日".repeat(300)]));
    c = markDone({ ...c, log, logNotes }, addDays("2015-01-01", LOG_MAX), "日".repeat(300)).chore;
    expect(c.log).toHaveLength(LOG_MAX);
    expect(c.log[0]).toBe("2015-01-02");
    expect(Object.keys(c.logNotes)).toHaveLength(NOTES_MAX);
    expect(new TextEncoder().encode(JSON.stringify(c)).length).toBeLessThan(700_000);
  });
  it("says how often it really gets done from three dates on, unmoved by one long break", () => {
    expect(usualGap(["2026-01-01", "2026-05-01"])).toBeUndefined();
    expect(usualGap(["2025-08-01", "2025-12-01", "2026-04-01", "2026-08-01"])).toBe("every 4 months");
    expect(usualGap(["2020-01-01", "2026-01-01", "2026-01-08", "2026-01-15", "2026-01-22"])).toBe("every week");
  });
});

describe("the list", () => {
  const rows = [
    chore({ id: "1", name: "Never" }), chore({ id: "2", name: "Late", log: ["2026-09-01"] }), chore({ id: "3", name: "Later still", log: ["2026-01-01"] }),
    chore({ id: "4", name: "Ahead", log: ["2026-12-20"] }), chore({ id: "5", name: "Resting", paused: true }), chore({ id: "6", name: "Near", log: ["2026-09-28"] }),
  ].map((c) => rowOf(c, T));
  it("puts the longest waiting first and the paused last", () => {
    expect([...rows].sort(compareRows).map((r) => r.name)).toEqual(["Later still", "Late", "Never", "Near", "Ahead", "Resting"]);
  });
  it("sums up in one line, with what comes next when nothing is due", () => {
    expect(summaryText(rows, T)).toBe("3 due, 1 soon");
    expect([1, 2, 3].map((n) => summaryText(rows, T, n))).toEqual(["3 due, 1 is your turn, 1 soon", "3 due, 2 are your turn, 1 soon", "3 due, all your turn, 1 soon"]);
    expect(summaryText(rows.filter((r) => r.status !== "due"), T)).toBe("Nothing due. Next: Near, in 4 days");
    expect(summaryText(rows.filter((r) => r.name === "Ahead"), T)).toBe("Nothing due. Next: Ahead, on 20 Mar");
    expect(summaryText(rows.filter((r) => r.name === "Resting"), T)).toBe("Nothing due.");
  });
  it("answers when it was last done", () => {
    const say = (x: Partial<Chore>) => lastSentence(rowOf(chore({ name: "Filter", ...x }), T), T);
    expect(say({ log: ["2026-09-21"] })).toBe("“Filter” was last done on 21 Sep, 3 months ago. It was due 3 days ago.");
    expect(say({ log: ["2026-12-23"] })).toBe("“Filter” was last done yesterday. It is due on 23 Mar.");
    expect(say({ log: ["2026-09-24"] })).toBe("“Filter” was last done on 24 Sep, 3 months ago. It is due today.");
    expect(say({})).toBe("“Filter” is not marked as done yet.");
    expect(say({ paused: true })).toBe("“Filter” is not marked as done yet. It is paused.");
  });
  it("finds a chore by its name or by words only it has", () => {
    const all = ["Change the water filter", "Change the air filter", "Service the car"].map((name) => ({ name }));
    expect(findByName(all, " service the CAR ").name).toBe("Service the car");
    expect(findByName(all, "water filter").name).toBe("Change the water filter");
    expect(() => findByName(all, "filter")).toThrow("Several chores fit “filter”: “Change the water filter”, “Change the air filter”. Say which one.");
    expect(() => findByName(all, "boat")).toThrow("There is no chore called “boat”.");
    expect(() => findByName([], "boat")).toThrow("There are no chores yet");
  });
});

describe("what is given and what is stored", () => {
  it("reads how often in the words people use", () => {
    expect(["every 3 months", "2 weeks", "every week", "Weekly", "every other week", "1 year", "3 month", "quarterly"].map((s) => Object.values(parseRhythm(s)).join(" "))).toEqual(["3 month", "2 week", "1 week", "1 week", "2 week", "1 year", "3 month", "3 month"]);
    for (const bad of ["", "sometimes", "constructor", 3, "1.5 weeks"]) expect(() => parseRhythm(bad)).toThrow("Say how often");
    expect(() => parseRhythm("0 days")).toThrow("from 1 to 365 days");
    expect(() => parseRhythm("99 years")).toThrow("from 1 to 20 years");
  });
  it("takes only days that have come", () => {
    expect([parsePast("today", T), parsePast("yesterday", T), parsePast("2026-11-02", T)]).toEqual([T, "2026-12-23", "2026-11-02"]);
    expect(() => parsePast("2026-12-25", T)).toThrow("has not come yet");
    expect(() => parsePast("2026-02-30", T)).toThrow("Give the day as a date");
  });
  it("tidies text, limits it, and takes a field away when it is emptied", () => {
    const c = newChore("x", { name: "  Descale\n the  kettle ", rhythm: "2 months", place: " Kitchen ", notes: "a\r\nb", months: [5, 4, 5], lastDone: "today" }, T);
    expect(c).toMatchObject({ name: "Descale the kettle", place: "Kitchen", notes: "a\nb", months: [4, 5], log: [T] });
    expect(withFields(c, { place: "", notes: " ", months: [] }, T)).toEqual({ v: 1, id: "x", name: "Descale the kettle", every: 2, unit: "month", log: [T], logNotes: {} });
    expect(() => withFields(c, { name: "x".repeat(81) }, T)).toThrow("at most 80 characters. This one is 81");
    expect(() => withFields(c, { name: " " }, T)).toThrow("Give the chore a name");
    expect(() => withFields(c, { months: [13] }, T)).toThrow("numbers from 1");
    expect(withFields(c, { months: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] }, T).months).toBeUndefined();
  });
  it("leaves out what is not a chore and what is odd inside one", () => {
    for (const junk of [null, 5, "x", [], {}, { id: "a", name: "A" }, { id: "a", name: " ", every: 1, unit: "day" }, { id: "a", name: "A", every: 0, unit: "day" }, { id: "a", name: "A", every: 1, unit: "moon" }]) expect(readChore(junk)).toBeNull();
    expect(readChore({ id: "a", name: "A", every: 1, unit: "day", log: [4, "x", "2026-01-01"], logNotes: { "2026-01-01": 5 }, months: ["a", 99], putOff: { to: "soon" }, place: 7 })).toEqual({ v: 1, id: "a", name: "A", every: 1, unit: "day", log: ["2026-01-01"], logNotes: {} });
  });
  it("offers ideas that every rule accepts, each once", () => {
    const all = SHARED_IDEAS.flatMap((g) => g.ideas);
    expect(all).toEqual(expect.arrayContaining(IDEAS.flatMap((g) => g.ideas)));
    for (const i of all) expect(newChore("x", { ...i }, T)).toMatchObject({ name: i.name, place: i.place });
    expect(new Set(all.map((i) => i.name.toLowerCase())).size).toBe(all.length);
    expect(STARTERS).toHaveLength(3);
  });
});
