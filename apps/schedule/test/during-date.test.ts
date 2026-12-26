// A trip and the events on its days (duringDate.ts): what is said while a time is chosen, and what the menu on the trip lists.
import { expect, it } from "vitest";
import { SHOWN, awayDraft, duringSaid, eventsDuring } from "../src/duringDate";
import { eventOf } from "../src/form";
import { expandEvents, type ScheduleEvent, type Span, type Stored } from "../src/model";
import type { OverlayItem } from "../src/overlays";

const at = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const item = (o: Partial<OverlayItem> = {}): OverlayItem => ({ id: "app:dev.mini.trips:t1", source: "app", from: "Trips", title: "Tuscany", day: "2024-02-07", until: "2024-02-10", open: { app: "dev.mini.trips", view: "main" }, ...o });
const FLIGHT = item({ id: "f", title: "LH 1862", until: undefined, start: at(7, 9, 40), end: at(7, 11, 10) });
const said = (from: number, to: number, items = [item()], own?: string) => duringSaid({ start: from, end: to }, items, false, own);

it("says a trip the time falls on, and nothing around it", () => {
  expect(said(at(8, 10), at(8, 11))).toBe("This is during Tuscany in Trips, until Sat, Feb 10.");
  expect(said(at(10, 10), at(10, 11))).toBe("This is on the last day of Tuscany in Trips.");
  expect([said(at(6, 10), at(6, 11)), said(at(11, 0), at(11, 1))]).toEqual([null, null]);
  // One that ends at midnight is not on the next day; one that runs into the trip is.
  expect(said(at(6, 22), at(7, 0))).toBeNull();
  expect(said(at(6, 22), at(7, 1))).toContain("during Tuscany");
  expect(said(at(8, 10), at(8, 11), [item(), item({ title: "Team week", from: "Portal" })])).toBe("This is during Tuscany in Trips, until Sat, Feb 10, and 1 more.");
});

it("says what has an hour of its own only when the hours meet", () => {
  expect(said(at(7, 11), at(7, 12), [FLIGHT, item()])).toBe("You have LH 1862 in Trips then, 09:40 – 11:10. This is during Tuscany in Trips, until Sat, Feb 10.");
  expect(said(at(7, 11, 10), at(7, 12), [FLIGHT])).toBeNull();
});

it("has no word for a bill, a chore, a birthday or a task on that day, nor for the trip the time is for", () => {
  expect(said(at(8, 10), at(8, 11), [item({ title: "Rent", day: "2024-02-08", until: undefined }), item({ source: "board", title: "Ship it" })])).toBeNull();
  expect(said(at(8, 10), at(8, 11), [item()], "Tuscany")).toBeNull();
});

const me = { id: "me", name: "Me" };
const ev = (id: string, d: number, h: number, more: Partial<ScheduleEvent> = {}): Stored => ({ id, seq: 1, private: false, readOnly: false, value: { title: id, start: at(d, h), end: at(d, h + 1), notes: "", host: me, attendees: [], repeat: "none", ...more } as ScheduleEvent } as Stored);
const find = (list: Stored[]) => (s: Span) => expandEvents(list, s);
const names = (r: { shown: { value: { title: string } }[]; more: number }) => [r.shown.map((o) => o.value.title), r.more];

it("lists the events on its days once each, soonest first, from now on", () => {
  const list = [ev("After", 11, 9), ev("Review", 9, 9), ev("Stand-up", 5, 9, { repeat: "daily" }), ev("Before", 6, 9)];
  expect(names(eventsDuring(item(), find(list), at(5, 7)))).toEqual([["Stand-up", "Review"], 0]);
  expect(eventsDuring(item(), find(list), at(5, 7)).shown[0]?.day).toBe("2024-02-07");
  expect(eventsDuring(item(), find(list), at(9, 12)).shown.map((o) => [o.value.title, o.day])).toEqual([["Stand-up", "2024-02-10"]]);
  expect(names(eventsDuring(item(), find(list), at(11, 7)))).toEqual([[], 0]);
  expect(names(eventsDuring(item({ until: undefined }), find(list), at(5, 7)))).toEqual([[], 0]);
});

it("shows a few and counts the rest", () => {
  const list = (n: number) => Array.from({ length: n }, (_, i) => ev(`E${i}`, 8, 8 + i));
  expect(names(eventsDuring(item(), find(list(SHOWN + 1)), at(5, 7)))).toEqual([["E0", "E1", "E2", "E3"], 0]);
  expect(names(eventsDuring(item(), find(list(SHOWN + 3)), at(5, 7)))).toEqual([["E0", "E1", "E2"], 3]);
});

it("fills in an Away event for the days that are left, with no word of the trip", () => {
  const draft = awayDraft(item(), [], at(5, 7));
  expect(draft).toMatchObject({ title: "Away", date: "2024-02-07", lastDay: "2024-02-10", visibility: "everyone", notes: "", people: "", link: "" });
  expect(draft).not.toHaveProperty("from");
  expect(awayDraft(item(), [], at(9, 12))).toMatchObject({ date: "2024-02-09", lastDay: "2024-02-10" });
  const event = draft && eventOf(draft, me, []);
  expect(event).toMatchObject({ start: at(7, 0), end: at(11, 0) });
});

it("offers none when it is said already, the trip is over, or it is longer than an event may be", () => {
  const whole = (a: number, b: number) => ({ start: at(a, 0), end: at(b, 0) });
  expect(awayDraft(item(), [whole(7, 11)], at(5, 7))).toBeNull();
  expect(awayDraft(item(), [whole(7, 10), { start: at(1, 9), end: at(12, 9) }], at(5, 7))).not.toBeNull();
  expect(awayDraft(item(), [], at(11, 0))).toBeNull();
  expect(awayDraft(item({ until: "2024-12-31" }), [], at(5, 7))).toBeNull();
  expect(awayDraft(item({ until: undefined }), [], at(5, 7))).toBeNull();
});
