// The moments a countdown can remind of, and what Mini is asked for.
import { expect, it } from "vitest";
import { nextMoment } from "@mini/types/reminderDays";
import { newCountdown, rowOf, type Fields } from "../src/core";
import { chancesOf, nameFor, ownChance, setReminders } from "../src/remind";

const NOW = new Date(2026, 11, 24, 10).getTime(), TODAY = "2026-12-24";
const row = (f: Fields) => rowOf(newCountdown("c1", { name: "Exam", ...f }, TODAY), NOW);
const keys = (f: Fields, time = "09:00") => chancesOf(row(f), TODAY, time, NOW).map((c) => [c.key, c.day]);

it("offers what is still ahead, from a month before to the day", () => {
  expect(keys({ date: "2027-03-14" })).toEqual([["month", "2027-02-14"], ["week", "2027-03-07"], ["eve", "2027-03-13"], ["day", "2027-03-14"]]);
  // Nine o'clock is over today, and the day before was yesterday.
  expect(keys({ date: "2026-12-25" })).toEqual([["day", "2026-12-25"]]); expect(keys({ date: "2026-12-25" }, "18:00")).toEqual([["eve", "2026-12-24"], ["day", "2026-12-25"]]);
  expect(keys({ date: "2020-01-01" })).toEqual([]); expect(keys({ date: "2029-01-01" })).toEqual([]);
});
it("goes by the time of what it counts to", () => {
  expect(keys({ date: "2026-12-26", time: "08:00" })).toEqual([["eve", "2026-12-25"], ["hour", "2026-12-26"]]);
  const all = chancesOf(row({ date: "2026-12-26", time: "19:30" }), TODAY, "09:00", NOW); expect(all.map((c) => c.key)).toEqual(["eve", "day", "hour"]); expect(new Date(all[2]?.at ?? 0).getHours()).toBe(18);
});
it("knows the steps that are to do, and the next round numbers of what counts up", () => {
  expect(chancesOf(row({ date: "2027-01-10", steps: [{ id: "a", text: "Study", date: "2027-01-02" }, { id: "b", text: "Done", date: "2027-01-03", done: true }, { id: "c", text: "Some day" }] }), TODAY, "09:00", NOW).map((c) => c.said)).toEqual(["Exam: Study", "Exam is in a week", "Exam is tomorrow", "Exam is today"]);
  expect(chancesOf(row({ date: "2026-12-01", up: true }), TODAY, "09:00", NOW).map((c) => c.said)).toEqual(["Exam: 1 month today", "Exam: 3 months today"]);
});
it("takes a day of one's own within a year", () => {
  const r = row({ date: "2029-01-01" }); expect(ownChance(r, TODAY, "2027-05-01", "08:30", NOW)).toMatchObject({ key: "o2027-05-01", said: "Exam" }); for (const day of ["", "2026-12-24", "2028-01-01"]) expect(ownChance(r, TODAY, day, "08:30", NOW)).toBeNull();
});
it("asks once for each, by a name of its own, and again every week, month or year", async () => {
  const ask = async (f: Fields, again: boolean, only: string) => { const sent: Record<string, unknown>[] = []; const r = row(f); await setReminders(async (_, i) => { sent.push(i as Record<string, unknown>); return { status: "ok", output: { id: "x", nextAt: 5 } }; }, r, "dev.mini.countdowns", "ws", chancesOf(r, TODAY, "09:00", NOW).filter((c) => c.key === only), again, () => {}); return sent[0] ?? {}; };
  const once = await ask({ date: "2027-03-14" }, true, "eve"); expect(once).toMatchObject({ id: "cd.c1.eve", text: "Exam is tomorrow", about: { app: "dev.mini.countdowns", params: { countdown: "c1" }, workspace: "ws" } }); expect(String(once.at)).toMatch(/^2027-03-13T09:00:00/); expect(once).not.toHaveProperty("repeats");
  expect(await ask({ date: "1990-01-09", yearly: true }, true, "eve")).toMatchObject({ repeats: "year", timeZone: expect.any(String) }); expect(await ask({ date: "1990-01-09", yearly: true }, false, "eve")).not.toHaveProperty("repeats");
  // 29 February comes on the 28th in most years, and on its own day in a leap year; the day before it moves with it, and comes once.
  const leap = await ask({ date: "1996-02-29", yearly: true }, true, "day"); expect(leap).toMatchObject({ repeats: "year", day: 29 }); expect(String(leap.at)).toMatch(/^2027-02-28T09:00:00/);
  expect(new Date(nextMoment(Date.parse(String(leap.at)), "year", String(leap.timeZone), new Date(2027, 11, 1).getTime(), leap.day as number)).getDate()).toBe(29);
  for (const [date, key] of [["1996-02-29", "eve"], ["1996-03-01", "eve"], ["1996-03-05", "week"]] as const) expect(await ask({ date, yearly: true }, true, key), date).not.toHaveProperty("repeats");
  expect(await ask({ date: "1996-03-05", yearly: true }, true, "eve")).toMatchObject({ repeats: "year" }); expect(await ask({ date: "1996-03-31", yearly: true }, true, "month")).toMatchObject({ repeats: "year", day: 31 });
  expect(await ask({ date: "2026-10-31", every: "month" }, true, "day")).toMatchObject({ repeats: "month", day: 31 }); expect(await ask({ date: "2026-10-31", every: "month" }, true, "eve")).not.toHaveProperty("repeats");
  const weekly = await ask({ date: "2026-12-29", every: "week" }, true, "day"); expect(weekly).toMatchObject({ every: "7d" }); expect(String(weekly.starts)).toMatch(/^2026-12-29T09:00:00/); expect(weekly).not.toHaveProperty("at");
  expect(nameFor("a b/ü", "x".repeat(60))).toMatch(/^cd\.ab\.x{34}$/);
});
