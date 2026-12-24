// "Put on my schedule": what leaves Capital, how Schedule's answers are read, what is remembered, and what the menu offers.
import { describe, expect, it } from "vitest";
import type { Row } from "../src/core";
import { createInput, keptLinks, type Link, offerFor, openDay, placedWords, readCreated, readLinks, settled, slotOf, stillThere, toAsk, withoutOwn } from "../src/day/onSchedule";

const DAY = "2026-12-24", H = 3600000, at = (time: string, day = DAY) => new Date(`${day}T${time}:00`).getTime(), NOW = at("09:10");
const hour = (id: string, startTime: string, extra: Partial<Row> = {}): Row => ({ id, date: DAY, startTime, intention: "Write the launch post", category: "Learning", expectedOutput: "A draft", status: "planned", ...extra });
const link = (start: string, extra: Partial<Link> = {}): Link => ({ eventId: "e1", version: 3, title: "Write the launch post", start: at(start), end: at(start) + H, ...extra });
const answer = (...events: object[]) => ({ events });
const there = (task: string, start: string, end: string, eventId = "e1") => ({ task, eventId, start: `${DAY}T${start}`, end: `${DAY}T${end}` });
const plain = (s: string) => s.replace(/\u00a0/g, " ");

describe("what is asked", () => {
  it("is the hour's words, day and time and its own id, and nothing else of it", () => {
    const h = hour("h1", "14:00", { notes: "private", category: "Learning" }), slot = slotOf(h, NOW);
    expect(slot && createInput("h1", slot)).toEqual({ title: "Write the launch post", date: DAY, time: "14:00", minutes: 60, about: { app: "dev.mini.capital", task: "h1", title: "Write the launch post" } });
    expect(openDay(DAY, 5)).toEqual({ app: "dev.mini.schedule", view: "main", params: { day: DAY, at: 5 } });
  });
  it("is only for an open hour still to come", () => {
    expect(slotOf(hour("h", "09:00"), NOW)).toBeNull();
    expect(slotOf(hour("h", "14:00", { status: "completed" }), NOW)).toBeNull();
    expect(slotOf(hour("h", "14:00", { intention: " " }), NOW)).toBeNull();
    expect(slotOf(hour("an id", "14:00"), NOW)).toBeNull();
    expect(slotOf(hour("h", "14:00", { intention: "x".repeat(300) }), NOW)?.title).toHaveLength(120);
    expect(toAsk([hour("late", "16:00"), hour("on", "09:00"), hour("over", "07:00"), hour("done", "17:00", { status: "completed" })], NOW).map((h) => h.id)).toEqual(["on", "late"]);
  });
});

describe("what comes back", () => {
  const slot = { title: "Write the launch post", start: at("14:00") };
  it("is the event, with what an Undo needs when it was made just now", () => {
    expect(readCreated({ created: true, id: "e1", version: 3 }, slot)).toEqual(link("14:00"));
    // Already there from an earlier press: the same event, never a second one.
    expect(readCreated({ created: false, id: "e1", version: 3, message: "That is already on your schedule." }, slot)).toEqual({ eventId: "e1", title: slot.title, start: slot.start, end: slot.start + H });
    for (const bad of [null, "x", { created: true }, { created: false, message: "That time has already passed." }]) expect(readCreated(bad, slot)).toBeNull();
  });
  it("puts right what is remembered: gone, moved, or put there by another window", () => {
    const hours = [hour("h1", "14:00"), hour("h2", "16:00")], links = { h1: link("14:00") };
    expect(settled(links, hours, answer(there("h1", "14:00", "15:00")), NOW)).toBe(links);
    expect(settled(links, hours, answer(), NOW)).toEqual({});
    expect(settled(links, hours, answer(there("h1", "17:00", "18:30")), NOW)).toEqual({ h1: { ...link("17:00"), end: at("18:30"), movedThere: true } });
    expect(settled({}, hours, answer(there("h2", "16:00", "17:00", "e2")), NOW)).toEqual({ h2: { eventId: "e2", title: "Write the launch post", start: at("16:00"), end: at("17:00") } });
    // No answer, half an answer, or an event that is over (never in the answer): what was known stays.
    for (const out of [null, {}, { events: [], incomplete: true }]) expect(settled(links, hours, out, NOW)).toBe(links);
    expect(settled(links, hours, answer(), at("15:30"))).toBe(links);
  });
  it("tells whether an event is still there, and says yes when it cannot tell", () => {
    expect(stillThere(answer(there("h1", "14:00", "15:00")), "h1", "e1")).toBe(true);
    expect(stillThere(answer(there("h1", "14:00", "15:00", "e2")), "h1", "e1")).toBe(false);
    expect(stillThere(null, "h1", "e1")).toBe(true);
  });
});

it("remembers it beside the hours, checked, and not for ever", () => {
  const links = { h1: link("14:00"), h2: link("10:00", { movedThere: true, version: undefined }) };
  expect(readLinks(JSON.parse(JSON.stringify(keptLinks(links))), NOW)).toEqual(JSON.parse(JSON.stringify(links)));
  expect(readLinks(keptLinks(links), NOW + 41 * 24 * H)).toEqual({});
  for (const bad of [undefined, null, 4, "x", [], { hours: [] }, { hours: { h1: null, h2: { eventId: 3 }, h3: { ...link("14:00"), end: 0 } } }]) expect(readLinks(bad, NOW)).toEqual({});
});

describe("the hour's own event", () => {
  const event = (title: string, start: string, end: string) => ({ title, start: at(start), end: at(end) });
  it("is not in the hour's way, whatever Schedule says of its title; everything else is", () => {
    const hours = [hour("h1", "14:00")], links = { h1: link("14:00") };
    const own = event("Write the launch post", "14:00", "15:00"), kept = event("", "14:00", "15:00"), other = event("Design review", "14:00", "15:00"), longer = event("Write the launch post", "14:00", "16:00");
    expect(withoutOwn([other, own], links, hours)).toEqual([other]);
    expect(withoutOwn([other, kept], links, hours)).toEqual([other]);
    expect(withoutOwn([longer], links, hours)).toEqual([longer]);
    // An hour that was taken off the plan no longer stands for its event.
    expect(withoutOwn([own], links, [])).toEqual([own]);
    expect(withoutOwn([own], {}, hours)).toEqual([own]);
  });
});

it("offers to put it there, then to open it, and to update it once the hour moved or has other words", () => {
  const h = hour("h1", "14:00");
  expect(offerFor(h, undefined, NOW)).toBe("put");
  expect(offerFor(h, link("14:00"), NOW)).toBe("open");
  expect(offerFor(hour("h1", "16:00"), link("14:00"), NOW)).toBe("update");
  expect(offerFor(hour("h1", "14:00", { intention: "Edit it" }), link("14:00"), NOW)).toBe("update");
  // Moved in Schedule, or no way to take the old one back: it is changed there.
  expect(offerFor(h, link("17:00", { movedThere: true }), NOW)).toBe("open");
  expect(offerFor(hour("h1", "16:00"), link("14:00", { version: undefined }), NOW)).toBe("open");
  expect(offerFor(hour("h1", "08:00"), undefined, NOW)).toBeNull();
  expect(offerFor(hour("h1", "08:00"), link("14:00"), NOW)).toBe("open");
});

it("says where it is, with the time when that is another one", () => {
  expect(placedWords(hour("h", "14:00"), undefined, DAY)).toBe("");
  expect(placedWords(hour("h", "14:00"), link("14:00"), DAY)).toBe("On your schedule");
  expect(plain(placedWords(hour("h", "16:00"), link("14:00"), DAY))).toBe("On your schedule at 2:00 PM");
  expect(plain(placedWords(hour("h", "14:00", { date: "2026-12-25" }), link("14:00"), DAY))).toBe("On your schedule today at 2:00 PM");
});
