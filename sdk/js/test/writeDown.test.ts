// Write it down: which place Enter picks, the day a line names, and what each place is given (writeDown.ts).
import { describe, expect, it } from "vitest";
import { dataFor, suggest, titled, tooLong, whenIn } from "../src/writeDown";

const now = new Date(2026, 11, 24, 9, 30).getTime(); // Thursday, December 24, 2026

describe("suggest", () => {
  it("asks for a question, plans for a date, and otherwise goes where the last one went", () => {
    expect(suggest("What changed since yesterday", now, "note").to).toBe("ask");
    expect(suggest("Lunch works for you?", now, "note").to).toBe("ask");
    expect(suggest("What is on tomorrow?", now, "note").to).toBe("ask");
    expect(suggest("Dentist tomorrow at 10", now, "note").to).toBe("event");
    expect(suggest("Buy milk", now, "note").to).toBe("note");
    expect(suggest("Buy milk", now, "task").to).toBe("task");
  });
  it("reads the first line only, and takes a heading that starts with a question word as a heading", () => {
    expect(suggest("Minutes\nWe meet again tomorrow at 10. Who writes?", now, "note").to).toBe("note");
    expect(suggest("What: a list of things", now, "note").to).toBe("note");
  });
  it("never picks a place that no app here took", () => {
    expect(suggest("Dentist tomorrow", now, "note", new Set(["event"])).to).toBe("task"); // a task can have the day
    expect(suggest("Dentist tomorrow", now, "note", new Set(["event", "task"])).to).toBe("note");
    expect(suggest("Why?", now, "task", new Set(["ask"])).to).toBe("task");
    expect(suggest("Buy milk", now, "note", new Set(["note"])).to).toBe("task");
  });
});

describe("whenIn", () => {
  const start = (s: string) => whenIn(s, now)?.start;
  it("takes where a stretch starts also when only its end has minutes", () => {
    expect(["Review tomorrow 10-11:30", "Review tomorrow 3 to 4:30", "Review tomorrow 9 until 10:15"].map(start)).toEqual(["2026-12-25T10:00", "2026-12-25T15:00", "2026-12-25T09:00"]);
    // The day of a month before a dash is no hour.
    expect(start("Dentist Jan 5-10:30")).toBe("2027-01-05T10:30");
    expect(start("Dentist Jan 5 - 10:30")).toBe("2027-01-05T10:30");
  });
  it("reads a short name of a day beside a time, and leaves the same letters elsewhere alone", () => {
    expect(["Dentist Sat 5pm", "Dentist mon at 9", "Dentist Tue, 14:30", "Dentist thurs 9-11am", "5pm Fri dentist"].map(start)).toEqual(["2026-12-26T17:00", "2026-12-28T09:00", "2026-12-29T14:30", "2026-12-31T09:00", "2026-12-25T17:00"]);
    expect(["We sat outside", "Sun cream", "He sat 5 exams", "Wed photos", "We met last Fri at 3pm"].map(start)).toEqual([undefined, undefined, undefined, undefined, undefined]);
    expect(start("Walk at 5pm sun is low")).toBe("2026-12-24T17:00");
  });
  it("takes where a stretch of hours starts, not where it ends", () => {
    expect(["Review tomorrow 9-11am", "Review tomorrow 9 - 11 am", "Review tomorrow 1:30 to 3pm", "Review tomorrow 11-1 pm", "Review tomorrow 9am - 5pm", "Review tomorrow 14:00-15:30", "Review tomorrow 2:00-3:30"].map(start))
      .toEqual(["09:00", "09:00", "13:30", "11:00", "09:00", "14:00", "14:00"].map((t) => `2026-12-25T${t}`));
  });
  it("goes by the part of the day where a time says no half", () => {
    expect(start("Dinner tonight at 8")).toBe("2026-12-24T20:00");
    expect(start("Dinner tomorrow evening at 7:30")).toBe("2026-12-25T19:30");
    expect(start("Run tomorrow morning at 6")).toBe("2026-12-25T06:00");
    expect(start("Club tonight at 1")).toBe("2026-12-25T01:00");
    expect(start("Tonight at 12 fireworks")).toBe("2026-12-25T00:00");
    // Said after midnight, tonight is the night that is going on.
    expect(whenIn("Club tonight at 1", new Date(2027, 0, 1, 0, 20).getTime())?.start).toBe("2027-01-01T01:00");
    expect(start("Dinner tonight at 8pm")).toBe("2026-12-24T20:00");
  });
  it("reads the year, the day after tomorrow, weeks ahead and the 30th", () => {
    expect(start("Passport ends 3 March 2028")).toBe("2028-03-03");
    expect(start("Passport ends March 3, 2028")).toBe("2028-03-03");
    expect(start("Tea day after tomorrow 3pm")).toBe("2026-12-26T15:00");
    expect(start("Dentist in 2 weeks at 3pm")).toBe("2027-01-07T15:00");
    expect(start("Rent on the 30th")).toBe("2026-12-30");
    expect(whenIn("Rent on the 30th", new Date(2027, 1, 10).getTime())?.start).toBe("2027-03-30");
    expect(start("Party 29 Feb")).toBe("2028-02-29");
  });
  it("puts no time on today when the line names a day it cannot read", () => {
    for (const s of ["Call Ana 31 Feb 3pm", "Call Ana Feb 30 at 3", "Dentist 25/12 3pm", "Dentist 25/12/26 3pm", "Dentist 25.12.2026 3pm", "Dentist 25.12. 3pm", "Dentist in 2 months 3pm", "We met yesterday at 3pm", "We met last Friday at 3pm"]) expect(start(s), s).toBeUndefined();
    expect(start("Mix 1/2 cup at 3pm")).toBe("2026-12-24T15:00");
  });
  it("reads days", () => {
    expect(start("report due today")).toBe("2026-12-24");
    expect(start("Tomorrow: groceries")).toBe("2026-12-25");
    expect(start("Review on Monday")).toBe("2026-12-28");
    expect(start("Thursday lunch")).toBe("2026-12-31"); // today is Thursday: the next one
    expect(start("trip 2027-02-03")).toBe("2027-02-03");
    expect(start("party 28 Dec")).toBe("2026-12-28");
    expect(start("party on December 28th")).toBe("2026-12-28");
    expect(start("dentist 5 January")).toBe("2027-01-05"); // it has passed this year
  });
  it("reads times, and an hour alone as the next one the clock shows", () => {
    expect(start("Tomorrow at 10")).toBe("2026-12-25T10:00");
    expect(start("Monday 3pm sync")).toBe("2026-12-28T15:00");
    expect(start("call at 3")).toBe("2026-12-24T15:00");
    expect(start("call 9:15")).toBe("2026-12-25T09:15");
    expect(start("lunch at noon")).toBe("2026-12-24T12:00");
    expect(start("12am tomorrow")).toBe("2026-12-25T00:00");
  });
  it("leaves alone what only looks like a day or a time", () => {
    for (const s of ["Buy 3 apples", "version 1.10.2", "https://example.com/2026-12-28/at-10:30", "February 31 is not a day", "ratio 99:99", "Monday's plan", "I may go", "at 3.5 percent", ""]) expect(start(s), s).toBeUndefined();
  });
});

describe("what each place is given", () => {
  const text = "Call the printer tomorrow at 10\nAsk about the blue paper\n- bring the sample";
  it("gives the first line as the title and the rest as notes, and never changes the words", () => {
    const when = whenIn(text.split("\n")[0], now);
    expect(dataFor("event", text, when)).toEqual({ title: "Call the printer tomorrow at 10", notes: "Ask about the blue paper\n- bring the sample", start: "2026-12-25T10:00" });
    expect(dataFor("task", text, when)).toEqual({ title: "Call the printer tomorrow at 10", notes: "Ask about the blue paper\n- bring the sample", due: "2026-12-25" });
    expect(dataFor("note", `  ${text}\n`)).toEqual({ text });
    expect(dataFor("ask", "Why? ")).toEqual({ prompt: "Why?" });
  });
  it("keeps the whole of a first line that is too long for a title", () => {
    const long = "word ".repeat(60).trim();
    const t = titled(long);
    expect(t.title.length).toBeLessThanOrEqual(160);
    expect(t.notes).toBe(long);
  });
  it("says so when a text is too long for a place, and offers the note", () => {
    const big = "x".repeat(30_000);
    expect(tooLong("task", big)).toBe("That is too long for a task. Save it as a note instead.");
    expect(tooLong("note", big)).toBeUndefined();
    expect(tooLong("ask", big)).toBeUndefined();
  });
});
