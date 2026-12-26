// Events in a project of the sidebar (Labs: Events in projects), the pure part: how an event is named there, and which time of it is opened.
import { describe, expect, it } from "vitest";
import { eventWhen } from "../src/eventWhen";
import type { ScheduleEvent, Stored } from "../src/model";
import { eventOf, nextOrLast, occurrenceNext, projectKey, readEventNext } from "../src/projectEvents";

const at = (day: number, hour: number, minute = 0) => new Date(2024, 1, day, hour, minute).getTime();
const stored = (id: string, o: Partial<ScheduleEvent> = {}, mine = false): Stored =>
  ({ id, value: { title: "Design review", kind: "review", start: at(6, 10), end: at(6, 11), host: { id: "u1", name: "Rico" }, attendees: [], ...o }, private: mine, readOnly: false });
const NOW = at(5, 9);

describe("an event's key", () => {
  it("marks an Only me event, and a series has one for all its dates", () => {
    expect(projectKey(stored("a"))).toBe("a");
    expect(projectKey(stored("a", { repeat: "weekly" }, true))).toBe("me:a");
  });
  it("finds the one it was made from first, and one whose audience was changed since", () => {
    const shared = stored("a", { title: "Shared" }), mine = stored("a", { title: "Mine" }, true);
    expect(eventOf([shared, mine], "a")).toBe(shared);
    expect(eventOf([shared, mine], "me:a")).toBe(mine);
    expect(eventOf([shared], "me:a")).toBe(shared);
    expect(eventOf([shared], "b")).toBeUndefined();
  });
});

describe("the time that is opened", () => {
  it("is the one that is on or next, else the last", () => {
    const weekly = stored("w", { repeat: "weekly" });
    expect(nextOrLast(weekly, at(6, 10, 30))?.value.start).toBe(at(6, 10));
    expect(nextOrLast(weekly, at(6, 12))?.value.start).toBe(at(13, 10));
    expect(nextOrLast(stored("w", { repeat: "weekly", until: "2024-02-14" }), at(28, 9))?.value.start).toBe(at(13, 10));
    expect(nextOrLast(stored("a"), at(28, 9))?.value.start).toBe(at(6, 10));
  });
  it("answers with the start of that day, and nothing for one that is not there", () => {
    expect(occurrenceNext([stored("a")], { eventId: "a", next: true }, NOW)).toMatchObject({ dayStart: at(6, 0), occurrence: { eventId: "a" } });
    expect(occurrenceNext([stored("a")], { eventId: "b", next: true }, NOW)).toBeNull();
  });
  it("is asked for with an id and the word next, and in no other shape", () => {
    expect(readEventNext({ eventId: "me:a", next: true, more: 1 })).toEqual({ eventId: "me:a", next: true });
    for (const bad of [null, "a", {}, { eventId: "a" }, { eventId: "", next: true }, { eventId: 4, next: true }, { eventId: "a", next: "yes" }, { eventId: "a", next: true, day: "2024-02-06" }, { eventId: "x".repeat(257), next: true }]) expect(readEventNext(bad)).toBeNull();
  });
});

describe("when it is, asked with no day", () => {
  const all = { includePrivate: true };
  it("a series that is over answers with its last time, and is not called gone", () => {
    const over = stored("d", { repeat: "daily", start: at(1, 9), end: at(1, 9, 30), until: "2024-02-03" });
    expect(eventWhen([over], { id: "d" }, NOW, all)).toMatchObject({ found: true, start: at(3, 9), repeats: true });
    expect(eventWhen([over], { id: "d", day: "2024-02-09" }, NOW, all)).toEqual({ found: false });
  });
  it("knows an Only me event by its mark", () => {
    const mine = stored("a", { title: "Mine" }, true), shared = stored("a", { title: "Shared" });
    expect(eventWhen([shared, mine], { id: "me:a" }, NOW, { ...all, onlyMe: new Set([mine]) })).toMatchObject({ title: "Mine", private: true });
    expect(eventWhen([shared, mine], { id: "a" }, NOW, { ...all, onlyMe: new Set([mine]) }).title).toBe("Shared");
  });
});
