import { describe, expect, it } from "vitest";
import { draftOf, eventOf, newDraft } from "../src/form";
import { parseIcs, toIcs } from "../src/ics";
import { joinPlace, placeOf, splitPlace, whereabouts } from "../src/place";
import { bare, isCall } from "../src/sentIn";

const find = (text: string) => whereabouts(text, { isCall, bare });

describe("where an event is, as it is kept", () => {
  it("is the first line of the notes, as an imported calendar keeps it, and comes apart again", () => {
    expect(splitPlace("Where: Room 4\nBring the plan")).toEqual({ place: "Room 4", notes: "Bring the plan" });
    expect(joinPlace(" Room  4 ", "Bring the plan")).toBe("Where: Room 4\nBring the plan");
    expect(joinPlace("Room 4", "")).toBe("Where: Room 4");
    expect(joinPlace("", "Bring the plan")).toBe("Bring the plan");
    expect(placeOf("We ask: Where: is it")).toBe("");
    expect(splitPlace(undefined)).toEqual({ place: "", notes: "" });
  });
});

describe("what was sent", () => {
  it("a labelled place and an address of a street leave the notes", () => {
    expect(find("When: Tue 10am\nWhere: Village hall, back room\nBring cake")).toEqual({ place: "Village hall, back room", link: "", rest: "When: Tue 10am\nBring cake" });
    expect(find("- **Room:** 4.12\nAgenda").place).toBe("Room 4.12");
    expect(find("Dinner with Ana\n12 Oak Street, Leeds").place).toBe("12 Oak Street, Leeds");
    expect(find("At 221B Baker St.").place).toBe("221B Baker St.");
  });
  it.each(["12 Jan Place the order", "3 people drive there", "Location: TBD", "Meet at 10 on the square", "5 things to place", "Where: https://example.com/map"])("“%s” is no place", (text) => {
    expect(find(text).place).toBe("");
    expect(find(text).rest).toBe(text);
  });
  it("the link to join leaves them too, with the line that only announces it", () => {
    expect(find("Agenda first\n\nJoin Zoom Meeting\nhttps://acme.zoom.us/j/123?pwd=x\n\nMeeting ID: 123")).toEqual({ place: "", link: "https://acme.zoom.us/j/123?pwd=x", rest: "Agenda first\n\n\nMeeting ID: 123" });
    expect(find("Google Meet joining info\nVideo call link: https://meet.google.com/abc-defg-hij")).toMatchObject({ link: "https://meet.google.com/abc-defg-hij", rest: "Google Meet joining info" });
    expect(find("Join here: https://calls.acme.com/r/9.").link).toBe("https://calls.acme.com/r/9");
  });
  it("a line that says more than the link keeps it, and any other page stays where it is", () => {
    const more = "Dial +44 20 1234 5678 or use https://acme.zoom.us/j/123, passcode 88";
    expect(find(more)).toEqual({ place: "", link: "https://acme.zoom.us/j/123", rest: more });
    expect(find("Read https://example.com/plan first")).toEqual({ place: "", link: "", rest: "Read https://example.com/plan first" });
  });
});

it("the form shows it in a field of its own and saves it back as it was", () => {
  const me = { id: "u1", name: "Rico" }, start = new Date(2026, 11, 29, 10).getTime();
  const made = eventOf({ ...newDraft(start, { start, end: start + 3600_000 }), title: "Review", place: "Room 4", notes: "Bring the plan" }, me, []);
  if (!made) throw new Error("no event");
  expect(made.notes).toBe("Where: Room 4\nBring the plan");
  expect(draftOf(made)).toMatchObject({ place: "Room 4", notes: "Bring the plan" });
  expect(eventOf({ ...draftOf(made), place: "" }, me, [], made)?.notes).toBe("Bring the plan");
});

it("goes to other calendars as their location, and comes back the same", () => {
  const me = { id: "u1", name: "Rico" }, start = new Date(2026, 11, 29, 10).getTime();
  const file = toIcs([{ id: "e1", value: { title: "Review", kind: "meeting", start, end: start + 3600_000, host: me, attendees: [], notes: "Where: Room 4\nBring the plan" } }], { now: start });
  expect(file).toContain("LOCATION:Room 4");
  expect(file).toContain("DESCRIPTION:Bring the plan");
  const back = parseIcs(file, { host: me });
  expect("events" in back && back.events[0]?.value.notes).toBe("Where: Room 4\nBring the plan");
});
