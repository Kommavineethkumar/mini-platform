import { describe, expect, it } from "vitest";
import {
  breakDue, deskObjects, deskPhase, deskSentence, dueToday, keptStone, lengthWords, lightAt, minuteOfDay, objectLabel, stepStretch, stickyLabel, strongestRim,
  todaysNext, whenOf, BREAK_AFTER_MIN, FOCUS_BREAK_SHOWS_MS, MAX_STICKIES, PHASE_START, STRETCH_GAP_MS, SUNRISE_MIN, SUNSET_MIN, WINDOW_H, WINDOW_W,
  type BreakInput, type DeskInput, type DeskObject, type DeskStone, type Stretch,
} from "./deskHour";
import type { NextThing } from "./nextThing";

// Wednesday 9 December 2026, 9:40 local time.
const NOW = new Date(2026, 11, 9, 9, 40).getTime();
const MIN = 60_000;
const at = (hh: number, mm = 0, dayShift = 0) => { const d = new Date(NOW); d.setDate(d.getDate() + dayShift); d.setHours(hh, mm, 0, 0); return d.getTime(); };
const time = (t: number) => { const d = new Date(t); return `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`; };
const nth = <T,>(xs: readonly T[], i: number): T => { const x = xs[i]; if (x === undefined) throw new Error(`no item ${i}`); return x; };
const input = (over: Partial<DeskInput> = {}): DeskInput => ({ now: NOW, next: null, events: [], stones: [], season: null, rims: [], time, ...over });
const stone = (over: Partial<DeskStone> = {}): DeskStone => ({ id: "s1", title: "Launch plan", app: "Notes", state: "kept", createdAt: NOW - 60 * MIN, keptAt: NOW - 30 * MIN, ...over });
const meeting = (eventId: string): NextThing => ({
  kind: "meeting", key: `event:${eventId}:${NOW + 10 * MIN}`, rule: "event:design review", title: "Open the notes for Design review",
  because: "Because your 9:50 Design review starts in 10 minutes.", act: { kind: "layout", layout: { id: "x", name: "x", kind: "bundle", pinned: false, mode: 1, weights: [1], panes: [], createdAt: 0, updatedAt: 0 } }, score: 990, until: NOW + 25 * MIN,
});

describe("the hour", () => {
  it("has four phases on the device's clock, with their edges where they say", () => {
    expect(deskPhase(PHASE_START.morning)).toBe("morning");
    expect(deskPhase(PHASE_START.morning - 1)).toBe("night");
    expect(deskPhase(11 * 60 + 59)).toBe("morning");
    expect(deskPhase(PHASE_START.afternoon)).toBe("afternoon");
    expect(deskPhase(PHASE_START.evening - 1)).toBe("afternoon");
    expect(deskPhase(PHASE_START.evening)).toBe("evening");
    expect(deskPhase(PHASE_START.night)).toBe("night");
    expect(deskPhase(0)).toBe("night");
    expect(deskPhase(1440 + 9 * 60)).toBe("morning"); // wraps
    expect(minuteOfDay(NOW)).toBe(9 * 60 + 40);
  });

  it("moves the sun across the window with the minute, high at midday and low at either end", () => {
    const rise = lightAt(SUNRISE_MIN), noon = lightAt(13 * 60), late = lightAt(SUNSET_MIN);
    expect(rise.body).toBe("sun");
    expect(rise.x).toBeLessThan(noon.x);
    expect(noon.x).toBeLessThan(late.x);
    expect(noon.y).toBeLessThan(rise.y); // smaller y is higher
    expect(noon.y).toBeLessThan(late.y);
    for (const l of [rise, noon, late]) { expect(l.x).toBeGreaterThanOrEqual(0); expect(l.x).toBeLessThanOrEqual(WINDOW_W); expect(l.y).toBeGreaterThanOrEqual(0); expect(l.y).toBeLessThanOrEqual(WINDOW_H); }
    expect(lightAt(9 * 60).x).not.toBe(lightAt(9 * 60 + 30).x);
  });

  it("puts the moon out at night and before sunrise, and never moves it", () => {
    expect(lightAt(23 * 60)).toEqual(lightAt(2 * 60));
    expect(lightAt(23 * 60).body).toBe("moon");
    expect(lightAt(5 * 60 + 30).body).toBe("moon"); // morning phase, the sun not up yet
    expect(lightAt(20 * 60 + 30).body).toBe("moon"); // evening, after sunset
  });

  it("keeps the light still within a phase when it must not drift (reduced motion)", () => {
    expect(lightAt(8 * 60, true)).toEqual(lightAt(11 * 60 + 30, true));
    expect(lightAt(12 * 60, true)).toEqual(lightAt(16 * 60 + 50, true));
    expect(lightAt(17 * 60, true)).toEqual(lightAt(20 * 60 + 55, true));
    expect(lightAt(5 * 60 + 30, true).body).toBe("sun"); // the morning's still light, not the moon
    expect(lightAt(22 * 60, true).body).toBe("moon");
    expect(lightAt(9 * 60, true)).not.toEqual(lightAt(14 * 60, true)); // the phases still differ
  });
});

describe("the things on the desk", () => {
  it("is clear when there is nothing", () => {
    expect(deskObjects(input())).toEqual([]);
    expect(deskSentence("morning", [])).toBe("Morning light. The desk is clear.");
  });

  it("shows today's next event: the first still to come, or begun up to 10 minutes ago; never tomorrow's", () => {
    const events = [
      { id: "late", title: "Standup", start: NOW - 20 * MIN },
      { id: "on", title: "Retro", start: NOW - 5 * MIN },
      { id: "later", title: "Design review", start: at(14) },
      { id: "tomorrow", title: "Planning", start: at(9, 0, 1) },
    ];
    expect(todaysNext(events, NOW)?.id).toBe("on");
    expect(todaysNext(events.filter((e) => e.id !== "on"), NOW)?.id).toBe("later");
    expect(todaysNext(events.slice(3), NOW)).toBeNull();
    const [o] = deskObjects(input({ events }));
    expect(o).toMatchObject({ kind: "event", eventId: "on", title: "Retro", when: "started 5 minutes ago", private: false });
    expect(whenOf(at(14), NOW, time)).toBe("at 14:00");
    expect(whenOf(NOW, NOW, time)).toBe("now");
    expect(whenOf(NOW - MIN, NOW, time)).toBe("started 1 minute ago");
  });

  it("never names a private event", () => {
    const [o] = deskObjects(input({ events: [{ id: "p", title: "Doctor", start: at(11), private: true }] }));
    expect(o).toMatchObject({ kind: "event", title: "A private event", private: true });
    expect(objectLabel(o as DeskObject)).not.toContain("Doctor");
  });

  it("shows the stone kept most lately; drafts and dissolved stones are not kept", () => {
    expect(keptStone([stone({ state: "draft" }), stone({ id: "s2", state: "dissolved" })])).toBeNull();
    expect(keptStone([stone({ id: "old", keptAt: NOW - 90 * MIN }), stone({ id: "new", keptAt: NOW - 5 * MIN }), stone({ id: "blank", title: " " })])?.id).toBe("new");
    expect(deskObjects(input({ stones: [stone()] }))).toEqual([{ kind: "stone", stoneId: "s1", title: "Launch plan", app: "Notes" }]);
  });

  it("puts the next thing on as a note, and shows one thing once", () => {
    const events = [{ id: "ev1", title: "Design review", start: NOW + 10 * MIN }];
    // The note is that meeting: no card beside it.
    expect(deskObjects(input({ next: meeting("ev1"), events })).map((o) => o.kind)).toEqual(["note"]);
    // Another event still gets its card.
    expect(deskObjects(input({ next: meeting("other"), events })).map((o) => o.kind)).toEqual(["note", "event"]);
    // The note picks up the kept stone: no pebble beside it.
    const pick: NextThing = { ...meeting("x"), kind: "draft", act: { kind: "stone", stoneId: "s1" } };
    expect(deskObjects(input({ next: pick, stones: [stone()] })).map((o) => o.kind)).toEqual(["note"]);
  });

  it("puts the season on the calendar and the most pressing lit pane on the laptop", () => {
    expect(strongestRim([{ paneId: "a", app: "Agent", kind: "working" }, { paneId: "b", app: "Browser", kind: "needs" }, { paneId: "c", app: "Notes", kind: "listening" }])?.paneId).toBe("b");
    const objs = deskObjects(input({ season: "Work", rims: [{ paneId: "a", app: "Agent", kind: "working" }] }));
    expect(objs).toEqual([{ kind: "calendar", season: "Work", day: "Wednesday" }, { kind: "laptop", paneId: "a", app: "Agent", rim: "working" }]);
    expect(objectLabel(objs[1] as DeskObject)).toBe("Agent: Working. Goes to that pane.");
  });

  it("orders the desk left to right and says what is on it", () => {
    const objs = deskObjects(input({ next: meeting("other"), events: [{ id: "e", title: "Retro", start: at(16) }], stones: [stone()], season: "Work", rims: [{ paneId: "a", app: "Agent", kind: "needs" }] }));
    expect(objs.map((o) => o.kind)).toEqual(["note", "event", "stone", "calendar", "laptop"]);
    expect(deskSentence("evening", objs)).toBe("Evening, the lamp is on. On the desk: a note, today's next event, a kept stone, the calendar and the laptop.");
    expect(deskSentence("night", objs.slice(0, 1))).toBe("Night, the lamp is on. On the desk: a note.");
    expect(objectLabel(objs[0] as DeskObject)).toBe("Note: Open the notes for Design review. Because your 9:50 Design review starts in 10 minutes.");
  });
});

describe("the sticky notes: what is due today", () => {
  const events = [
    { id: "card", title: "Standup", start: at(10) },
    { id: "b", title: "Write the release notes", start: at(15) },
    { id: "a", title: "Review the budget", start: at(11, 30) },
    { id: "p", title: "Doctor", start: at(13), private: true },
    { id: "c", title: "Ship the build", start: at(17) },
    { id: "gone", title: "Breakfast", start: NOW - 30 * MIN },
    { id: "tomorrow", title: "Planning", start: at(9, 0, 1) },
  ];

  it("are today's items still to come, soonest first, at most three, leaving out what is already on the desk", () => {
    expect(dueToday(events, NOW, new Set(["card"])).map((e) => e.id)).toEqual(["a", "p", "b"]);
    expect(MAX_STICKIES).toBe(3);
    expect(dueToday(events, NOW, new Set(["card", "a", "p"])).map((e) => e.id)).toEqual(["b", "c"]);
    expect(dueToday([...events, nth(events, 1)], NOW, new Set(["card", "a", "p", "c"])).map((e) => e.id)).toEqual(["b"]); // one id once
    expect(dueToday([], NOW, new Set())).toEqual([]);
  });

  it("never repeat the event's card or the note's meeting, and never name a private item", () => {
    const objs = deskObjects(input({ events, due: events }));
    expect(objs.map((o) => o.kind)).toEqual(["event", "stickies"]);
    const st = objs[1] as Extract<DeskObject, { kind: "stickies" }>;
    expect(st.notes.map((t) => t.eventId)).toEqual(["a", "p", "b"]);
    expect(st.notes[1]).toMatchObject({ title: "A private event", private: true });
    expect(JSON.stringify(st)).not.toContain("Doctor");
    expect(stickyLabel(nth(st.notes, 0))).toBe("Due today: Review the budget, at 11:30. Opens Schedule.");
    expect(objectLabel(st)).toBe("Due today: 3 sticky notes.");
    // The note is the 11:30 meeting: it is not a sticky too.
    const note: NextThing = { ...meeting("a"), key: `event:a:${at(11, 30)}` };
    const withNote = deskObjects(input({ next: note, events, due: events }));
    const notes = (withNote.find((o) => o.kind === "stickies") as Extract<DeskObject, { kind: "stickies" }>).notes.map((t) => t.eventId);
    expect(notes).not.toContain("a");
    expect(notes).not.toContain("card");
  });

  it("are not drawn without the read (Mise en place and The next thing both off)", () => {
    expect(deskObjects(input({ events })).map((o) => o.kind)).toEqual(["event"]);
  });
});

describe("the mug: a break after a long stretch", () => {
  const b = (over: Partial<BreakInput> = {}): BreakInput => ({ now: NOW, stretch: null, takenAt: null, focus: null, focusing: false, ...over });

  it("follows a stretch minute by minute; a gap or being away starts it again", () => {
    let s: Stretch | null = null;
    for (let m = 0; m <= 30; m++) s = stepStretch(s, NOW + m * MIN, false);
    expect(s).toEqual({ start: NOW, last: NOW + 30 * MIN });
    expect(stepStretch(s, NOW + 30 * MIN, false)).toBe(s); // the same minute changes nothing
    expect(stepStretch(s, NOW + 30 * MIN + STRETCH_GAP_MS + MIN, false)).toEqual({ start: NOW + 30 * MIN + STRETCH_GAP_MS + MIN, last: NOW + 30 * MIN + STRETCH_GAP_MS + MIN });
    expect(stepStretch(s, NOW + 31 * MIN, true)).toBeNull();
    expect(stepStretch(s, NOW - MIN, false)).toEqual({ start: NOW - MIN, last: NOW - MIN }); // the clock went back
  });

  it("is due after a long stretch, not before, and not once the stretch has gone quiet", () => {
    const start = NOW - BREAK_AFTER_MIN * MIN;
    expect(breakDue(b({ stretch: { start: start + MIN, last: NOW } }))).toBeNull();
    expect(breakDue(b({ stretch: { start, last: NOW } }))).toEqual({ why: "stretch", minutes: 90 });
    expect(breakDue(b({ stretch: { start: start - 10 * MIN, last: NOW - STRETCH_GAP_MS - MIN } }))).toBeNull();
    expect(breakDue(b({ stretch: { start, last: NOW }, focusing: true }))).toBeNull(); // not in the middle of a focus block
  });

  it("is due when a focus block of 25 minutes or more ends, for a while, until it is taken", () => {
    const focus = { startedAt: NOW - 55 * MIN, endedAt: NOW - 5 * MIN };
    expect(breakDue(b({ focus }))).toEqual({ why: "focus", minutes: 50 });
    expect(breakDue(b({ focus: { startedAt: NOW - 20 * MIN, endedAt: NOW - MIN } }))).toBeNull(); // too short
    expect(breakDue(b({ focus, now: focus.endedAt + FOCUS_BREAK_SHOWS_MS + MIN }))).toBeNull(); // long past
    expect(breakDue(b({ focus, takenAt: NOW - MIN }))).toBeNull(); // taken since
    expect(breakDue(b({ focus, takenAt: NOW - 30 * MIN }))).toEqual({ why: "focus", minutes: 50 }); // taken before the block
  });

  it("sits on the desk after the stone and says why, in words", () => {
    const objs = deskObjects(input({ stones: [stone()], rest: { why: "stretch", minutes: 100 }, season: "Work" }));
    expect(objs.map((o) => o.kind)).toEqual(["stone", "mug", "calendar"]);
    expect(objectLabel(nth(objs, 1))).toBe("A mug: a break is due, after 1 h 40 min at the desk. Take it; the desk counts again from now.");
    expect(objectLabel({ kind: "mug", why: "focus", minutes: 50 })).toBe("A mug: a break is due, after your 50 min focus block. Take it; the desk counts again from now.");
    expect([lengthWords(50), lengthWords(120), lengthWords(95)]).toEqual(["50 min", "2 h", "1 h 35 min"]);
  });
});

describe("the plant: the Agent", () => {
  it("stands at the left of the desk with the Agent's mood, and only with an Agent", () => {
    expect(deskObjects(input({ agent: null }))).toEqual([]);
    const objs = deskObjects(input({ agent: { mood: "idle" }, next: meeting("x") }));
    expect(objs.map((o) => o.kind)).toEqual(["plant", "note"]);
    expect(objectLabel(nth(objs, 0))).toBe("The Agent, as a plant: Idle. Opens the Agent.");
    expect(objectLabel({ kind: "plant", mood: "working", runId: "r1" })).toBe("The Agent, as a plant: Working. Opens the run it is working on.");
    expect(objectLabel({ kind: "plant", mood: "waiting", runId: "r1" })).toBe("The Agent, as a plant: Waiting on you. Opens the run that waits on you.");
    expect(deskSentence("morning", objs)).toBe("Morning light. On the desk: the plant and a note.");
  });

  it("puts every object in its place, left to right", () => {
    const events = [{ id: "e", title: "Retro", start: at(16) }, { id: "f", title: "Ship", start: at(17) }];
    const objs = deskObjects(input({
      agent: { mood: "working", runId: "r1" }, next: meeting("other"), events, due: events, stones: [stone()], rest: { why: "stretch", minutes: 95 },
      season: "Work", rims: [{ paneId: "a", app: "Agent", kind: "needs" }],
    }));
    expect(objs.map((o) => o.kind)).toEqual(["plant", "note", "event", "stickies", "stone", "mug", "calendar", "laptop"]);
  });
});
