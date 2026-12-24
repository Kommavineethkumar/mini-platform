// Who has checked in on a check-in day, and the one line that says it.
import { expect, it } from "vitest";
import { awayId, clock, dayNow, KEY, type DaysEntry, type Plan } from "../src/checkinDays";
import { dayLine, dayStatus, reminderWords } from "../src/dayStatus";
import type { Member } from "../src/whosin";
import type { Update } from "../src/core";

const Z = "Europe/Berlin", plan: Plan = { days: [1], time: "11:00", zone: Z }, HOUR = 3_600_000, DAY = 24 * HOUR;
const now = Date.parse("2026-12-14T08:00Z"), day = dayNow(plan, now), by = clock(day.by, Z);
const post = (id: string, who: string | undefined, at: number, name = who ?? ""): Update => ({ id, createdAt: at, health: "on_track", body: "## Completed\n- x\n\n## Up next\nNone\n\n## Blockers\nNone", author: { ...(who ? { id: who } : {}), name } });
const people: Member[] = [{ id: "me", name: "Mira" }, { id: "u1", name: "Asha" }, { id: "u2", name: "Ben" }, { id: "u3", name: "Cara" }];
const agreed: DaysEntry = { id: KEY, value: { kind: "days", ...plan, name: "Asha" }, seq: 1, by: "u1", at: 1 };
const away = (who: string, by = who, d = day.day): DaysEntry => ({ id: awayId(d, who), value: { kind: "away", day: d, name: "" }, seq: 2, by, at: 1 });
const of = (o: Partial<Parameters<typeof dayStatus>[0]> = {}) => dayStatus({ day, feed: [], entries: [agreed], people, me: "me", canWrite: true, nameOf: () => undefined, now, ...o });
const line = (o: Partial<Parameters<typeof dayStatus>[0]> = {}, t = now) => dayLine(of({ now: t, ...o }), day, "me", Z, t);
const LATE = day.by + HOUR;

it("says what is mine to do first, then who has checked in and how many are left", () => {
  expect(line()).toBe(`Check in by ${by}. 4 to go.`);
  const two = [post("a", "u1", now - 2 * HOUR), post("b", "u2", now - HOUR)];
  expect(line({ feed: two })).toBe(`Check in by ${by}. Asha and Ben have checked in, 2 to go.`);
  expect(line({ feed: [...two, post("m", "me", now)] })).toBe("You, Asha and Ben have checked in, 1 to go.");
  expect(line({ feed: [...two, post("m", "me", now), post("c", "u3", now)] })).toBe("Everyone has checked in.");
  // Only I am left: that is what the line begins with.
  expect(line({ feed: [...two, post("c", "u3", now)] })).not.toContain("to go");
});

it("stays neutral once the time has passed", () => {
  const feed = [post("a", "u1", now)];
  expect(line({ feed }, LATE)).toBe("You can still check in. Asha has checked in, 3 to go.");
  for (const t of [now, LATE]) expect(line({ feed }, t)).not.toMatch(/late|missed|overdue|!/i);
});

it("does not count whoever says Not today, and only that person can say it", () => {
  expect(of({ entries: [agreed, away("u2")] })).toMatchObject({ away: [{ id: "u2", name: "Ben" }], me: "open" });
  expect(of({ entries: [agreed, away("u2")] }).notYet?.map(p => p.name)).toEqual(["Asha", "Cara", "Mira"]);
  expect(of({ entries: [agreed, away("u2", "u3")] }).away).toEqual([]);
  expect(of({ entries: [agreed, away("u2", "u2", "2026-12-07")] }).away).toEqual([]);
  expect(line({ entries: [agreed, away("me")] })).toBe("Not today for you. 3 to go.");
  // Who checks in after all has checked in.
  expect(of({ entries: [agreed, away("me")], feed: [post("m", "me", now)] })).toMatchObject({ me: "in", away: [] });
});

it("does not wait for somebody the team's schedule says is away, and asks nothing of them", () => {
  const off = new Set(["u2", "stranger"]), s = of({ off });
  expect([s.away, s.notYet?.map(p => p.name)]).toEqual([[{ id: "u2", name: "Ben", off: true }], ["Asha", "Cara", "Mira"]]);
  // The line stays as it is for "Not today": only the number is smaller, and nobody is named.
  expect(line({ off })).toBe(line({ entries: [agreed, away("u2")] }));
  expect(of({ off, entries: [agreed, away("u2")] }).away).toEqual([{ id: "u2", name: "Ben" }]);
  expect(of({ off, feed: [post("b", "u2", now)] })).toMatchObject({ away: [], posted: [{ id: "u2" }] });
  expect(of({ off: new Set(["me"]) })).toMatchObject({ me: "none" });
  expect(line({ off: new Set(["me"]) })).toBe(`Check-in day, by ${by}. 3 to go.`);
});

it("leaves viewers out, and an organisation's admin who takes no part", () => {
  const admin: Member = { id: "o1", name: "Olga", admin: true };
  expect(of({ people: [...people, admin] }).notYet?.some(p => p.id === "o1")).toBe(false);
  expect(of({ people: [...people, admin], feed: [post("o", "o1", now - 5 * DAY)] }).notYet?.some(p => p.id === "o1")).toBe(true);
  expect(of({ people: [...people, admin], entries: [{ ...agreed, by: "o1" }] }).notYet?.some(p => p.id === "o1")).toBe(true);
  expect(of({ me: "v1", canWrite: false })).toMatchObject({ me: "none" });
  expect(dayLine(of({ me: "v1", canWrite: false, feed: [post("a", "u1", now)] }), day, "v1", Z, now)).toBe(`Check-in day, by ${by}. Asha has checked in, 3 to go.`);
});

it("counts whoever checked in lately when the people cannot be read, and says so", () => {
  const feed = [post("a", "u1", now - 5 * DAY, "Asha"), post("b", "u2", now - HOUR, "Ben"), post("old", "u3", now - 20 * DAY, "Cara")];
  const s = of({ people: null, feed });
  expect(s.counts).toBe("lately");
  expect(s.notYet?.map(p => p.id).sort()).toEqual(["me", "u1"]);
  expect(dayLine(s, day, "me", Z, now)).toBe(`Check in by ${by}. Ben has checked in, 2 to go of those who checked in lately.`);
  // Nobody is named as missing while the people are still being read.
  expect(of({ people: undefined, feed }).notYet).toBeNull();
});

it("names nobody as missing when a check-in may be anybody's", () => {
  expect(of({ feed: [post("x", undefined, now - HOUR, "Someone")] }).notYet).toBeNull();
  expect(of({ feed: [post("x", undefined, day.opens - DAY, "Someone")] }).notYet).toHaveLength(4);
});

it("a check-in counts from the day before the time, and an older one does not", () => {
  expect(of({ feed: [post("a", "u1", day.opens)] }).posted).toHaveLength(1);
  expect(of({ feed: [post("a", "u1", day.opens - 1)] }).posted).toHaveLength(0);
});

it("the reminder names the project and the time, and nobody", () => {
  expect(reminderWords("Launch", day, Z)).toBe(`Check-ins: Launch checks in by ${by}.`);
});
