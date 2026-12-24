import { expect, it } from "vitest";
import type { Message } from "@mini/types";
import { linesOf } from "../src/brief";
import { draftOf, keepProblem, keptRecord, lineToKeep, readKept, timeIn } from "../src/keep";

const TODAY = "2026-12-24";
const msg = (body: string): Message => ({ id: "m1", conversation: "c", seq: 1, from: "user:bea", body, mentions: [], hops: 0, at: new Date(2026, 11, 23, 10).getTime() }) as unknown as Message;
const line = (body: string, hint?: Parameters<typeof lineToKeep>[2]) => lineToKeep(msg(body), TODAY, hint)?.text;

it("reads an hour only when a line really names one", () => {
  expect(["at 7pm", "at 7:30 p.m. sharp", "12 am", "12:15pm", "from 19:30", "9:05 then 6 pm"].map(timeIn)).toEqual(["19:00", "19:30", "00:00", "12:15", "19:30", "09:05"]);
  expect(["table 7", "28 December", "3 amps", "25:10", "1:5"].map(timeIn)).toEqual([null, null, null, null, null]);
});

it("takes the line meant: selected, just gone to, a day to come, an open question, the first", () => {
  const body = "Hello all.\nCan you call Ines? The van comes on 28 December.";
  const keys = linesOf(body).map((l) => `m1:${l.start}`);
  expect(line(body)).toContain("28 December");
  expect(line(body, { picked: keys[0] })).toBe("Hello all.");
  expect(line(body, { went: keys[1] })).toBe("Can you call Ines?");
  expect(line(body, { picked: keys[0], went: keys[1] })).toBe("Hello all.");
  expect(line("Hello.\nCan you call Ines?", { open: (k) => k !== "m1:0" })).toBe("Can you call Ines?");
  expect(line("Hello.\nIt was on 20 December.")).toBe("Hello.");
  expect(line("> quoted by 30 December\nThanks.")).toBe("Thanks.");
});

it("starts the form with the line, its day and its hour, and with names in place of addresses", () => {
  const m = msg("Ask @{user:cal} to open the hall on 28 December at 6:30 pm.");
  const l = linesOf(m.body)[0]!;
  expect(draftOf(m, l, { "user:cal": "Cal Ito" }, TODAY)).toEqual({ key: "m1:0", title: "Ask @Cal Ito to open the hall on 28 December at 6:30 pm.", day: "2026-12-28", time: "18:30" });
  expect(draftOf(m, l, { "user:cal": "Cal Ito" }, TODAY, " open  the hall ").title).toBe("open the hall");
  expect(draftOf(m, l, {}, TODAY, "words from another message").title).toContain("open the hall on");
  expect(draftOf(msg("Lunch?"), linesOf("Lunch?")[0]!, {}, TODAY)).toMatchObject({ day: "", time: "09:00" });
});

it("says what is missing before anything is sent", () => {
  const now = new Date(2026, 11, 24, 12), k = { as: "event" as const, title: "Van", day: "2026-12-28", time: "09:00" };
  expect(keepProblem(k, now)).toBeNull();
  expect(keepProblem({ ...k, title: " " }, now)).toBe("Give it a name.");
  expect(keepProblem({ ...k, day: "" }, now)).toBe("Pick a day.");
  expect(keepProblem({ ...k, time: "" }, now)).toBe("Pick a time.");
  expect(keepProblem({ ...k, day: TODAY }, now)).toBe("That time has already passed.");
  expect(keepProblem({ ...k, as: "task", day: "", time: "" }, now)).toBeNull();
});

it("remembers what was kept, and leaves out a record it does not know", () => {
  expect([...readKept(keptRecord(new Map([["m1:0", "task"], ["m2:4", "event"]])))]).toEqual([["m1:0", "task"], ["m2:4", "event"]]);
  expect(readKept({ lines: { a: "x", b: "task" } })).toEqual(new Map([["b", "task"]]));
  expect([null, 3, {}, { lines: 2 }].map((x) => readKept(x).size)).toEqual([0, 0, 0, 0]);
});
