import { describe, expect, it } from "vitest";
import { addTalk, birthdayText, changeTalk, circlesOf, comingAll, comingFor, cut, dateOfParts, findByName, helloDay, matches, newPerson, notNowUntil, otherDateText, passedAll, rowOf, summaryText, TALKS_MAX, withFields, wordsOf, type Card, type Person } from "../src/core";
import { addDays, addMonths, afterRhythm, agoText, dayInYear, daysBetween, isDay, isMonthDay, localDay, nextYearly, weekday } from "../src/days";
import { readCard, readPage, stepsBetween, takeBack } from "../src/store";

const TODAY = "2026-12-24";
const card = (x: Partial<Card> = {}): Card => ({ id: "a", name: "Ravi", ...x });
const person = (x: Partial<Person> = {}): Person => ({ id: "a", name: "Ravi", notes: [], gifts: [], promises: [], talks: [], ...x });
const texts = (c: Card, today = TODAY, days = 30) => comingFor(c, today, days).map((x) => x.text);

describe("days", () => {
  it("counts by the calendar, across clock changes, month ends and leap years", () => {
    expect(addDays("2026-03-28", 2)).toBe("2026-03-30");
    expect(daysBetween("2026-10-24", "2026-10-26")).toBe(2);
    expect(addMonths("2027-01-31", 1)).toBe("2027-02-28");
    expect(addMonths("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonths("2026-12-24", 1)).toBe("2027-01-24");
    expect(afterRhythm("2026-11-30", "3months")).toBe("2027-02-28");
    expect(localDay(new Date(2026, 11, 24, 23, 59, 59).getTime())).toBe(TODAY);
    expect(localDay(new Date(2026, 11, 25, 0, 0, 0).getTime())).toBe("2026-12-25");
    expect(weekday("2027-01-02")).toBe("Saturday");
    expect(weekday("1969-12-31")).toBe("Wednesday");
  });
  it("knows which days exist", () => {
    expect([isDay("2027-02-29"), isDay("2028-02-29"), isDay("2026-13-01"), isDay(20260101), isDay("1900-02-29"), isDay("2000-02-29"), isDay("2026-04-31"), isDay("2026-01-00")]).toEqual([false, true, false, false, false, true, false, false]);
    expect([isMonthDay("02-29"), isMonthDay("02-30"), isMonthDay("00-10")]).toEqual([true, false, false]);
  });
  it("puts 29 February on the 28th in a year without one", () => {
    expect(dayInYear("1992-02-29", 2027)).toBe("2027-02-28");
    expect(dayInYear("02-29", 2028)).toBe("2028-02-29");
    expect(nextYearly("02-29", "2027-03-01")).toBe("2028-02-29");
    expect(nextYearly("02-29", "2028-02-28")).toBe("2028-02-29");
  });
  it("says how long ago in the words people use", () => {
    expect([0, 1, 13, 14, 37, 61, 365, 800].map((n) => agoText(addDays(TODAY, -n), TODAY))).toEqual(["today", "yesterday", "13 days ago", "2 weeks ago", "5 weeks ago", "2 months ago", "12 months ago", "2 years ago"]);
  });
});

describe("coming up", () => {
  it("says the day, and the age when the year is known", () => {
    expect(texts(card({ birthday: "1987-01-02" }))).toEqual(["Ravi's birthday, Saturday 2 Jan, turns 40"]);
    expect(texts(card({ birthday: "01-02" }))).toEqual(["Ravi's birthday, Saturday 2 Jan"]);
    expect(texts(card({ birthday: "1990-12-24" }))).toEqual(["Ravi's birthday, today, turns 36"]);
    expect(texts(card({ birthday: "1990-12-25" }))).toEqual(["Ravi's birthday, tomorrow, turns 36"]);
  });
  it("looks 30 days ahead and not one more", () => {
    expect(texts(card({ birthday: "01-23" }))).toHaveLength(1);
    expect(texts(card({ birthday: "01-24" }))).toHaveLength(0);
    expect(texts(card({ birthday: "12-23" }))).toHaveLength(0);
    expect(comingFor(card({ birthday: "12-23" }), TODAY, 366)[0]).toMatchObject({ days: 364, date: "2027-12-23" });
  });
  it("says why 29 February shows on the 28th", () => {
    const c = card({ birthday: "1992-02-29" });
    expect(texts(c, "2027-02-10")).toEqual(["Ravi's birthday, Sunday 28 Feb, turns 35, born on 29 February"]);
    expect(texts(c, "2028-02-28")).toEqual(["Ravi's birthday, tomorrow, turns 36"]);
  });
  it("has other dates every year or once", () => {
    const dates = [{ title: "Wedding anniversary", date: "2014-01-11", yearly: true }, { title: "Moves to Pune", date: "2027-01-05", yearly: false }, { title: "Exam", date: "2026-12-01", yearly: false }, { title: "First day", date: "2028-01-03", yearly: true }];
    expect(comingAll([card({ dates })], TODAY, 30).map((c) => c.text)).toEqual(["Moves to Pune (Ravi), Tuesday 5 Jan", "Wedding anniversary (Ravi), Monday 11 Jan, 13 years"]);
    expect(dates.map((d) => otherDateText(d, TODAY))).toEqual(["11 January 2014 · 13 years in 18 days", "5 January 2027 · in 12 days", "1 December 2026", "3 January 2028 · in 375 days"]);
    expect(comingFor(card({ dates: [{ title: "A", date: "2026-01-11", yearly: true }] }), TODAY, 30)[0]?.years).toBe("1 year");
  });
  it("keeps a birthday that went by in sight for a week, until they talk", () => {
    const of = (x: Partial<Card>, on = TODAY) => passedAll([card(x)], on).map((p) => [p.title, p.date, p.when, p.years].filter(Boolean).join(", "));
    expect(of({ birthday: "1986-12-21" })).toEqual(["Ravi's birthday, 2026-12-21, 3 days ago, turned 40"]);
    expect(of({ birthday: "12-23" })).toEqual(["Ravi's birthday, 2026-12-23, yesterday"]);
    expect(of({ birthday: "12-24" })).toEqual([]);
    expect([of({ birthday: "12-17" }).length, of({ birthday: "12-16" }).length]).toEqual([1, 0]);
    expect(of({ birthday: "1986-12-30" }, "2027-01-02")).toEqual(["Ravi's birthday, 2026-12-30, 3 days ago, turned 40"]);
    expect(of({ birthday: "1992-02-29" }, "2027-03-01")).toEqual(["Ravi's birthday, 2027-02-28, yesterday, turned 35"]);
    expect([of({ birthday: "12-21", last: "2026-12-20" }).length, of({ birthday: "12-21", last: "2026-12-21" }).length]).toEqual([1, 0]);
    expect(of({ birthday: "2026-12-21" })).toEqual([]); // the day they were born
    expect(passedAll([card({ id: "a", name: "B", birthday: "12-20" }), card({ id: "b", name: "Z", birthday: "12-22" }), card({ id: "c", name: "A", birthday: "12-20" })], TODAY).map((p) => p.name)).toEqual(["Z", "A", "B"]);
  });
  it("sums up in one calm line", () => {
    const of = (...b: string[]) => comingAll(b.map((birthday, i) => card({ id: `${i}`, birthday })), TODAY, 30);
    expect(summaryText(of("12-24", "12-30"), 2)).toBe("Ravi's birthday is today");
    expect(summaryText(of("12-24", "12-24"), 2)).toBe("2 dates today");
    expect(summaryText(of("12-30"), 1)).toBe("1 date in the next 30 days");
    expect(summaryText([], 3)).toBe("No birthdays or dates in the next 30 days");
    expect([summaryText([], 3, 1), summaryText([], 3, 2), summaryText(of("12-30"), 3, 2)]).toEqual(["1 person to say hello to", "2 people to say hello to", "1 date in the next 30 days"]);
    expect(birthdayText("1987-01-02", TODAY)).toBe("2 January 1987 · turns 40 in 9 days");
    expect(birthdayText("12-24", TODAY)).toBe("24 December · today");
  });
});

describe("saying hello", () => {
  it("is time once the rhythm has passed since the last talk, or since it was chosen", () => {
    expect(helloDay(card({ every: "month", last: "2026-11-24" }))).toBe(TODAY);
    expect(rowOf(card({ every: "month", last: "2026-11-24" }), TODAY)).toMatchObject({ hello: TODAY, lastText: "last talked 4 weeks ago", rhythm: "every month" });
    expect(rowOf(card({ every: "month", last: "2026-11-25" }), TODAY).hello).toBeUndefined();
    expect(rowOf(card({ every: "week", since: "2026-12-20" }), TODAY).hello).toBeUndefined();
    expect(rowOf(card({ every: "week", since: "2026-12-10" }), TODAY).hello).toBe("2026-12-17");
    expect(rowOf(card({ last: "2020-01-01" }), TODAY).hello).toBeUndefined();
  });
  it("waits after “not now”, and comes back on that day", () => {
    const later = notNowUntil("week", TODAY), c = card({ every: "week", last: "2026-12-01", later });
    expect(later).toBe("2026-12-31");
    expect(rowOf(c, "2026-12-30")).toMatchObject({ later });
    expect(rowOf(c, "2026-12-30").hello).toBeUndefined();
    expect(rowOf(c, later).hello).toBe("2026-12-08");
  });
});

describe("talks", () => {
  it("keeps one a day, unless what was said differs", () => {
    let p = addTalk(person({ later: "2027-01-01" }), "1", TODAY, "").person;
    expect(p.later).toBeUndefined();
    expect(addTalk(p, "2", TODAY, "").already).toBe(true);
    p = addTalk(p, "3", TODAY, "New job").person;
    expect(p.talks).toEqual([{ id: "1", date: TODAY, note: "New job" }]);
    expect(addTalk(p, "4", TODAY, "new JOB").already).toBe(true);
    p = addTalk(p, "5", TODAY, "Called again").person;
    expect(p.talks.map((t) => t.id)).toEqual(["1", "5"]);
    p = addTalk(p, "6", "2026-12-01", "").person;
    expect(p.talks.map((t) => t.id)).toEqual(["6", "1", "5"]);
    expect(() => changeTalk(p, "6", TODAY, "")).toThrow("already");
  });
  it("drops the oldest past the most it keeps", () => {
    const talks = Array.from({ length: TALKS_MAX }, (_, i) => ({ id: `${i}`, date: addDays("2020-01-01", i) }));
    const next = addTalk(person({ talks }), "x", TODAY, "").person.talks;
    expect([next.length, next[0]?.id, next[next.length - 1]?.id]).toEqual([TALKS_MAX, "1", "x"]);
  });
});

describe("what is typed", () => {
  it("reads the three boxes of a date, and says what is wrong", () => {
    expect([dateOfParts(null, 0, null), dateOfParts(2, 1, null), dateOfParts(2, 1, 1987), dateOfParts(29, 2, null)]).toEqual(["", "01-02", "1987-01-02", "02-29"]);
    expect(() => dateOfParts(2, 0, null)).toThrow("both the day and the month");
    expect(() => dateOfParts(31, 4, null)).toThrow("not in the calendar");
    expect(() => dateOfParts(29, 2, 1987)).toThrow("There was no 29 February in 1987");
    expect(() => dateOfParts(2, 1, 87)).toThrow("four digits");
  });
  it("cleans and checks a new person", () => {
    const p = newPerson("a", { name: "  Ravi\n Menon ", circles: ["family", "Family", " Choir "], birthday: "--01-02", every: "month", phone: " +91 98 ", note: "Two\nlines", lastTalked: "yesterday" }, TODAY, ["Choir"]);
    expect(p).toMatchObject({ name: "Ravi Menon", circles: ["Family", "Choir"], birthday: "01-02", every: "month", since: TODAY, phone: "+91 98", talks: [{ date: "2026-12-23" }] });
    expect(p.notes[0]?.text).toBe("Two\nlines");
    expect(() => newPerson("a", {}, TODAY)).toThrow("Give the person's name.");
    expect(() => newPerson("a", { name: "R", birthday: "2027-01-01" }, TODAY)).toThrow("has not come yet");
    expect(() => newPerson("a", { name: "R", dates: [{ title: "Exam", date: "01-05", yearly: false }] }, TODAY)).toThrow("needs a year");
    expect(() => newPerson("a", { name: "R", every: "daily" }, TODAY)).toThrow("Say how often");
    expect(() => newPerson("a", { name: "x".repeat(81) }, TODAY)).toThrow("at most 80 characters. This is 81.");
  });
  it("takes away what is emptied and keeps what is left out", () => {
    const p = withFields(person({ phone: "1", email: "e", every: "week", since: "2026-01-01", circles: ["Work"], later: "2027-01-01" }), { phone: "", circles: [], every: "none" }, TODAY);
    expect(p).toEqual(person({ email: "e" }));
    expect(withFields(person({ every: "week", since: "2026-01-01" }), { every: "week" }, TODAY).since).toBe("2026-01-01");
  });
  it("never cuts a character in two", () => {
    expect(cut("ab😀cd", 4)).toBe("ab…");
    expect(newPerson("a", { name: "A\ud83d" }, TODAY).name).toBe("A");
  });
});

describe("finding someone", () => {
  const people = [{ id: "1", name: "Tomás Herrera" }, { id: "2", name: "Priya Raman", how: "first job" }, { id: "3", name: "Priya Nair" }, { id: "4", name: "Priya" }, { id: "5", name: "Sam", how: "gym" }, { id: "6", name: "Sam", circles: ["Work"] }];
  it("goes by the exact name, else the only one that fits, whatever the accents", () => {
    expect(findByName(people, "tomas").id).toBe("1");
    expect(findByName(people, "priya").id).toBe("4");
    expect(findByName(people, "raman priya").id).toBe("2");
    expect(() => findByName(people, "pri")).toThrow("Several people fit “pri”: “Priya Raman”, “Priya Nair”, “Priya”. Say which one.");
    expect(() => findByName(people, "Sam")).toThrow("“Sam” (gym), “Sam” (Work)");
    expect(() => findByName(people, "Zoe")).toThrow("nobody called “Zoe”");
    expect(() => findByName([], "Zoe")).toThrow("nobody here yet");
    expect(() => findByName(people, " ")).toThrow("Say who");
  });
  it("matches the name, circles and how they are known", () => {
    expect(matches({ name: "Tomás", circles: ["Climbing club"], how: "Lisbon" }, wordsOf("lisbon TOMAS clim"))).toBe(true);
    expect(circlesOf([{ circles: ["Work", "A"] }, { circles: ["work"] }])).toEqual([{ name: "Work", count: 2 }, { name: "A", count: 1 }]);
  });
});

describe("what is stored", () => {
  it("leaves out junk and keeps the rest", () => {
    for (const v of [null, 5, "x", [], {}, { id: "a" }, { id: "a", name: 4 }]) expect(readCard(v)).toBeNull();
    expect(readCard({ id: "a", name: "R", birthday: "02-31", circles: [1, "Work"], dates: [null, { title: "x", date: "01-01", yearly: false }, { title: "y", date: "01-01" }], every: "daily", last: "never" })).toEqual({ id: "a", name: "R", circles: ["Work"], dates: [{ title: "y", date: "01-01", yearly: true }] });
    expect(readPage("junk")).toEqual({ notes: [], gifts: [], promises: [], talks: [], changes: [] });
    expect(readPage({ promises: [{ id: "1" }, { id: "2", text: "x", by: "soon", done: "2026-12-01" }] }).promises).toEqual([{ id: "2", text: "x", done: "2026-12-01" }]);
    expect(readPage({ notes: [{ id: "1" }, { id: "2", text: "x" }], gifts: 4, talks: [{ id: "3", date: "2026-02-30" }], changes: [{}] })).toEqual({ notes: [{ id: "2", text: "x" }], gifts: [], promises: [], talks: [], changes: [] });
  });
  it("takes back one change and leaves later ones, unless they touched the same thing", () => {
    const a = person({ phone: "1", notes: [{ id: "n1", text: "one" }, { id: "n2", text: "two" }] });
    const b: Person = { ...a, phone: "2", notes: [{ id: "n2", text: "two" }] }, steps = JSON.parse(JSON.stringify(stepsBetween(a, b)));
    const c: Person = { ...b, email: "e", notes: [...b.notes, { id: "n3", text: "three" }] };
    expect(takeBack(c, steps)).toEqual({ ...a, email: "e", notes: [...a.notes, { id: "n3", text: "three" }] });
    expect(() => takeBack({ ...b, phone: "3" }, steps)).toThrow("has been changed again since");
    expect(takeBack({ ...person(), how: "x" }, stepsBetween(person(), person({ how: "x" })))).toEqual(person());
  });
});
