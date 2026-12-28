// "After a meeting" (followUp.ts): the form for a follow-up, and what goes in its notes.
import { describe, expect, it } from "vitest";
import { NOTHING, type Decided, type NextStep } from "../src/cameOfIt";
import { followDraft, followNotes, followTitle, hasSomething, notReached } from "../src/followUp";
import { LIMITS, type Person, type ScheduleEvent } from "../src/model";

const me: Person = { id: "u1", name: "Rico" }, asha: Person = { id: "u2", name: "Asha" }, ben: Person = { id: "u3", name: "Ben" };
const at = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const weekly: ScheduleEvent = { title: "Launch review", kind: "review", start: at(5, 10), end: at(5, 10, 45), host: asha, attendees: [me, ben], repeat: "weekly", count: 9, link: "https://meet.example/a", notes: "Agenda" };
const step = (text: string, who: Person, due: string | null = null) => ({ id: text, text, who, due, task: null }) as unknown as NextStep;
const points = [{ id: "p1", text: "Date", done: true }, { id: "p2", text: "Support hours", done: false }, { id: "p3", text: "Name", done: false }];
const left = { outcomes: [{ id: "o", point: "p3", text: "Mini", about: "Name" } as unknown as Decided], steps: [step("Send the numbers", ben, "2024-02-09"), step("Book the room", me)] };

describe("the follow-up", () => {
  it("has the same people and times on the same weekday still to come, does not repeat, and says what it follows", () => {
    const event = { ...weekly, repeat: "none", count: undefined } as ScheduleEvent;
    const d = followDraft({ event, left, points, day: at(5, 10), when: "Mon, Feb 5", now: at(5, 12), me, visibility: "everyone" });
    expect(d).toMatchObject({ title: "Follow-up: Launch review", kind: "review", date: "2024-02-12", start: "10:00", end: "10:45", people: "Asha, Rico, Ben", repeat: "none", count: "", link: "https://meet.example/a", visibility: "everyone" });
    // Everyone's follow-up is one family with this meeting: what it left is there itself, and not as text.
    expect(d.notes).toBe("Follows the meeting on Mon, Feb 5.");
    const mine = followDraft({ event, left, points, day: at(5, 10), when: "Mon, Feb 5", now: at(5, 12), me, visibility: "me" });
    expect(mine.notes).toMatch(/^Follows the meeting on Mon, Feb 5\.\n\nNext steps from it:\n- Send the numbers \(Ben, by .*9.*\)\n- Book the room \(Rico\)\n\nNot reached:\n- Support hours$/);
    expect(d).not.toHaveProperty("from");
    // Weeks later it is still a day ahead.
    expect(followDraft({ event, left, points, day: at(5, 10), when: "", now: at(20, 12), me, visibility: "me" })).toMatchObject({ date: "2024-02-26", visibility: "me" });
  });
  it("of a series goes on the next workday it is not on itself, because the series is there again next week", () => {
    const date = (event: ScheduleEvent, day: number, now: number) => followDraft({ event, left, points, day, when: "", now, me, visibility: "everyone" }).date;
    expect(date(weekly, at(5, 10), at(5, 12))).toBe("2024-02-06");
    // From a Friday over the weekend; from a daily one there is no such day, so it is a week later.
    expect(date({ ...weekly, start: at(9, 10), end: at(9, 11) }, at(9, 10), at(9, 12))).toBe("2024-02-12");
    expect(date({ ...weekly, repeat: "daily", count: undefined }, at(5, 10), at(5, 12))).toBe("2024-02-12");
    expect(date({ ...weekly, repeat: "weekdays", count: undefined }, at(5, 10), at(5, 12))).toBe("2024-02-12");
  });
  it("is still a follow-up once, and never longer than an event holds", () => {
    expect(followTitle("Follow-up: Launch review")).toBe("Follow-up: Launch review");
    expect(followTitle("x".repeat(LIMITS.title)).length).toBeLessThanOrEqual(LIMITS.title);
    const many = followNotes({ left: { outcomes: [], steps: Array.from({ length: 40 }, () => step("y".repeat(180), ben)) }, points: [], when: "Mon", visibility: "me" });
    expect(many.length).toBeLessThanOrEqual(LIMITS.notes);
    expect(many.split("\n").at(-1)).toMatch(/y \(Ben\)$/);
  });
  it("says only what it follows when nothing was written down", () => {
    expect(followNotes({ left: NOTHING, points: [], when: "Mon, Feb 5", visibility: "me" })).toBe("Follows the meeting on Mon, Feb 5.");
    expect(hasSomething({ left: NOTHING, points: [] })).toBe(false);
    expect(hasSomething({ left, points: [] })).toBe(true);
    expect(notReached({ left, points })).toEqual(["Support hours"]);
  });
});
