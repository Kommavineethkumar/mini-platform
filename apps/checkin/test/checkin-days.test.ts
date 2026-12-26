// When a check-in day is, on whose clock, and what may be kept about it.
import { expect, it } from "vitest";
import { awayId, byWords, clock, dayNow, daysProblem, daysWords, KEY, nextWords, outdated, planIn, postedId, reminderEntry, samePlan, showsFrom, type DaysEntry, type Plan } from "../src/checkinDays";
import { dueNow, ownEntry } from "../src/remindMe";
import { wallClock } from "../src/zone";

const at = (iso: string) => Date.parse(iso), HOUR = 3_600_000, DAY = 24 * HOUR;
const berlin = (days: number[], time = "11:00"): Plan => ({ days, time, zone: "Europe/Berlin" });
const iso = (t: number) => new Date(t).toISOString().slice(0, 16);

it("finds the day that is on, or the next one, on the clock of whoever set it", () => {
  const p = berlin([1, 4]); // Monday and Thursday; 14 December 2026 is a Monday
  expect(dayNow(p, at("2026-12-14T09:00Z"))).toMatchObject({ day: "2026-12-14", by: at("2026-12-14T10:00Z") });
  // Still that day after the time has passed, until midnight in Berlin.
  expect(dayNow(p, at("2026-12-14T22:59Z")).day).toBe("2026-12-14");
  expect(dayNow(p, at("2026-12-14T23:00Z")).day).toBe("2026-12-17");
  // One day a week: a week on.
  expect(dayNow(berlin([1]), at("2026-12-14T23:00Z")).day).toBe("2026-12-21");
});

it("keeps 11:00 at 11:00 when the clocks change, in both directions", () => {
  const p = berlin([0, 1]);
  // Clocks go forward on Sunday 28 March 2027 and back on Sunday 31 October 2027.
  expect(iso(dayNow(berlin([6]), at("2027-03-27T05:00Z")).by)).toBe("2027-03-27T10:00");
  const spring = dayNow(p, at("2027-03-28T05:00Z")), autumn = dayNow(p, at("2027-10-31T05:00Z"));
  expect(iso(spring.by)).toBe("2027-03-28T09:00");
  expect((spring.to - spring.from) / HOUR).toBe(23);
  expect(iso(autumn.by)).toBe("2027-10-31T10:00");
  expect((autumn.to - autumn.from) / HOUR).toBe(25);
  expect(iso(dayNow(berlin([6]), at("2027-10-30T05:00Z")).by)).toBe("2027-10-30T09:00");
  // A time the clocks skip is the moment they jump to, and still on that day.
  const skipped = dayNow(berlin([0], "02:30"), at("2027-03-28T00:00Z"));
  expect(skipped.day).toBe("2027-03-28");
  expect(skipped.by).toBeGreaterThan(skipped.from);
  expect(skipped.by).toBeLessThan(skipped.to);
});

it("is another weekday for a teammate far away, and is said so", () => {
  const p = berlin([1], "01:00"), now = at("2026-12-13T12:00Z"), by = dayNow(p, now).by; // Monday 01:00 in Berlin
  expect(iso(by)).toBe("2026-12-14T00:00");
  expect(planIn(p, "America/New_York", now)).toEqual({ days: [0], time: "19:00", zone: "America/New_York" });
  expect(planIn(p, "Asia/Tokyo", now)).toEqual({ days: [1], time: "09:00", zone: "Asia/Tokyo" });
  expect(planIn(berlin([0, 3], "20:00"), "Asia/Tokyo", now)).toEqual({ days: [1, 4], time: "04:00", zone: "Asia/Tokyo" });
  expect(nextWords(by, "America/New_York", now)).toBe(`today by ${clock(by, "America/New_York")}`);
  expect(nextWords(by, "Europe/Berlin", now)).toMatch(/^tomorrow by /);
  expect(byWords(by, "Europe/Berlin", now)).toMatch(/ tomorrow$/);
  expect(byWords(by, "Europe/Berlin", now - 3 * DAY)).toMatch(/ on Monday$/);
  // Read back in the zone it was set in, it is what was set.
  expect(samePlan(planIn(p, "Europe/Berlin", now), p)).toBe(true);
});

it("counts a check-in from a day before the time, and never one twice", () => {
  // Alone in the week: 24 hours before.
  const monday = dayNow(berlin([1]), at("2026-12-14T09:00Z"));
  expect(iso(monday.opens)).toBe("2026-12-13T10:00");
  // The day before is a check-in day too: only once that one is over.
  const tuesday = dayNow(berlin([1, 2]), at("2026-12-15T09:00Z"));
  expect(tuesday.opens).toBe(dayNow(berlin([1, 2]), at("2026-12-14T09:00Z")).to);
  // Late in the evening: the whole day counts.
  const late = dayNow(berlin([1], "23:30"), at("2026-12-14T09:00Z"));
  expect(late.opens).toBeLessThanOrEqual(late.from);
  // For a week of any plan, no two days overlap.
  for (const days of [[0, 1, 2, 3, 4, 5, 6], [1, 3, 5], [6], [0, 6]]) for (const time of ["00:00", "11:00", "23:59"]) {
    let day = dayNow(berlin(days, time), at("2027-03-20T12:00Z"));
    for (let i = 0; i < 10; i++) { const next = dayNow(berlin(days, time), day.to); expect(next.opens).toBeGreaterThanOrEqual(day.to); expect(next.from).toBeGreaterThanOrEqual(day.to); day = next; }
  }
});

it("shows a day as today's in the morning of whoever is further east", () => {
  const p = berlin([1]), day = dayNow(p, at("2026-12-14T09:00Z"));
  expect(showsFrom(day, "Europe/Berlin")).toBe(day.from);
  expect(iso(showsFrom(day, "Asia/Tokyo"))).toBe("2026-12-13T15:00");
  expect(showsFrom(day, "America/Los_Angeles")).toBe(day.from);
  // Never before a check-in would count.
  expect(showsFrom(day, "Pacific/Kiritimati")).toBeGreaterThanOrEqual(day.opens);
});

it("sets the reminder half an hour before, across midnight and across a change of the clocks", () => {
  expect(reminderEntry(berlin([1, 4]), at("2026-12-14T05:00Z"))).toEqual({ daily: "10:30", days: [1, 4], tzOffsetMinutes: 60 });
  expect(reminderEntry(berlin([1], "00:10"), at("2026-12-12T05:00Z"))).toEqual({ daily: "23:40", days: [0], tzOffsetMinutes: 60 });
  // Already past half an hour before on the last winter day: the next one is on summer time.
  expect(reminderEntry(berlin([0, 6]), at("2027-03-27T09:29Z")).tzOffsetMinutes).toBe(60);
  expect(reminderEntry(berlin([0, 6]), at("2027-03-27T09:30Z")).tzOffsetMinutes).toBe(120);
  // Whatever the plan, the host's timer rings exactly half an hour before the next one.
  for (const zone of ["Asia/Kolkata", "America/St_Johns", "Pacific/Auckland"]) for (const time of ["00:00", "00:29", "09:15"]) {
    const p = { days: [2, 5], time, zone }, now = at("2026-12-14T05:00Z"), e = reminderEntry(p, now), rings = new Date(dayNow(p, now).by - 30 * 60_000 + e.tzOffsetMinutes * 60_000);
    expect(e.daily).toBe(rings.toISOString().slice(11, 16));
    expect(e.days).toContain(rings.getUTCDay());
  }
});

it("names the days from Monday on", () => {
  expect(daysWords([0, 1, 4])).toBe("Monday, Thursday and Sunday");
  expect(daysWords([3])).toBe("Wednesday");
  expect(daysWords([1, 2, 3, 4, 5])).toBe("every weekday");
  expect(daysWords([0, 1, 2, 3, 4, 5, 6])).toBe("every day");
});

it("refuses whatever is not an agreement, a person's own day off or a newest check-in", () => {
  const ok = { kind: "days", days: [1, 4], time: "11:00", zone: "Europe/Berlin", name: "Asha" };
  expect(daysProblem(KEY, ok)).toBeNull();
  for (const bad of [null, "x", {}, { ...ok, days: [] }, { ...ok, days: [4, 1] }, { ...ok, days: [1, 1] }, { ...ok, days: [7] }, { ...ok, days: [1.5] }, { ...ok, time: "24:00" }, { ...ok, time: "9:00" }, { ...ok, zone: "Mars/Base" }, { ...ok, zone: 3 }, { ...ok, name: "x".repeat(81) }]) expect(daysProblem(KEY, bad)).toBeTruthy();
  expect(daysProblem("other", ok)).toBeTruthy();
  expect(daysProblem(awayId("2026-12-14", "u1"), { kind: "away", day: "2026-12-14", name: "" })).toBeNull();
  expect(daysProblem(awayId("2026-12-15", "u1"), { kind: "away", day: "2026-12-14", name: "" })).toBeTruthy();
  expect(daysProblem(awayId("2026-12-14", ""), { kind: "away", day: "2026-12-14", name: "" })).toBeTruthy();
  expect(daysProblem(awayId("2026-13-40", "u1"), { kind: "away", day: "2026-13-40", name: "" })).toBeTruthy();
  expect(daysProblem(postedId("u1"), { kind: "posted", id: "c1", at: 5 })).toBeNull();
  expect(daysProblem(postedId("u1"), { kind: "posted", id: "c1", at: NaN })).toBeTruthy();
});

it("reminds at one's own time once a day, also around the days the clocks change", () => {
  /** What the person sees after `from`: the host rings by the fixed distance it was given last, and each ring sets it again. */
  const shown = (time: string, from: string, times: number, days = [0, 1, 2, 3, 4, 5, 6]): string[] => {
    const plan: Plan = { days, time, zone: "America/New_York" }, out: string[] = [];
    for (let now = at(from), i = 0; i < times; i++) {
      const e = ownEntry(plan, now), [h = 0, m = 0] = e.daily.split(":").map(Number), off = e.tzOffsetMinutes * 60_000;
      let next = Math.floor((now + off) / DAY) * DAY + h * HOUR + m * 60_000 - off;
      while (next <= now || !e.days.includes(new Date(next + off).getUTCDay())) next += DAY;
      now = next;
      if (dueNow(plan, [], now)) { const w = wallClock(now, plan.zone); out.push(`${w.m}/${w.d} ${w.hh}:${String(w.mm).padStart(2, "0")}`); }
    }
    return out;
  };
  expect(shown("09:00", "2027-03-12T09:00-05:00", 3)).toEqual(["3/13 9:00", "3/14 9:00", "3/15 9:00"]);
  // In autumn one ring on Sunday comes an hour early and says nothing.
  expect(shown("09:00", "2027-11-05T09:00-04:00", 4)).toEqual(["11/6 9:00", "11/7 9:00", "11/8 9:00"]);
  expect(shown("09:00", "2027-11-05T12:00-04:00", 3, [1, 6])).toEqual(["11/6 9:00", "11/8 9:00"]);
  // A time the clocks jump over comes after the jump, and one that comes twice the first time.
  expect(shown("02:30", "2027-03-13T01:00-05:00", 3)).toEqual(["3/13 2:30", "3/14 3:30", "3/15 2:30"]);
  expect(shown("01:30", "2027-11-05T12:00-04:00", 4)).toEqual(["11/6 1:30", "11/7 1:30", "11/8 1:30"]);
});

it("tidies only my own days off, two weeks on", () => {
  const e = (day: string, by: string, more = {}): DaysEntry => ({ id: awayId(day, by), value: { kind: "away", day, name: "" }, seq: 3, by, at: 0, ...more });
  const all = [e("2026-11-01", "me"), e("2026-11-01", "u1"), e("2026-12-13", "me"), e("2026-11-02", "me", { pending: true })];
  expect(outdated(all, "me", at("2026-12-14T09:00Z"))).toEqual([{ id: "a:2026-11-01~me", seq: 3 }]);
});

it("reads the wall clock of a zone", () => { expect(wallClock(at("2026-12-14T23:30Z"), "Asia/Kolkata")).toMatchObject({ d: 15, hh: 5, mm: 0 }); });
