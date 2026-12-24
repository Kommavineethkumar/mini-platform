// One event by its id, for a tile that keeps showing it (schedule.event.when.v1).
import { describe, expect, it } from "vitest";
import { eventWhen } from "../src/eventWhen";
import { eventProblem, type ScheduleEvent, type Stored } from "../src/model";

const at = (day: number, hour: number, minute = 0) => new Date(2024, 1, day, hour, minute).getTime();
const ev = (o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ title: "Design review", kind: "review", start: at(6, 10), end: at(6, 11), host: { id: "u1", name: "Rico" }, attendees: [], ...o });
const stored = (id: string, o: Partial<ScheduleEvent> = {}, mine = false): Stored => ({ id, value: ev(o), private: mine, readOnly: false });
const NOW = at(5, 9), all = { includePrivate: false };

describe("eventWhen", () => {
  it("says when an event is now, also after it was moved, and that it is gone", () => {
    expect(eventWhen([stored("a")], { id: "a", day: "2024-02-06" }, NOW, all)).toEqual({ found: true, title: "Design review", start: at(6, 10), end: at(6, 11) });
    const moved = stored("a", { start: at(20, 15), end: at(20, 16) });
    expect(eventWhen([moved], { id: "a", day: "2024-02-06" }, NOW, all)).toMatchObject({ found: true, start: at(20, 15) });
    expect(eventWhen([stored("b")], { id: "a" }, NOW, all)).toEqual({ found: false });
    expect(eventWhen([], { id: "a" }, NOW, { ...all, incomplete: true })).toEqual({ found: false, incomplete: true });
  });

  it("gives an Only me event's times and none of its words, except to the person", () => {
    const mine = [stored("a", { notes: "secret", link: "https://meet.example/x" }, true)];
    expect(eventWhen(mine, { id: "a" }, NOW, all)).toEqual({ found: true, start: at(6, 10), end: at(6, 11), private: true });
    expect(eventWhen(mine, { id: "a" }, NOW, { includePrivate: true }).title).toBe("Design review");
  });

  it("goes on with the next time of a repeating event, and stands on its last one", () => {
    const daily = stored("d", { repeat: "daily", start: at(1, 9), end: at(1, 9, 30) });
    expect(eventProblem(daily.value)).toBeNull();
    expect(eventWhen([daily], { id: "d", day: "2024-02-09" }, NOW, all)).toMatchObject({ start: at(9, 9), repeats: true });
    expect(eventWhen([daily], { id: "d", day: "2024-02-02" }, at(5, 12), all)).toMatchObject({ start: at(6, 9) });
    const ended = stored("d", { repeat: "daily", start: at(1, 9), end: at(1, 9, 30), until: "2024-02-03" });
    expect(eventProblem(ended.value)).toBeNull();
    expect(eventWhen([ended], { id: "d", day: "2024-02-02" }, at(5, 12), all)).toMatchObject({ found: true, start: at(2, 9) });
  });

  it("refuses what is not an id or a day", () => {
    for (const bad of [{}, null, { id: 3 }, { id: "a", day: "soon" }, { id: "a", day: 4 }]) expect(() => eventWhen([], bad, NOW, all)).toThrow();
  });
});
