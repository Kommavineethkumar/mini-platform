// Read to here (Labs): what is asked of Focus and Schedule, exactly, and how their answers are read (src/sitting/time.ts).
import { describe, expect, it } from "vitest";
import type { Planned } from "../src/sitting/model";
import { addInput, alreadyRunning, canPlan, focusInput, focusMinutes, openInput, plannedInput, planMinutes, readAdded, readPlanned, readTimes, whenWords } from "../src/sitting/time";

const at = (d: number, h: number, m = 0) => new Date(2027, 0, d, h, m).getTime();
const NOW = at(4, 9); // a Monday
const S = { id: "abcdefghij12" };
const slot = { stamp: "2027-01-04T16:30", start: at(4, 16, 30), end: at(4, 17) };

describe("what is asked", () => {
  it("of Focus: a title, whole minutes within its limits, and the workspace", () => {
    expect(focusInput("Deal", "24", 21.4, "w1")).toEqual({ title: "Read “Deal” to p. 24", minutes: 22, expectedWorkspace: "w1" });
    expect([3, 10, 10.2, 500].map(focusMinutes)).toEqual([10, 10, 11, 180]);
  });
  it("of Schedule: a length in steps of 5, then one event that names the sitting and never the file's path", () => {
    expect([1, 5, 21.4, 25, 9000].map(planMinutes)).toEqual([5, 5, 25, 25, 600]);
    expect(openInput(21.4)).toEqual({ minutes: 25, limit: 3 });
    expect(addInput(S, "Deal", "24", slot)).toEqual({ title: "Read “Deal” to p. 24", date: "2027-01-04", time: "16:30", minutes: 30, about: { app: "dev.mini.reader", task: "sit:abcdefghij12", title: "Read “Deal” to p. 24" } });
    expect(plannedInput(S)).toEqual({ app: "dev.mini.reader", tasks: ["sit:abcdefghij12"] });
  });
  it("plans only with every action there", () => {
    const all = ["schedule.time.open.v1", "schedule.event.create.v1", "schedule.event.undo.v1", "schedule.about.list.v1"];
    expect(canPlan(new Set(all))).toBe(true);
    for (const gone of all) expect(canPlan(new Set(all.filter((x) => x !== gone)))).toBe(false);
  });
});

describe("the answers", () => {
  it("takes the times that can be used, three at most", () => {
    const t = (start: string, end: string) => ({ start, end });
    const out = { times: [t("2027-01-04T08:00", "2027-01-04T08:30"), t("2027-01-04T16:30", "2027-01-04T17:00"), t("2027-02-30T10:00", "2027-02-30T11:00"), t("soon", "later"), t("2027-01-05T10:00", "2027-01-05T09:00"), null, t("2027-01-05T10:00", "2027-01-05T10:30"), t("2027-01-06T10:00", "2027-01-06T10:30"), t("2027-01-07T10:00", "2027-01-07T10:30")] };
    expect(readTimes(out, NOW)?.map((s) => s.stamp)).toEqual(["2027-01-04T16:30", "2027-01-05T10:00", "2027-01-06T10:00"]);
    expect(readTimes({ times: [] }, NOW)).toEqual([]);
    for (const odd of [null, 4, {}, { times: "x" }, { times: [], problem: "not yet" }]) expect(readTimes(odd, NOW)).toBeNull();
  });
  it("keeps the event Schedule made, or says its own words for why not", () => {
    expect(readAdded({ created: true, id: "e1", version: 7 }, slot)).toEqual({ id: "e1", version: 7, start: slot.start, end: slot.end });
    expect(readAdded({ created: true, id: "e1" }, slot)).not.toHaveProperty("version");
    expect(readAdded({ created: false, message: "That time\nis taken." }, slot)).toBe("That time is taken.");
    for (const odd of [null, {}, { created: true }, { created: "yes", id: "e" }]) expect(readAdded(odd, slot)).toBe("That time was not added. Try again.");
  });
  it("says when it is now: the same, moved, or gone", () => {
    const had: Planned = { id: "e1", version: 7, start: slot.start, end: slot.end };
    const e = (over: object = {}) => ({ task: "sit:abcdefghij12", eventId: "e1", start: "2027-01-04T16:30", end: "2027-01-04T17:00", ...over });
    expect(readPlanned({ events: [e()] }, S, had, NOW)).toBe(had);
    expect(readPlanned({ events: [e({ start: "2027-01-05T10:00", end: "2027-01-05T10:30" })] }, S, had, NOW)).toEqual({ id: "e1", start: at(5, 10), end: at(5, 10, 30) });
    // Another event of the same sitting stands in for one that is gone.
    expect(readPlanned({ events: [e({ eventId: "e2" })] }, S, had, NOW)).toEqual({ id: "e2", start: slot.start, end: slot.end });
    expect(readPlanned({ events: [] }, S, had, NOW)).toBeNull();
    expect(readPlanned({ events: [e({ task: "sit:other" })] }, S, had, NOW)).toBeNull();
    // Schedule had not read all of it, or did not answer: nothing is concluded.
    expect(readPlanned({ events: [], incomplete: true }, S, had, NOW)).toBe(had);
    for (const odd of [null, {}, { events: "none" }]) expect(readPlanned(odd, S, had, NOW)).toBe(had);
  });
  it("knows Focus's word that a block is running", () => {
    expect(alreadyRunning(Object.assign(new Error("x"), { code: "conflict" }))).toBe(true);
    expect(alreadyRunning(new Error("A focus block is already active"))).toBe(true);
    expect(alreadyRunning(new Error("Workspace changed; reopen Focus."))).toBe(false);
    expect(alreadyRunning(null)).toBe(false);
  });
  it("says a time by how far it is", () => {
    const hour = (s: string) => s.replace(/\s?[AP]M$/, "").replace(/\b16:/, "4:").replace(/\b0?9:/, "9:");
    expect(hour(whenWords(at(4, 16, 30), NOW))).toBe("Today 4:30");
    expect(hour(whenWords(at(5, 9), NOW))).toBe("Tomorrow 9:00");
    expect(hour(whenWords(at(8, 9), NOW))).toBe("Fri 9:00");
    expect(hour(whenWords(at(15, 9), NOW))).toBe("Fri, Jan 15, 9:00");
  });
});
