import { describe, expect, it } from "vitest";
import { listEvents } from "../src/agentEvents";
import { eventFromAsk } from "../src/askedEvent";
import { draftOf, eventOf, newDraft } from "../src/form";
import { parseIcs, toIcs } from "../src/ics";
import { eventProblem, type ScheduleEvent } from "../src/model";
import { bare } from "../src/sentIn";
import { mapLink, placesToOffer, splitWhere, usedPlaces, whereIn, whereOf, withWhere } from "../src/where";

const me = { id: "u1", name: "Rico" }, start = new Date(2026, 11, 29, 10).getTime();
const event = (more: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ title: "Review", kind: "meeting", start, end: start + 3_600_000, host: me, attendees: [], ...more });

describe("where an event is", () => {
  it("is read from its field, and from the notes of an older event", () => {
    expect(splitWhere(event({ where: "Room 4", notes: "Where: is it" }))).toEqual({ where: "Room 4", notes: "Where: is it" });
    expect(splitWhere(event({ notes: "Where: Room 4\nBring the plan" }))).toEqual({ where: "Room 4", notes: "Bring the plan" });
    expect(whereOf(event({ notes: "We ask: Where: is it" }))).toBe("");
    expect(withWhere(event({ notes: "Where: Room 4\nBring the plan" }), " Room \n 5 ")).toMatchObject({ where: "Room 5", notes: "Bring the plan" });
    expect(eventProblem(event({ where: "x".repeat(201) }))).toContain("place");
  });
  it("goes through the form, and an older event nobody changed is saved as it was", () => {
    const old = event({ notes: "Where: Room 4\nBring the plan" }), draft = draftOf(old);
    expect(draft).toMatchObject({ where: "Room 4", notes: "Bring the plan" });
    expect(eventOf(draft, me, [], old)).toEqual(old);
    expect(eventOf({ ...draft, where: "Room 5" }, me, [], old)).toEqual(event({ where: "Room 5", notes: "Bring the plan" }));
    expect(eventOf({ ...draft, where: "" }, me, [], old)).toEqual(event({ notes: "Bring the plan" }));
  });
  it("never takes the travel time of the form into the event", () => {
    const made = eventOf({ ...newDraft(start), title: "Dentist", where: "12 Oak Street", there: 25, back: 30 }, me, []);
    expect(made).toMatchObject({ where: "12 Oak Street" });
    expect(Object.keys(made ?? {})).not.toEqual(expect.arrayContaining(["there"]));
    expect(JSON.stringify(made)).not.toContain("back");
  });
  it("goes to a calendar file as its LOCATION and comes back", () => {
    for (const value of [event({ where: "Room 4; back, left", notes: "Bring the plan" }), event({ notes: "Where: Room 4\nBring the plan" })]) {
      const file = toIcs([{ id: "e1", value }], { now: start }), back = parseIcs(file, { host: me });
      expect(file).toContain("LOCATION:Room 4");
      expect(file).toContain("DESCRIPTION:Bring the plan");
      expect("events" in back && back.events[0]?.value).toMatchObject({ where: whereOf(value), notes: "Bring the plan" });
    }
  });
  it("is told to the agent and set by it, and a private event stays a busy block", () => {
    const read = (priv: boolean) => listEvents([{ id: "e1", value: event({ where: "Room 4" }), private: priv, readOnly: true }], { from: "2026-12-29", to: "2026-12-29" }, start, { includePrivate: false, incomplete: false }).events[0];
    expect(read(false)?.where).toBe("Room 4");
    expect(read(true)).not.toHaveProperty("where");
    expect(eventFromAsk({ title: "Dentist", date: "2026-12-30", time: "09:00", where: " 12  Oak Street " }, start, me)).toMatchObject({ value: { where: "12 Oak Street" } });
  });
});

it("a press opens a map for an address, the page a place names, and nothing for a room", () => {
  expect(mapLink("12 Oak Street, Leeds & co")?.href).toBe("https://www.openstreetmap.org/search?query=12%20Oak%20Street%2C%20Leeds%20%26%20co");
  expect(mapLink("https://example.com/venue")).toEqual({ href: "https://example.com/venue", page: true });
  for (const none of ["Room 4", "Meeting room 4.12", "Online", "Zoom", "", "42"]) expect(mapLink(none), none).toBeNull();
  expect(mapLink("javascript:alert(1)")?.href).toMatch(/^https:\/\/www\.openstreetmap\.org\//);
});

it("offers places used before, the latest first, with how long the way was", () => {
  const at = (id: string, day: number, where: string) => ({ id, value: event({ where, start: start + day * 86_400_000, end: start + day * 86_400_000 + 1 }) });
  const used = usedPlaces([at("a", 0, "Café Marlow"), at("b", 2, "café marlow"), at("c", 1, "Town hall"), at("d", 3, "https://example.com")], (id) => (id === "a" ? 20 : undefined));
  expect(used).toEqual([{ where: "café marlow", way: 20 }, { where: "Town hall" }]);
  expect(placesToOffer("ha", used).map((u) => u.where)).toEqual(["Town hall"]);
  expect(placesToOffer("", used)).toHaveLength(2);
  expect(placesToOffer("town HALL", used)).toEqual([]);
});

describe("in what was sent", () => {
  it("a labelled place or a street address leaves the notes", () => {
    expect(whereIn("When: Tue 10am\nWhere: Village hall, back room\nBring cake", bare)).toEqual({ where: "Village hall, back room", rest: "When: Tue 10am\nBring cake" });
    expect(whereIn("- **Room:** 4.12\nAgenda", bare).where).toBe("Room 4.12");
    expect(whereIn("Dinner with Ana\nAt 221B Baker St.", bare).where).toBe("221B Baker St.");
  });
  it.each(["12 Jan Place the order", "Location: TBD", "Meet at 10 on the square", "Where: https://example.com/map"])("“%s” is no place", (text) => {
    expect(whereIn(text, bare)).toEqual({ where: "", rest: text });
  });
});
