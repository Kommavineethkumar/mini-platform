// "Copy a week's plan" (weekText.ts): what of a week is ticked, and the words that are copied.
import { expect, it } from "vitest";
import type { Occurrence, ScheduleEvent } from "../src/model";
import { lineWhen, linesOf, weekText } from "../src/weekText";

// The week of Monday 5 February 2024.
const on = (d: number, h = 0, m = 0) => new Date(2024, 1, d, h, m).getTime();
const now = on(6, 9);
const host = { id: "u1", name: "Rico" };
const at = (eventId: string, title: string, start: number, end: number, o: Partial<Omit<Occurrence, "value">> & { value?: Partial<ScheduleEvent> } = {}): Occurrence =>
  ({ id: `${eventId}/${start}`, eventId, day: "", repeating: false, private: false, readOnly: false, ...o, value: { title, kind: "meeting", start, end, host, attendees: [], notes: "a secret", link: "https://example.com/x", ...o.value } });
const text = (all: Occurrence[], busyOnly = false) => weekText({ lines: linesOf(all), first: on(5), now, hour12: true, busyOnly });

it("lists a repeating event once, with its days", () => {
  const lines = linesOf([at("s", "Standup", on(7, 9), on(7, 9, 15)), at("s", "Standup", on(5, 9), on(5, 9, 15)), at("t", "Trip", on(8), on(10)), at("s", "Standup", on(6, 9), on(6, 9, 15), { private: true })]);
  expect(lines.map((l) => [l.title, lineWhen(l, true), l.onlyMe])).toEqual([["Standup", "Mon, Wed, 9 – 9:15 AM", false], ["Standup", "Tue, 9 – 9:15 AM", true], ["Trip", "Thu – Fri, all day", false]]);
});

it("says each day that has something, whole days first, and nothing of notes, links or people", () => {
  const said = text([at("a", "Review", on(6, 14), on(6, 15, 30)), at("t", "Trip", on(6), on(8)), at("n", "Night train", on(8, 22), on(9, 6))]);
  expect(said).toBe("My week, Feb 5 – 11\n\nTue, Feb 6\n- All day: Trip\n- 2 – 3:30 PM: Review\n\nWed, Feb 7\n- All day: Trip\n\nThu, Feb 8\n- 10 PM – 12 AM: Night train\n\nFri, Feb 9\n- 12 – 6 AM: Night train");
});

it("says only when, with what overlaps as one time", () => {
  const said = text([at("a", "Review", on(6, 14), on(6, 15)), at("b", "Bank", on(6, 14, 30), on(6, 16)), at("c", "Gym", on(6, 18), on(6, 19)), at("t", "Trip", on(7), on(8)), at("d", "Lunch", on(7, 12), on(7, 13))], true);
  expect(said).toBe("When I am busy, Feb 5 – 11\n\nTue, Feb 6\n- Busy 2 – 4 PM\n- Busy 6 – 7 PM\n\nWed, Feb 7\n- Busy all day");
});

it("knows a birthday, and has no words for a week with nothing", () => {
  expect(linesOf([at("b", "Mum's birthday", on(6), on(7), { value: { repeat: "yearly" } }), at("d", "Day off", on(7), on(8))]).map((l) => l.birthday)).toEqual([true, false]);
  expect(text([])).toBe("");
});
