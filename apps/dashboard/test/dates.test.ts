// Coming up for the team: days, words, what may show and in which order (core/dates.ts).
import { afterEach, describe, expect, it } from "vitest";
import { DATES_MAX, dayNumber, dayProblem, dayShown, datesNow, datesProblem, daysLeft, dateId, leftWords, longOver, mayBe, newDate, whoDid } from "../src/core/dates";
import type { RoomEntry } from "../src/core/teamLinks";

const NOW = new Date(2026, 0, 14, 10, 30).getTime();
let seq = 0;
const row = (key: string, day: string, o: object = {}, e: Partial<RoomEntry> = {}): RoomEntry => ({ id: dateId(key), value: { title: key, day, name: "Asha", ...o }, seq: ++seq, by: "asha", at: NOW, ...e });
const zone = process.env.TZ;
afterEach(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });

describe("days", () => {
  it("counts whole days from the reader's today, whatever the hour", () => {
    for (const h of [0, 12, 23]) {
      const now = new Date(2026, 0, 14, h, 59).getTime();
      expect([-1, 0, 1, 9].map((d) => daysLeft(`2026-01-${14 + d}`, now))).toEqual([-1, 0, 1, 9]);
    }
    expect([-1, 0, 1, 9].map(leftWords)).toEqual(["yesterday", "today", "tomorrow", "in 9 days"]);
  });
  it("is the same day for everyone: only the count follows the reader's own midnight", () => {
    const at = Date.UTC(2026, 0, 14, 11, 30); // 14 Jan in Honolulu (1:30 AM), 15 Jan in Auckland (0:30 AM)
    process.env.TZ = "Pacific/Honolulu";
    expect([daysLeft("2026-01-16", at), dayShown("2026-01-16", at)]).toEqual([2, dayShown("2026-01-16", at)]);
    const there = dayShown("2026-01-16", at, true);
    process.env.TZ = "Pacific/Auckland";
    expect(daysLeft("2026-01-16", at)).toBe(1);
    expect(dayShown("2026-01-16", at, true)).toBe(there);
    expect(there).toContain("Friday");
  });
  it("a clock change makes no day longer or shorter", () => {
    process.env.TZ = "America/Sao_Paulo"; // midnight itself was skipped on 4 November 2018
    expect(dayShown("2018-11-04", new Date(2018, 10, 3, 12).getTime(), true)).toMatch(/Sunday.*4|4.*Sunday|Sunday, November 4/);
    process.env.TZ = "Europe/Berlin";
    expect(daysLeft("2026-03-30", new Date(2026, 2, 28, 23, 59).getTime())).toBe(2);
    expect(daysLeft("2026-03-30", new Date(2026, 2, 29, 0, 1).getTime())).toBe(1);
  });
  it("knows what is no day, and which days may be set", () => {
    for (const d of ["2026-02-30", "2026-1-2", "", "tomorrow", "2026-13-01", 5, null]) expect(dayNumber(d)).toBeNull();
    expect(["2026-01-13", "2026-01-14", "2027-01-15", "2027-01-16", ""].map((d) => mayBe(d, NOW))).toEqual([false, true, true, false, false]);
    expect(dayProblem(NOW)).toMatch(/^Choose a day from today to .*15.*2027\.$/);
  });
  it("says the year only when it is another one", () => {
    expect(dayShown("2026-12-31", NOW)).not.toContain("2026");
    expect(dayShown("2027-01-01", NOW)).toContain("2027");
  });
});

describe("the list", () => {
  it("is in the order of the days, then of the names, the same for everyone", () => {
    const list = datesNow([row("b", "2026-01-20"), row("z", "2026-01-15"), row("a", "2026-01-20")], NOW);
    expect(list.map((d) => `${d.title} ${d.left}`)).toEqual(["z 1", "a 6", "b 6"]);
  });
  it("one that is over says yesterday for a day, then is gone", () => {
    const one = [row("a", "2026-01-14")];
    expect(datesNow(one, new Date(2026, 0, 14, 23, 59).getTime())[0]?.left).toBe(0);
    expect(datesNow(one, new Date(2026, 0, 15, 0, 0).getTime())[0]?.left).toBe(-1);
    expect(datesNow(one, new Date(2026, 0, 16, 0, 0).getTime())).toEqual([]);
  });
  it("leaves out what is not surely a date, and shows no more than a few over the most", () => {
    const bad = [
      row("a", "soon"), row("b", "2026-01-20", { title: " \u202e " }), row("c", "2026-01-20", { url: "javascript:alert(1)" }), row("d", "2026-01-20", { url: "https://me:secret@example.com/" }),
      row("e", "9999-12-31"), { ...row("f", "2026-01-20"), id: "link.f" }, { ...row("g", "2026-01-20"), value: null },
    ];
    expect(datesNow(bad, NOW)).toEqual([]);
    expect(datesProblem(dateId("x"), { title: "x", day: "2026-01-20", url: "https://example.com/" })).toBeNull();
    expect(datesNow(Array.from({ length: 60 }, (_, i) => row(`k${i}`, "2026-01-20")), NOW).length).toBeLessThanOrEqual(DATES_MAX + 10);
  });
  it("keeps names to one plain line of a fair length", () => {
    expect(newDate({ title: `  a\n${"x".repeat(200)}`, day: "2026-01-20" }, "N".repeat(99))).toMatchObject({ title: `a ${"x".repeat(78)}`, name: "N".repeat(64) });
  });
  it("clears only what has been over for long, whoever added it", () => {
    const rows = [row("old", "2025-12-01"), row("month", "2025-12-15"), row("next", "2026-01-20"), row("wait", "2025-11-01", {}, { pending: true })];
    expect(longOver(rows, NOW).map((e) => e.id)).toEqual(["date.old"]);
  });
  it("says who did what last", () => {
    const say = (o: object, e: Partial<RoomEntry> = {}) => whoDid(datesNow([row("a", "2026-01-20", o, e)], NOW)[0] as never, "me", NOW);
    expect(say({})).toBe("Added by Asha, just now.");
    expect(say({ did: "changed", name: "Asha" }, { by: "me" })).toBe("Last changed by you, just now.");
    expect(say({ did: "back", name: "" }, { at: 0 })).toBe("Put back by a teammate.");
  });
});
