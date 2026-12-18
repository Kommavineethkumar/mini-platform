// Live sessions from the Schedule: what Schedule hands Creative (schedule.live.upcoming.v1), and how Creative's "Plan a
// live session" opens the New event form.
import { describe, expect, it, vi } from "vitest";

vi.mock("@mini/sdk", () => ({ mini: {} }));

import { liveAhead } from "../src/liveAhead";
import { liveParams } from "../src/live";
import { liveDraft, readLivePlan } from "../src/planLive";
import type { Person, ScheduleEvent, Stored } from "../src/model";

const at = (day: number, hour: number, minute = 0) => new Date(2024, 1, day, hour, minute).getTime();
const rico: Person = { id: "u1", name: "Rico" };
const ana: Person = { id: "u2", name: "Ana" };
const event = (o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ title: "Build-along", kind: "build", start: at(5, 14), end: at(5, 15), host: rico, attendees: [ana], live: true, ...o });
const stored = (id: string, value: ScheduleEvent, o: Partial<Stored> = {}): Stored => ({ id, value, private: false, readOnly: false, ...o });

describe("liveAhead", () => {
  const now = at(5, 9);

  it("hands over only live sessions that are on now or still to come, soonest first", () => {
    const out = liveAhead([
      stored("later", event({ title: "Later", start: at(6, 10), end: at(6, 11) })),
      stored("soon", event({ title: "Soon" })),
      stored("past", event({ title: "Past", start: at(5, 7), end: at(5, 8) })),
      stored("plain", event({ title: "Not live", live: false })),
      stored("on", event({ title: "On", start: at(5, 8, 30), end: at(5, 10) })),
    ], now);
    expect(out.sessions.map((s) => s.params.title)).toEqual(["On", "Soon", "Later"]);
    expect(out.updatedAt).toBe(now);
  });

  it("carries exactly what Join in Mini sends, with the host and the ids of who is asked", () => {
    const value = event();
    const [s] = liveAhead([stored("ev1", value)], now).sessions;
    expect(s).toEqual({ params: liveParams("ev1", false, value), eventId: "ev1", repeating: false, host: { id: "u1", name: "Rico" }, invited: ["u2"] });
    // Nothing else of the event travels: no notes, no join link.
    expect(JSON.stringify(s)).not.toContain("notes");
  });

  it("gives each day of a series its own session and stops at the window and the cap", () => {
    const daily = stored("daily", event({ repeat: "daily", start: at(5, 14), end: at(5, 15) }));
    const out = liveAhead([daily], now, 14, 8);
    expect(out.sessions).toHaveLength(8);
    expect(new Set(out.sessions.map((s) => s.params.session)).size).toBe(8);
    expect(out.sessions.every((s) => s.repeating)).toBe(true);
    expect(liveAhead([daily], now, 2, 8).sessions.length).toBeLessThanOrEqual(2);
  });

  it("shows a session held in two rooms once", () => {
    const out = liveAhead([stored("ev1", event()), stored("ev1", event(), { private: true })], now);
    expect(out.sessions).toHaveLength(1);
  });
});

describe("planning a live session", () => {
  it("reads Creative's plan, and nothing else", () => {
    expect(readLivePlan(undefined)).toBeNull();
    expect(readLivePlan({ session: "abc" })).toBeNull();
    expect(readLivePlan({ plan: { kind: "review", title: "  Design   crit " } })).toEqual({ kind: "review", title: "Design crit" });
    expect(readLivePlan({ plan: { kind: "party", title: 7 } })).toEqual({ kind: "brainstorm", title: "" });
  });

  it("opens a draft that is live in Mini and kept for everyone", () => {
    const d = liveDraft({ title: "Friday build-along", kind: "build" }, at(5, 9, 10));
    expect(d).toMatchObject({ title: "Friday build-along", kind: "build", live: true, visibility: "everyone" });
  });
});
