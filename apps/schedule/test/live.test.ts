import { describe, expect, it, vi } from "vitest";

// live.ts falls back to the real `mini` when no host is passed; the tests always pass one.
vi.mock("@mini/sdk", () => ({ mini: {} }));

import { APPS_PATH, CREATIVE_APP, joinInMini, liveParams, sessionId, type LiveHost } from "../src/live";
import type { Person, ScheduleEvent } from "../src/model";

const at = (day: number, hour: number, minute = 0) => new Date(2024, 1, day, hour, minute).getTime();
const rico: Person = { id: "u1", name: "Rico" };
const event = (o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ title: "Offsite ideas", kind: "brainstorm", start: at(5, 9), end: at(5, 10), host: rico, attendees: [], live: true, ...o });

/** What Creative accepts as a session id. */
const ACCEPTED = /^[a-z0-9][a-z0-9._-]{0,60}$/;

describe("sessionId", () => {
  it("is the event's id for a single event and one id per day for a series", () => {
    expect(sessionId("ev1", false, at(5, 9))).toBe("ev1");
    expect(sessionId("ev1", true, at(5, 9))).toBe("ev1.20240205");
    expect(sessionId("ev1", true, at(6, 9))).toBe("ev1.20240206");
    expect(sessionId("ev1", true, at(5, 9))).toBe(sessionId("ev1", true, at(5, 17)));
  });

  it("folds an id written by another client into one Creative accepts", () => {
    expect(sessionId("Team Sync#1", false, at(5, 9))).toBe("team-sync-1");
    expect(sessionId("__draft", false, at(5, 9))).toBe("draft");
    expect(sessionId("///", false, at(5, 9))).toBe("event");
    expect(sessionId("///", true, at(5, 9))).toBe("event.20240205");
  });

  it("cuts a long id and keeps the day of a series after the cut", () => {
    const long = "a".repeat(200);
    const [single, series] = [sessionId(long, false, at(5, 9)), sessionId(long, true, at(5, 9))];
    expect(single).toHaveLength(61);
    expect(series).toHaveLength(61);
    expect(series.endsWith(".20240205")).toBe(true);
    for (const id of [single, series, sessionId("Ünïcödé", true, at(5, 9))]) expect(id).toMatch(ACCEPTED);
  });
});

describe("liveParams", () => {
  it("hands Creative the occurrence: its session, title, kind, times, host and the people invited", () => {
    const occurrence = event({ start: at(7, 9), end: at(7, 10), repeat: "daily", attendees: [{ id: "u2", name: "Ana" }, rico] });
    expect(liveParams("ev1", true, occurrence)).toEqual({
      session: "ev1.20240207", title: "Offsite ideas", kind: "brainstorm", starts: at(7, 9), ends: at(7, 10),
      host: { id: "u1", name: "Rico" }, invited: [{ id: "u2", name: "Ana" }],
    });
  });

  it("passes only ids and names of the people, nothing else they carry", () => {
    const extra = { id: "u3", name: "Bo", email: "bo@example.test" } as Person;
    expect(liveParams("ev1", false, event({ attendees: [extra] })).invited).toEqual([{ id: "u3", name: "Bo" }]);
  });
});

describe("joinInMini", () => {
  const host = (apps: unknown | Error) => {
    const openView = vi.fn();
    const request = vi.fn(async () => { if (apps instanceof Error) throw apps; return apps; });
    return { request, ui: { openView } } satisfies LiveHost;
  };
  const opened = { app: CREATIVE_APP, view: "main", params: { session: "ev1", title: "Offsite ideas", kind: "brainstorm", starts: at(5, 9), ends: at(5, 10), host: { id: "u1", name: "Rico" }, invited: [] } };

  it("opens the session in Creative when it is installed", async () => {
    const h = host([{ id: "dev.mini.notes" }, { id: CREATIVE_APP, enabled: true }]);
    expect(await joinInMini("ev1", false, event(), h)).toEqual({ ok: true });
    expect(h.request).toHaveBeenCalledWith("GET", APPS_PATH);
    expect(h.ui.openView).toHaveBeenCalledTimes(1);
    expect(h.ui.openView).toHaveBeenCalledWith(opened);
  });

  it("says Creative is not installed instead of opening nothing", async () => {
    const h = host([{ id: "dev.mini.notes" }]);
    const got = await joinInMini("ev1", false, event(), h);
    expect(got.ok).toBe(false);
    expect(got).toMatchObject({ message: expect.stringContaining("not installed") });
    expect(h.ui.openView).not.toHaveBeenCalled();
  });

  it("says Creative is turned off when it is", async () => {
    const h = host([{ id: CREATIVE_APP, enabled: false }]);
    expect(await joinInMini("ev1", false, event(), h)).toMatchObject({ ok: false, message: expect.stringContaining("turned off") });
    expect(h.ui.openView).not.toHaveBeenCalled();
  });

  it("opens the session anyway when the list of apps cannot be read", async () => {
    for (const apps of [new Error("offline"), { apps: [] }, null]) {
      const h = host(apps);
      expect(await joinInMini("ev1", false, event(), h)).toEqual({ ok: true });
      expect(h.ui.openView).toHaveBeenCalledWith(opened);
    }
  });

  it("says why when the shell refuses to open it", async () => {
    const h = host([{ id: CREATIVE_APP }]);
    h.ui.openView.mockImplementation(() => { throw new Error("no such view"); });
    expect(await joinInMini("ev1", false, event(), h)).toEqual({ ok: false, message: "Could not open the live session: no such view" });
  });
});
