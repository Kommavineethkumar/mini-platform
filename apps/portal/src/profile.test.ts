import { expect, it } from "vitest";
import { findChoices, findZones, firstTags, helpWords, hourBands, languageNames, namesFirst, normProfile, onTopOf, placeOf, timeThere, withTag, type Profile } from "./profile";

const p = (more: Partial<Profile> = {}): Profile => ({ userId: "u", about: "", help: [], languages: [], zone: "Asia/Kolkata", notedZone: null, hours: { from: 570, to: 1110 }, updatedAt: 1, canSetHours: false, ...more });
const mon = Date.UTC(2026, 11, 28, 10, 20); // Monday, 15:50 in Kolkata

it("says the time there, how far apart it is and whether it is within their hours", () => {
  const t = timeThere(p(), mon, false, "Europe/London");
  expect(t).toMatchObject({ minute: 950, place: "Kolkata", apart: "5 h 30 min ahead of you", inside: true, sky: "day", day: "" });
  expect(t?.state).toMatch(/^In their working hours until 0?6:30.PM|18:30$/);
  expect(t?.yours).toMatch(/your time$/);
  expect(timeThere(p({ zone: null, notedZone: "Europe/London" }), mon, false, "Europe/London")).toMatchObject({ apart: "Same time as you" });
  expect(timeThere(p({ zone: null }), mon)).toBeNull();
});

it("counts the weekend as off, as the team's times do, and says when they are back", () => {
  const sat = Date.UTC(2026, 11, 26, 10, 20);
  expect(timeThere(p(), sat, false, "Europe/London")).toMatchObject({ inside: false, off: true, state: expect.stringMatching(/^Outside their working hours\. Back Monday at/) });
  const early = Date.UTC(2026, 11, 28, 3, 40); // 09:10
  expect(timeThere(p(), early, false, "Europe/London")?.state).toBe("Outside their working hours. Back in 20 min");
  const evening = Date.UTC(2026, 11, 28, 14, 0); // 19:30, back in 14 hours
  expect(timeThere(p(), evening, true, "Europe/London")?.state).toMatch(/^Outside your working hours\. Back tomorrow at/);
});

it("tells of another date, and draws hours past midnight in two pieces", () => {
  expect(timeThere(p({ zone: "Pacific/Auckland" }), mon + 3 * 3_600_000, false, "America/New_York")?.day).toBe("tomorrow");
  expect(hourBands({ from: 1320, to: 360 }).map((b) => b.width)).toEqual([(120 / 1440) * 100, 25]);
  expect(hourBands({ from: 1320, to: 0 })).toHaveLength(1);
});

it("reads what the Portal answers, and nothing it does not know", () => {
  expect(normProfile({ userId: "u", zone: "Nowhere/Here", hours: { from: 1, to: 2 }, help: ["A", 3, ""] })).toMatchObject({ zone: null, hours: null, help: ["A"], about: "" });
  expect(normProfile(null)).toBeNull();
});

it("offers cities by their name today, languages, and the words others use", () => {
  expect(findZones("mumbai", mon)[0]).toMatchObject({ label: "Kolkata", sub: "Asia, UTC+5:30" });
  expect(findZones("new york", mon)[0]?.value).toBe("America/New_York");
  expect(placeOf("Asia/Calcutta")).toBe("Kolkata");
  expect(findChoices(languageNames().map((l) => ({ value: l, label: l })), "tam")[0]?.value).toBe("Tamil");
  expect(helpWords([p({ help: ["Tax", "Pricing"] }), p({ help: ["pricing"] })]).map((c) => c.label)).toEqual(["Pricing", "Tax"]);
  expect(withTag(["Pricing"], " pricing ", 5)).toBeNull();
  expect(withTag(["Pricing"], " Czech   tax ", 5)).toEqual(["Pricing", "Czech tax"]);
});

it("puts what was written here on top of what was saved elsewhere, and names before skills", () => {
  const from = { about: "a", help: ["x"], languages: [], zone: null, hours: null };
  expect(onTopOf(from, { ...from, about: "mine" }, { ...from, about: "theirs", help: ["y"] })).toMatchObject({ about: "mine", help: ["y"] });
  expect(namesFirst([{ name: "Zed" }, { name: "Mark" }], "mar").map((r) => r.name)).toEqual(["Mark", "Zed"]);
  expect(firstTags(["a", "b", "c"], { kind: "help", text: "c" }, 2)).toEqual({ show: ["c", "a"], more: 1 });
});
it("calls nobody here on days they said they are away, and promises no return on one", () => {
  const days = (from: string, until: string) => [{ from, until, fromNoon: false, untilNoon: false }], here = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const at = new Date(2026, 5, 8, 10).getTime(); // a Monday
  const me = p({ zone: here });
  expect(timeThere(me, at, false, here)?.inside).toBe(true);
  expect(timeThere(me, at, false, here, days("2026-06-08", "2026-06-09"))).toMatchObject({ inside: false, away: true, state: "Away now" });
  expect(timeThere(p({ zone: here, hours: null }), at, false, here, days("2026-06-08", "2026-06-08"))?.state).toBe("Away now");
  const evening = new Date(2026, 5, 8, 22).getTime();
  expect(timeThere(me, evening, false, here, days("2026-06-09", "2026-06-09"))?.state).toBe("Outside their working hours");
  expect(timeThere(me, evening, false, here, days("2026-06-10", "2026-06-10"))?.state).toMatch(/^Outside their working hours\. Back/);
});
