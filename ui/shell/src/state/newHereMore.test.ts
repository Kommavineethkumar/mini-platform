import { describe, expect, it } from "vitest";
import { eventProblem, expandEvents, type ScheduleEvent } from "../../../../apps/schedule/src/model";
import type { Thing } from "./newHere";
import { ROWS_MAX, meetingsToday, moreThings } from "./newHereMore";
import type { ChangedItem } from "./teamActivityLogic";

const NOW = new Date(2026, 5, 10, 14, 0).getTime(), H = 3_600_000;
const event = (title: string, start: number, end = start + H, more: Partial<ScheduleEvent> = {}) => ({ id: title, value: { title, start, end, kind: "meeting", color: "blue", host: { id: "u", name: "Asha" }, attendees: [], notes: "", ...more } });
const today = (...e: { id: string; value: unknown }[]) => meetingsToday(e, NOW, (v) => eventProblem(v) === null, expandEvents).map((m) => m.title);
const item = (key: string, over: Partial<ChangedItem> = {}): ChangedItem => ({ id: key, app: "dev.mini.notes", key, title: key, at: NOW, theirsAt: NOW - H, who: [{ name: "Asha", did: "started the note" }], fresh: false, yours: false, ...over });
const more = (have: Thing[], items: ChangedItem[], kept: string[] = [], can: (a: string) => boolean = () => true) => moreThings(have, [{ id: "m", title: "Catch-up", start: NOW + H, end: NOW + 2 * H }], items, new Set(kept), can, NOW, () => "Today at 3:00 PM");
const task = (n: number): Thing => ({ kind: "task", key: `t${n}`, taskId: `t${n}`, title: "T", sub: "Yours" });

describe("what else a first day has to show", () => {
  it("has the meetings that are left today, once each and soonest first", () => {
    expect(today(event("late", NOW + 5 * H), event("on now", NOW - H / 2), event("over", NOW - 3 * H), event("tomorrow", NOW + 20 * H), event("daily", NOW - 48 * H + 2 * H, NOW - 48 * H + 3 * H, { repeat: "daily" }))).toEqual(["on now", "daily", "late"]);
    expect(today(event("holiday", new Date(2026, 5, 10).getTime(), new Date(2026, 5, 11).getTime()), { id: "x", value: { title: 4 } })).toEqual([]);
  });
  it("adds one meeting and what teammates worked on last, to a few rows in all", () => {
    expect(more([], [item("a"), item("b", { theirsAt: NOW - H / 2 }), item("c", { theirsAt: NOW - 2 * H })]).map((t) => [t.title, t.sub])).toEqual([["Catch-up", "The team meets today at 3:00 PM"], ["b", "Asha started the note"], ["a", "Asha started the note"]]);
    expect(more([1, 2, 3].map(task), [item("a")])).toHaveLength(ROWS_MAX - 3);
    expect(more([1, 2, 3, 4].map(task), [item("a")])).toEqual([]);
  });
  it("leaves out what has a row already, what is only theirs, what is old and what cannot be opened", () => {
    const some = [item("a"), item("mine", { theirsAt: undefined }), item("old", { theirsAt: NOW - 40 * 24 * H }), item("t", { app: "dev.mini.teamboard" }), item("e", { app: "dev.mini.schedule" })];
    expect(more([{ kind: "hello", key: "h", eventId: "m", title: "", sub: "" }], some, ["dev.mini.notes a"])).toEqual([]);
    expect(more([], [item("a")], [], () => false)).toEqual([]);
  });
});
