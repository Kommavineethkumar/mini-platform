// What counts up and starts again: the times that are kept, and how this one stands beside them.
import { expect, it } from "vitest";
import { newCountdown, restarted, rowOf } from "../src/core";
import { RUNS_MAX, runsOf, standingOf } from "../src/runs";
import { marksOf } from "../src/way";

const NOW = new Date(2026, 11, 24, 10).getTime(), TODAY = "2026-12-24";
const cut = () => newCountdown("c", { name: "Haircut", date: "2026-10-01", up: true, time: "09:00", note: "Short" }, TODAY);

it("keeps the time that ends and counts from the new day, with everything else as it was", () => {
  const once = restarted(cut(), "2026-11-10", "On holiday", NOW), twice = restarted(once, undefined, undefined, NOW);
  expect(once).toEqual({ v: 1, id: "c", name: "Haircut", date: "2026-11-10", up: true, note: "Short", runs: [{ from: "2026-10-01", to: "2026-11-10", note: "On holiday" }] });
  expect(twice.runs).toHaveLength(2); expect(rowOf(twice, NOW)).toMatchObject({ group: "since", count: "Today" });
});
it("says why it cannot start again", () => {
  const again = (on: string) => () => restarted(cut(), on, undefined, NOW);
  expect(again("2026-12-25")).toThrow("has not come yet"); expect(again("2026-10-01")).toThrow("counts from that day already"); expect(again("2026-09-01")).toThrow("Give a day after that"); expect(again("2026-02-30")).toThrow("does not exist");
  expect(() => restarted(newCountdown("c", { name: "Exam", date: "2027-03-14" }, TODAY), undefined, undefined, NOW)).toThrow("does not count up");
});
it("stands beside the times before: on the way to the longest, as long, and past it", () => {
  const at = (date: string, weekdays?: boolean) => standingOf({ date, weekdays, runs: [{ from: "2026-10-01", to: "2026-10-31" }, { from: "2026-10-31", to: "2026-11-10" }] }, TODAY);
  expect(at("2026-12-04")).toEqual({ now: 20, best: 30, average: 20, times: 3, day: "2027-01-03", line: "10 days until your longest, 30 days" });
  expect(at("2026-11-24")).toMatchObject({ line: "As long as your longest, 30 days" }); expect(at("2026-11-23")).toMatchObject({ line: "Your longest so far, past 30 days" });
  expect(at("2026-12-04", true)).toMatchObject({ now: 14, best: 21, line: "7 working days until your longest, 21 working days" }); expect(at("2026-12-04", true)?.day).toBeUndefined();
  expect(standingOf({ date: "2026-12-04" }, TODAY)).toBeNull();
});
it("puts the longest on the way", () => {
  const r = rowOf(restarted(cut(), "2026-12-20", undefined, NOW), NOW);
  expect(marksOf(r, TODAY)).toContainEqual({ key: "~best", day: "2027-03-10", text: "Your longest, 80 days", past: false });
});
it("reads only what is a time, the first one first, and keeps the longest when there are too many", () => {
  expect(runsOf([{ from: "2026-02-01", to: "2026-03-01" }, { from: "2026-01-01", to: "2026-01-05", note: " a  b " }, { from: "2026-05-01", to: "2026-04-01" }, null, "x"])).toEqual([{ from: "2026-01-01", to: "2026-01-05", note: "a b" }, { from: "2026-02-01", to: "2026-03-01" }]);
  const long = { from: "2010-01-01", to: "2012-01-01" }, many = Array.from({ length: 60 }, (_, i) => ({ from: `20${String(20 + Math.floor(i / 12))}-${String((i % 12) + 1).padStart(2, "0")}-01`, to: `20${String(20 + Math.floor(i / 12))}-${String((i % 12) + 1).padStart(2, "0")}-20` }));
  const kept = runsOf([long, ...many]); expect(kept).toHaveLength(RUNS_MAX); expect(kept[0]).toEqual(long); expect(kept.at(-1)).toEqual(many.at(-1));
});
