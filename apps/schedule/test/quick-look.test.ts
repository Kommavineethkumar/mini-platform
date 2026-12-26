import { describe, expect, it } from "vitest";
import type { Occurrence, ScheduleEvent } from "../src/model";
import { lookOf, whenSaid, whoSaid } from "../src/quickLookWords";

const on = (d: number, h = 0, m = 0) => new Date(2026, 11, d, h, m).getTime();
const me = { id: "me", name: "Ravi Kumar" }, P = (...n: string[]) => n.map((name) => ({ id: name, name }));
const occ = (o: Partial<ScheduleEvent> = {}, more: Partial<Occurrence> = {}): Occurrence => ({ id: "a", eventId: "a", day: "2026-12-22", repeating: false, private: false, readOnly: false, value: { title: "Review", kind: "review", start: on(22, 14), end: on(22, 15, 30), host: me, attendees: [], ...o }, ...more });

describe("a quick look", () => {
  it("says when it is, how long, and both days where it goes past midnight", () => {
    const now = on(22, 9);
    expect(whenSaid(occ().value, now, true)).toBe("Tue, Dec 22, 2 – 3:30 PM · 1 hr 30 min");
    expect(whenSaid(occ({ start: on(22, 22), end: on(23, 1) }).value, now, true)).toBe("Tue, Dec 22, 10 PM – 1 AM (Wed, Dec 23) · 3 hr");
    expect(whenSaid(occ({ start: on(22, 22), end: on(23) }).value, now, false)).toBe("Tue, Dec 22, 22:00 – 00:00 · 2 hr");
    expect(whenSaid(occ({ start: on(25), end: on(26) }).value, now, true)).toBe("Fri, Dec 25 · All day");
    expect(whenSaid(occ({ start: on(24), end: on(29) }).value, now, true)).toContain("5 days");
  });

  it("counts down only when it is close, and says when it is on or over", () => {
    const at = (now: number) => lookOf(occ(), { now, hour12: true }).stands;
    expect(at(on(20))).toBeNull();
    expect(at(on(22, 13, 30))).toEqual({ said: "In 30 min", now: false });
    expect(at(on(22, 15))).toEqual({ said: "30 min left", now: true });
    expect(at(on(22, 16))).toEqual({ said: "Over", now: false });
  });

  it("names who is on it, this person first, and nobody for an event of one", () => {
    expect(lookOf(occ(), { now: 0, hour12: true, me }).people).toEqual([]);
    const look = lookOf(occ({ host: { id: "Maya", name: "Maya Rao" }, attendees: [...P("Maya", "Sam", "Leo", "Ana"), me] }), { now: 0, hour12: true, me });
    expect(look.who).toBe("You, Maya and 3 more");
    expect(look.people).toHaveLength(5);
    expect(whoSaid(P("Maya", "Sam", "Leo"))).toBe("Maya, Sam and Leo");
  });

  it("shows the site of a link and never the address, and cuts long notes", () => {
    const look = lookOf(occ({ link: "https://www.meet.example.com/abc?pwd=secret", notes: `One\n\n\nTwo ${"x".repeat(400)}` }), { now: 0, hour12: true });
    expect(look.site).toBe("meet.example.com");
    expect(look.notes.startsWith("One\nTwo")).toBe(true);
    expect(look.notes.length).toBeLessThanOrEqual(281);
  });

  it("says the place once, and when to leave until it has begun", () => {
    const way = { there: 25, back: 0 }, o = occ({ notes: "Where: Room 4\nBring the plan" });
    expect(lookOf(o, { now: on(22, 9), hour12: true, way })).toMatchObject({ where: "Room 4", way: "Leave by 1:35 PM", notes: "Bring the plan" });
    expect(lookOf(occ({ where: "12 Oak Street" }), { now: on(22, 14, 5), hour12: true, way })).toMatchObject({ where: "12 Oak Street", way: "" });
  });
});
