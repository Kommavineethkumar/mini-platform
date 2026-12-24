// An event on its way out: the words it is sent as, and the way back (sendOut.ts).
import { describe, expect, it } from "vitest";
import type { ScheduleEvent, Stored } from "../src/model";
import { occurrenceAt, readEventAt } from "../src/openAt";
import { eventBack, eventText, onDay, whenWords } from "../src/sendOut";

const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
const base: ScheduleEvent = { title: "Launch review", kind: "review", start: at(28, 10), end: at(28, 11), host: { id: "u1", name: "Rico" }, attendees: [{ id: "u2", name: "Asha" }] };
const stored = (value: ScheduleEvent): Stored => ({ id: "e1", value, private: false, readOnly: false });

describe("an event as words", () => {
  it("says when, how it repeats, where to join and its notes, and names nobody", () => {
    const text = eventText({ ...base, repeat: "weekly", link: "https://meet.example.com/x", notes: "Bring the list.\n", from: { app: "dev.mini.notes", title: "Secret plan" } }, false);
    expect(text).toMatch(/^Monday, December 28, 2026, 10:00 – 11:00\nRepeats every week\nhttps:\/\/meet\.example\.com\/x\n\nBring the list\.$/);
    expect(text).not.toMatch(/Rico|Asha|Secret/);
    expect(eventText(base, false)).toBe("Monday, December 28, 2026, 10:00 – 11:00");
  });

  it("says the day it ends on when that is another one", () => {
    expect(whenWords({ start: at(28, 22), end: at(29, 1) }, false)).toBe("Monday, December 28, 2026, 22:00 – 01:00 (ends Tuesday, December 29, 2026)");
    expect(whenWords({ start: at(28, 22), end: at(29, 0) }, false)).not.toContain("ends");
  });

  it("a series is told as the day that was opened, and a day it is not on as it is written", () => {
    const series: ScheduleEvent = { ...base, repeat: "weekly" };
    expect(onDay(series, "2027-01-04").start).toBe(new Date(2027, 0, 4, 10).getTime());
    expect(onDay(series, "2027-01-05")).toBe(series);
    expect(onDay(base, "2030-01-01")).toBe(base);
  });
});

describe("the way back", () => {
  it("is ids only, and Schedule reads what it sends", () => {
    const back = eventBack("e1", "2026-12-28");
    expect(back).toEqual({ view: "main", params: { eventId: "e1", day: "2026-12-28" } });
    expect(readEventAt(back.params)).toEqual({ eventId: "e1", day: "2026-12-28" });
  });

  it("finds a single event on the day it was moved to, and a series only on a day it is on", () => {
    expect(occurrenceAt([stored(base)], { eventId: "e1", day: "2026-12-01" })).toMatchObject({ dayStart: at(28, 0), occurrence: { day: "2026-12-28" } });
    expect(occurrenceAt([stored({ ...base, repeat: "weekly" })], { eventId: "e1", day: "2026-12-29" })?.occurrence).toBeUndefined();
    expect(occurrenceAt([], { eventId: "e1", day: "2026-12-28" })?.occurrence).toBeUndefined();
  });

  it("opens the event another app asks for by its id, a repeating one on the day after the @, else on its next day", () => {
    const asked = (id: unknown) => readEventAt({ intent: "show.event", data: { id, day: "2020-01-01" }, from: "com.example.app" }, at(10, 9));
    expect(asked("e1@2026-12-28")).toEqual({ eventId: "e1", day: "2026-12-28" });
    expect(asked("e1")).toEqual({ eventId: "e1", day: "2026-12-10", next: true });
    // A calendar's own id may have an @ of its own.
    expect(asked("7f@google.com")).toMatchObject({ eventId: "7f@google.com" });
    expect(asked("e1@2026-02-31")).toMatchObject({ eventId: "e1@2026-02-31" });
    for (const id of ["", 7, null, "a\nb"]) expect(asked(id)).toBeNull();
    const found = (value: ScheduleEvent) => occurrenceAt([stored(value)], asked("e1") as NonNullable<ReturnType<typeof readEventAt>>)?.occurrence?.day;
    expect(found(base)).toBe("2026-12-28");
    expect(found({ ...base, start: at(1, 10), end: at(1, 11) })).toBe("2026-12-01");
    expect(found({ ...base, start: at(1, 10), end: at(1, 11), repeat: "weekly" })).toBe("2026-12-15");
  });
});
