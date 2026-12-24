// Write it down: which place Enter picks, the day a line names, and what each place is given (core/capture.ts).
import { describe, expect, it } from "vitest";
import { dataFor, suggest, titled, tooLong, whenIn } from "../src/core/capture";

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
