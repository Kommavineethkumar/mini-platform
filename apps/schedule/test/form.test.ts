import { describe, expect, it } from "vitest";
import { dateInput, dayOfInput, draftOf, endsNextDay, eventOf, minuteOfInput, newDraft, parsePeople, timeInput, type Draft } from "../src/form";
import { MINUTE, eventProblem, type Person, type ScheduleEvent } from "../src/model";

// February 2024, in the local time of whoever runs the tests: the form works in local days and clock times.
const at = (day: number, hour: number, minute = 0) => new Date(2024, 1, day, hour, minute).getTime();
const rico: Person = { id: "u1", name: "Rico" };
const nova: Person = { id: "u2", name: "Nova" };

const draft = (o: Partial<Draft> = {}): Draft => ({
  title: "Daily check-in", kind: "meeting", date: "2024-02-05", start: "09:00", end: "10:00", people: "", link: "", notes: "", repeat: "none", until: "", live: false, visibility: "everyone", ...o,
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

describe("newDraft", () => {
  it("starts an hour-long meeting at the next half hour", () => {
    expect(newDraft(at(5, 9, 10))).toMatchObject({ kind: "meeting", title: "", date: "2024-02-05", start: "09:30", end: "10:30" });
    expect(newDraft(at(5, 9, 30))).toMatchObject({ start: "10:00", end: "11:00" });
  });

  it("stays inside the day late at night", () => {
    expect(newDraft(at(5, 23, 50))).toMatchObject({ date: "2024-02-05", start: "23:00", end: "00:00" });
  });

  it("takes the span that was drawn on the grid", () => {
    expect(newDraft(at(5, 9), { start: at(7, 13), end: at(7, 13) + 45 * MINUTE })).toMatchObject({ date: "2024-02-07", start: "13:00", end: "13:45" });
  });
});
