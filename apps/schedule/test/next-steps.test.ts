// "Your next steps" (nextSteps.ts), and a step that is ticked off (cameOfIt.ts).
import { describe, expect, it } from "vitest";
import { doneId, leftProblem, readLeft, staleLeft, stepId, summaryText, taskId, type NextStep } from "../src/cameOfIt";
import { followNotes } from "../src/followUp";
import type { Person, ScheduleEvent } from "../src/model";
import { cameFrom, dueWords, nextSteps, stepsOf, stepsSaid } from "../src/nextSteps";
import { homesOf, type TalkEntry } from "../src/talk";

const at = (d: number, h = 10) => new Date(2024, 1, d, h).getTime();
const me: Person = { id: "u1", name: "Rico" }, asha: Person = { id: "u2", name: "Asha" }, ben: Person = { id: "u3", name: "Ben" };
const key = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const events = new Map<string, ScheduleEvent>([
  ["w", { title: "Weekly", kind: "meeting", start: at(5), end: at(5, 11), host: asha, attendees: [me, ben], repeat: "weekly" }],
  ["r", { title: "Review", kind: "review", start: at(7), end: at(7, 11), host: me, attendees: [asha, ben] }],
]);
const step = (n: number, text: string, who: Person, by: Person, event: string, start: number, due?: string): TalkEntry =>
  ({ id: stepId(key(n), by.id), seq: n, by: by.id, at: 1, value: { text, event, start, of: events.get(event)?.start ?? start, at: n, name: by.name, who, ...(due ? { due } : {}) } }) as TalkEntry;
const tick = (n: number, by: Person, author: Person): TalkEntry => ({ id: doneId(stepId(key(n), author.id)), seq: 50 + n, by: by.id, at: 1, value: { done: true, at: 9, name: by.name } }) as TalkEntry;
const all = (entries: TalkEntry[]) => stepsOf(readLeft(entries, homesOf(entries, events), new Map(), at(20)), events);

describe("a step that is done", () => {
  it("is ticked off by anyone who may write, and says who did", () => {
    const e = [step(1, "Book the room", me, asha, "w", at(5)), tick(1, ben, asha)];
    expect(all(e)[0]?.step.done).toEqual({ by: "u3", name: "Ben", at: 9 });
    expect(all(e.slice(0, 1))[0]?.step.done).toBeNull();
    expect(leftProblem(doneId(stepId(key(1), "u1")), { done: true, at: 1, name: "Ben" })).toBeNull();
    expect(leftProblem(doneId(stepId(key(1), "u1")), { done: "yes", at: 1, name: "Ben" })).not.toBeNull();
  });
  it("goes when its step is gone, and stays while the step is there", () => {
    const exists = () => true, e = [step(1, "Book the room", me, asha, "w", at(5)), tick(1, me, asha)];
    expect(staleLeft(e, "u1", at(20), homesOf(e, events), exists)).toEqual([]);
    expect(staleLeft(e.slice(1), "u1", at(20), homesOf(e, events), exists)).toEqual([doneId(stepId(key(1), "u2"))]);
  });
  it("is said in the summary and left out of a follow-up", () => {
    const e = [step(1, "Book the room", me, asha, "w", at(5)), step(2, "Write it up", ben, asha, "w", at(5)), tick(1, me, asha)], left = readLeft(e, homesOf(e, events), new Map(), at(20))("w", "2024-02-05");
    expect(summaryText({ title: "Weekly", when: "Mon", points: [], left, over: true })).toContain("- Book the room (Rico, done)\n- Write it up (Ben)");
    expect(followNotes({ left, points: [], when: "Mon", visibility: "me" })).not.toContain("Book the room");
  });
});

describe("the list", () => {
  const entries = [
    step(1, "Old, no day", me, asha, "w", at(5)), step(2, "New, no day", me, asha, "w", at(12)), step(3, "Friday", me, asha, "w", at(5), "2024-02-16"), step(4, "Late", me, ben, "r", at(7), "2024-02-09"),
    step(5, "Mine for Ben", ben, me, "w", at(5)), step(6, "Asha for Ben in my review", ben, asha, "r", at(7)), step(7, "Asha for Ben in hers", ben, asha, "w", at(5)), step(8, "Done", me, asha, "w", at(5)), tick(8, me, asha),
    step(9, "On the Board", me, asha, "w", at(5)), { id: taskId(stepId(key(9), "u2")), seq: 60, by: "u1", at: 1, value: { state: "made", name: "Rico", task: "t9" } } as TalkEntry,
  ];
  const words = (l: { step: NextStep }[]) => l.map((s) => s.step.text);
  it("has the person's own by the day they are due, then from the latest meeting on; and what others took on for them", () => {
    const n = nextSteps(all(entries), me);
    expect(words(n.mine)).toEqual(["Late", "Friday", "New, no day", "Old, no day"]);
    expect(words(n.others)).toEqual(["Asha for Ben in my review", "Mine for Ben"]);
    expect(n.onBoard).toBe(1);
    expect(stepsSaid(n, at(14))).toBe("4 for you, 1 past the day it was due");
    expect(stepsSaid(nextSteps([], me), at(14))).toBe("Nothing waits for you");
    expect(nextSteps(all(entries), ben).mine).toHaveLength(3);
  });
  it("says when each is due and where it comes from, for each date of a series", () => {
    expect([dueWords("2024-02-13", at(14)), dueWords("2024-02-14", at(14)), dueWords(null, at(14))]).toEqual([{ text: expect.stringMatching(/^Was due .*13/), late: true }, { text: "Due today", late: false }, null]);
    expect(dueWords("2024-02-16", at(14))?.text).toMatch(/^By .*16/);
    expect(all(entries).filter((s) => s.title === "Weekly").map((s) => s.day)).toContain("2024-02-12");
    expect(cameFrom(all(entries)[0] as never)).toMatch(/^Weekly, .*5/);
  });
});
