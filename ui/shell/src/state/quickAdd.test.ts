import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { dateOrder, parseQuickAdd, type QuickAdd, type QuickEvent, type QuickReminder } from "./quickAdd";

// Thursday 24 December 2026, 11:20:30, where the tests run.
const at = (y: number, m: number, d: number, h = 0, min = 0, s = 0) => new Date(y, m - 1, d, h, min, s).getTime();
const NOW = at(2026, 12, 24, 11, 20, 30);
const read = (s: string, now = NOW, order: "dmy" | "mdy" = "dmy") => parseQuickAdd(s, { now, order });
const pad = (n: number) => String(n).padStart(2, "0");
const say = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
/** "event Lunch | from > to | where", short enough to compare a table of. */
const short = (q: QuickAdd | null): string => {
  if (!q) return "-";
  if (q.kind === "event") return `event ${q.title} | ${say(q.start)} > ${say(q.end)}${q.place ? ` | ${q.place}` : ""}`;
  if (q.kind === "reminder") return `reminder ${q.title} | ${q.repeat ? Object.values(q.repeat)[0] : q.needsTime ? "?" : say(q.at)}`;
  if (q.kind === "task") return `task ${q.title} | ${q.due === null ? "no day" : say(q.due).slice(0, 10)}`;
  return `focus ${q.title} | ${q.minutes}`;
};
const event = (s: string, now = NOW) => { const q = read(s, now); if (q?.kind !== "event") throw new Error(`${s}: ${q?.kind ?? "nothing"}`); return q as QuickEvent; };
const reminder = (s: string, now = NOW) => { const q = read(s, now); if (q?.kind !== "reminder") throw new Error(`${s}: ${q?.kind ?? "nothing"}`); return q as QuickReminder; };

describe("an event", () => {
  it.each([
    ["lunch with Sam tomorrow 1pm", "event Lunch with Sam | 2026-12-25 13:00 > 2026-12-25 14:00"],
    ["standup fri 10:00-10:15 in room 4", "event Standup | 2026-12-25 10:00 > 2026-12-25 10:15 | room 4"],
    ["dentist 14 Jan 9am for 30 min", "event Dentist | 2027-01-14 09:00 > 2027-01-14 09:30"],
    ["dentist Jan 14 at 9", "event Dentist | 2027-01-14 09:00 > 2027-01-14 10:00"],
    ["dentist 14th of January, 2027 at 9.30am", "event Dentist | 2027-01-14 09:30 > 2027-01-14 10:30"],
    ["review mon 14:30 for 1h30", "event Review | 2026-12-28 14:30 > 2026-12-28 16:00"],
    ["next monday 10am planning", "event Planning | 2026-12-28 10:00 > 2026-12-28 11:00"],
    ["planning next week tuesday 10am", "event Planning | 2026-12-29 10:00 > 2026-12-29 11:00"],
    ["meeting monday 9 to 10", "event Meeting | 2026-12-28 09:00 > 2026-12-28 10:00"],
    ["meet Ana 6 pm - 7 pm", "event Meet Ana | 2026-12-24 18:00 > 2026-12-24 19:00"],
    ["review at half past 3", "event Review | 2026-12-24 15:30 > 2026-12-24 16:30"],
    ["call Sam in 2 hours", "event Call Sam | 2026-12-24 13:21 > 2026-12-24 14:21"],
    ["dinner tonight at 7", "event Dinner | 2026-12-24 19:00 > 2026-12-24 20:00"],
    ["drinks tonight at 1", "event Drinks | 2026-12-25 01:00 > 2026-12-25 02:00"],
    ["dinner tonight 9pm-1am", "event Dinner | 2026-12-24 21:00 > 2026-12-25 01:00"],
    ["schedule call with Ana 3pm", "event Call with Ana | 2026-12-24 15:00 > 2026-12-24 16:00"],
    ["focus tomorrow 9am on the report", "event Focus on the report | 2026-12-25 09:00 > 2026-12-25 10:00"],
    ["iPhone repair tomorrow 4pm", "event iPhone repair | 2026-12-25 16:00 > 2026-12-25 17:00"],
    ["move 5 boxes tomorrow 2pm", "event Move 5 boxes | 2026-12-25 14:00 > 2026-12-25 15:00"],
    ["sat nav at 5pm", "event Sat nav | 2026-12-24 17:00 > 2026-12-24 18:00"],
  ])("%s", (typed, want) => { expect(short(read(typed))).toBe(want); });

  it("a time already past today is tomorrow's, and says so", () => {
    const q = event("standup at 10:15");
    expect(say(q.start)).toBe("2026-12-25 10:15");
    expect(q.notes).toEqual([expect.stringMatching(/10:15 AM has passed today, so this is tomorrow\./)]);
    // The weekday of today, once its time is over, is next week's.
    expect(say(event("review thu 9am").start)).toBe("2026-12-31 09:00");
    expect(say(event("review thu 3pm").start)).toBe("2026-12-24 15:00");
  });
  it("said without AM or PM for today, the time still ahead is meant", () => {
    expect(say(event("call Bo today at 8").start)).toBe("2026-12-24 20:00");
  });
  it("reads 3/4 the way the person writes dates, and not at all the other way round", () => {
    expect(short(read("meeting 3/4 at 2pm", NOW, "dmy"))).toContain("2027-04-03");
    expect(short(read("meeting 3/4 at 2pm", NOW, "mdy"))).toContain("2027-03-04");
    expect(read("meeting 14/1 at 2pm", NOW, "mdy")).toBeNull();
    expect([dateOrder("en-GB"), dateOrder("en-IN"), dateOrder("en-US"), dateOrder("ja-JP")]).toEqual(["dmy", "dmy", "mdy", "mdy"]);
  });
  it("makes nothing of a day that is over, does not exist or is more than a year away", () => {
    for (const s of ["pay rent 1/1/2025 9am", "yoga 30/2 6pm", "trip 14 jan 2025 9am", "trip 29 feb 9am", "party 2026-01-05 9pm"]) expect(read(s), s).toBeNull();
  });
  it("puts nothing on today for a day in words or figures it cannot use", () => {
    for (const s of ["yoga 31 feb 6pm", "yoga feb 30 at 6pm", "yoga 31 april 6pm", "yoga 25.12.26 6pm", "yoga 25.12. 6pm", "we met yesterday 3pm", "we met last friday 3pm", "remind me to pay rent 31 feb 9am"]) expect(read(s), s).toBeNull();
    // Without a time, the row still asks when.
    expect(short(read("remind me to pay rent 31 feb"))).toBe("reminder Pay rent 31 feb | ?");
    expect(short(read("test version 1.10.2 at 3pm"))).toContain("2026-12-24 15:00");
  });
  it("counts months ahead, to the last day of a shorter one", () => {
    expect(say(event("dentist in 2 months 3pm").start)).toBe("2027-02-24 15:00");
    expect(say(event("dentist in a month at 3pm", at(2027, 1, 31, 9)).start)).toBe("2027-02-28 15:00");
  });
  it("puts the hours after midnight of a night on the next day", () => {
    expect(say(event("drinks tomorrow night at 1").start)).toBe("2026-12-26 01:00");
    expect(say(event("drinks saturday night at 12:30").start)).toBe("2026-12-27 00:30");
    expect(say(event("drinks saturday night at 1am").start)).toBe("2026-12-27 01:00");
    // Said after midnight, tonight is the night that is going on.
    expect(say(event("drinks tonight at 1", at(2027, 1, 1, 0, 20)).start)).toBe("2027-01-01 01:00");
    expect(say(event("drinks saturday night at 9").start)).toBe("2026-12-26 21:00");
  });
  it("says when the weekday and the date do not match, and which next Friday it took", () => {
    expect(event("dentist fri 14 jan 9am").notes[0]).toMatch(/do not match/);
    expect(event("dentist thu 14 jan 9am").notes).toEqual([]);
    expect(event("party next friday 8pm").notes[0]).toMatch(/Friday coming next/);
    expect(event("party next friday 8pm", at(2026, 12, 26, 9)).notes).toEqual([]);
  });
  it("takes a place only where it cannot be a time or a part of the words", () => {
    expect(event("lunch at Blue Bottle with Ana tomorrow 12:30")).toMatchObject({ title: "Lunch with Ana", place: "Blue Bottle" });
    expect(event("sync tomorrow from 2 to 3:30 at the office")).toMatchObject({ title: "Sync", place: "the office" });
    expect(event("check in with Ana tomorrow at 2")).toMatchObject({ title: "Check in with Ana", place: "" });
    expect(event("look at Lisbon flights tomorrow 3pm")).toMatchObject({ title: "Look at Lisbon flights", place: "" });
    expect(event("lesson in French tomorrow 5pm")).toMatchObject({ title: "Lesson in French", place: "" });
  });
  it("keeps a link apart, and never reads a time in it", () => {
    expect(event("sync tomorrow 10am https://meet.example/abc-10-20?t=5pm")).toMatchObject({ title: "Sync", link: "https://meet.example/abc-10-20?t=5pm" });
  });
  it("said to be an event but with no time, it waits for one", () => {
    expect(event("event dentist 14 jan")).toMatchObject({ title: "Dentist", needsTime: true });
    expect(read("event log")).toBeNull();
  });
  it("one that repeats is offered once, and says so", () => {
    expect(event("standup every tuesday 10am")).toMatchObject({ title: "Standup", notes: [expect.stringMatching(/once/)] });
  });
  it("leaves a time in another time zone alone: read as one here it would be hours wrong", () => {
    for (const s of ["call at 3pm PST", "3pm pst in ist", "14:30 utc to tokyo"]) expect(read(s), s).toBeNull();
  });
});

describe("a reminder", () => {
  it.each([
    ["remind me to call mum at 5pm", "reminder Call mum | 2026-12-24 17:00"],
    ["remind me at 5 to call mum", "reminder Call mum | 2026-12-24 17:00"],
    ["timer 5 min", "reminder 5-minute timer is up | 2026-12-24 11:25"],
    ["set a timer for 10 minutes for tea", "reminder Tea | 2026-12-24 11:30"],
    ["1 hour timer", "reminder 1-hour timer is up | 2026-12-24 12:20"],
    ["remind me in 20 minutes to check the oven", "reminder Check the oven | 2026-12-24 11:41"],
    ["remind me in half an hour to stretch", "reminder Stretch | 2026-12-24 11:51"],
    ["remind me in 2 hours to stretch", "reminder Stretch | 2026-12-24 13:21"],
    ["remind me in 1 hour 30 minutes to stretch", "reminder Stretch | 2026-12-24 12:51"],
    ["remind me in 1h30 to stretch", "reminder Stretch | 2026-12-24 12:51"],
    ["remind me in 1.5 hours to stretch", "reminder Stretch | 2026-12-24 12:51"],
    ["remind me in an hour and a half to stretch", "reminder Stretch | 2026-12-24 12:51"],
    ["remind me in 2 months to renew the pass", "reminder Renew the pass | 2027-02-24 09:00"],
    ["remind me at 8 to take the bins out", "reminder Take the bins out | 2026-12-24 20:00"],
    ["remind me at 8am to take the bins out", "reminder Take the bins out | 2026-12-25 08:00"],
    ["remind me tomorrow to pay rent", "reminder Pay rent | 2026-12-25 09:00"],
    ["remind me tomorrow evening to pay rent", "reminder Pay rent | 2026-12-25 18:00"],
    ["remind me on the 1st to pay rent", "reminder Pay rent | 2027-01-01 09:00"],
    ["remind me about the dentist on friday at 3", "reminder The dentist | 2026-12-25 15:00"],
    ["set a reminder for 5pm to call mum", "reminder Call mum | 2026-12-24 17:00"],
    ["remind me every day at 9 to take pills", "reminder Take pills | 09:00"],
    ["remind me every evening to lock up", "reminder Lock up | 18:00"],
    ["remind me every 2 hours to drink water", "reminder Drink water | 2h"],
    ["remind me to call mum", "reminder Call mum | ?"],
  ])("%s", (typed, want) => { expect(short(read(typed))).toBe(want); });

  it("comes every week on the day said, from the next one", () => {
    const q = reminder("remind me every monday at 9 to file the report");
    expect([say(q.at), q.repeat, q.notes.length]).toEqual(["2026-12-28 09:00", { daily: "09:00", days: [1] }, 0]);
  });
  it("is not what a search for reminders asks for", () => {
    for (const s of ["reminder settings", "reminders app", "remind me"]) expect(read(s), s).toBeNull();
  });
});

describe("a board task", () => {
  it.each([
    ["task send invoice due friday", "task Send invoice | 2026-12-25"],
    ["send invoice by friday", "task Send invoice | 2026-12-25"],
    ["send invoice by 14 jan", "task Send invoice | 2027-01-14"],
    ["report due tomorrow", "task Report | 2026-12-25"],
    ["add a task to review the deck by next monday", "task Review the deck | 2026-12-28"],
    ["todo buy milk", "task Buy milk | no day"],
    ["task: laundry", "task Laundry | no day"],
    ["task plan friday party", "task Plan friday party | no day"],
  ])("%s", (typed, want) => { expect(short(read(typed))).toBe(want); });
  it("keeps a time in the title, since the board keeps only the day", () => {
    const q = read("send invoice by 5pm friday");
    expect(short(q)).toBe("task Send invoice by 5pm | 2026-12-25");
    expect(q?.notes[0]).toMatch(/time stays in the title/);
    expect(short(read("send invoice by 9am"))).toBe("task Send invoice by 9am | 2026-12-25");
  });
});

describe("a focus block", () => {
  it.each([
    ["focus 25 min on the report", "focus The report | 25"],
    ["focus on the report for 25 minutes", "focus The report | 25"],
    ["focus on the report", "focus The report | 25"],
    ["focus for an hour on tax", "focus Tax | 60"],
    ["focus 50", "focus  | 50"],
    ["start a 45 minute focus block on tax", "focus Tax | 45"],
  ])("%s", (typed, want) => { expect(short(read(typed))).toBe(want); });
  it("keeps to the lengths Focus has, and says so", () => {
    const q = read("focus 10 min on mail");
    expect(short(q)).toBe("focus Mail | 15");
    expect(q?.notes).toEqual(["A focus block lasts 15 to 180 minutes."]);
  });
});

describe("a search is left alone", () => {
  it.each([
    "may report", "friday notes", "march budget", "sat nav", "sun cream", "mon amour", "10:15", "friday 5pm", "standup 10:15", "john 3:16", "version 10.30 notes", "top 10 at",
    "midnight blue theme", "look at 3 files tomorrow", "arsenal 3-2 friday", "16:9 screens", "learn guitar in 2 hours a day", "how to learn rust in 24 hours", "what's on friday at 5pm", "is the shop open at 9pm?",
    "stand by me", "sort by date", "songs by mon laferte", "death by chocolate", "due diligence", "task manager", "tasks", "event viewer", "focus settings", "focus", "schedule settings", "now in london", "tomorrow", "Friday's plan", "3 + 4", "https://a.example/5pm",
  ])("%s", (typed) => { expect(short(read(typed))).toBe("-"); });
  it("reads a long line quickly", () => {
    const from = performance.now();
    for (const s of ["a 1 ".repeat(75), "at 5 to 6 ".repeat(30), "by due on fri ".repeat(21), `${" ".repeat(290)}x 5pm`, `${"in the ".repeat(42)}5pm`, `${"@".repeat(290)} 5pm`]) read(s);
    expect(performance.now() - from).toBeLessThan(400);
  });
});

describe("when the clocks change", () => {
  const zone = process.env.TZ;
  beforeEach(() => { process.env.TZ = "America/New_York"; });
  afterEach(() => { process.env.TZ = zone; });
  it("tomorrow is the next date, and a time the clock skips is the one it shows", () => {
    // Clocks go forward on Sunday 14 March 2027 at 2:00.
    const sat = at(2027, 3, 13, 23, 30);
    expect(say(event("brunch tomorrow 11am", sat).start)).toBe("2027-03-14 11:00");
    expect(say(event("backup tomorrow 2:30am", sat).start)).toBe("2027-03-14 03:30");
    // "For 2 hours" is two real hours; "to 4am" is what the clock says.
    expect(say(event("shift tomorrow 1am for 2 hours", sat).end)).toBe("2027-03-14 04:00");
    expect(event("shift tomorrow 1am to 4am", sat).end - event("shift tomorrow 1am to 4am", sat).start).toBe(2 * 3_600_000);
  });
  it("and a week that holds a 25 hour day still lands on its day", () => {
    // Clocks go back on Sunday 1 November 2026.
    const fri = at(2026, 10, 30, 12);
    expect(say(event("standup tue 9am", fri).start)).toBe("2026-11-03 09:00");
    expect(say(reminder("remind me in 3 days to call Bo", fri).at)).toBe("2026-11-02 09:00");
  });
});

describe("a reminder on days of the week", () => {
  // Wednesday, 4 March 2026, 10:00.
  const now = new Date(2026, 2, 4, 10).getTime();
  const read = (line: string) => { const q = parseQuickAdd(line, { now, order: "dmy" }); return q?.kind === "reminder" ? { title: q.title, repeat: q.repeat, at: new Date(q.at).toDateString(), notes: q.notes } : q; };
  it.each([
    ["remind me to put the bins out every thursday at 7pm", "Put the bins out", "19:00", [4], "Thu Mar 05 2026"],
    ["remind me every weekday at 9 to stretch", "Stretch", "09:00", [1, 2, 3, 4, 5], "Thu Mar 05 2026"],
    ["remind me to call mum every sat and sun at 11am", "Call mum", "11:00", [0, 6], "Sat Mar 07 2026"],
    ["remind me to water the plants every monday, wednesday and friday at 8:30", "Water the plants", "08:30", [1, 3, 5], "Fri Mar 06 2026"],
    ["remind me to stand up every mon to fri at 2pm", "Stand up", "14:00", [1, 2, 3, 4, 5], "Wed Mar 04 2026"],
    ["remind me to plan the week on mondays at 9am", "Plan the week", "09:00", [1], "Mon Mar 09 2026"],
    ["remind me to rest on weekends at noon", "Rest", "12:00", [0, 6], "Sat Mar 07 2026"],
  ])("%s", (line, title, daily, days, at) => { expect(read(line)).toEqual({ title, repeat: { daily, days }, at, notes: [] }); });

  it.each([
    ["remind me to pay rent on the 1st of every month at 9am", "Pay rent", { repeats: "month", day: 1 }, "Wed Apr 01 2026"],
    ["remind me to pay rent every month on the 5th", "Pay rent", { repeats: "month", day: 5 }, "Thu Mar 05 2026"],
    ["remind me monthly on the 4th at 9am to check the meter", "Check the meter", { repeats: "month", day: 4 }, "Sat Apr 04 2026"],
    ["remind me to send invoices on the last day of every month at 4pm", "Send invoices", { repeats: "month", day: 31 }, "Tue Mar 31 2026"],
    ["remind me to back up every 15th at noon", "Back up", { repeats: "month", day: 15 }, "Sun Mar 15 2026"],
    ["remind me to pay rent every month at 9am", "Pay rent", { repeats: "month", day: 4 }, "Sat Apr 04 2026"],
    ["remind me every year on 12 june to call Asha", "Call Asha", { repeats: "year", day: 12 }, "Fri Jun 12 2026"],
    ["remind me about the anniversary every march 3 at 8am", "The anniversary", { repeats: "year", day: 3 }, "Wed Mar 03 2027"],
    ["remind me to water the plants every week at 8pm", "Water the plants", { daily: "20:00", days: [3] }, "Wed Mar 04 2026"],
    ["remind me to plan weekly on friday at 9am", "Plan", { daily: "09:00", days: [5] }, "Fri Mar 06 2026"],
  ])("%s", (line, title, repeat, at) => { expect(read(line)).toEqual({ title, repeat, at, notes: [] }); });

  it("does not take a day's number for a month's", () => {
    expect(read("remind me to stretch every 2nd day at 9am")).not.toMatchObject({ repeat: { repeats: "month" } });
  });

  it("takes a part of the day, and seven days as every day", () => {
    expect(read("remind me to journal every sunday evening")).toMatchObject({ title: "Journal", repeat: { days: [0] } });
    expect(read("remind me to journal every mon to sun at 9pm")).toMatchObject({ repeat: { daily: "21:00" } });
    expect(read("remind me to journal every mon to sun at 9pm")).not.toHaveProperty("repeat.days");
  });

  it("leaves one Monday once, and says what cannot repeat", () => {
    expect(read("remind me to call Sam on monday at 9am")).toMatchObject({ title: "Call Sam", repeat: null, at: "Mon Mar 09 2026" });
    expect(read("remind me to pay rent every 3 months at 9am")).toMatchObject({ title: "Pay rent", repeat: null, notes: expect.arrayContaining([expect.stringContaining("every month or every year")]) });
    expect(read("remind me to swap every other monday at 9am")).toMatchObject({ repeat: null });
  });
});

describe("times that are none, and the clock written other ways", () => {
  const rem = (s: string) => { const q = read(s); return q?.kind === "reminder" ? q : null; };
  it("asks again for a time that does not exist, and never makes it nine in the morning", () => {
    for (const [s, note] of [["remind me to call Sam tomorrow at 25:00", "25:00 is not a time of day."], ["remind me at 13:60 to call Sam", "13:60 is not a time of day."], ["remind me to call Sam at 13pm", "13pm is not a time of day."], ["remind me to call Sam in 0 min", "Choose a time later than now."], ["remind me every day at 25:00 to call Sam", "25:00 is not a time of day."]] as const) {
      expect(rem(s), s).toMatchObject({ title: "Call Sam", needsTime: true, notes: [note] });
    }
    expect(say(rem("remind me to call Sam tomorrow at 25:00")?.at ?? 0)).toBe("2026-12-25 09:00");
    // A real time left in the words is there for a reason.
    expect(rem("remind me 10 minutes before 5pm to call Sam")?.notes).toEqual([]);
  });
  it("reads 17h30 and 1730 as the times they are", () => {
    for (const s of ["remind me at 17h30 to call Sam", "remind me to call Sam at 1730", "remind me at 1730 hours to call Sam"]) expect(say(rem(s)?.at ?? 0), s).toBe("2026-12-24 17:30");
    expect(say(rem("remind me to call Sam at 17h")?.at ?? 0)).toBe("2026-12-24 17:00");
    expect(say(rem("remind me to call Sam tomorrow at 0530")?.at ?? 0)).toBe("2026-12-25 05:30");
    expect(rem("remind me to look at 1984 again")?.title).toBe("Look at 1984 again");
  });
  it("repeats every other day, says what it cannot keep, and never asks for more than a week apart", () => {
    expect(rem("remind me every other day to water the plants")).toMatchObject({ title: "Water the plants", repeat: { every: "2d" }, notes: [] });
    expect(rem("remind me every 2 days at 9 to water the plants")).toMatchObject({ repeat: { every: "2d" }, notes: ["A reminder every few days counts from when you set it, so the time was not used."] });
    expect(rem("remind me every 7 days to water the plants")?.repeat).toEqual({ every: "7d" });
    expect(rem("remind me every 10 days to water the plants")).toMatchObject({ repeat: null });
  });
  it("starts a timer that is named first, or that says only a number", () => {
    for (const s of ["pasta timer 9 min", "pasta timer for 9 minutes", "9 min pasta timer", "set a 9 minute pasta timer", "timer 9 min pasta"]) expect(rem(s), s).toMatchObject({ title: "Pasta", minutes: 9 });
    expect(rem("timer 10")).toMatchObject({ title: "10-minute timer is up", minutes: 10 });
    expect(read("focus timer 25 min")).toMatchObject({ kind: "focus", minutes: 25 });
    for (const s of ["timer 0", "timer settings", "pasta timer", "timer app 2"]) expect(read(s), s).toBeNull();
  });
});
