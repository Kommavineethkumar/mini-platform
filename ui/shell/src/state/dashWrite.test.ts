// Dashboard that writes itself, the shell's model (state/dashWrite.ts): which apps get a hint, the because line and the evidence.
import { describe, expect, it } from "vitest";
import {
  COUNTED_OPENS, KEEP_DAYS, MAX_OPENS, countedPart, dashHints, partsOf, emptyDashWrite, gravityPart, noteOpen, opensPart, parseDashWrite, partOf, pruneDashWrite, roomPart, schedulePart, when,
  type DwApp, type OpenRec,
} from "./dashWrite";

const DAY = 86_400_000;
/** Wednesday 9 December 2026, 10:00 local time. */
const NOW = new Date(2026, 11, 9, 10, 0).getTime();
const at = (daysAgo: number, h: number, m = 0) => { const d = new Date(NOW - daysAgo * DAY); d.setHours(h, m, 0, 0); return d.getTime(); };
const time = (t: number) => { const d = new Date(t); return `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`; };
const app = (id: string, name: string, widgets = 1, enabled = true): DwApp => ({ id, name, widgets, enabled });
const apps = (...a: DwApp[]) => new Map(a.map((x) => [x.id, x]));
const SCHED = app("dev.mini.schedule", "Schedule"), NOTES = app("dev.mini.notes", "Notes"), BROWSER = app("dev.mini.browser", "Browser");
const opensOf = (appId: string, ts: number[]): OpenRec[] => ts.map((t) => ({ app: appId, at: t }));
const must = <T>(v: T | null | undefined, what: string): T => { if (v == null) throw new Error(`${what} is not there`); return v; };

describe("parts of the day and days", () => {
  it("names the part of the day by the hour", () => {
    expect(partOf(at(0, 8))).toBe("morning");
    expect(partOf(at(0, 13))).toBe("afternoon");
    expect(partOf(at(0, 19))).toBe("evening");
    expect(partOf(at(0, 2))).toBe("night");
  });
  it("says today, yesterday or the weekday", () => {
    expect(when(at(0, 9, 4), NOW, time)).toBe("today at 9:04");
    expect(when(at(1, 9, 4), NOW, time)).toBe("yesterday at 9:04");
    expect(when(at(2, 9, 4), NOW, time)).toBe("Monday at 9:04");
  });
});

describe("opens", () => {
  it("says most mornings when most open days had a morning open", () => {
    const p = opensPart(SCHED, opensOf(SCHED.id, [at(1, 9, 4), at(2, 8, 30), at(3, 9, 15), at(5, 9), at(5, 15)]), NOW, time);
    expect(p?.because).toBe("You open Schedule most mornings");
    expect(p?.evidence[0]).toBe("Opened yesterday at 9:04");
    expect(p?.evidence.at(-1)).toBe("5 opens on 4 days, noticed on this device");
  });
  it("says most days when opens are spread over the day on five days this week", () => {
    const p = opensPart(NOTES, opensOf(NOTES.id, [at(1, 9), at(2, 14), at(3, 20), at(4, 9), at(5, 15), at(6, 21)]), NOW, time);
    expect(p?.because).toBe("You open Notes most days");
  });
  it("counts the days otherwise, and needs three of them", () => {
    expect(opensPart(NOTES, opensOf(NOTES.id, [at(1, 9), at(1, 10), at(8, 15)]), NOW, time)).toBeNull();
    expect(opensPart(NOTES, opensOf(NOTES.id, [at(1, 9), at(8, 15), at(12, 20)]), NOW, time)?.because).toBe("You opened Notes on 3 days in the last two weeks");
  });
  it("ignores opens of other apps, older than two weeks or in the future", () => {
    expect(opensPart(NOTES, [...opensOf(SCHED.id, [at(1, 9), at(2, 9), at(3, 9)]), ...opensOf(NOTES.id, [at(15, 9), at(16, 9), at(-1, 9)])], NOW, time)).toBeNull();
  });
});

describe("other sources", () => {
  it("uses the host's counters from the AK10 threshold", () => {
    expect(countedPart(NOTES, COUNTED_OPENS - 1)).toBeNull();
    expect(countedPart(NOTES, 12)?.because).toBe("You opened Notes 12 times this week");
  });
  it("names the room an app sits in when you keep entering it", () => {
    const rooms = [{ id: "r1", name: "Writing", apps: [NOTES.id], visits: [at(1, 9), at(2, 9), at(3, 9)] }, { id: "r2", name: "Other", apps: [SCHED.id], visits: [at(1, 9), at(2, 9), at(3, 9)] }];
    const p = roomPart(NOTES, rooms, NOW, time);
    expect(p?.because).toBe("Notes is in Writing, a room you entered on 3 days");
    expect(p?.evidence[0]).toBe("Entered the room Writing yesterday at 9:00");
    expect(roomPart(BROWSER, rooms, NOW, time)).toBeNull();
  });
  it("proposes Schedule from event times, never titles", () => {
    expect(schedulePart(SCHED, [at(0, 14)], NOW, time)).toBeNull();
    expect(schedulePart(SCHED, [at(0, 14), at(0, 16)], NOW, time)?.because).toBe("You have 2 events on Schedule today");
    const week = schedulePart(SCHED, [at(-1, 14), at(-3, 16), at(-20, 9)], NOW, time);
    expect(week?.because).toBe("You have 2 events on Schedule this week");
    expect(week?.evidence).toEqual(["An event tomorrow at 14:00", "An event Saturday at 16:00"]);
  });
  it("counts Gravity's heavy tabs of an app, with no titles", () => {
    expect(gravityPart(BROWSER, [{ appId: BROWSER.id, weight: 5, lastVisit: at(0, 9) }], NOW, time)).toBeNull();
    const g = gravityPart(BROWSER, [{ appId: BROWSER.id, weight: 5, lastVisit: at(0, 9) }, { appId: BROWSER.id, weight: 4, lastVisit: at(1, 9) }, { appId: BROWSER.id, weight: 1, lastVisit: at(0, 8) }], NOW, time);
    expect(g?.because).toBe("You keep going back to 2 Browser tabs");
    expect(g?.evidence).toEqual(["Went back to one of them today at 9:00", "Went back to one of them yesterday at 9:00"]);
  });
});

describe("dashHints", () => {
  const base = { now: NOW, time, scheduleApp: SCHED.id };
  it("merges the sources per app, strongest because first, and orders apps by score", () => {
    const hints = dashHints({
      ...base, apps: apps(SCHED, NOTES, BROWSER),
      opens: opensOf(SCHED.id, [at(1, 9), at(2, 9), at(3, 9), at(4, 9)]),
      events: [at(0, 14), at(0, 16)],
      counted: [{ app: NOTES.id, opens: 9 }],
    });
    expect(hints.map((h) => h.app)).toEqual([SCHED.id, NOTES.id]);
    expect(hints[0]?.because).toBe("You open Schedule most mornings");
    expect(hints[0]?.signals).toEqual(["opens", "schedule"]);
    expect(must(hints[0], "first hint").evidence.length).toBeLessThanOrEqual(6);
    expect(hints[1]?.signals).toEqual(["counted"]);
  });
  it("skips disabled apps, apps with no widget and the ones it is told to skip", () => {
    const hints = dashHints({
      ...base, apps: apps(app("a", "A", 0), app("b", "B", 1, false), app("c", "C")),
      opens: [...opensOf("a", [at(1, 9), at(2, 9), at(3, 9)]), ...opensOf("b", [at(1, 9), at(2, 9), at(3, 9)]), ...opensOf("c", [at(1, 9), at(2, 9), at(3, 9)])],
      skip: new Set(["c"]),
    });
    expect(hints).toEqual([]);
  });
  it("keeps every because line to 80 characters", () => {
    const long = app("x", "An app with a really very extraordinarily long name indeed, yes");
    const [h] = dashHints({ ...base, apps: apps(long), opens: opensOf("x", [at(1, 9), at(8, 15), at(12, 20)]) });
    expect(Array.from(must(h, "hint").because).length).toBeLessThanOrEqual(80);
  });
  it("sends at most eight hints", () => {
    const many = Array.from({ length: 12 }, (_, i) => app(`a${i}`, `App ${i}`));
    const hints = dashHints({ ...base, apps: apps(...many), opens: many.flatMap((a) => opensOf(a.id, [at(1, 9), at(2, 9), at(3, 9)])) });
    expect(hints).toHaveLength(8);
  });
});

describe("the lines behind a hint (toggle what you did this week)", () => {
  const base = { now: NOW, time, scheduleApp: SCHED.id };
  it("gives each moment a line whose id names the moment, not the words", () => {
    const p = must(opensPart(SCHED, opensOf(SCHED.id, [at(1, 9, 4), at(2, 8, 30), at(3, 9, 15)]), NOW, time), "opens part");
    expect(p.lines).toEqual([
      { id: `opens:${SCHED.id}:${at(1, 9, 4)}`, text: "Opened yesterday at 9:04" },
      { id: `opens:${SCHED.id}:${at(2, 8, 30)}`, text: "Opened Monday at 8:30" },
      { id: `opens:${SCHED.id}:${at(3, 9, 15)}`, text: "Opened Sunday at 9:15" },
    ]);
    // A day later the words change ("yesterday" becomes "Tuesday"), the ids do not.
    const later = must(opensPart(SCHED, opensOf(SCHED.id, [at(1, 9, 4), at(2, 8, 30), at(3, 9, 15)]), NOW + DAY, time), "opens part a day later");
    expect(later.lines.map((l) => l.id)).toEqual(p.lines.map((l) => l.id));
    expect(later.lines[0]?.text).toBe("Opened Tuesday at 9:04");
    expect(p.partial.many.replace("{n}", "2")).toBe("You opened Schedule on 2 days that still count");
    expect(p.partial.one).toBe("You opened Schedule on 1 day that still counts");
  });
  it("names a room entry by the room and the moment, so it is one line for every app in that room", () => {
    const rooms = [{ id: "r1", name: "Writing", apps: [NOTES.id, BROWSER.id], visits: [at(1, 9), at(2, 9), at(3, 9)] }];
    const a = must(roomPart(NOTES, rooms, NOW, time), "Notes room part"), b = must(roomPart(BROWSER, rooms, NOW, time), "Browser room part");
    expect(a.lines.map((l) => l.id)).toEqual(b.lines.map((l) => l.id));
    expect(a.partial.many).toBe("Notes is in Writing, a room you entered on {n} days that still count");
  });
  it("lines for events, the counters and Gravity carry times or counts only", () => {
    expect(must(schedulePart(SCHED, [at(-1, 14), at(-3, 16)], NOW, time), "schedule").lines.map((l) => l.text)).toEqual(["An event tomorrow at 14:00", "An event Saturday at 16:00"]);
    expect(must(countedPart(NOTES, 12), "counted").lines).toEqual([{ id: `counted:${NOTES.id}`, text: "12 opens counted on this computer in the last 7 days" }]);
    const g = must(gravityPart(BROWSER, [{ appId: BROWSER.id, weight: 5, lastVisit: at(0, 9) }, { appId: BROWSER.id, weight: 4, lastVisit: at(1, 9) }], NOW, time), "gravity");
    expect(g.lines.map((l) => l.id)).toEqual([`gravity:${BROWSER.id}:${at(0, 9)}`, `gravity:${BROWSER.id}:${at(1, 9)}`]);
  });
  it("sends every rule with at least one line, strongest first, six lines at most, ids unique", () => {
    const [h] = dashHints({
      ...base, apps: apps(SCHED),
      opens: opensOf(SCHED.id, [at(1, 9), at(2, 9), at(3, 9), at(4, 9), at(5, 9)]),
      events: [at(0, 14), at(0, 16), at(0, 17), at(-1, 9)],
      rooms: [{ id: "r1", name: "Planning", apps: [SCHED.id], visits: [at(1, 9), at(2, 9), at(3, 9)] }],
    });
    const parts = must(must(h, "hint").parts, "parts");
    expect(parts.map((p) => p.signal)).toEqual(["opens", "schedule", "room"]);
    expect(parts.map((p) => p.lines.length)).toEqual([4, 1, 1]);
    const ids = parts.flatMap((p) => p.lines.map((l) => l.id));
    expect(new Set(ids).size).toBe(ids.length);
    expect(parts[0]?.because).toBe(h?.because);
  });
  it("keeps two lines with the same moment apart", () => {
    const part = { signal: "schedule" as const, because: "B", evidence: [], score: 1, partial: { one: "o", many: "m" }, lines: [{ id: "event:x:1", text: "An event" }, { id: "event:x:1", text: "An event" }] };
    expect(partsOf([part])[0]?.lines.map((l) => l.id)).toEqual(["event:x:1", "event:x:1#2"]);
  });
});

describe("the record", () => {
  it("notes an open and drops what is older than four weeks", () => {
    let st = emptyDashWrite();
    st = noteOpen(st, "old", NOW - (KEEP_DAYS + 1) * DAY);
    st = noteOpen(st, "new", NOW);
    expect(st.opens.map((o) => o.app)).toEqual(["new"]);
    expect(noteOpen(st, "", NOW)).toBe(st);
  });
  it("keeps at most the newest opens", () => {
    let st = { opens: Array.from({ length: MAX_OPENS }, (_, i) => ({ app: "a", at: NOW - 1000 + i / 10 })) };
    st = noteOpen(st, "b", NOW);
    expect(st.opens).toHaveLength(MAX_OPENS);
    expect(st.opens.at(-1)?.app).toBe("b");
  });
  it("prunes old and future opens, and returns the same record when nothing changes", () => {
    const st = { opens: [{ app: "a", at: NOW - (KEEP_DAYS + 2) * DAY }, { app: "b", at: NOW - DAY }, { app: "c", at: NOW + DAY }] };
    expect(pruneDashWrite(st, NOW).opens.map((o) => o.app)).toEqual(["b"]);
    const clean = { opens: [{ app: "b", at: NOW - DAY }] };
    expect(pruneDashWrite(clean, NOW)).toBe(clean);
  });
  it("reads what was saved leniently", () => {
    expect(parseDashWrite(null)).toEqual(emptyDashWrite());
    expect(parseDashWrite("{not json")).toEqual(emptyDashWrite());
    expect(parseDashWrite(JSON.stringify({ opens: [{ app: "a", at: 2 }, { app: 3, at: 1 }, { app: "b", at: 1 }, "x"] })).opens).toEqual([{ app: "b", at: 1 }, { app: "a", at: 2 }]);
  });
});
