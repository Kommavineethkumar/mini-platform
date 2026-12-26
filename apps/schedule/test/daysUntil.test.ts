import { describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import { redactWidgetOutput } from "@mini/types/redaction";
import manifest from "../manifest.json";
import { DAYS_ROWS, daysChoices, daysUntilWidget } from "../src/daysUntil";
import type { Person, ScheduleEvent, Stored } from "../src/model";
import { calendarChoices, chosenEvents, nextWidget } from "../src/widgets";

// Sunday 27 December 2026, at nine in the morning.
const NOW = new Date(2026, 11, 27, 9).getTime();
const day = (y: number, m: number, d: number) => new Date(y, m - 1, d).getTime();
const rico: Person = { id: "u1", name: "Rico" };
const whole = (id: string, title: string, start: number, end: number, more: Partial<ScheduleEvent> = {}, isPrivate = false): Stored =>
  ({ id, value: { title, kind: "meeting", start, end, host: rico, attendees: [], ...more }, private: isPrivate, readOnly: true });
const goa = whole("goa", "Trip to Goa", day(2027, 1, 8), day(2027, 1, 15));
const mum = whole("mum", "Mum's birthday", day(1960, 2, 2), day(1960, 2, 3), { repeat: "yearly" }, true);
const rows = (events: Stored[], now = NOW) => { const w = daysUntilWidget(events, now); expect(checkWidgetData(w)).toBeNull(); expect(w.glance?.text?.length ?? 0).toBeLessThanOrEqual(24); return w; };

describe("Days until", () => {
  it("counts the days to a trip and to the next birthday, soonest first", () => {
    const w = rows([mum, goa]);
    expect(w).toMatchObject({ value: 12, subtitle: "days to go", glance: { text: "12 days to go" } });
    expect(w.items?.map((i) => [i.title, i.subtitle, i.badge])).toEqual([["Trip to Goa", "Fri 8 to Thu 14 Jan 2027", "12 days"], ["Mum's birthday", "Tue 2 Feb 2027", "37 days"]]);
    expect(w.items?.[1]?.open).toEqual({ app: "dev.mini.schedule", view: "main", params: { eventId: "mum", day: "2027-02-02" } });
  });
  it("says tomorrow and today, and is done with what has begun", () => {
    expect(rows([goa], day(2027, 1, 7))).toMatchObject({ value: 1, subtitle: "day to go", glance: { text: "Tomorrow" }, items: [{ subtitle: "Fri 8 to Thu 14 Jan", badge: "Tomorrow" }] });
    expect(rows([goa], day(2027, 1, 8) + 3600_000)).toMatchObject({ value: "Today", subtitle: "Fri 8 Jan", glance: { text: "Today" }, items: [{ badge: "Today" }] });
    expect(rows([goa], day(2027, 1, 9)).kind).toBe("empty");
  });
  it("leaves out meetings and whole days that come round every week, which Up next has or nobody counts down to", () => {
    const meeting = whole("m", "Design review", day(2027, 1, 4) + 9 * 3600_000, day(2027, 1, 4) + 10 * 3600_000);
    const off = whole("o", "Day off", day(2027, 1, 1), day(2027, 1, 2), { repeat: "weekly" });
    expect(rows([meeting, off])).toMatchObject({ kind: "empty", glance: { text: "Nothing ahead" } });
    // The other way round: with a full week, Up next has no room for the trip that this widget is about.
    const busy = [1, 2, 3, 4].map((n) => whole(`b${n}`, `Meeting ${n}`, NOW + n * 3600_000, NOW + n * 3600_000 + 60_000));
    expect(nextWidget([...busy, goa], NOW).items?.map((i) => i.title)).not.toContain("Trip to Goa");
    expect(rows([...busy, goa]).items?.map((i) => i.title)).toEqual(["Trip to Goa"]);
  });
  it("shows a few rows, and keeps a title only this person sees off a locked or shared screen", () => {
    const many = Array.from({ length: 9 }, (_, i) => whole(`e${i}`, `Day ${i}`, day(2027, 3, 1 + i), day(2027, 3, 2 + i)));
    expect(rows(many).items).toHaveLength(DAYS_ROWS);
    for (const ctx of [{ locked: true }, { presenting: true }, { surface: "topbar" as const }]) expect(JSON.stringify(redactWidgetOutput(rows([mum, goa]), "private", ctx))).not.toContain("birthday");
  });
  it("is in the manifest with a preview Mini can draw", () => {
    const w = manifest.widgets.find((x) => x.id === "days");
    expect(w).toMatchObject({ action: "schedule.widget.days.v1", needs: ["storage.kv"], privacy: "private" });
    expect(checkWidgetData(w?.preview)).toBeNull();
  });
});

describe("choosing what they show", () => {
  it("counts down to the chosen event, and says when it is over or deleted", () => {
    const w = daysUntilWidget([goa, mum], NOW, "mum");
    expect(checkWidgetData(w)).toBeNull();
    expect(w).toMatchObject({ value: 37, chosen: { text: "Mum's birthday" }, items: [{ title: "Mum's birthday" }] });
    expect(w.items).toHaveLength(1);
    expect(JSON.stringify(redactWidgetOutput(w, "private", { presenting: true }))).not.toContain("birthday");
    expect(daysUntilWidget([goa], NOW, "mum")).toMatchObject({ value: 12, chosen: { gone: "event" }, items: [{ title: "Trip to Goa" }] });
    expect(daysUntilWidget([goa, mum], day(2027, 1, 9), "goa").chosen).toEqual({ gone: "event" });
    expect(daysUntilWidget([goa], NOW).chosen).toBeUndefined();
  });
  it("offers each day ahead once, soonest first", () => {
    const yearly = whole("ny", "New year", day(2027, 1, 1), day(2027, 1, 2), { repeat: "yearly" });
    expect(daysChoices([mum, goa, yearly], NOW)).toEqual([{ value: "ny", label: "New year", hint: "In 5 days" }, { value: "goa", label: "Trip to Goa", hint: "In 12 days" }, { value: "mum", label: "Mum's birthday", hint: "In 37 days" }]);
  });
  it("Up next: one of a team's two calendars, and without whole days", () => {
    const team = { account: "a", org: "o", workspace: "a/ws_1" };
    const review = whole("r", "Review", NOW + 3600_000, NOW + 7200_000), dentist = whole("d", "Dentist", NOW + 3600_000, NOW + 7200_000, {}, true);
    expect(calendarChoices({ workspace: "local:w" })).toEqual([]);
    expect(calendarChoices(team).map((c) => c.value)).toEqual(["mine", "shared"]);
    expect(chosenEvents([review, dentist], { calendar: "mine" }, team)).toEqual({ events: [dentist], chosen: { text: "Only me" } });
    expect(chosenEvents([review, dentist], { calendar: "shared" }, team).events).toEqual([review]);
    // The choice was made in a team's workspace: in a personal one there is one calendar, and it all shows.
    expect(chosenEvents([review, dentist], { calendar: "shared" }, { workspace: "local:w" })).toEqual({ events: [review, dentist] });
    expect(chosenEvents([review, goa], { wholeDays: false }, team)).toEqual({ events: [review] });
  });
});
