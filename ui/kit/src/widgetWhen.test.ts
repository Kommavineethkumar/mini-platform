// A time in the words of a widget's box: what a line means, and how the box says it before anything is sent.
import { describe, expect, it } from "vitest";
import { readWidgetWhen } from "@mini/types/widgetWhen";
import { lengthInLine, parseQuickAdd } from "./quickAdd";
import { plainWhen, typedLength, typedWhen, withOffset } from "./widgetWhen";

// Thursday 24 December 2026, ten past ten in the morning, wherever the tests run.
const NOW = new Date(2026, 11, 24, 10, 10).getTime(), at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
const read = (line: string) => { const w = typedWhen(line, NOW); return w && [w.title, w.label.replace(/\s/g, " "), Date.parse(w.when.at)]; };

it("counts full hours by the clock where the person is, also in India", () => {
  const prior = process.env.TZ;
  try {
    for (const zone of ["Asia/Kolkata", "Asia/Kathmandu", "America/St_Johns", "UTC"]) {
      process.env.TZ = zone;
      const now = new Date(2026, 11, 24, 10, 10).getTime(), eleven = new Date(2026, 11, 24, 11).getTime();
      expect([typedWhen("Call mum", now), plainWhen("Call mum", now)].map((w) => Date.parse(w?.when.at ?? ""))).toEqual([eleven, eleven]);
    }
  } finally { if (prior === undefined) delete process.env.TZ; else process.env.TZ = prior; }
});
it("says so when the time beside \"every 2 days\" can't be kept", () => {
  const notes = (line: string) => parseQuickAdd(line, { now: NOW, order: "dmy" })?.notes;
  expect(notes("remind me to water the plants every 2 days at 9am")).toEqual(["A reminder every few days counts from when you set it, so the time was not used."]);
  expect(notes("remind me to water the plants every 2 days")).toEqual([]);
  expect(notes("remind me to take pills every day at 9am")).toEqual([]);
});

describe("a reminder in one line", () => {
  it("is read with its time, with or without the words that ask for it", () => {
    expect(read("Call mum at 6")).toEqual(["Call mum", "Today, 6:00 PM", at(24, 18)]);
    expect(read("remind me to call mum at 6")).toEqual(["Call mum", "Today, 6:00 PM", at(24, 18)]);
    expect(read("Pay the gas tomorrow")).toEqual(["Pay the gas", "Tomorrow, Fri 25 Dec, 9:00 AM", at(25, 9)]);
    expect(read("Dentist on tuesday at 14:30")).toEqual(["Dentist", "Tue 29 Dec, 2:30 PM", at(29, 14, 30)]);
    expect(read("Bread in 25 min")).toEqual(["Bread", "Today, 10:35 AM", at(24, 10, 35)]);
  });
  it("says how it repeats, and sends that in fields of its own", () => {
    expect(typedWhen("Water plants every Thursday", NOW)).toMatchObject({ title: "Water plants", label: expect.stringMatching(/^Every Thursday at 9:00.AM$/), when: { daily: "09:00", days: [4] } });
    expect(typedWhen("Drink water every 2 hours", NOW)).toMatchObject({ label: "Every 2 hours", when: { every: "2h" } });
    expect(typedWhen("Pay rent on the 1st of every month", NOW)).toMatchObject({ title: "Pay rent", when: { repeats: "month", day: 1 } });
    expect(typedWhen("timer 10 min tea", NOW)).toMatchObject({ title: "Tea", label: expect.stringMatching(/^10 min, until 10:20.AM$/), when: { minutes: 10 } });
  });
  it("with no time gets the next full hour, and says that it is a guess", () => {
    expect(typedWhen("Call mum", NOW)).toMatchObject({ title: "Call mum", guess: true, when: { at: withOffset(at(24, 11)) } });
    expect(plainWhen("Call mum at 6", NOW)).toMatchObject({ title: "Call mum at 6", guess: true, when: { at: withOffset(at(24, 11)) } });
    expect(["", "x", "  "].map((t) => typedWhen(t, NOW))).toEqual([null, null, null]);
  });
  it("is what the app reads back, and nothing else gets in", () => {
    for (const line of ["Call mum at 6", "Water plants every Thursday", "Drink water every 2 hours", "Pay rent on the 1st of every month", "timer 10 min tea"]) { const w = typedWhen(line, NOW)?.when; expect(readWidgetWhen(JSON.parse(JSON.stringify(w)))).toEqual(w); }
    for (const bad of [null, "6 PM", [], {}, { at: "tomorrow" }, { at: "2026-12-24T18:00" }, { daily: "18:00" }]) expect(readWidgetWhen(bad)).toBeUndefined();
    expect(readWidgetWhen({ at: "2026-12-24T18:00Z", every: "often", days: [9], junk: 1, timeZone: "a b" })).toEqual({ at: "2026-12-24T18:00Z" });
  });
});

describe("a timer in one line", () => {
  it("takes the length where the line starts or ends, and leaves the name", () => {
    const l = (t: string) => { const x = lengthInLine(t); return x && [x.minutes, x.title]; };
    expect(["Pasta 9 min", "9 min pasta", "9 min for the pasta", "Timer for 1 h 30 min", "half an hour nap", "25", "Tea 4", "timer 10 min", "Roast: 1h30"].map(l))
      .toEqual([[9, "Pasta"], [9, "pasta"], [9, "the pasta"], [90, ""], [30, "nap"], [25, ""], [4, "Tea"], [10, ""], [90, "Roast"]]);
    expect(["Pasta", "stopwatch", "Pasta 9 min then sauce", "", "0", "Sleep 3000"].map(l)).toEqual([null, null, null, null, null, null]);
    expect(typedLength("Pasta 90 min", NOW)).toMatchObject({ title: "Pasta", minutes: 90, label: expect.stringMatching(/^1 h 30 min, until 11:40.AM$/) });
  });
});
