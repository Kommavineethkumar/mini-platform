// Occasions (Labs, occasions.ts): the neutral calendar, the hemisphere, the lights' sockets and the group moments it adds.
import { describe, expect, it } from "vitest";
import {
  localDay, newYearMoment, occasionAt, occasionMomentsOf, occasionOn, occasionsLab, quote, QUOTE_MAX, sagAt, SOCKETS, socketsFor, southOf,
  type OccasionFacts,
} from "../src/occasions";

describe("the lab switch", () => {
  it("is off unless the setting is exactly true", () => {
    expect(occasionsLab(undefined)).toBe(false);
    expect(occasionsLab({ labsOccasions: "yes" })).toBe(false);
    expect(occasionsLab({ labsOccasions: true })).toBe(true);
  });
});

describe("the calendar", () => {
  const on = (month: number, day: number, south = false) => occasionOn({ year: 2026, month, day }, south)?.id ?? null;
  it("names the solstices and equinoxes for their day and the day after, by hemisphere", () => {
    expect(on(12, 21)).toBe("longnight");
    expect(on(12, 22)).toBe("longnight");
    expect(on(12, 21, true)).toBe("longday");
    expect(on(6, 21)).toBe("longday");
    expect(on(6, 22, true)).toBe("longnight");
    expect(on(3, 20)).toBe("spring");
    expect(on(3, 20, true)).toBe("autumn");
    expect(on(9, 22)).toBe("autumn");
    expect(on(9, 23, true)).toBe("spring");
  });
  it("has the year's end and a new year, and nothing on an ordinary day", () => {
    expect(on(12, 23)).toBeNull();
    expect(on(12, 24)).toBe("yearsend");
    expect(on(12, 31)).toBe("yearsend");
    expect(on(1, 1)).toBe("newyear");
    expect(on(1, 3)).toBe("newyear");
    expect(on(1, 4)).toBeNull();
    expect(on(12, 18)).toBeNull();
    expect(occasionOn({ year: 2026, month: 12, day: 24 })?.line).toBe("The last sessions of 2026");
    expect(occasionOn({ year: 2027, month: 1, day: 1 })?.line).toBe("The first sessions of 2027");
    expect(occasionOn({ year: Number.NaN, month: 1, day: 1 })).toBeNull();
  });
  it("reads the day in the person's own time zone", () => {
    // 20 December, 20:00 UTC: still the 20th in London, already the 21st in Kolkata and in Sydney.
    const at = new Date(Date.UTC(2026, 11, 20, 20, 0));
    expect(localDay(at, "Europe/London")).toEqual({ year: 2026, month: 12, day: 20 });
    expect(occasionAt(at, "Europe/London")).toBeNull();
    expect(occasionAt(at, "Asia/Kolkata")?.id).toBe("longnight");
    expect(occasionAt(at, "Australia/Sydney")?.id).toBe("longday");
  });
  it("knows the southern time zones with seasons", () => {
    expect(southOf("Australia/Melbourne")).toBe(true);
    expect(southOf("Pacific/Auckland")).toBe(true);
    expect(southOf("America/Argentina/Buenos_Aires")).toBe(true);
    expect(southOf("Africa/Johannesburg")).toBe(true);
    expect(southOf("Asia/Kolkata")).toBe(false);
    expect(southOf("America/New_York")).toBe(false);
    expect(southOf(undefined)).toBe(false);
  });
});

describe("the lights", () => {
  it("hangs in three scallops, at the hooks at either end", () => {
    expect(sagAt(0)).toBeCloseTo(0);
    expect(sagAt(1)).toBeCloseTo(0);
    expect(sagAt(1 / 6)).toBeCloseTo(1);
    expect(sagAt(1 / 3)).toBeCloseTo(0);
  });
  it("spreads people over the sockets, one each, and never leaves anyone off", () => {
    expect(socketsFor(0)).toEqual([]);
    expect(socketsFor(1)).toEqual([Math.floor(SOCKETS / 2)]);
    const three = socketsFor(3);
    expect(new Set(three).size).toBe(3);
    const all = socketsFor(SOCKETS);
    expect(new Set(all).size).toBe(SOCKETS);
    expect(socketsFor(SOCKETS + 5)).toHaveLength(SOCKETS + 5);
    expect(Math.max(...socketsFor(40))).toBeLessThan(SOCKETS);
  });
});

describe("group moments", () => {
  const card = (id: string, lane: string, by: string, at = 1, text = `card ${id}`) => ({ id, value: { t: "card", text, lane, at, by: { id: by, name: by.charAt(0).toUpperCase() + by.slice(1) } } });
  const vote = (cardId: string, by: string) => ({ id: `v-${cardId}-${by}`, value: { t: "vote", card: cardId, by: { id: by, name: by }, at: 2 } });
  const facts = (over: Partial<OccasionFacts>): OccasionFacts => ({ entries: [], lanes: ["a", "b", "c"], here: ["me", "ben"], veiled: false, occasion: null, yearOf: () => 2026, ...over });
  const ids = (f: OccasionFacts) => occasionMomentsOf(f).map((m) => m.id);

  it("marks every lane with a card", () => {
    expect(ids(facts({ entries: [card("1", "a", "me"), card("2", "b", "ben")] }))).toEqual([]);
    const m = occasionMomentsOf(facts({ entries: [card("1", "a", "me"), card("2", "b", "ben"), card("3", "c", "me")] }));
    expect(m).toEqual([{ id: "every-lane", mark: "✶", text: "Every lane has a card" }]);
    expect(ids(facts({ lanes: ["a"], entries: [card("1", "a", "me")] }))).toEqual([]);
  });

  it("marks a card everyone here picked, not while votes are hidden or alone", () => {
    const entries = [card("1", "a", "me", 1, "Ship the onboarding first"), vote("1", "me"), vote("1", "ben")];
    expect(occasionMomentsOf(facts({ entries }))[0]).toEqual({ id: "everyone-picked:1", mark: "♥", text: "You both picked “Ship the onboarding first”" });
    expect(occasionMomentsOf(facts({ entries: [...entries, vote("1", "asha")], here: ["me", "ben", "asha"] }))[0]?.text).toBe("All 3 of you picked “Ship the onboarding first”");
    expect(ids(facts({ entries, here: ["me", "ben", "asha"] }))).toEqual([]);
    expect(ids(facts({ entries, veiled: true }))).toEqual([]);
    expect(ids(facts({ entries, here: ["me"] }))).toEqual([]);
  });

  it("marks the first card of a new year, with its writer", () => {
    const newyear = occasionOn({ year: 2027, month: 1, day: 1 });
    const entries = [card("old", "a", "me", 100), card("new", "b", "ben", 300), card("newer", "c", "me", 400)];
    const yearOf = (at: number) => (at >= 200 ? 2027 : 2026);
    const m = occasionMomentsOf(facts({ entries, occasion: newyear, yearOf, lanes: ["a", "b", "c", "d"] }));
    expect(m).toEqual([{ id: "first-of-2027", mark: "✺", text: "The first card of 2027, from Ben" }]);
    expect(ids(facts({ entries: [card("old", "a", "me", 100)], occasion: newyear, yearOf, lanes: ["a", "b"] }))).toEqual([]);
  });

  it("quotes a long card short, on one line", () => {
    expect(quote("  two\nlines ")).toBe("two lines");
    const long = quote("x".repeat(80));
    expect([...long]).toHaveLength(QUOTE_MAX);
    expect(long.endsWith("…")).toBe(true);
  });

  it("says happy new year only when a new year began between two looks", () => {
    const was = { year: 2026, month: 12, day: 31 };
    expect(newYearMoment(was, was, 3)).toBeNull();
    expect(newYearMoment(was, { year: 2027, month: 1, day: 1 }, 3)).toEqual({ id: "happy-2027", mark: "✺", text: "Happy new year, all 3 of you" });
    expect(newYearMoment(was, { year: 2027, month: 1, day: 1 }, 2)?.text).toBe("Happy new year, you two");
    expect(newYearMoment(was, { year: 2027, month: 1, day: 1 }, 1)?.text).toBe("Happy new year");
  });
});
