// "Type an event" (Labs, typeEvent.ts): what one line says, on fixed clocks in the local time of whoever runs this.
import { describe, expect, it } from "vitest";
import { eventOf, newDraft } from "../src/form";
import { labsOf } from "../src/labs";
import { dayKey, eventProblem } from "../src/model";
import { chipsOf, opensAs, readLine, typedDraft, understood } from "../src/typeEvent";
import { readTyped } from "../src/stretch";

// Wednesday 7 February 2024, 9:05.
const NOW = new Date(2024, 1, 7, 9, 5).getTime();
const NAMES = ["Asha", "Ben Lee", "Ben Ray", "Caro Diaz", "April Snow"];
const read = (line: string, now = NOW, names = NAMES) => readLine(line, { now, weekStart: 1, names });
/** "title | date start-end" of the form a line opens. */
const form = (line: string, now = NOW) => {
  const t = read(line, now), d = typedDraft(newDraft(now), t);
  return `${t.title} | ${d.date} ${d.start}-${d.end}`;
};
const people = (line: string) => read(line).people;

describe("the lines the lab is for", () => {
  it("reads a day, a time, a length, people and a repeat, and leaves the rest as the title", () => {
    expect(read("Design review Tue 3pm 45 min with Asha")).toMatchObject({ title: "Design review", start: 900, length: 45, people: ["Asha"], repeat: "none", notes: [] });
    expect(form("Design review Tue 3pm 45 min with Asha")).toBe("Design review | 2024-02-13 15:00-15:45");
    expect(form("Lunch with Sam tomorrow 12:30-1:15")).toBe("Lunch with Sam | 2024-02-08 12:30-13:15");
    expect(read("Standup every weekday 9:30 15 min")).toMatchObject({ title: "Standup", repeat: "weekdays", every: 1, start: 570, length: 15 });
  });
  it.each([["Call the plumber today 5pm, remind me 10 minutes before", "10"], ["Call the plumber 5pm with a reminder 1 hour before", "60"], ["Remind me 10 min before, call the plumber 5pm", "10"], ["Call the plumber 5pm and remind me beforehand", undefined],
    ["Call the plumber 5pm, remind me 1 day and half an hour before", "1440,30"], ["Call the plumber 5pm, remind me when it starts", "0"], ["Call the plumber 5pm, no reminder", "none"], ["Call the plumber 5pm without a reminder", "none"]])("takes a wish to be reminded for no title and no length: %s", (line, remind) => {
    const t = read(line);
    expect(t).toMatchObject({ start: 1020, length: null, notes: [expect.stringContaining("remind")] });
    expect([t.remind, typedDraft(newDraft(new Date(2024, 1, 7, 8).getTime()), t).remind]).toEqual([remind, remind]);
    expect(t.title.toLowerCase()).toBe("call the plumber");
  });
  it("keeps a reminder that is the event itself", () => {
    expect(read("Remind me to call Sam 5pm")).toMatchObject({ title: "Remind me to call Sam", start: 1020, notes: [] });
    expect(read("Take the pills before lunch 1pm").title).toBe("Take the pills before lunch");
  });
  it("makes events the app accepts", () => {
    const host = { id: "u1", name: "Rico" };
    for (const line of ["Standup every weekday 9:30 15 min", "Party Sat 23:30 for 2 hours", "Rent every month until 1 Dec", "Gym every other Tue 7am", "Launch 29 Feb noon"]) {
      expect(eventProblem(eventOf(typedDraft(newDraft(NOW), read(line)), host, [])), line).toBeNull();
    }
  });
});

describe("times", () => {
  it.each([
    ["x 3pm", "15:00"], ["x 3 pm", "15:00"], ["x 3 p.m.", "15:00"], ["x 3.30pm", "15:30"], ["x 15:00", "15:00"], ["x 09:30", "09:30"], ["x at noon", "12:00"], ["x midday", "12:00"],
    // Without AM or PM an hour is one of the day; a leading zero is a 24-hour time.
    ["x at 3", "15:00"], ["x @ 11", "11:00"], ["x 3:30", "15:30"], ["x 03:30", "03:30"], ["x at 12", "12:00"], ["x 12am", "00:00"], ["x midnight", "00:00"],
    ["x tonight at 8", "20:00"], ["x at 3 in the morning", "03:00"], ["x tomorrow morning", "09:00"],
  ])("%s starts at %s", (line, start) => {
    const t = read(line);
    expect(t.title).toBe("x");
    expect(typedDraft(newDraft(NOW), t).start).toBe(start);
  });
  it.each([
    ["3-4pm", "15:00-16:00"], ["11-1pm", "11:00-13:00"], ["11am to 1", "11:00-13:00"], ["9am-5pm", "09:00-17:00"], ["from 9 to 5", "09:00-17:00"], ["Tue 3-5", "15:00-17:00"],
    ["12:30-1:15", "12:30-13:15"], ["19:00 – 21:00", "19:00-21:00"], ["10pm to midnight", "22:00-00:00"], ["22:00-01:00", "22:00-01:00"], ["tonight 7-9", "19:00-21:00"],
  ])("%s is %s", (line, span) => expect(form(`x ${line}`).slice(-11)).toBe(span));
  it.each(["Review chapters 3-4", "Ratio 16:9", "Score 2:1", "Room 12", "24 hour support", "Budget 2025", "Open 13pm", "Call +1 555 0100", "5% cut", "2 min"])("leaves “%s” alone", (line) => {
    expect(read(line)).toMatchObject({ title: line, start: null, length: null, day: null });
    expect(understood(read(line))).toBe(false);
  });
  it.each([["45 min", 45], ["45-minute", 45], ["90m", 90], ["2h", 120], ["1.5 hours", 90], ["1h30", 90], ["1 hr 15 min", 75], ["half an hour", 30], ["an hour and a half", 90], ["for an hour", 60], ["for two hours", 120]])("%s is %i minutes", (line, length) => {
    expect(read(`x ${line}`)).toMatchObject({ title: "x", length, start: null });
    expect(read(`x at 10:15 ${line}`)).toMatchObject({ title: "x", length, start: 615 });
  });
  it("puts the hours after midnight of a night on the next day", () => {
    expect(form("Party tonight at 12")).toBe("Party | 2024-02-08 00:00-01:00");
    expect(form("Party tonight at midnight")).toBe("Party | 2024-02-08 00:00-01:00");
    expect(form("Party tonight 12:30am")).toBe("Party | 2024-02-08 00:30-01:30");
    expect(form("Party Fri night at 1")).toBe("Party | 2024-02-10 01:00-02:00");
    expect(form("Party Wed night 12am-2am")).toBe("Party | 2024-02-08 00:00-02:00");
    expect(read("Party tonight at 12").notes).toEqual([]);
    // Said after midnight, tonight is the night that is going on.
    expect(form("Party tonight at 1am", new Date(2024, 1, 8, 0, 20).getTime())).toBe("Party | 2024-02-08 01:00-02:00");
  });
  it("counts “in 45 min” from now, across midnight too", () => {
    expect(form("Call in 45 min")).toBe("Call | 2024-02-07 09:50-10:50");
    expect(form("Call in 2 hours", new Date(2024, 1, 7, 23, 0).getTime())).toBe("Call | 2024-02-08 01:00-02:00");
    expect(form("Ship in 2 weeks 10am")).toBe("Ship | 2024-02-21 10:00-11:00");
  });
});

describe("days", () => {
  it.each([
    ["x Friday 10am", "2024-02-09"], ["x on fri 10am", "2024-02-09"], ["x next Tuesday 10am", "2024-02-13"], ["x day after tomorrow 10am", "2024-02-09"],
    // Today's own weekday is today while the time is ahead, and next week once it has passed.
    ["x Wed 10am", "2024-02-07"], ["x Wed 8am", "2024-02-14"], ["x next Wed 10am", "2024-02-14"],
    // A time alone is the next time it comes round.
    ["x 10am", "2024-02-07"], ["x 8am", "2024-02-08"],
    ["x 14 Jan 10am", "2025-01-14"], ["x 14th of March 10am", "2024-03-14"], ["x March 14th, 10am", "2024-03-14"], ["x Mar 14 2026 10am", "2026-03-14"], ["x 2024-03-14 10am", "2024-03-14"], ["x Thu 14 March 10am", "2024-03-14"],
    ["x 29 Feb 10am", "2024-02-29"], ["x Friday next week 10am", "2024-02-16"], ["x next week Mon 10am", "2024-02-12"],
  ])("%s is on %s", (line, date) => {
    const t = read(line);
    expect(t.title).toBe("x");
    expect(typedDraft(newDraft(NOW), t).date).toBe(date);
  });
  it("finds the next 29 February, and refuses days that are not real", () => {
    expect(form("x 29 Feb 10am", new Date(2025, 0, 1, 9).getTime())).toContain("2028-02-29");
    expect(read("x 31 Feb").title).toBe("x 31 Feb");
    expect(read("x 29 Feb 2023").title).toBe("x 29 Feb 2023");
  });
  it("finds the next 30th, also from February, and months ahead", () => {
    expect(form("x on the 30th 10am")).toBe("x | 2024-03-30 10:00-11:00");
    expect(form("x on the 5th at 3pm")).toBe("x | 2024-03-05 15:00-16:00");
    expect(read("Rent every month on the 30th 9am")).toMatchObject({ title: "Rent", repeat: "monthly", start: 540 });
    expect(form("Rent every month on the 30th 9am")).toContain("2024-03-30");
    expect(form("x in 2 months 10am")).toBe("x | 2024-04-07 10:00-11:00");
  });
  it("counts “in 1h30” from now, and not as a length", () => {
    for (const s of ["in 1h30", "in 1.5 hours", "in 1 hour 30 min", "in an hour and a half"]) expect(form(`Call ${s}`), s).toBe("Call | 2024-02-07 10:35-11:35");
  });
  it("says so when a day beside a time could not be read", () => {
    for (const s of ["31 Feb", "Feb 30", "25/12", "25/12/26", "25.12.2026", "yesterday", "last Friday"]) {
      const t = read(`x ${s} 3pm`);
      expect(t, s).toMatchObject({ title: `x ${s}`, dayNamed: false, notes: [`“${s}” was not read as a day, so check the day.`] });
    }
    for (const [s, words] of [["next week", "next week"], ["this weekend", "this weekend"], ["at the end of March", "the end of March"], ["Mar 2-5", "Mar 2-5"], ["in 1 year", "in 1 year"], ["the 5th", "the 5th"]] as const) {
      expect(read(`Lunch ${s} 3pm`), s).toMatchObject({ title: `Lunch ${s}`, dayNamed: false, notes: [`“${words}” was not read as a day, so check the day.`] });
    }
    for (const s of ["Plan next week 3pm", "Prep for this weekend 3pm", "Review the 5th chapter 3pm", "Year end of term 3pm"]) expect(read(s).notes, s).toEqual([]);
    expect(read("Score 3/4 up").notes).toEqual([]);
    expect(read("x 3pm").notes).toEqual([]);
  });
  it("of two weekdays takes the one beside the time, and leaves possessives", () => {
    expect(form("Friday demo prep Tue 3pm")).toBe("Friday demo prep | 2024-02-13 15:00-16:00");
    expect(read("Sunday's plan").title).toBe("Sunday's plan");
  });
  it("says so when a reading could surprise", () => {
    expect(read("x next Friday").notes.join()).toContain("read as the first one coming");
    expect(read("x next Tuesday").notes).toEqual([]);
    expect(read("x Mon 14 March").notes.join()).toContain("the date was used");
    expect(read("x today 8am").notes).toEqual(["That time has already passed today."]);
    expect(read("x 3 Feb 2024").notes).toEqual(["That day has already passed."]);
    expect(read("Trip Fri to Sun")).toMatchObject({ title: "Trip Fri to Sun", day: null, notes: ["The form takes one day, so “Fri to Sun” stays in the title."] });
  });
});

describe("a date in figures", () => {
  const typed = (line: string, dayFirst?: boolean) => {
    const t = readLine(line, { now: NOW, weekStart: 1, names: NAMES, ...(dayFirst === undefined ? {} : { dayFirst }) }), d = typedDraft(newDraft(NOW), t);
    return `${t.title} | ${d.date} ${d.start}`;
  };
  it("goes by how the person writes dates, and a point after both is the day first for everyone", () => {
    expect([typed("Dentist 5/3 10:00", true), typed("Dentist 5/3 10:00", false)]).toEqual(["Dentist | 2024-03-05 10:00", "Dentist | 2024-05-03 10:00"]);
    expect([typed("Dentist 5.3. 10:00", true), typed("Dentist 5.3. 10:00", false), typed("on 5.3.2025 dentist 10:00", true)]).toEqual(["Dentist | 2024-03-05 10:00", "Dentist | 2024-03-05 10:00", "dentist | 2025-03-05 10:00"]);
  });
  it("takes the one way round that is a day", () => {
    expect([typed("Dentist 3/25 10:00", true), typed("Dentist 25/3 10:00", false)]).toEqual(["Dentist | 2024-03-25 10:00", "Dentist | 2024-03-25 10:00"]);
  });
  it("leaves alone what is no date, and words that came from elsewhere", () => {
    expect([typed("Support 24/7 rota 10:00", true), typed("Lunch Friday 14.30", true), typed("Split 1/2 day 10:00", true), typed("Dentist 31/31 10:00", true)])
      .toEqual(["Support 24/7 rota | 2024-02-07 10:00", "Lunch | 2024-02-09 14:30", "Split 1/2 day | 2024-02-07 10:00", "Dentist 31/31 | 2024-02-07 10:00"]);
    expect(read("Dentist 5/3 10:00")).toMatchObject({ title: "Dentist 5/3", dayNamed: false });
  });
});

describe("repeats", () => {
  it.each([
    ["every day", "daily", 1], ["daily", "daily", 1], ["every other day", "daily", 2], ["every 2 weeks", "weekly", 2], ["every other Tuesday", "weekly", 2], ["Tuesdays", "weekly", 1], ["weekdays", "weekdays", 1],
    ["every month", "monthly", 1], ["every 3rd month", "monthly", 3], ["every year", "yearly", 1], ["fortnightly", "weekly", 2],
  ])("%s is %s, every %i", (line, repeat, every) => expect(read(`x ${line} 10am`)).toMatchObject({ title: "x", repeat, every, start: 600 }));
  it("starts on the next day it can, and a weekday series never on a weekend", () => {
    expect(form("Standup every weekday 9am", new Date(2024, 1, 9, 10).getTime())).toBe("Standup | 2024-02-12 09:00-10:00");
    expect(form("Standup every weekday", new Date(2024, 1, 10, 10).getTime())).toContain("2024-02-12");
    expect(form("every Tue 16:00 book club")).toBe("book club | 2024-02-13 16:00-17:00");
  });
  it("keeps the word that names the event, reads an end, and refuses what the app cannot do", () => {
    expect(read("Weekly sync Mon 10am")).toMatchObject({ title: "Weekly sync", repeat: "weekly" });
    expect(read("Plan every 2 weeks on Thu 10:30 until 14 June")).toMatchObject({ title: "Plan", until: "2024-06-14", repeat: "weekly" });
    expect(read("Plan daily from 20 Dec until 5 Jan")).toMatchObject({ title: "Plan", until: "2025-01-05" });
    expect(read("Gym every Mon and Wed 7am")).toMatchObject({ title: "Gym every Mon and Wed", repeat: "none" });
    expect(read("Stretch every 30 min").title).toBe("Stretch every 30 min");
  });
});

it("reads a time the way people jot one down beside a day", () => {
  expect(form("Coffee Fri 10")).toBe("Coffee | 2024-02-09 10:00-11:00");
  expect(form("1:1 Sam thursday 11")).toBe("1:1 Sam | 2024-02-08 11:00-12:00");
  expect(form("Dentist tomorrow 3 45 min")).toBe("Dentist | 2024-02-08 15:00-15:45");
  expect(form("Team lunch 12.30 Fri")).toBe("Team lunch | 2024-02-09 12:30-13:30");
  expect(form("Team lunch Fri 12.30")).toBe("Team lunch | 2024-02-09 12:30-13:30");
  // A number that is not beside a day, or that says more after it, is part of the title.
  expect(read("Read chapter 10")).toMatchObject({ title: "Read chapter 10", start: null });
  expect(read("Fri 10 things to fix")).toMatchObject({ title: "10 things to fix", start: null });
  expect(read("Ship 2.10 notes").start).toBeNull();
  expect(read("Coffee w/ Asha Fri 10")).toMatchObject({ title: "Coffee", people: ["Asha"], start: 600 });
});

describe("people", () => {
  it("matches only people known here, by whole name or a first name only one of them has", () => {
    expect(people("x with asha and Caro 3pm")).toEqual(["Asha", "Caro Diaz"]);
    expect(people("x @caro 3pm")).toEqual(["Caro Diaz"]);
    expect(people("x with Ben Lee")).toEqual(["Ben Lee"]);
    expect(people("x with April 3 May")).toEqual(["April Snow"]);
    expect(people("Call Asha 3pm")).toEqual([]);
    expect(people("x with Ashanti")).toEqual([]);
    const two = read("Call with Ben at 3");
    expect(two).toMatchObject({ title: "Call with Ben", people: [] });
    expect(two.notes.join()).toContain("More than one Ben");
  });
  it("leaves unknown names in the title", () => {
    expect(read("Dinner with Sam, Asha and Joe Fri").title).toBe("Dinner with Sam and Joe");
    expect(read("Dinner with Asha and Sam at 8pm").title).toBe("Dinner with Sam");
    expect(read("Lunch with Asha and review notes 1pm")).toMatchObject({ title: "Lunch review notes", people: ["Asha"] });
    expect(readLine("x with Rico", { now: NOW, weekStart: 1, names: [] })).toMatchObject({ title: "x with Rico", people: [] });
  });
});

it("survives odd input", () => {
  for (const line of ["", "   ", "at", "-", "with", "@", "every", "\uE000\uE100\uE002 tea", "(((", "with ,,,", "3pm 3pm 3pm", "until", "a".repeat(5000)]) expect(() => typedDraft(newDraft(NOW), read(line))).not.toThrow();
  expect(read("\uE000tea\uE100 3pm").title).toBe("tea");
  expect(understood(read(""))).toBe(false);
});

it("on the day clocks go forward a missing time becomes the one the clock shows", () => {
  const prior = process.env.TZ;
  process.env.TZ = "America/New_York";
  try {
    const now = new Date(2024, 2, 9, 9).getTime();
    expect(form("x tomorrow 2:30am 45 min", now)).toBe("x | 2024-03-10 03:30-04:15");
    expect(form("x tomorrow 1:30am 1 hour", now)).toBe("x | 2024-03-10 01:30-02:30");
    expect(form("x Mon 9am", now)).toBe("x | 2024-03-11 09:00-10:00");
  } finally { if (prior === undefined) delete process.env.TZ; else process.env.TZ = prior; }
});

it("says what it understood in short pieces, and in full what the form will open with", () => {
  const t = read("Plan Tue 15:00 45 min with Asha and Caro every 2 weeks until 14 June");
  expect(chipsOf(t, NOW, false).map((c) => c.text)).toEqual([expect.stringContaining("13"), "15:00", "45 min", "With Asha and Caro Diaz", expect.stringMatching(/^Every 2 weeks, until .*14/)]);
  expect(chipsOf(read("x 22:00-01:00"), NOW, false).map((c) => c.text)).toEqual(["22:00 – 01:00"]);
  expect(opensAs(typedDraft(newDraft(NOW), read("x 22:00-01:00")), NOW, false)).toMatch(/^Opens as .*7.*, 22:00 – 01:00 the next day\.$/);
  expect(opensAs(typedDraft(newDraft(NOW), read("x 14 Jan")), NOW, false)).toContain("2025");
});

it("is off unless its setting is plainly on", () => {
  expect(labsOf({ labsTypeEvent: true }).typeEvent).toBe(true);
  expect(labsOf({ labsTypeEvent: "true" }).typeEvent).toBe(false);
});

describe("what someone new types", () => {
  // Thursday 24 December 2026, 9:46 in the evening.
  const LATE = new Date(2026, 11, 24, 21, 46).getTime();
  it.each([
    ["dentist tomorrow", "dentist | 2026-12-25 09:00-10:00"], ["haircut next tuesday", "haircut | 2026-12-29 09:00-10:00"], ["mum's birthday 14 march", "mum's birthday | 2027-03-14 09:00-10:00"],
    ["breakfast on saturday", "breakfast | 2026-12-26 08:00-09:00"], ["Lunch tomorrow", "Lunch | 2026-12-25 12:00-13:00"], ["dinner with Sam friday", "dinner with Sam | 2026-12-25 19:00-20:00"],
  ])("“%s” does not start at the clock of the moment", (line, opened) => expect(form(line, LATE)).toBe(opened));
  it("says a time only when the line has one", () => {
    expect(read("lunch tomorrow", LATE)).toMatchObject({ start: null, opens: 720 });
    expect(chipsOf(read("lunch tomorrow", LATE), LATE, true)).toHaveLength(1);
    expect(read("lunch tomorrow 1pm", LATE).opens).toBeUndefined();
  });
  it("starts today at the next half hour, and a meal at its own time while that is ahead", () => {
    expect(form("dentist today")).toBe("dentist | 2024-02-07 09:30-10:30");
    expect(form("lunch today")).toBe("lunch | 2024-02-07 12:00-13:00");
    expect(form("lunch today", LATE)).toBe("lunch | 2026-12-24 22:00-23:00");
    expect(form("walk today", new Date(2026, 11, 24, 23, 40).getTime())).toBe("walk | 2026-12-24 23:00-00:00");
  });
  it("puts “tonight” later this evening once its usual hour is past", () => {
    expect(form("drinks tonight")).toBe("drinks | 2024-02-07 18:00-19:00");
    expect(form("drinks tonight", LATE)).toBe("drinks | 2026-12-24 22:00-23:00");
    expect(read("drinks tonight", LATE).notes).toEqual([]);
    expect(read("walk this morning", LATE).notes).toEqual(["That time has already passed today."]);
  });
  it.each([
    ["half past 3", "15:30"], ["at half past three", "15:30"], ["at quarter to 5", "16:45"], ["at a quarter to 1", "12:45"], ["quarter past 9 am", "09:15"], ["ten past 4", "16:10"], ["at twenty to six", "17:40"],
    ["at 3 o'clock", "15:00"], ["ten oclock", "10:00"], ["at three", "15:00"], ["at three thirty pm", "15:30"], ["at eleven forty five", "11:45"], ["eight pm", "20:00"], ["quarter to 12 pm", "11:45"],
  ])("reads “%s” as %s", (time, start) => {
    const t = read(`dentist tomorrow ${time}`);
    expect(t.title).toBe("dentist");
    expect(typedDraft(newDraft(NOW), t).start).toBe(start);
  });
  it.each(["Table for five to six people", "Meet at one of the cafes", "Visit at three schools", "Half past caring"])("leaves the words of “%s” alone", (line) => {
    expect(read(`${line} tomorrow`)).toMatchObject({ title: line, start: null });
  });
  // A line in another language has a day that is not read either, so its time is left alone too.
  it.each(["Réunion mardi 15h", "Réunion mardi 15h30"])("takes nothing from “%s”", (line) => expect(understood(read(line))).toBe(false));
  it("leaves a second time as it was typed", () => {
    expect(read("call at 5 about the half past 3 train")).toMatchObject({ title: "call about the half past 3 train", start: 1020 });
  });
  it.each([
    ["pay rent on the 1st", "2027-01-01", "none"], ["pay rent every month on the 1st", "2027-01-01", "monthly"], ["pay rent 1st of every month", "2027-01-01", "monthly"], ["pay rent on the 1st of the month", "2027-01-01", "none"],
    ["pay rent on the 31st at 8am", "2026-12-31", "none"], ["pay rent on the 24th", "2026-12-24", "none"], ["pay rent on the 24th 8pm", "2027-01-24", "none"],
  ])("reads the day of “%s”", (line, date, repeat) => {
    const t = read(line, LATE);
    expect(t).toMatchObject({ title: "pay rent", repeat });
    expect(typedDraft(newDraft(LATE), t).date).toBe(date);
  });
  it("skips a month that has no such day", () => expect(form("pay rent on the 31st", new Date(2027, 1, 3, 9).getTime())).toBe("pay rent | 2027-03-31 09:00-10:00"));
  it("puts dinner in the evening and breakfast in the morning, unless the line says otherwise", () => {
    const at = (line: string) => { const t = read(line, LATE); return [t.title, t.start, t.length]; };
    expect(at("dinner at 7:30 with the Lees")).toEqual(["dinner with the Lees", 1170, null]);
    expect(at("supper friday 8:15")).toEqual(["supper", 1215, null]);
    expect(at("dinner sat 7-9")).toEqual(["dinner", 1140, 120]);
    expect(at("breakfast tomorrow at 6")).toEqual(["breakfast", 360, null]);
    expect(at("dinner at 07:30")[1]).toBe(450);
    expect(at("dinner at 11am")[1]).toBe(660);
    expect(at("dinner sunday 12:30")[1]).toBe(750);
    expect(at("book dinner at 9")).toEqual(["book dinner", 540, null]);
    expect(at("dinner prep at 10")[1]).toBe(600);
    expect(at("breakfast and dinner at 8")[1]).toBe(480);
  });

  it("reads an hour between the evening and what it is, and leaves a number of things alone", () => {
    const at = (line: string) => { const t = read(line, LATE); return [t.title, t.start]; };
    expect(at("tonight 9 movie")).toEqual(["movie", 1260]);
    expect(at("friday night 8 dinner with Sam")).toEqual(["dinner with Sam", 1200]);
    expect(at("tomorrow evening 7, call mom")).toEqual(["call mom", 1140]);
    expect(at("tonight 9 boss call")).toEqual(["boss call", 1260]);
    for (const line of ["friday night 9 guests", "friday night 6 people for dinner", "friday night 5 course dinner", "friday night 7 little kids", "friday night 5 km run", "friday night 5-a-side"]) expect(at(line), line).toEqual([line.slice(13), 1200]);
  });

  it("ends a repeat with a month", () => {
    expect(read("football every tue 6pm until the end of march", LATE)).toMatchObject({ title: "football", until: "2027-03-31", start: 1080 });
    expect(read("football every tue 6pm till end of feb", LATE)).toMatchObject({ title: "football", until: "2027-02-28" });
    expect(read("standup daily 9am until the end of the month", LATE)).toMatchObject({ title: "standup", until: "2026-12-31" });
    expect(read("football every tue 6pm until end of june 2028", LATE)).toMatchObject({ until: "2028-06-30" });
  });

  it("ends a repeat on a day of the month", () => expect(read("gym every monday until the 20th 7am", LATE)).toMatchObject({ title: "gym", until: "2027-01-20", start: 420 }));
  it.each(["Move to the 3rd floor", "Chapter on the 3rd draft", "Due on the 40th", "Off from the 3rd to the 5th"])("“%s” names no day", (line) => {
    expect(read(line, LATE)).toMatchObject({ title: line, day: null });
  });
  it("takes “the” with the day after tomorrow", () => expect(form("team lunch the day after tomorrow at 1", LATE)).toBe("team lunch | 2026-12-26 13:00-14:00"));
});

describe("an event on several weekdays", () => {
  const several = (line: string, now = NOW) => readLine(line, { now, weekStart: 1, names: NAMES, dayFirst: true, several: true });
  const opens = (line: string, now = NOW) => { const t = several(line, now), d = typedDraft(newDraft(now), t); return `${t.title} | ${d.date} ${d.start}-${d.end} | ${d.repeat} ${d.on} ${d.every} ${d.until}`.trimEnd(); };

  it.each([
    ["Study every Tue and Thu 5pm until 11 March", "Study | 2024-02-08 17:00-18:00 | weekly 24 1 2024-03-11"],
    ["Gym Mondays, Wednesdays and Fridays 7am", "Gym | 2024-02-09 07:00-08:00 | weekly 135 1"],
    ["Class every Mon/Wed/Fri 5pm", "Class | 2024-02-07 17:00-18:00 | weekly 135 1"],
    ["Lab every Tuesday and every Thursday at 2", "Lab | 2024-02-08 14:00-15:00 | weekly 24 1"],
    ["Swim weekly on Mon and Wed 6", "Swim | 2024-02-07 18:00-19:00 | weekly 13 1"],
    ["Class every other Mon and Wed 3-4pm", "Class | 2024-02-07 15:00-16:00 | weekly 13 2"],
    ["Class every 2 weeks on Tue and Thu 4pm", "Class | 2024-02-08 16:00-17:00 | weekly 24 2"],
    ["Class every Mon to Wed evening", "Class | 2024-02-07 18:00-19:00 | weekly 123 1"],
    ["Yoga every weekend 9am", "Yoga | 2024-02-10 09:00-10:00 | weekly 06 1"],
    ["Standup every Mon to Fri 9:30", "Standup | 2024-02-07 09:30-10:30 | weekdays  1"],
    ["Late show every Fri and Sat night at 1", "Late show | 2024-02-10 01:00-02:00 | weekly 06 1"],
    ["Friday prep every Tue and Thu 3pm", "Friday prep | 2024-02-08 15:00-16:00 | weekly 24 1"],
  ])("reads %s", (line, form) => { expect(opens(line)).toBe(form); expect(several(line).notes).toEqual([]); });

  it("starts on the first of its days from the day the line names, and never in the past", () => {
    expect(opens("Class every Tue and Thu from 1 March 5pm")).toBe("Class | 2024-03-05 17:00-18:00 | weekly 24 1");
    expect(opens("Class every Tue and Thu 5pm starting Friday")).toBe("Class | 2024-02-13 17:00-18:00 | weekly 24 1");
    expect(opens("Class every Mon and Wed 8am")).toBe("Class | 2024-02-12 08:00-09:00 | weekly 13 1");
    expect(opens("Class every Mon and Wed")).toMatch(/^Class \| 2024-02-07/);
  });

  it("says the days in the order of the week", () => {
    expect(chipsOf(several("Study every Thu and Tue 5pm until 11 March"), NOW, true).map((c) => c.text)).toEqual(["Thu, Feb 8", "5 PM", "Every Tue and Thu, until Mon, Mar 11"]);
    expect(chipsOf(several("Class every other Mon and Wed 3pm"), NOW, true).at(-1)?.text).toBe("Every 2 weeks on Mon and Wed");
  });

  it("keeps several days that do not come back in the title, and every such line where nothing opens the form", () => {
    expect(several("Class Tue and Thu 5pm")).toMatchObject({ title: "Class Tue and Thu", repeat: "none", notes: ["The form takes one day, so “Tue and Thu” stays in the title."] });
    expect(several("Plan the weekends 5pm")).toMatchObject({ title: "Plan the weekends", repeat: "none" });
    expect(several("Gym every Tuesday 7am")).toMatchObject({ title: "Gym", repeat: "weekly" });
    expect(several("Gym every Tuesday 7am").on).toBeUndefined();
    expect(read("Study every Tue and Thu 5pm")).toMatchObject({ title: "Study every Tue and Thu", repeat: "none", notes: ["The form takes one day, so “every Tue and Thu” stays in the title."] });
  });
});

describe("a weekday that comes back, and the day it starts", () => {
  const at = new Date(2026, 11, 28, 20, 0).getTime();
  const read = (line: string, dayFirst = true) => { const t = readTyped(line, { now: at, weekStart: 1, names: [], dayFirst, several: true }); return [t.title, t.day === null ? "" : dayKey(t.day), t.repeat, t.until]; };
  it("starts on the first of them from there on, and the weekday leaves the title", () => {
    expect(read("Volunteers meeting every Tuesday 7pm from 5 January")).toEqual(["Volunteers meeting", "2027-01-05", "weekly", ""]);
    expect(read("Volunteers meeting every Tuesday 7pm from 4 January")).toEqual(["Volunteers meeting", "2027-01-05", "weekly", ""]);
    expect(read("Swimming, Tuesdays 2pm, 12 January to 16 March")).toEqual(["Swimming", "2027-01-12", "weekly", "2027-03-16"]);
  });
  it("a weekday beside a date in figures says which number is the month, and two figures are a year", () => {
    for (const way of [true, false]) expect(read("Disco Fri 5/2 6-8pm", way)).toEqual(["Disco", "2027-02-05", "none", ""]);
    expect(read("Bake sale 29/1/27 3.15pm")).toEqual(["Bake sale", "2027-01-29", "none", ""]);
    expect(read("Bake sale 5/2", false)[1]).toBe("2027-05-02");
  });
});

describe("the last day of a month, and a weekday of it", () => {
  const at = (line: string, now = NOW) => { const t = read(line, now); return [t.title, t.day === null ? "" : dayKey(t.day), t.repeat, t.notes.length]; };
  const january = new Date(2027, 0, 30, 10).getTime(), april = new Date(2027, 3, 12, 10).getTime();

  it("is the date it names, not today with the words left in the title", () => {
    expect(at("Rent on the last day of the month")).toEqual(["Rent", "2024-02-29", "none", 0]);
    expect(at("Demo last Friday of the month 4pm")).toEqual(["Demo", "2024-02-23", "none", 0]);
    expect(at("Lunch third Thursday of this month", january)).toEqual(["Lunch", "2027-02-18", "none", 0]);
    expect(at("Last day of term")).toEqual(["Last day of term", "", "none", 0]);
  });

  it("comes back on the last day of every month, long or short, from the first 31st on", () => {
    for (const line of ["Rent every month on the last day", "Rent monthly on the last day", "Rent on the last day of every month"]) {
      expect(at(line, january), line).toEqual(["Rent", "2027-01-31", "monthly", 0]);
      expect(read(line, april).notes, line).toEqual([expect.stringMatching(/^An event on the last day of every month begins in a month of 31 days, so the first one is .*31/)]);
    }
  });

  it("says that a weekday of the month does not come back by itself", () => {
    expect(at("Sync every first Monday of the month at 10", january)).toEqual(["Sync", "2027-02-01", "none", 1]);
    expect(read("Sync on the second Tuesday of every month", january)).toMatchObject({ title: "Sync", notes: ["Schedule repeats on a date, not on “the second Tuesday of every month”, so this is the next one only."] });
    // Every other Friday is another thing.
    expect(at("Every second Friday review", january)).toEqual(["review", "2027-02-05", "weekly", 0]);
  });
});

describe("a day counted from another one", () => {
  // Thursday 31 December 2026, in the afternoon.
  const eve = new Date(2026, 11, 31, 14, 23).getTime();
  it.each([
    ["Dentist a week from Friday 3pm", "Dentist | 2027-01-08 15:00-16:00"], ["Dentist 6 weeks from today at 9am", "Dentist | 2027-02-11 09:00-10:00"], ["Dentist in two weeks from now 3pm", "Dentist | 2027-01-14 15:00-16:00"],
    ["Dentist 3 days from tomorrow 10am", "Dentist | 2027-01-04 10:00-11:00"], ["Dentist 2 weeks from 5 January 10am", "Dentist | 2027-01-19 10:00-11:00"], ["Dentist a month from Jan 31 10am", "Dentist | 2027-02-28 10:00-11:00"],
    ["Dentist a week from tomorrow morning", "Dentist | 2027-01-08 09:00-10:00"],
    ["Dentist Friday week 3pm", "Dentist | 2027-01-08 15:00-16:00"], ["Dentist Friday in 2 weeks 3pm", "Dentist | 2027-01-15 15:00-16:00"], ["Dentist Tuesday in 2 weeks 3pm", "Dentist | 2027-01-12 15:00-16:00"],
    ["Fri week review 3pm", "week review | 2027-01-01 15:00-16:00"],
    // How long something lasts, and a number that counts something else, are left alone.
    ["Trip for 3 days from Friday", "Trip for 3 days | 2027-01-01 09:00-10:00"], ["Call 5 from the pool Friday 3pm", "Call 5 from the pool | 2027-01-01 15:00-16:00"],
  ])("%s", (line, is) => expect(form(line, eve)).toBe(is));
});

describe("how long an event keeps coming back", () => {
  // Thursday 31 December 2026, in the afternoon.
  const eve = new Date(2026, 11, 31, 14, 23).getTime();
  const series = (line: string) => { const t = readLine(line, { now: eve, weekStart: 1, names: [], several: true }); return [t.title, t.day === null ? "" : dayKey(t.day), t.repeat, t.until]; };
  it.each([
    ["Pills every day at 8pm for 2 weeks", ["Pills", "2026-12-31", "daily", "2027-01-13"]], ["Pills daily at 8am for a week", ["Pills", "2027-01-01", "daily", "2027-01-07"]],
    ["Gym every Friday 7am for 4 weeks", ["Gym", "2027-01-01", "weekly", "2027-01-28"]], ["Class every Tue and Thu 5pm for eight weeks", ["Class", "2026-12-31", "weekly", "2027-02-24"]],
    ["Standup every weekday at 9 for the next month", ["Standup", "2027-01-01", "weekdays", "2027-01-31"]], ["Rent on the 31st of every month 9pm for 6 months", ["Rent", "2026-12-31", "monthly", "2027-06-29"]],
    ["Standup daily for 10 days from 4 January 9am", ["Standup", "2027-01-04", "daily", "2027-01-13"]],
    // How long each one lasts, or what it is for, is not when the series ends.
    ["Off site every month for 2 days", ["Off site for 2 days", "", "monthly", ""]], ["Plan every Friday 9am for next year", ["Plan for next year", "2027-01-01", "weekly", ""]],
    ["Trip on Friday for 2 days", ["Trip for 2 days", "2027-01-01", "none", ""]], ["Gym every Friday 7am for 4 weeks until 5 March", ["Gym for 4 weeks", "2027-01-01", "weekly", "2027-03-05"]],
  ])("%s", (line, is) => expect(series(line)).toEqual(is));
});

describe("a series over New Year", () => {
  // Thursday 31 December 2026, in the afternoon.
  const eve = new Date(2026, 11, 31, 14, 23).getTime();
  const read = (line: string) => { const t = readLine(line, { now: eve, weekStart: 1, names: [] }); return [t.title, t.day === null ? "" : dayKey(t.day), t.repeat]; };
  it("comes back every year on the date it names", () => {
    expect(read("Pay the rates every 30 December 9am")).toEqual(["Pay the rates", "2027-12-30", "yearly"]);
    expect(read("Every Jan 1st brunch 11am")).toEqual(["brunch", "2027-01-01", "yearly"]);
    expect(read("Every March 9am")).toEqual(["Every March", "2027-01-01", "none"]);
  });
  it("of weekdays begins on one, when the day it starts from is in a weekend", () => {
    expect(read("Standup every weekday 9am from 2 January")).toEqual(["Standup", "2027-01-04", "weekdays"]);
    expect(read("Standup weekdays 9am starting Sunday")).toEqual(["Standup", "2027-01-04", "weekdays"]);
    expect(read("Standup every weekday 9am from 5 January")).toEqual(["Standup", "2027-01-05", "weekdays"]);
  });
});

describe("days people name in other ways", () => {
  // New Year's Eve, a Thursday, at half past seven in the evening.
  const eve = new Date(2026, 11, 31, 19, 30).getTime();
  const typed = (line: string, now = eve) => readTyped(line, { now, weekStart: 1, names: [], dayFirst: true, several: true });
  const at = (line: string, now = eve) => { const t = typed(line, now), d = typedDraft(newDraft(now), t); return `${t.title} | ${d.date} ${d.start} ${t.repeat}`; };

  it("reads the day of the month that something comes back on, whatever follows it", () => {
    expect(at("Every month on the 15th pay the rent")).toBe("pay the rent | 2027-01-15 09:00 monthly");
    expect(at("Rent every 31st")).toBe("Rent | 2026-12-31 20:00 monthly");
    expect(at("Rent every 1st of the month 9am")).toBe("Rent | 2027-01-01 09:00 monthly");
    expect(at("Pay every 5th at 10")).toBe("Pay | 2027-01-05 10:00 monthly");
    expect(at("Sync every 2nd week")).toBe("Sync | 2026-12-31 20:00 weekly");
    expect(typed("Every month on the 3rd floor clean")).toMatchObject({ title: "on the 3rd floor clean", day: null });
  });
  it("counts weeks from a day", () => {
    expect(at("Call a week from Friday 3pm")).toBe("Call | 2027-01-08 15:00 none");
    expect(at("Call Friday week 5pm")).toBe("Call | 2027-01-08 17:00 none");
    expect(at("Call two weeks from tomorrow")).toBe("Call | 2027-01-15 09:00 none");
    expect(at("Call in a fortnight")).toBe("Call | 2027-01-14 09:00 none");
    expect(at("Call in 2 weeks' time 5pm")).toBe("Call | 2027-01-14 17:00 none");
    expect(at("Fri week review 3pm")).toBe("week review | 2027-01-01 15:00 none");
    expect(at("Holiday for a week from Friday")).toBe("Holiday for a week | 2027-01-01 09:00 none");
  });
  it("takes midnight of today for the one still to come", () => {
    expect(at("Toast 31 Dec midnight")).toBe("Toast | 2027-01-01 00:00 none");
    expect(typed("Toast 31/12 midnight").notes).toEqual([]);
    expect(at("Toast tonight at midnight")).toBe("Toast | 2027-01-01 00:00 none");
    expect(at("Toast 2 Jan midnight")).toBe("Toast | 2027-01-02 00:00 none");
  });
  it("reads a date with dashes, and one with points before a clock time", () => {
    for (const line of ["Call 2-Jan 5pm", "Call 2-Jan-2027 5pm", "Call 02-01-2027 5pm", "Call 2.1 17:00"]) expect(at(line), line).toBe("Call | 2027-01-02 17:00 none");
    expect(readLine("Call 02-01-2027 5pm", { now: eve, weekStart: 1, names: [], dayFirst: false })).toMatchObject({ title: "Call", day: new Date(2027, 1, 1).getTime() });
    expect(typed("Ship 2.1 today")).toMatchObject({ title: "Ship 2.1" });
    expect(read("Call 02-01-2027 5pm").notes).toEqual(["“02-01-2027” was not read as a day, so check the day."]);
  });
  it("takes a weekend for its two days, and says so of a week beside a time", () => {
    const days = (line: string, now = eve) => { const t = typed(line, now); return [t.title, dayKey(t.day ?? 0), dayKey(t.last ?? 0)]; };
    expect(days("Hike this weekend")).toEqual(["Hike", "2027-01-02", "2027-01-03"]);
    expect(days("Hike next weekend")).toEqual(["Hike", "2027-01-09", "2027-01-10"]);
  });
});
