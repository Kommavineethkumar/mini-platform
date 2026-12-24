import { expect, it } from "vitest";
import { dateId } from "../src/core/dates";
import { coverFor, daysId, dutyId, handOver, turnsId } from "../src/core/duties";
import type { RoomEntry } from "../src/core/teamLinks";
import { answered, mondayOf, nextOffered, showsNow, weekOf, type WeekDay } from "../src/core/teamWeek";

const HERE = Intl.DateTimeFormat().resolvedOptions().timeZone;
const at = (d: number, h = 10) => new Date(2026, 0, d, h).getTime(), NOW = at(14), MONDAY = mondayOf(NOW); // Wednesday 14 January 2026
let seq = 0;
const row = (id: string, value: unknown): RoomEntry => ({ id, value, by: "ben", at: NOW, seq: ++seq });
const P = (id: string) => ({ id, name: id[0]?.toUpperCase() + id.slice(1) });
const duty = (k: string, title: string, people: string[], o: object = {}) => row(dutyId(k), { title, people: people.map(P), every: "week", start: "2026-01-12", zone: HERE, name: "Ben", ...o });
const date = (k: string, title: string, day: string) => row(dateId(k), { title, day, name: "Ben" });
const week = (o: Partial<Parameters<typeof weekOf>[0]> = {}) => weekOf({ monday: MONDAY, now: NOW, me: "asha", duties: [], dates: [], schedule: null, ...o });
const says = (days: WeekDay[]) => Object.fromEntries(days.flatMap((d) => { const t = [...d.parts.map((p) => (p.head ? `${p.head}: ${p.text}` : p.text)), ...(d.events ? [`${d.events} events`] : [])].join("; "); return t ? [[d.day.slice(8), t]] : []; }));
const ev = (id: string, start: string, o: object = {}) => ({ id, title: id, start, kind: "meeting", ...o });

it("is Monday to Friday with today marked, and a weekend day only when something is on it", () => {
  expect(week().map((d) => [d.day, d.today, d.over])).toEqual([["2026-01-12", false, true], ["2026-01-13", false, true], ["2026-01-14", true, false], ["2026-01-15", false, false], ["2026-01-16", false, false]]);
  expect(week()[2]?.label).toBe("Today");
  expect(week({ dates: [date("a", "Move house", "2026-01-17")] }).map((d) => d.day.slice(8))).toEqual(["12", "13", "14", "15", "16", "17"]);
  // Being away, or time kept free, over a weekend is nothing on it.
  expect(week({ schedule: { events: [], away: [{ person: "Rico", from: "2026-01-15", to: "2026-01-20" }], keptFree: [{ start: "2026-01-17T00:00", end: "2026-01-18T00:00" }] } })).toHaveLength(5);
});

it("a week goes from Monday on every day of it, over a clock change and a new year too", () => {
  for (let d = 12; d <= 18; d++) expect(mondayOf(at(d, 23))).toBe(MONDAY);
  expect(mondayOf(at(19, 0))).toBe(MONDAY + 7);
  for (const [y, m, d] of [[2026, 2, 29], [2026, 9, 25], [2025, 11, 31]] as const) {
    const now = new Date(y, m, d, 9).getTime(), days = weekOf({ monday: mondayOf(now), now, me: undefined, duties: [], dates: [], schedule: null });
    expect(new Set(days.map((x) => x.day)).size).toBe(5);
    expect(new Date(`${days[0]?.day}T12:00`).getDay()).toBe(1);
  }
});

it("the next week becomes this week when it comes", () => {
  expect([null, MONDAY, MONDAY + 7, MONDAY - 7].map((k) => showsNow(k, NOW))).toEqual(["today", "this", "next", "this"]);
  expect(showsNow(MONDAY + 7, at(19))).toBe("this");
});

it("next week is offered from Friday noon until the week is over", () => {
  expect([at(14, 15), at(16, 11), at(16, 12), at(17, 9), at(18, 23), at(19, 0)].map(nextOffered)).toEqual([false, false, true, true, true, false]);
});

it("names who is away on each day, and when they are back once", () => {
  const schedule = { events: [], away: [{ person: "Rico", from: "2026-01-09", to: "2026-01-14" }, { person: "Dana", from: "2026-01-15", to: "2026-01-15" }, { person: "Asha", from: "2026-01-14", to: "2026-01-23", yours: true }] };
  expect(says(week({ schedule }))).toEqual({ 12: "Away: Rico until tomorrow", 13: "Away: Rico", 14: expect.stringMatching(/^Away: you until .*26.*, Rico$/), 15: "Away: you, Dana", 16: "Away: you" });
  const many = { events: [], away: ["Ada", "Bo", "Cy", "Di", "Ed"].map((person) => ({ person, from: "2026-01-15", to: "2026-01-15" })) };
  expect(says(week({ schedule: many }))).toEqual({ 15: "Away: Ada, Bo, Cy, 2 more" });
});

it("says whose turn a duty is on the day it changes, days somebody covers too, and nothing of days that are over", () => {
  const weekly = duty("a", "Support", ["ben", "asha"]), next = { monday: MONDAY + 7 };
  expect(says(week({ duties: [weekly] }))).toEqual({});
  expect(says(week({ duties: [weekly], ...next }))).toEqual({ 19: "Support: you" });
  expect(says(week({ duties: [weekly, row(turnsId("a"), { turns: { "2026-01-19": handOver(P("cleo"), "week") }, name: "Ben" })], ...next }))).toEqual({ 19: "Support: Cleo for you" });
  expect(says(week({ duties: [weekly, row(daysId("a"), { days: { "2026-01-15": coverFor(P("cleo"), "ben") }, name: "Ben" })] }))).toEqual({ 15: "Support: Cleo for Ben", 16: "Support: Ben" });
  expect(says(week({ duties: [duty("a", "Support", ["ben"])], ...next }))).toEqual({});
});

it("a daily duty changes on workdays, from Friday to Monday at once", () => {
  const d = duty("a", "Release", ["ben", "asha"], { every: "day", start: "2026-01-14" });
  expect(says(week({ duties: [d] }))).toEqual({ 14: "Release: Ben", 15: "Release: you", 16: "Release: Ben" });
  expect(week({ duties: [d], monday: MONDAY + 7 })).toHaveLength(5);
});

it("a change at midnight elsewhere is on the reader's own day, with their time", () => {
  const zone = "Pacific/Kiritimati", at = says(week({ duties: [duty("a", "Support", ["ben", "asha"], { zone })], monday: MONDAY })), next = says(week({ duties: [duty("a", "Support", ["ben", "asha"], { zone })], monday: MONDAY + 7 }));
  if (HERE === zone) return;
  expect(Object.values({ ...at, ...next })[0]).toMatch(/^Support: you from .*\d/);
});

it("dates of the week, over or not, and only a few by name", () => {
  const dates = [date("a", "Kick-off", "2026-01-12"), date("b", "Launch", "2026-01-16"), date("c", "Later", "2026-01-23"), row("date.x", { title: "", day: "2026-01-16" })];
  expect(says(week({ dates }))).toEqual({ 12: "Kick-off", 16: "Launch" });
  expect(says(week({ dates: ["D", "B", "A", "C"].map((t) => date(t, t, "2026-01-15")) }))).toEqual({ 15: "A, B, C, 1 more" });
});

it("time kept free of meetings, cut at midnight, and left out by an older Schedule", () => {
  const got = says(week({ schedule: { events: [], keptFree: [{ start: "2026-01-14T13:00", end: "2026-01-14T15:00" }, { start: "2026-01-15T00:00", end: "2026-01-16T00:00" }, { start: "2026-01-16T09:00", end: "no" }, null] } }));
  expect(Object.keys(got)).toEqual(["14", "15"]);
  expect(got[14]).toMatch(/^Kept free of meetings: 1?[13]:00.*–.*:00/);
  expect(got[15]).toBe("Kept free of meetings: all day");
});

it("counts shared events only, and none on days the answer may not hold", () => {
  const events = [ev("a", "2026-01-14T09:00"), ev("b", "2026-01-14T15:00"), { title: "A private event", start: "2026-01-14T16:00", busy: true }, ev("f", "2026-01-14T17:00", { kind: "focus" }), ev("c", "2026-01-15T09:00"), ev("d", "2026-01-17T09:00")];
  expect(says(week({ schedule: { events } }))).toEqual({ 14: "2 events", 15: "1 events", 17: "1 events" });
  expect(says(week({ schedule: { events: events.slice(0, 5), truncated: true } }))).toEqual({ 14: "2 events" });
  expect(says(week({ schedule: { events, incomplete: true } }))).toEqual({});
});

it("takes nothing from an answer that is refused, or has the person's own events in it", () => {
  const all = { events: [ev("a", "2026-01-14T09:00")], away: [{ person: "Rico", from: "2026-01-14", to: "2026-01-14" }], keptFree: [{ start: "2026-01-14T13:00", end: "2026-01-14T15:00" }] };
  for (const schedule of [{ ...all, private: true }, { ...all, problem: "No" }, null, {}, "x"]) { expect(says(week({ schedule }))).toEqual({}); expect(answered(schedule)).toBe(false); }
  expect(answered(all)).toBe(true);
});
