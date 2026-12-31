import { describe, expect, it } from "vitest";
import { calculate, convert, evaluate, formatNumber, looksLikeMath } from "./calc";

describe("evaluate", () => {
  it("does arithmetic with precedence and parentheses", () => {
    expect(evaluate("(1420 * 1.18) / 3")).toBeCloseTo(558.5333333, 6);
    expect(evaluate("2 + 3 * 4")).toBe(14);
    expect(evaluate("(2 + 3) * 4")).toBe(20);
    expect(evaluate("10 / 4")).toBe(2.5);
    expect(evaluate("7 mod 3")).toBe(1);
    expect(evaluate("6 × 7 ÷ 2")).toBe(21);
  });
  it("handles powers, right-associative, and unary minus", () => {
    expect(evaluate("2^10")).toBe(1024);
    expect(evaluate("2**3")).toBe(8);
    expect(evaluate("2^3^2")).toBe(512);
    expect(evaluate("-3^2")).toBe(-9);
    expect(evaluate("-(2+3)")).toBe(-5);
  });
  it("handles percentages", () => {
    expect(evaluate("15%")).toBeCloseTo(0.15);
    expect(evaluate("20% of 150")).toBeCloseTo(30);
    expect(evaluate("1420 + 18%")).toBeCloseTo(1675.6);
    expect(evaluate("200 - 10%")).toBeCloseTo(180);
    expect(evaluate("50 * 10%")).toBeCloseTo(5);
  });
  it("knows functions, constants and grouped thousands", () => {
    expect(evaluate("sqrt(16)")).toBe(4);
    expect(evaluate("sqrt 9 + 1")).toBe(4);
    expect(evaluate("2 * pi")).toBeCloseTo(6.283185, 5);
    expect(evaluate("1,420 * 2")).toBe(2840);
    expect(evaluate("1.5e3 + 1")).toBe(1501);
  });
  it("refuses what is not arithmetic", () => {
    for (const s of ["", "hello", "2 +", "(1", "1)", "alert(1)", "2 3", "1/0", "window.x"]) expect(evaluate(s)).toBeNull();
  });
});

describe("looksLikeMath", () => {
  it("needs a number and an operator", () => {
    expect(looksLikeMath("42")).toBe(false);
    expect(looksLikeMath("-42")).toBe(false);
    expect(looksLikeMath("terminal")).toBe(false);
    expect(looksLikeMath("4*2")).toBe(true);
    expect(looksLikeMath("sqrt 4")).toBe(true);
    expect(looksLikeMath("20% of 5")).toBe(true);
  });
});

describe("formatNumber", () => {
  it("groups, trims float noise and switches to exponents at the edges", () => {
    expect(formatNumber(1234567.5)).toBe("1,234,567.5");
    expect(formatNumber(1234567.5, false)).toBe("1234567.5");
    expect(formatNumber(0.1 + 0.2)).toBe("0.3");
    expect(formatNumber(-0)).toBe("0");
    expect(formatNumber(1e20)).toBe("1e+20");
  });
  it("keeps every digit of a whole number longer than ten digits", () => {
    expect(formatNumber(12345678901)).toBe("12,345,678,901");
    expect(formatNumber(123456789012345, false)).toBe("123456789012345");
    expect(calculate("12345678901 + 1")?.copy).toBe("12345678902");
    expect(calculate("99999999999 * 3")?.display).toBe("299,999,999,997");
    expect(formatNumber(12345678901.25)).toBe("12,345,678,901");
  });
});

describe("convert and calculate units", () => {
  it("converts length, mass, data, time and temperature", () => {
    expect(convert(5, "km", "mi")).toBeCloseTo(3.10686, 4);
    expect(convert(10, "kg", "lb")).toBeCloseTo(22.0462, 3);
    expect(convert(100, "c", "f")).toBeCloseTo(212);
    expect(convert(32, "f", "c")).toBeCloseTo(0);
    expect(convert(0, "c", "k")).toBeCloseTo(273.15);
    expect(convert(1, "gib", "mb")).toBeCloseTo(1073.741824);
    expect(convert(1500, "mb", "gb")).toBeCloseTo(1.5);
    expect(convert(90, "min", "h")).toBeCloseTo(1.5);
    expect(convert(2500, "ms", "s")).toBeCloseTo(2.5);
  });
  it("refuses mixed dimensions and unknown units", () => {
    expect(convert(1, "km", "kg")).toBeNull();
    expect(convert(1, "parsec", "km")).toBeNull();
  });
  it("reads phrases with to / in, without spaces, and defaults the target", () => {
    expect(calculate("5 km to mi")).toMatchObject({ kind: "unit", display: "3.106855961 mi", copy: "3.106855961 mi" });
    expect(calculate("10kg in lb")?.display).toBe("22.04622622 lb");
    expect(calculate("72 f to c")?.display).toBe("22.22222222°C");
    expect(calculate("512 mb to gib")?.copy).toBe("0.4768371582 GiB");
    expect(calculate("90 minutes to hours")?.display).toBe("1.5 h");
    expect(calculate("5 km")?.display).toMatch(/ mi$/);
    expect(calculate("(2 + 3) km to mi")?.detail).toBe("5 km in mi");
  });
});

describe("calculate", () => {
  it("returns a math row for expressions and nothing for words or bare numbers", () => {
    expect(calculate("(1420 * 1.18) / 3")).toMatchObject({ kind: "math", display: "558.5333333", copy: "558.5333333" });
    expect(calculate("= 2+2")?.display).toBe("4");
    expect(calculate("1000 * 1000")?.display).toBe("1,000,000");
    expect(calculate("1000 * 1000")?.copy).toBe("1000000");
    expect(calculate("42")).toBeNull();
    expect(calculate("open terminal")).toBeNull();
    expect(calculate("abc")).toBeNull();
    expect(calculate("1/0")).toBeNull();
  });
});

describe("calculate: bases, time zones and dates", () => {
  const now = new Date("2026-03-10T15:30:00Z");
  const at = (q: string) => calculate(q, { now, zone: "America/New_York" });

  it("reads hex, octal and binary literals and shows the other bases", () => {
    expect(at("0xff")).toMatchObject({ kind: "base", value: 255, display: "255", copy: "255", detail: "0xFF · 0o377 · 0b11111111" });
    expect(at("0b1010")).toMatchObject({ kind: "base", value: 10, detail: "0xA · 0o12 · 0b1010" });
    expect(at("0o17")).toMatchObject({ kind: "base", value: 15 });
    expect(at("0xff + 1")).toMatchObject({ kind: "base", value: 256, detail: "0xff + 1 = 0x100" });
  });
  it("converts between bases", () => {
    expect(at("255 to hex")).toMatchObject({ kind: "base", display: "0xFF", copy: "0xFF", detail: "255 in hex" });
    expect(at("255 in binary")).toMatchObject({ display: "0b11111111" });
    expect(at("10 to bin")).toMatchObject({ display: "0b1010" });
    expect(at("255 to oct")).toMatchObject({ display: "0o377" });
    expect(at("0xff to dec")).toMatchObject({ kind: "base", display: "255" });
  });
  it("refuses digits that are not in the base", () => {
    expect(at("0b102")).toBeNull();
    expect(at("ff to dec")).toBeNull();
  });
  it("converts a time between zones, saying when the day changes", () => {
    expect(at("3pm PST in IST")).toMatchObject({ kind: "tz", display: "3:30 AM IST, next day", detail: "3:00 PM PST in IST" });
    expect(at("15:00 UTC to JST")).toMatchObject({ display: "12:00 AM JST, next day" });
    expect(at("9am CET to PT")).toMatchObject({ display: "1:00 AM PT" });
    expect(at("3pm EDT to AEST")).toMatchObject({ display: "6:00 AM AEST, next day" });
    expect(at("10:30 SGT in MST")).toMatchObject({ display: "8:30 PM MST, previous day" });
  });
  it("knows cities, IANA names, noon and now", () => {
    expect(at("noon EST in Europe/London")).toMatchObject({ kind: "tz", display: "4:00 PM London" });
    expect(at("now in tokyo")).toMatchObject({ display: "12:30 AM Tokyo, next day", detail: "11:30 AM local in Tokyo" });
    expect(at("now in UTC")).toMatchObject({ display: "3:30 PM UTC", value: now.getTime() });
    expect(at("3pm PST in nowhere")).toBeNull();
  });
  it("answers a time or a sum asked as a question", () => {
    for (const q of ["time in tokyo", "what time is it in Tokyo?", "what's the time in tokyo", "tokyo time", "current time in tokyo"]) expect(at(q)?.display, q).toBe("12:30 AM Tokyo, next day");
    expect(at("what's 15% of 240?")).toMatchObject({ display: "36" });
    expect(at("convert 5 km to miles")?.kind).toBe("unit");
    for (const q of ["time in nowhere", "screen time", "what is this", "convert notes to pdf", "time"]) expect(at(q), q).toBeNull();
  });
  it("adds to and subtracts from today", () => {
    expect(at("today + 45d")).toMatchObject({ kind: "date", display: "Fri, Apr 24, 2026", copy: "2026-04-24", detail: "2026-04-24 · in 45 days" });
    expect(at("today - 2w")).toMatchObject({ copy: "2026-02-24", detail: "2026-02-24 · 14 days ago" });
    expect(at("today + 3 months")).toMatchObject({ copy: "2026-06-10" });
  });
  it("counts the days until and since a date", () => {
    expect(at("days until 2027-01-01")).toMatchObject({ kind: "date", value: 297, display: "297 days", copy: "297", detail: "until Fri, Jan 1, 2027" });
    expect(at("days until dec 25")).toMatchObject({ value: 290, detail: "until Fri, Dec 25, 2026" });
    expect(at("days since 2026-01-01")).toMatchObject({ value: 68, detail: "since Thu, Jan 1, 2026" });
  });
  it("leaves ordinary sums and conversions as they were", () => {
    expect(at("2+2")).toMatchObject({ kind: "math", display: "4" });
    expect(at("5 km to mi")?.kind).toBe("unit");
    expect(at("today")).toBeNull();
  });
});

describe("calculate: questions about days", () => {
  const now = new Date("2026-03-10T15:30:00Z");
  const at = (q: string, locale = "en-US", zone = "America/New_York") => calculate(q, { now, zone, locale });

  it("counts days and weeks to and from a day", () => {
    expect(at("days until 3 April")).toMatchObject({ value: 24, display: "24 days", copy: "24", detail: "until Fri, Apr 3, 2026" });
    expect(at("how many days since 12 May 2025")).toMatchObject({ value: 302, display: "302 days", detail: "since Mon, May 12, 2025" });
    expect(at("how long until christmas?")).toMatchObject({ value: 290 });
    expect(at("how many days are there until 11 march")?.display).toBe("1 day");
    expect(at("weeks until 1 june")).toMatchObject({ display: "11 weeks, 6 days", copy: "11 weeks, 6 days" });
    expect(at("weeks since 3 march")?.display).toBe("1 week");
  });
  it("counts the days between two days", () => {
    expect(at("days between 1 June and 15 August")).toMatchObject({ value: 75, display: "75 days", copy: "75", detail: "Mon, Jun 1, 2026 to Sat, Aug 15, 2026" });
    expect(at("how many days are there between 20 december and 5 january")).toMatchObject({ value: 16, detail: "Sun, Dec 20, 2026 to Tue, Jan 5, 2027" });
    expect(at("days from 1 feb 2028 to 1 mar")?.value).toBe(29);
    expect(at("days between 1 feb and 1 mar 2027")?.value).toBe(28);
    expect(at("days between today and 3 april")?.value).toBe(24);
    expect(at("days between 5 may 2026 and 1 may 2026")?.value).toBe(4);
    expect(at("weeks between 1 june and 15 august")?.display).toBe("10 weeks, 5 days");
  });
  it("finds a day some time away from another", () => {
    expect(at("3 weeks from today")).toMatchObject({ display: "Tue, Mar 31, 2026", copy: "2026-03-31", detail: "2026-03-31 · in 21 days" });
    expect(at("a month after 31 january 2028")?.copy).toBe("2028-02-29");
    expect(at("1 year from 29 feb 2028")?.copy).toBe("2029-02-28");
    expect(at("10 days before 3 march 2027")?.copy).toBe("2027-02-21");
  });
  it("says which day of the week a day is", () => {
    expect(at("what day is 25 December")).toMatchObject({ display: "Friday, December 25, 2026", copy: "Friday, December 25, 2026", detail: "in 290 days" });
    expect(at("what day was 12 May 2025?")?.display).toBe("Monday, May 12, 2025");
    expect(at("what day was 1 june")?.display).toBe("Sunday, June 1, 2025");
    expect(at("which day does christmas fall on")?.display).toBe("Friday, December 25, 2026");
    expect(at("what date is 3 weeks from today")?.display).toBe("Tuesday, March 31, 2026");
    expect(at("what day was it 3 weeks ago")?.display).toBe("Tuesday, February 17, 2026");
    expect(at("what date will it be in 100 days")?.display).toBe("Thursday, June 18, 2026");
  });
  // 10 March 2026 is a Tuesday.
  it("counts to and from a day of the week", () => {
    expect(at("days until Friday")).toMatchObject({ kind: "date", value: 3, display: "3 days", copy: "3", detail: "until Fri, Mar 13, 2026" });
    expect(at("how long until monday?")).toMatchObject({ value: 6, detail: "until Mon, Mar 16, 2026" });
    expect(at("how many days until next Sunday")).toMatchObject({ value: 5, detail: "until Sun, Mar 15, 2026" });
    expect(at("days until thurs")?.value).toBe(2);
    expect(at("days since friday")).toMatchObject({ value: 4, detail: "since Fri, Mar 6, 2026" });
    expect(at("days since last monday")).toMatchObject({ value: 1, detail: "since Mon, Mar 9, 2026" });
    expect(at("2 weeks from friday")).toMatchObject({ copy: "2026-03-27", detail: "2026-03-27 · in 17 days" });
    expect(at("3 days before next monday")?.copy).toBe("2026-03-13");
  });
  it("gives the date of a day of the week", () => {
    expect(at("what day is next Friday")).toMatchObject({ display: "Friday, March 13, 2026", copy: "Friday, March 13, 2026", detail: "in 3 days" });
    expect(at("what date is wednesday?")).toMatchObject({ display: "Wednesday, March 11, 2026", detail: "in 1 day" });
    expect(at("what date was last saturday")).toMatchObject({ display: "Saturday, March 7, 2026", detail: "3 days ago" });
    expect(at("what day was monday")?.display).toBe("Monday, March 9, 2026");
  });
  it("takes the weekday it is today as today, and next or last as the one a week away", () => {
    expect(at("days until tuesday")).toMatchObject({ value: 0, detail: "until Tue, Mar 10, 2026" });
    expect(at("days until next tuesday")).toMatchObject({ value: 7, detail: "until Tue, Mar 17, 2026" });
    expect(at("days since tuesday")).toMatchObject({ display: "0 days", copy: "0" });
    expect(at("days since last tuesday")).toMatchObject({ value: 7, detail: "since Tue, Mar 3, 2026" });
  });
  it("counts between two days of the week, the second after the first", () => {
    expect(at("days between monday and friday")).toMatchObject({ value: 4, detail: "Mon, Mar 16, 2026 to Fri, Mar 20, 2026" });
    expect(at("days between today and friday")?.value).toBe(3);
    expect(at("days between friday and next friday")?.value).toBe(7);
    for (const q of ["days between friday and 3 april", "days between 1 june and friday", "days between friday and last monday", "days between friday and today"]) expect(at(q), q).toBeNull();
  });
  it("leaves words that only name a day of the week to the search", () => {
    for (const q of [
      "friday", "next friday", "last monday", "friday demo", "days until friday demo", "days until friday 3pm", "days until fridays", "days until every friday", "days until good friday", "days until black friday",
      "days until next", "days until sat", "how long until sun", "days until wedding", "days until money", "what day is friday demo", "what day is next week", "what day is the friday demo", "days between monday and launch",
      "3 notes from friday", "2 weeks from friday demo", "notes from friday", "friday in 3 weeks",
    ]) expect(at(q), q).toBeNull();
  });
  it("writes a day the way the person does", () => {
    expect(at("3 weeks from today", "en-GB")?.display).toBe("Tue, 31 Mar 2026");
    expect(at("what day is 25 december", "de-DE")?.display).toBe("Freitag, 25. Dezember 2026");
  });
  it("reads a date in numbers in the person's own order, and says how it was read", () => {
    expect(at("days until 03/04", "en-US")).toMatchObject({ detail: "until Thu, Mar 4, 2027" });
    expect(at("days until 03/04", "en-GB")).toMatchObject({ value: 24, detail: "until Fri, 3 Apr 2026" });
    expect(at("days until 25/12", "en-US")?.detail).toBe("until Fri, Dec 25, 2026");
    expect(at("days since 1.2.2026", "de-DE")?.value).toBe(37);
    for (const q of ["days until 3.4", "days until 3-4", "days until 13/13", "days until 0/4", "days until 03/04/26", "days until 31/2"]) expect(at(q), q).toBeNull();
  });
  it("counts whole days across a clock change, near midnight and in any zone", () => {
    // New York loses an hour on 8 March 2026 and gains one on 1 November.
    const late = (q: string, iso: string, zone: string) => calculate(q, { now: new Date(iso), zone, locale: "en-US" });
    expect(late("days until 9 march", "2026-03-08T04:59:00Z", "America/New_York")?.value).toBe(2);
    expect(late("days until 9 march", "2026-03-08T05:01:00Z", "America/New_York")?.value).toBe(1);
    expect(late("days until 2 november", "2026-11-01T03:59:00Z", "America/New_York")?.value).toBe(2);
    expect(late("2 days from today", "2026-03-07T23:30:00Z", "America/New_York")?.copy).toBe("2026-03-09");
    expect(late("days until 9 march", "2026-03-07T19:00:00Z", "Asia/Kolkata")?.value).toBe(1);
  });
  it("leaves words that only look like a date question to the search", () => {
    for (const q of [
      "days", "days until", "days until launch", "days since the launch", "days between meetings", "days between 1 june and launch", "days between 30 february and 1 march",
      "3 weeks", "3 weeks ago", "in 3 weeks", "3 weeks from", "3 weeks from launch", "3 bugs from today", "3 notes before 1 june", "what day", "what day is the launch",
      "what day is 31 june", "what day is 25", "how long", "how long until lunch", "how many days", "weeks", "a week after the party", "notes from today", "25 december", "days until 3 march plan", "week from hell",
    ]) expect(at(q), q).toBeNull();
  });
});

describe("calculate: tips, splits, discounts and percentages", () => {
  it("works out a tip, and what it comes to", () => {
    expect(calculate("18% tip on 64")).toMatchObject({ kind: "share", value: 11.52, display: "11.52", copy: "11.52", detail: "18% tip on 64, 75.52 in all" });
    expect(calculate("what's a 20 percent tip on $1,240?")).toMatchObject({ display: "$248.00", copy: "248.00", detail: "20% tip on $1,240.00, $1,488.00 in all" });
    expect(calculate("tip 15% on 40")?.display).toBe("6");
    expect(calculate("64 with 18% tip")).toMatchObject({ display: "75.52", detail: "64 and a tip of 11.52" });
    expect(calculate("18% tip on 64 split 4 ways")).toMatchObject({ display: "18.88 each", copy: "18.88", detail: "75.52 with the tip, split 4 ways" });
  });
  it("splits an amount, and says so when the parts do not add up", () => {
    expect(calculate("64 split 3 ways")).toMatchObject({ kind: "share", display: "21.33 each", copy: "21.33", detail: "64 split 3 ways, 3 times 21.33 is 63.99" });
    expect(calculate("£90 split between 4 people")).toMatchObject({ display: "£22.50 each", copy: "22.50", detail: "£90.00 split 4 ways" });
    expect(calculate("split 64 between two")?.display).toBe("32 each");
    expect(calculate("split 1,200 5 ways")?.display).toBe("240 each");
    expect(calculate("¥1000 split 4 ways")?.display).toBe("¥250 each");
  });
  it("takes a discount off", () => {
    expect(calculate("20% off 80")).toMatchObject({ kind: "share", display: "64", copy: "64", detail: "20% off 80 saves 16" });
    expect(calculate("15 percent off €49.99")).toMatchObject({ display: "€42.49", detail: "15% off €49.99 saves €7.50" });
    expect(calculate("80 with 25% off")?.display).toBe("60");
  });
  it("says what percent one number is of another", () => {
    expect(calculate("what percent is 12 of 80")).toMatchObject({ kind: "share", display: "15%", copy: "15%", detail: "12 of 80" });
    for (const q of ["what percent of 80 is 12?", "12 is what percent of 80", "12 as a percentage of 80", "what % of 80 is 12", "what percentage is 12 out of 80"]) expect(calculate(q)?.display, q).toBe("15%");
    expect(calculate("what percent is 2 of 3")?.display).toBe("66.67%");
    expect(calculate("what percent is 1200 of 100")).toMatchObject({ display: "1,200%", copy: "1200%" });
  });
  it("reads percent in words, and keeps sums with percentages as they were", () => {
    expect(calculate("15 percent of 80")).toMatchObject({ kind: "math", display: "12" });
    expect(calculate("20% of 150")).toMatchObject({ kind: "math", display: "30" });
    expect(calculate("1420 + 18%")?.display).toBe("1,675.6");
  });
  it("leaves words that only look like a share to the search", () => {
    for (const q of [
      "tip", "18% tip", "tip on 64", "tip jar", "split", "split pane", "split 3 ways", "64 split", "split pane 2 ways", "64 split 1 way", "64 split 0 ways", "64 split screen",
      "20% off", "20% off sale", "20% off 80 shoes", "120% off 80", "80 off 20", "day off 12 may", "50 percent", "percent", "what percent", "what percent is 12 of 0", "what percent is 12 of launch",
      "what percent of people is 12", "split 64 3", "64 split 3", "share 3 files", "share 64 with 3 people", "version 2 split 3 ways", "0 split 3 ways",
    ]) expect(calculate(q), q).toBeNull();
  });
});

describe("calculate: lengths of time", () => {
  it("adds and takes away lengths of time", () => {
    expect(calculate("2h 45m + 1h 30m")).toMatchObject({ kind: "span", value: 15300, display: "4h 15m", copy: "4h 15m", detail: "2h 45m + 1h 30m · 4.25 hours" });
    expect(calculate("8 hours - 45 minutes")?.display).toBe("7h 15m");
    expect(calculate("7h30m + 8h + 6h 45m")?.display).toBe("22h 15m");
    expect(calculate("20h + 9h 30 min")?.display).toBe("29h 30m");
    expect(calculate("1 hour and 20 minutes plus 1.5 hours")?.display).toBe("2h 50m");
    expect(calculate("45 min + 30 min")?.display).toBe("1h 15m");
    expect(calculate("1m 40s + 50s")?.display).toBe("2m 30s");
    expect(calculate("30 min - 1h")?.display).toBe("-30m");
    expect(calculate("1h - 60 min")?.display).toBe("0m");
  });
  it("says how long it is from one time to another", () => {
    expect(calculate("from 9:40 to 17:15")).toMatchObject({ kind: "span", display: "7h 35m", copy: "7h 35m", detail: "9:40 to 17:15 · 7.58 hours" });
    expect(calculate("how long is it from 9am to 5:30pm?")?.display).toBe("8h 30m");
    expect(calculate("9:40-17:15")?.display).toBe("7h 35m");
    expect(calculate("between noon and 1pm")).toMatchObject({ display: "1h", detail: "noon to 1pm · 1 hour" });
    expect(calculate("from 22:00 to 06:30")).toMatchObject({ display: "8h 30m", detail: "22:00 to 06:30 the next day · 8.5 hours" });
    expect(calculate("from 8pm to midnight")).toMatchObject({ display: "4h", detail: "8pm to midnight · 4 hours" });
    expect(calculate("from 9:40 to 11:15")?.display).toBe("1h 35m");
  });
  it("adds a length of time to a clock time, on the clock the person typed", () => {
    expect(calculate("9:40 + 1h 30m")).toMatchObject({ display: "11:10", copy: "11:10" });
    expect(calculate("9:00 + 1.1 hours")?.display).toBe("10:06");
    expect(calculate("5:15pm - 45 min")?.display).toBe("4:30 PM");
    expect(calculate("23:30 + 45m")).toMatchObject({ display: "0:15, the next day", copy: "0:15" });
    expect(calculate("0:15 - 30 minutes")?.display).toBe("23:45, the day before");
  });
  it("gives no answer to a time that can be read two ways", () => {
    for (const q of ["from 9:40 to 5:15", "9:40 to 5:15", "from 9:40 to 5pm", "from 9:40am to 5:15", "from 9:40 to 9:40", "5 m + 3 m"]) expect(calculate(q), q).toBeNull();
  });
  it("leaves words that only look like a time to the search", () => {
    for (const q of [
      "2h 45m", "2h +", "2h 45m + lunch", "2h + 3 kg", "2 hats + 1 mug", "3 shirts - 2 socks", "from 9 to 5", "9 to 5", "9am to 5pm", "9:40", "from 9:40", "from 9:40 to lunch",
      "standup 9:40 to 10:15", "from 9:75 to 10:00", "from 25:00 to 26:00", "from 13pm to 3pm", "9:40 to 17:15 standup", "9:40 + 2", "minutes from 9:40", "how long from home to work", "john 3:16",
    ]) expect(calculate(q), q).toBeNull();
    expect(calculate("3pm utc in tokyo")?.kind).toBe("tz");
    expect(calculate("90 min to h")?.kind).toBe("unit");
  });
});

describe("calculate: sums as people type them", () => {
  const said = (q: string) => calculate(q)?.display;
  it("reads x, a long dash and the words of a sum", () => {
    for (const [q, a] of [["6 x 7", "42"], ["6x7", "42"], ["1920x1080", "2,073,600"], ["10 – 3", "7"], ["6 plus 7", "13"], ["60 minus 7", "53"], ["6 times 7", "42"], ["12 divided by 5", "2.4"], ["2 to the power of 8", "256"], ["9 squared", "81"], ["square root of 81", "9"], ["half of 90", "45"]] as const) expect(said(q), q).toBe(a);
    expect(said("64 divided by 4 people")).toBe("16 each");
    expect(calculate("0x5")?.kind).toBe("base");
    for (const q of ["half of the team", "2 x", "x 5", "plus 5", "notes 6 x 7", "version 2 x 3"]) expect(calculate(q), q).toBeNull();
  });
  it("works with money in one currency", () => {
    expect(calculate("20% of $150")).toMatchObject({ kind: "math", display: "$30.00", copy: "30.00" });
    for (const [q, a] of [["$20 + $30", "$50.00"], ["$1,200 / 3", "$400.00"], ["€15 * 4", "€60.00"], ["($20 + $30) * 2", "$100.00"], ["£80 + 20%", "£96.00"], ["$1200 / $300", "4"], ["¥1000 * 3", "¥3,000"]] as const) expect(said(q), q).toBe(a);
    for (const q of ["$5 + €3", "$20 * $3", "20 / $4", "$", "$20", "$HOME/2"]) expect(calculate(q), q).toBeNull();
  });
  it("takes a comma that cannot group thousands for the decimal point, and digits of other scripts", () => {
    for (const [q, a] of [["1,5 * 2", "3"], ["1.234,56 + 1", "1,235.56"], ["1,234 + 1", "1,235"], ["1,234,567 + 1", "1,234,568"], ["９＋３", "12"], ["٣ + ٤", "7"], ["५ * २", "10"]] as const) expect(said(q), q).toBe(a);
    expect(said("2,5 km to m")).toBe("2,500 m");
  });
  it("leaves a date or a phone number alone", () => {
    for (const q of ["2026-12-31", "2027-02-30", "12/25/2026", "25-12-2026", "2026/12/31", "555-123-4567", "1-800-555-0199"]) expect(calculate(q), q).toBeNull();
    expect(said("2026 - 12")).toBe("2,014");
    expect(said("3/4")).toBe("0.75");
  });
});

describe("calculate: sizes and lengths said in two units", () => {
  const said = (q: string) => calculate(q)?.display;
  it("converts them", () => {
    expect(calculate("5 ft 10 in")).toMatchObject({ kind: "unit", display: "177.8 cm", detail: "5 ft 10 in in cm" });
    for (const q of ["5'10\" in cm", "5’10”", "5 feet 10 inches to cm", "5ft 10in in cm", "5'10"]) expect(said(q), q).toBe("177.8 cm");
    expect(said("11 stone 4 to lb")).toBe("158 lb");
    expect(said("2 lb 8 oz in oz")).toBe("40 oz");
    expect(said("3h 20m in minutes")).toBe("200 min");
    for (const q of ["5 ft 14 in", "5 ft 10 in kg", "2h 45m", "5.5 ft 3 in"]) expect(calculate(q), q).toBeNull();
  });
  it("says feet and hours in two units beside the decimal", () => {
    expect(calculate("178 cm in ft")?.detail).toBe("178 cm in ft · about 5 ft 10 in");
    expect(calculate("200 min in hours")?.detail).toBe("200 min in h · 3 h 20 min");
    expect(calculate("90 minutes to hours")?.detail).toBe("90 min in h · 1 h 30 min");
    expect(calculate("120 min in h")?.detail).toBe("120 min in h");
  });
  it("knows a few more units, and never takes 1st for a weight", () => {
    for (const [q, a] of [["10 nautical miles to km", "18.52 km"], ["2 tonnes in kg", "2,000 kg"], ["1 quart to ml", "946.352946 ml"], ["5 stone in lb", "70 lb"]] as const) expect(said(q), q).toBe(a);
    for (const q of ["1st", "21st", "5 t"]) expect(calculate(q), q).toBeNull();
  });
});

describe("calculate: the time in more places", () => {
  const at = (q: string) => calculate(q, { now: new Date("2026-03-10T15:30:00Z"), zone: "America/New_York" })?.display;
  it("knows cities that share another's clock, countries with one clock, and accents", () => {
    for (const [q, a] of [["time in boston", "11:30 AM Boston"], ["time in japan", "12:30 AM Japan, next day"], ["time in uk", "3:30 PM UK"], ["time in Kyiv", "5:30 PM Kyiv"], ["time in São Paulo", "12:30 PM São Paulo"], ["time in Zürich", "4:30 PM Zürich"], ["münchen time", "4:30 PM München"], ["5pm in hyderabad", "2:30 AM Hyderabad, next day"]] as const) expect(at(q), q).toBe(a);
  });
  it("does not guess for a country with several clocks", () => {
    for (const q of ["time in australia", "time in canada", "time in usa", "time in nowhere", "nice time", "goa time off"]) expect(at(q), q).toBeUndefined();
  });
  it("names only zones that exist", async () => {
    const { ZONES } = await import("./placeZones");
    for (const z of ZONES) expect(() => new Intl.DateTimeFormat("en", { timeZone: z }), z).not.toThrow();
  });
});
