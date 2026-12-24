import { describe, expect, it } from "vitest";
import { countProblem, dateInput, dayOfInput, draftOf, endsNextDay, eventOf, everyProblem, minuteOfInput, newDraft, startMoved, parsePeople, timeInput, type Draft } from "../src/form";
import { MINUTE, eventProblem, type Person, type ScheduleEvent } from "../src/model";

// February 2024, in the local time of whoever runs the tests: the form works in local days and clock times.
const at = (day: number, hour: number, minute = 0) => new Date(2024, 1, day, hour, minute).getTime();
const rico: Person = { id: "u1", name: "Rico" };
const nova: Person = { id: "u2", name: "Nova" };

const draft = (o: Partial<Draft> = {}): Draft => ({
  title: "Daily check-in", kind: "meeting", date: "2024-02-05", start: "09:00", end: "10:00", people: "", link: "", notes: "", repeat: "none", every: "1", until: "", count: "", live: false, visibility: "everyone", ...o,
});

describe("date and time inputs", () => {
  it("writes a local day and clock time the way the inputs expect them", () => {
    expect(dateInput(at(5, 9))).toBe("2024-02-05");
    expect(timeInput(at(5, 9, 5))).toBe("09:05");
    expect(timeInput(at(5, 23, 59))).toBe("23:59");
  });

  it("reads them back", () => {
    expect(dayOfInput("2024-02-05")).toBe(at(5, 0));
    expect(minuteOfInput("09:05")).toBe(545);
    expect(minuteOfInput("0:00")).toBe(0);
  });

  it("refuses a day or a time that does not exist", () => {
    expect(dayOfInput("2024-02-31")).toBeNull();
    expect(dayOfInput("2024-13-01")).toBeNull();
    expect(dayOfInput("")).toBeNull();
    expect(dayOfInput("05/02/2024")).toBeNull();
    expect(minuteOfInput("24:00")).toBeNull();
    expect(minuteOfInput("09:60")).toBeNull();
    expect(minuteOfInput("9am")).toBeNull();
  });
});

describe("parsePeople", () => {
  it("keeps the id of someone already known, whatever the case or spacing", () => {
    expect(parsePeople("  nova ,RICO", [rico, nova])).toEqual([nova, rico]);
  });

  it("gives a new name a stable id made from the name", () => {
    expect(parsePeople("Satya  Nadella", [])).toEqual([{ id: "name:satya nadella", name: "Satya Nadella" }]);
  });

  it("drops blanks and people named twice", () => {
    expect(parsePeople("Nova, , nova,,Bob, bob", [nova])).toEqual([nova, { id: "name:bob", name: "Bob" }]);
    expect(parsePeople("", [nova])).toEqual([]);
  });
});

describe("eventOf", () => {
  it("makes the event a draft describes", () => {
    const e = eventOf(draft({ title: "  Design review ", kind: "review", people: "Nova", link: " https://meet.example.com/x ", notes: " Bring the mocks " }), rico, [nova]);
    expect(e).toEqual({
      title: "Design review", kind: "review", start: at(5, 9), end: at(5, 10), host: rico, attendees: [nova],
      link: "https://meet.example.com/x", notes: "Bring the mocks",
    });
    expect(eventProblem(e)).toBeNull();
  });

  it("leaves out an empty link and empty notes rather than storing empty text", () => {
    const e = eventOf(draft(), rico, [])!;
    expect("link" in e).toBe(false);
    expect("notes" in e).toBe(false);
  });

  it("does not list the host among the attendees", () => {
    expect(eventOf(draft({ people: "Rico, Nova" }), rico, [rico, nova])!.attendees).toEqual([nova]);
  });

  it("runs an event past midnight when it ends at or before its start", () => {
    const e = eventOf(draft({ start: "22:00", end: "01:30" }), rico, [])!;
    expect(e.start).toBe(at(5, 22));
    expect(e.end).toBe(at(6, 1, 30));
    expect(endsNextDay(draft({ start: "22:00", end: "01:30" }))).toBe(true);
    expect(endsNextDay(draft({ start: "09:00", end: "09:00" }))).toBe(true);
    expect(endsNextDay(draft())).toBe(false);
    expect(endsNextDay(draft({ end: "" }))).toBe(false);
  });

  it("is null while the date or a time cannot be read", () => {
    expect(eventOf(draft({ date: "" }), rico, [])).toBeNull();
    expect(eventOf(draft({ start: "" }), rico, [])).toBeNull();
    expect(eventOf(draft({ end: "25:00" }), rico, [])).toBeNull();
  });

  it("hands a draft without a title to validation, which says what is missing", () => {
    const e = eventOf(draft({ title: "  " }), rico, []);
    expect(e).not.toBeNull();
    expect(eventProblem(e)).toBe("Give the event a title.");
  });
});

describe("draftOf", () => {
  it("preserves the original attendee identities until the people list is edited", () => {
    const original = { id: "u-original", name: "Sam" }, other = { id: "u-other", name: "Sam" };
    const comma = { id: "u-comma", name: "Doe, Jane" };
    const event: ScheduleEvent = {
      title: "Team meeting", kind: "meeting", start: at(7, 14), end: at(7, 15), host: rico,
      attendees: [original, comma],
    };
    const known = [original, other, comma, nova];
    const copy = draftOf(event);
    expect(eventOf({ ...copy, title: "Renamed meeting" }, rico, known, event)?.attendees).toEqual([original, comma]);
    expect(eventOf({ ...copy, people: "Nova" }, rico, known, event)?.attendees).toEqual([nova]);
  });

  it("round-trips an event through the form unchanged", () => {
    const event: ScheduleEvent = {
      title: "Offsite planning", kind: "brainstorm", start: at(7, 14, 15), end: at(7, 15, 45), host: rico, attendees: [nova],
      link: "https://meet.example.com/offsite", notes: "Ideas first, venues after",
    };
    expect(eventOf(draftOf(event), event.host, [rico, nova])).toEqual(event);
  });

  it("round-trips an event that ends the next day", () => {
    const event: ScheduleEvent = { title: "Release watch", kind: "build", start: at(8, 23), end: at(9, 0, 30), host: rico, attendees: [] };
    expect(eventOf(draftOf(event), rico, [])).toEqual(event);
  });
});

describe("startMoved", () => {
  const times = (start: string, end: string) => ({ start, end });
  it("takes the end along, so the length stays", () => {
    expect(startMoved(times("14:30", "15:30"), "16:00")).toEqual(times("16:00", "17:00"));
    expect(startMoved(times("12:45", "13:15"), "09:00")).toEqual(times("09:00", "09:30"));
  });
  it("keeps the length over midnight, both ways", () => {
    expect(startMoved(times("22:00", "23:30"), "23:00")).toEqual(times("23:00", "00:30"));
    expect(startMoved(times("23:00", "00:30"), "22:00")).toEqual(times("22:00", "23:30"));
  });
  it("leaves the end while the start cannot be read, and goes on from the last real one", () => {
    expect(startMoved(times("14:30", "15:30"), "")).toEqual(times("", "15:30"));
    expect(startMoved(times("", "15:30"), "16:00")).toEqual(times("16:00", "15:30"));
    expect(startMoved(times("", "15:30"), "16:00", "14:30")).toEqual(times("16:00", "17:00"));
  });
});

describe("newDraft", () => {
  it("starts an hour-long meeting at the next half hour", () => {
    expect(newDraft(at(5, 9, 10))).toMatchObject({ kind: "meeting", title: "", date: "2024-02-05", start: "09:30", end: "10:30" });
    expect(newDraft(at(5, 9, 30))).toMatchObject({ start: "10:00", end: "11:00" });
  });

  it("stays inside the day late at night", () => {
    expect(newDraft(at(5, 23, 50))).toMatchObject({ date: "2024-02-05", start: "23:00", end: "00:00" });
  });

  it("starts at 9 on a day that is not today, however late it is now", () => {
    expect(newDraft(at(5, 22, 10), undefined, "everyone", at(8, 0))).toMatchObject({ date: "2024-02-08", start: "09:00", end: "10:00" });
    expect(newDraft(at(5, 14, 10), undefined, "everyone", at(5, 0))).toMatchObject({ date: "2024-02-05", start: "14:30", end: "15:30" });
  });

  it("takes the span that was drawn on the grid", () => {
    expect(newDraft(at(5, 9), { start: at(7, 13), end: at(7, 13) + 45 * MINUTE })).toMatchObject({ date: "2024-02-07", start: "13:00", end: "13:45" });
  });
});

describe("every N and an end by count", () => {
  const made = (d: Draft): ScheduleEvent => {
    const e = eventOf(d, rico, []);
    if (!e) throw new Error("The draft does not describe an event.");
    return e;
  };
  it("writes how often and how many times into the event, and reads them back", () => {
    const e = made(draft({ repeat: "monthly", every: "3", count: "8" }));
    expect(e).toMatchObject({ repeat: "monthly", every: 3, count: 8 });
    expect(eventProblem(e)).toBeNull();
    expect(draftOf(e)).toMatchObject({ repeat: "monthly", every: "3", count: "8", until: "" });
  });

  it("stores nothing extra for every 1, no count, a weekday series or a single event", () => {
    const plain = made(draft({ repeat: "weekly", every: "1", count: "" }));
    expect("every" in plain || "count" in plain).toBe(false);
    expect("every" in made(draft({ repeat: "weekly", every: "" }))).toBe(false);
    expect("every" in made(draft({ repeat: "weekdays", every: "4" }))).toBe(false);
    const single = made(draft({ repeat: "none", every: "4", count: "9", until: "2024-03-01" }));
    expect("every" in single || "count" in single || "until" in single).toBe(false);
    expect(draftOf(plain)).toMatchObject({ every: "1", count: "" });
  });

  it("says what is wrong with a number next to its field, and the event is refused too", () => {
    expect(everyProblem(draft({ repeat: "daily", every: "0" }))).toBe("Use a whole number from 1 to 99.");
    expect(everyProblem(draft({ repeat: "daily", every: "two" }))).toBe("Use a whole number from 1 to 99.");
    expect(everyProblem(draft({ repeat: "daily", every: "2" }))).toBeUndefined();
    expect(everyProblem(draft({ repeat: "none", every: "0" }))).toBeUndefined();
    expect(everyProblem(draft({ repeat: "weekdays", every: "0" }))).toBeUndefined();
    expect(countProblem(draft({ repeat: "daily", count: "1.5" }))).toBe("Use a whole number from 1 to 999, or leave it empty.");
    expect(countProblem(draft({ repeat: "daily", count: "" }))).toBeUndefined();
    expect(countProblem(draft({ repeat: "none", count: "x" }))).toBeUndefined();
    expect(eventProblem(eventOf(draft({ repeat: "daily", every: "0" }), rico, []))).toBe("Repeat every 1 to 99.");
    expect(eventProblem(eventOf(draft({ repeat: "daily", count: "x" }), rico, []))).toBe("Stop after 1 to 999 times.");
  });
});
