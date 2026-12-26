// What goes into a command of the person's own when it runs: answers read out of what is typed, and where they end up.
import { describe, expect, it } from "vitest";
import type { LauncherOwnAsk, LauncherOwnCommand } from "@mini/types/launcherSettings";
import { answeredBy, askFields, asksLine, clockOf, fillFromSteps, fillOwn, heard, readAnswers, splitAnswers, typedInput, understood } from "./ownFill";
import { namedOwn, ownCommandRows } from "./rows";

// A Saturday.
const now = new Date(2026, 11, 26, 9, 5).getTime(), r = { now, order: "dmy" as const };
const ASKS: LauncherOwnAsk[] = [{ key: "what", title: "What" }, { key: "day", title: "Day", kind: "day" }, { key: "at", title: "Time", kind: "time", optional: true }];
const answers = (typed: string, asks = ASKS) => readAnswers(asks, splitAnswers(typed, asks, r), r);

describe("answers typed beside a command", () => {
  it.each([
    ["Lunch with Sam friday 1pm", "Lunch with Sam", "2027-01-01", "13:00"],
    ["Lunch, friday, 1pm", "Lunch", "2027-01-01", "13:00"],
    ["Lunch 1pm friday", "Lunch", "2027-01-01", "13:00"],
    ["Dentist 12 march", "Dentist", "2027-03-12", ""],
    ["Call Ana, tomorrow, noon", "Call Ana", "2026-12-27", "12:00"],
  ])("%s", (typed, what, day, at) => { expect(answers(typed)).toMatchObject({ answers: { what, day, at } }); });

  it("says what is still needed, and what it could not read", () => {
    expect(answers("Lunch")).toMatchObject({ lacks: "day" });
    expect(answers("Lunch, someday, 1pm")).toEqual({ problem: "Day: Mini could not read “someday” as a day. Try friday, tomorrow or 12 March." });
    expect(answers("Lunch, friday, 27")).toEqual({ problem: "Time: Mini could not read “27” as a time. Try 1pm or 13:30." });
  });
  it("picks a choice by its first letters, and leaves commas in one answer alone", () => {
    const size: LauncherOwnAsk[] = [{ key: "size", title: "Size", options: ["Small", "Large"] }];
    expect(answers("la", size)).toMatchObject({ answers: { size: "Large" } });
    expect(answers("huge", size)).toMatchObject({ problem: expect.stringContaining("one of the choices") });
    expect(answers("milk, eggs", [{ key: "what", title: "What" }])).toMatchObject({ answers: { what: "milk, eggs" } });
  });
  it("reads clocks", () => { expect(["1pm", "13:30", "9", "at 7:15 am", "midnight", "12am", "25", "13pm", "7m"].map(clockOf)).toEqual([780, 810, 540, 435, 0, 0, null, null, null]); });
  it("says back a day and a time only", () => {
    expect(understood(ASKS, { what: "Lunch", day: "tomorrow", at: "1pm" }, r)).toMatch(/^Day: .*27.*· {2}Time: /);
    expect(understood(ASKS, { what: "Lunch", day: "", at: "" }, r)).toBe("A day can be friday, tomorrow or 12 March. A time can be 1pm or 13:30.");
    expect(understood(ASKS.slice(0, 1), {}, r)).toBe("");
    expect(heard("Lunch friday", ASKS, r)).toMatch(/^Lunch · Fri/);
    expect(heard("Lunch", ASKS, r)).toBe("Lunch · Asks for Day");
    expect(heard("Lunch, someday", ASKS, r)).toContain("could not read “someday”");
  });
});

describe("filling a command in", () => {
  const c = (o: object) => ({ id: "x", title: "X", ...o }) as LauncherOwnCommand;
  it("puts answers in every text, leaves out what was left empty, and escapes them in an address", () => {
    const got = answers("Tea & cake tomorrow");
    if (!("answers" in got)) throw new Error("not read");
    expect(fillOwn(c({ do: "run", action: "a", input: { title: "{what}", date: "{day}", time: "{at}", tags: ["{what}", "x"], n: 3 } }), got.answers, now)).toMatchObject({ input: { title: "Tea & cake", date: "2026-12-27", tags: ["Tea & cake", "x"], n: 3 } });
    expect(JSON.stringify(fillOwn(c({ do: "run", action: "a", input: { time: "{at}" } }), got.answers, now))).not.toContain("time");
    expect(fillOwn(c({ do: "link", url: "https://a.example/?q={what}" }), got.answers, now)).toMatchObject({ url: "https://a.example/?q=Tea%20%26%20cake" });
  });
  it("knows today by itself, and leaves braces it does not know as they are", () => {
    expect(fillOwn(c({ do: "ask", prompt: "{today} {tomorrow} {time} {nothing} {\"a\":1}" }), {}, now)).toMatchObject({ prompt: "2026-12-26 2026-12-27 09:05 {nothing} {\"a\":1}" });
    expect(fillOwn(c({ do: "ask", prompt: "{today.words}" }), {}, now)).not.toMatchObject({ prompt: expect.stringContaining("{") });
  });
  it("never reads an answer for more braces", () => {
    expect(fillOwn(c({ do: "ask", prompt: "{what}" }), { what: "{today}" }, now)).toMatchObject({ prompt: "{today}" });
  });
  it("hands a step what an earlier one gave, whole, or says which did not", () => {
    const step = { do: "run" as const, action: "a", input: { id: "{step1.id}", text: "In {step1.note.title}", n: "{step1.n}" } };
    expect(fillFromSteps(step, [{ id: "n1", n: 4, note: { title: "Plan" } }])).toEqual({ step: { ...step, input: { id: "n1", text: "In Plan", n: 4 } } });
    expect(fillFromSteps(step, [{ id: "n1", n: 4 }])).toEqual({ missing: 1 });
    expect(fillFromSteps({ do: "ask", prompt: "{step2.constructor}" }, [{}, {}])).toEqual({ missing: 2 });
  });
  it("sends a number as one", () => {
    const schema = { type: "object", properties: { n: { type: "integer" }, on: { type: "boolean" }, amount: { type: ["string", "number"] }, s: { type: "string" } } };
    expect(typedInput(schema, { n: "25", on: "true", amount: "12", s: 7, more: "1" })).toEqual({ n: 25, on: true, amount: "12", s: "7", more: "1" });
  });
});

describe("a command that asks", () => {
  const own = { id: "ev", title: "Quick event", asks: ASKS, do: "run", action: "a" } as LauncherOwnCommand;
  it("says for what, and is found by its name with the answers after it", () => {
    expect(asksLine(ASKS)).toBe("Asks for What, Day and Time");
    expect(askFields(ASKS).map((f) => [f.label, f.type, f.required])).toEqual([["What", "string", true], ["Day", "string", true], ["Time", "string", false]]);
    const rows = ownCommandRows([own, { ...own, id: "e2", title: "Quick" }]);
    expect(rows[0]!.sub).toBe("Runs an action · Asks for What, Day and Time");
    expect(namedOwn(rows, "quick event lunch friday")).toMatchObject({ item: { id: "own:ev" }, rest: "lunch friday" });
    expect(namedOwn(rows, "quick events")).toMatchObject({ item: { id: "own:e2" }, rest: "events" });
    expect(namedOwn(rows, "quick event")).toMatchObject({ item: { id: "own:e2" } });
    expect(namedOwn(rows, "quickly")).toBeNull();
  });
});

it("lists what an action's answer gives, the useful first, and nothing for machines", () => {
  const out = { type: "object", properties: { undo: { type: "object" }, already: { type: "boolean" }, id: { type: "string" }, count: { type: "integer" }, note: { type: "object", properties: { title: { type: "string" }, id: { type: "string" } } } } };
  expect(answeredBy(out)).toEqual([{ path: "note.title", label: "Its name" }, { path: "id", label: "The thing itself" }, { path: "count", label: "Count" }]);
  expect(answeredBy(undefined)).toEqual([]);
});
