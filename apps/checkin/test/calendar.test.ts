// The days and squares of the calendar, a person's story, and the text of a range.
import { carried } from "../src/useOlderCheckins";
import { expect, it } from "vitest";
import { agreedDays, byPerson, cellsOf, dayFrom, dayIn, NO_FILTER, pageOf, rowsOf, shownDays, stepDay, type Look } from "../src/calendar";
import { stoodWords, storyOf } from "../src/calendarStory";
import { pickedText } from "../src/calendarText";
import type { Update } from "../src/core";
import { clearedId, wayKey, type RoomEntry } from "../src/openBlockers";

const BERLIN = "Europe/Berlin", HOUR = 3_600_000;
const body = (done: string, blockers = "None") => `## Completed\n${done}\n\n## Up next\nNone\n\n## Blockers\n${blockers}`;
const post = (id: string, at: string, who: string | null, text = body("- Work"), health: Update["health"] = "on_track"): Update => ({ id, createdAt: Date.parse(at), health, body: text, author: { name: who ?? "Bot", ...(who ? { id: who } : {}) } as Update["author"] });
const look = (now: string, more: Partial<Look> = {}): Look => ({ zone: BERLIN, now: Date.parse(now), today: dayIn(Date.parse(now), BERLIN), since: -Infinity, plan: { days: [1, 2, 3, 4, 5], time: "11:00", zone: BERLIN, at: 0 }, entries: [], out: { on: () => undefined }, filter: NO_FILTER, ...more });
const kinds = (posts: Update[], days: string[], l: Look, who = "u1") => cellsOf(who, posts, days, l).map(c => c.kind);

it("keeps whole days when the clocks change", () => {
  expect(dayFrom("2026-10-26", BERLIN) - dayFrom("2026-10-25", BERLIN)).toBe(25 * HOUR);
  expect(dayFrom("2026-03-30", BERLIN) - dayFrom("2026-03-29", BERLIN)).toBe(23 * HOUR);
  expect(dayIn(Date.parse("2026-10-25T22:59Z"), BERLIN)).toBe("2026-10-25");
  expect(dayIn(Date.parse("2026-10-25T23:00Z"), BERLIN)).toBe("2026-10-26");
});

it("turns pages of a week, two weeks and a month without leaving a day out", () => {
  const two = pageOf("fortnight", "2026-12-16");
  expect([two.from, two.to, two.days.length]).toEqual(["2026-12-07", "2026-12-20", 14]);
  expect(pageOf("fortnight", stepDay(two, -1)).to).toBe("2026-12-06");
  expect(pageOf("fortnight", stepDay(two, 1)).from).toBe("2026-12-21");
  const month = pageOf("month", "2027-01-31");
  expect([month.from, month.to, month.days[0], month.days.length]).toEqual(["2027-01-01", "2027-01-31", "2026-12-28", 35]);
  expect(stepDay(month, 1)).toBe("2027-02-01");
  expect(stepDay(month, -1)).toBe("2026-12-01");
  expect(pageOf("month", "2027-02-14").days).toHaveLength(28);
});

it("says that a day had no check-in only where that is known and was agreed", () => {
  const days = ["2026-12-11", "2026-12-12", "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17"], posts = [post("1", "2026-12-11T08:00Z", "u1")];
  expect(kinds(posts, days, look("2026-12-16T14:00Z"))).toEqual(["posted", "quiet", "none", "none", "open", "ahead"]);
  // The agreement is newer than the days, the person had not begun yet, or older check-ins are not loaded.
  expect(kinds(posts, days, look("2026-12-16T14:00Z", { plan: { days: [1, 2, 3, 4, 5], time: "11:00", zone: BERLIN, at: Date.parse("2026-12-15T12:00Z") } })).slice(2, 4)).toEqual(["quiet", "quiet"]);
  expect(kinds([], days, look("2026-12-16T14:00Z")).slice(2, 4)).toEqual(["quiet", "quiet"]);
  expect(kinds([], days, look("2026-12-16T14:00Z", { since: Date.parse("2026-12-15T06:00Z") })).slice(1, 4)).toEqual(["older", "older", "older"]);
});

it("counts an early check-in for the agreed day, and stands it on the day it was written", () => {
  const cells = cellsOf("u1", [post("1", "2026-12-13T17:00Z", "u1")], ["2026-12-13", "2026-12-14"], look("2026-12-16T14:00Z"));
  expect(cells.map(c => c.kind)).toEqual(["posted", "early"]);
  expect(cells[1]?.early?.id).toBe("1");
});

it("takes a word of being away only from the person it is about", () => {
  const entry = (by: string) => ({ id: "a:2026-12-15~u1", value: { kind: "away" as const, day: "2026-12-15", name: "U" }, seq: 1, by, at: 1 });
  const posts = [post("1", "2026-12-14T08:00Z", "u1")], one = (by: string) => kinds(posts, ["2026-12-15"], look("2026-12-16T14:00Z", { entries: [entry(by)] }));
  expect([one("u1"), one("u2")]).toEqual([["away"], ["none"]]);
  expect(cellsOf("u1", posts, ["2026-12-15"], look("2026-12-16T14:00Z", { out: { on: () => ({ back: "2026-12-17" }) } }))[0]).toMatchObject({ kind: "away", back: "2026-12-17" });
});

it("leaves out what nobody wrote themselves, and gives no name to a post without one", () => {
  const posts = byPerson([post("1", "2026-12-14T08:00Z", "u1"), post("2", "2026-12-14T09:00Z", null), post("3", "2026-12-14T09:00Z", "bot:x"), { ...post("4", "2026-12-14T10:00Z", "u2"), title: "Weekly check 2026-W51: fine" }], false);
  const rows = rowsOf({ posts, people: [{ id: "u9", name: "Zoe" }, { id: "boss", name: "Al", admin: true }], me: "u9", from: 0, to: Infinity, canWrite: true });
  expect(rows.map(r => r.name)).toEqual(["Zoe", "u1", "Name not given"]);
});

it("keeps the weekend once somebody checks in on it", () => {
  const { days } = pageOf("week", "2026-12-16"), l = { zone: BERLIN, plan: null, today: "2026-12-16" };
  expect(shownDays(days, new Map(), l)).toHaveLength(5);
  expect(shownDays(days, new Map([["u1", [post("1", "2026-12-19T08:00Z", "u1")]]]), l).at(-1)).toBe("2026-12-19");
  expect(agreedDays(days, { zone: BERLIN, plan: { days: [0], time: "18:00", zone: BERLIN, at: 0 } }).size).toBe(1);
});

it("tells how long something stood, that it came back, and when it cleared", () => {
  const posts = [post("1", "2026-12-07T08:00Z", "u1", body("- A", "- Test phone")), post("2", "2026-12-08T08:00Z", "u1", body("- B")), post("3", "2026-12-09T08:00Z", "u1", body("- C", "- test phone.\n- Access")), post("4", "2026-12-10T08:00Z", "u1", body("- C", "- Access"))];
  const date = (at: number) => dayIn(at, BERLIN).slice(8), story = storyOf("u1", posts, BERLIN);
  expect(story.stood.map(s => `${s.text}: ${stoodWords(s, date)}`)).toEqual([
    "Access: In 2 check-ins, from 09 to 10. Still there in the latest one.",
    "test phone.: In 2 check-ins, from 07 to 09, and it came back once. Cleared by 10.",
  ]);
  expect(story.weeks).toEqual([{ monday: "2026-12-07", lines: [{ text: "C", update: "3" }, { text: "B", update: "2" }, { text: "A", update: "1" }] }]);
  const off = (by: string): RoomEntry => ({ id: clearedId(wayKey("u1", "access")), value: { kind: "cleared", who: "u1", words: "access", name: "U" }, seq: 1, by, at: Date.parse("2026-12-11T08:00Z") });
  expect(storyOf("u1", posts, BERLIN, [off("u1")]).stood.find(s => s.words === "access")?.cleared).toEqual({ at: Date.parse("2026-12-11T08:00Z"), said: true });
  expect(storyOf("u1", posts, BERLIN, [off("u2")]).stood.find(s => s.words === "access")?.cleared).toBeNull();
});

it("writes a range as text, by day and in the order it was written", () => {
  const posts = byPerson([post("1", "2026-12-14T08:00Z", "u1", body("- One")), post("2", "2026-12-14T07:00Z", "u2", body("- Two"), "at_risk"), post("3", "2026-12-16T07:00Z", "u2")], false);
  const pick = { posts, nameOf: (id: string) => id === "u1" ? "Asha" : "Ben", from: "2026-12-14", to: "2026-12-15", zone: BERLIN, filter: NO_FILTER, alone: false };
  const md = pickedText(pick, "markdown");
  expect(md.match(/^#+ .*$/gm)?.slice(2)).toEqual(["### Ben, at risk", "#### Completed", "#### Up next", "#### Blockers", "### Asha, on track", "#### Completed", "#### Up next", "#### Blockers"]);
  expect(pickedText(pick, "text")).toContain("Ben, at risk\nCompleted\n- Two");
  expect(pickedText({ ...pick, filter: { ...NO_FILTER, health: "at_risk" } }, "text")).not.toContain("Asha");
});

it("keeps the ones that leave the newest when they are read again, and starts over after a gap", () => {
  const u = (n: number) => ({ id: `u${n}`, body: "", health: "on_track" as const, createdAt: n }), older = { list: [u(2), u(1)], end: true };
  expect(carried(older, [u(4), u(3)], [u(5), u(4)])).toEqual({ list: [u(3), u(2), u(1)], end: true });
  // 4 was taken back: it is newer than the oldest one, so it is gone and not an earlier one.
  expect(carried(older, [u(5), u(4), u(3)], [u(6), u(5), u(3)])).toBe(older);
  expect(carried(older, [u(4), u(3)], [u(9), u(8)])).toEqual({ list: [] });
});
