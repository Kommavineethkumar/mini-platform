// Repeating tasks: dates on the pattern, the words, and the line in the notes that holds them.
import { describe, expect, it } from "vitest";
import { dayWords, firstDate, keepMark, markLine, nextDate, notesBody, onDay, patternWords, presets, readMark, readPattern, repeatOf, repeatWords, setMark, withMark } from "../src/repeat";
import type { Repeat } from "../src/repeat";
import { changeSteps, stepsOf } from "../src/steps";

const of = (words: string, day = "2027-01-04"): Repeat => { const r = readPattern(words, day); if (!r) throw new Error(words); return r; };
/** The dates one after another, each finished on its own day. */
const run = (words: string, due: string, n: number): string[] => { const out: string[] = []; for (let d = due; out.length < n;) { d = nextDate(of(words, due), d, d); out.push(d); } return out; };

describe("the next date", () => {
  it("goes by days, weekdays, weeks and months", () => {
    expect(run("every day", "2027-01-30", 3)).toEqual(["2027-01-31", "2027-02-01", "2027-02-02"]);
    expect(run("every 3 days", "2027-01-04", 2)).toEqual(["2027-01-07", "2027-01-10"]);
    expect(run("every weekday", "2027-01-07", 3)).toEqual(["2027-01-08", "2027-01-11", "2027-01-12"]);
    expect(run("every week", "2027-01-04", 2)).toEqual(["2027-01-11", "2027-01-18"]);
    expect(run("every 2 weeks on Monday and Thursday", "2027-01-04", 4)).toEqual(["2027-01-07", "2027-01-18", "2027-01-21", "2027-02-01"]);
    expect(run("every month", "2027-01-15", 2)).toEqual(["2027-02-15", "2027-03-15"]);
  });
  it("has the 31st on the last day of a shorter month and comes back to it", () => {
    expect(run("every month on the 31st", "2027-01-31", 4)).toEqual(["2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31"]);
    expect(run("every month on the 30th", "2028-01-30", 2)).toEqual(["2028-02-29", "2028-03-30"]);
    expect(run("every year", "2028-02-29", 4)).toEqual(["2029-02-28", "2030-02-28", "2031-02-28", "2032-02-29"]);
  });
  it("gives one still to come when it was finished late, and keeps the pattern when it was finished early", () => {
    expect(nextDate(of("every week"), "2027-01-04", "2027-01-27")).toBe("2027-02-01");
    expect(nextDate(of("every 2 weeks"), "2027-01-04", "2027-01-12")).toBe("2027-01-18");
    expect(nextDate(of("every 2 weeks"), "2027-01-04", "2027-01-19")).toBe("2027-02-01");
    expect(nextDate(of("every 3 days"), "2027-01-04", "2027-01-10")).toBe("2027-01-13");
    expect(nextDate(of("every month on the 31st"), "2026-01-31", "2027-02-28")).toBe("2027-03-31");
    expect(nextDate(of("every 3 months on the 31st"), "2026-01-31", "2027-02-10")).toBe("2027-04-30");
    expect(nextDate(of("every week"), "2027-01-11", "2027-01-06")).toBe("2027-01-18");
    expect(nextDate(of("every month on the 31st"), "2027-01-31", "2027-01-02")).toBe("2027-02-28");
    expect(nextDate(of("every day"), null, "2027-01-06")).toBe("2027-01-07");
  });
  it("counts on the calendar where clocks change, whatever the time zone", () => {
    const was = process.env.TZ;
    try {
      for (const tz of ["America/New_York", "Europe/London", "Pacific/Apia", "Asia/Kolkata", "America/Santiago"]) {
        process.env.TZ = tz;
        expect(run("every day", "2027-03-12", 4)).toEqual(["2027-03-13", "2027-03-14", "2027-03-15", "2027-03-16"]);
        expect(run("every week", "2027-10-25", 3)).toEqual(["2027-11-01", "2027-11-08", "2027-11-15"]);
      }
    } finally { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; }
  });
  it("counts weeks from Monday for everyone", () => {
    // Sunday ends the week it is in, so every second week has the Sunday six days after its Monday.
    expect(run("every 2 weeks on Monday and Sunday", "2027-01-04", 3)).toEqual(["2027-01-10", "2027-01-18", "2027-01-24"]);
    expect(run("every 2 weeks", "2027-01-10", 2)).toEqual(["2027-01-24", "2027-02-07"]);
  });
  it("starts on the first day that fits", () => {
    expect(firstDate(of("every weekday"), "2027-01-09")).toBe("2027-01-11");
    expect(firstDate(of("every week on Friday"), "2027-01-06")).toBe("2027-01-08");
    expect(firstDate(of("every month on the 31st"), "2027-02-03")).toBe("2027-02-28");
    expect(firstDate(of("every month on the 2nd"), "2027-12-03")).toBe("2028-01-02");
    expect(firstDate(of("every 5 days"), "2027-01-06")).toBe("2027-01-06");
  });
});

describe("the words", () => {
  it("say the pattern and are read back as the same one", () => {
    for (const w of ["every day", "every 3 days", "every weekday", "every week on Monday", "every 2 weeks on Monday and Thursday", "every week on Monday, Wednesday and Sunday", "every month on the 31st", "every 2 months on the 2nd", 'every week on Monday, the next one in "This week"'])
      expect(repeatWords(of(w))).toBe(w);
    expect(presets("2027-01-13").map(patternWords)).toEqual(["every day", "every weekday", "every week on Wednesday", "every 2 weeks on Wednesday", "every month on the 13th"]);
    for (let d = 1; d <= 31; d++) expect(of(patternWords({ unit: "month", every: 1, days: [], date: d })).date).toBe(d);
  });
  it("take the ways people and agents write them", () => {
    const say = (w: string) => { const r = readPattern(w, "2027-01-13"); return r && repeatWords(r); };
    expect(["daily", "Weekly", "monthly", "every other week", "Every Mon and Thu", "every week on mon, wed, fri", "Repeats every weekday.", "every month on the last day", "biweekly"].map(say)).toEqual([
      "every day", "every week on Wednesday", "every month on the 13th", "every 2 weeks on Wednesday", "every week on Monday and Thursday", "every week on Monday, Wednesday and Friday", "every weekday", "every month on the 31st", "every 2 weeks on Wednesday"]);
    expect(["none", "", "never", "does not repeat"].map(say)).toEqual([null, null, null, null]);
    for (const w of ["sometimes", "every 0 days", "every 100 weeks", "every blue moon", "every day on Monday", "every month on the 32nd", "every week on the 3rd", "every me"]) expect(() => say(w), w).toThrow(/"repeat" must be one of/);
  });
  it("say a date with its weekday, and the year when it is far away", () => {
    expect(dayWords("2027-01-11", "2026-12-24")).toBe("Mon, Jan 11");
    expect(dayWords("2028-02-29", "2026-12-24")).toBe("Tue, Feb 29, 2028");
  });
});

describe("the line in the notes", () => {
  const rule = of("every week on Monday"), on = { on: true as const, rule };
  it("stands at the top and goes with its empty line", () => {
    for (const body of ["", "Numbers from Asha", "\nstarts empty", "- [ ] One\n- [x] Two", "a\r\nb", "\n"]) {
      const notes = withMark(body, on);
      expect(notes.split(/\r?\n/)[0]).toBe("Repeats every week on Monday");
      expect(notesBody(notes)).toBe(body);
      expect(repeatOf(notes)).toEqual(rule);
      expect(setMark(notes, null)).toBe(body);
    }
  });
  it("is found where somebody moved it, and changed there", () => {
    const moved = "Intro\nRepeats every week on Monday\nMore";
    expect(notesBody(moved)).toBe("Intro\nMore");
    expect(setMark(moved, { on: true, rule: of("every day") })).toBe("Intro\nRepeats every day\nMore");
    expect(notesBody("Intro\n\nRepeats every day")).toBe("Intro");
    expect(notesBody("Repeats every day\nright under it")).toBe("right under it");
  });
  it("is only the exact words, never somebody's own sentence or code", () => {
    for (const s of ["Repeats every day at noon", "repeats every day", "It Repeats every day", "Repeats every Monday", "Repeats every 1 days", "```\nRepeats every day\n```", "Repeats every week on Monday and Monday"]) expect(readMark(s), s).toBeNull();
  });
  it("says on a finished task which one follows it", () => {
    const off = { on: false as const, rule, next: "2027-01-11", ref: "tsk_abc1", claim: "" }, making = { ...off, ref: "", claim: "k3x9q2" };
    expect(markLine(off)).toBe("Repeated every week on Monday. The next one is due 2027-01-11 (tsk_abc1)");
    expect(readMark(markLine(off))).toEqual(off);
    expect(readMark(markLine(making))).toEqual(making);
    expect(repeatOf(markLine(off))).toBeNull();
  });
  it("stays when the notes are written anew without it, and gives way to one that is in them", () => {
    const was = withMark("Old", on);
    expect(keepMark(was, "New words")).toBe("Repeats every week on Monday\n\nNew words");
    expect(keepMark(was, "Repeats every day\n\nNew")).toBe("Repeats every day\n\nNew");
    expect(keepMark("Old", "New")).toBe("New");
  });
  it("leaves the steps below it alone, and they leave it alone", () => {
    const notes = withMark("", on), added = changeSteps(notes, { kind: "add", items: [{ text: "Numbers", done: false }] }) ?? "";
    expect(added).toBe("Repeats every week on Monday\n\n- [ ] Numbers");
    expect(stepsOf(added)).toHaveLength(1);
    expect(repeatOf(added)).toEqual(rule);
  });
  it("means the day a week or month goes by", () => { expect(repeatWords(onDay("month", 1, "2027-01-31"))).toBe("every month on the 31st"); });
});
