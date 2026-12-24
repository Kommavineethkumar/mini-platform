// Mise en place, the pure model (state/mise.ts): proposals from Schedule's next events and from rooms you keep opening at
// this hour, their because lines, ranking, de-duplication, "Not now" and "Never for this".
import { describe, expect, it } from "vitest";
import type { SavedLayout } from "./savedLayouts";
import {
  HOUR_WINDOW_MIN, LATE_MS, LEAD_MS, MAX_NEVER, NOTES_APP, SCHEDULE_APP, allowMise, emptyMise, eventBecause, eventLayout, eventsFromWidget, habitOf, layoutSig,
  miseApps, neverMise, parseMise, proposeMise, pruneMise, snoozeMise, titleFitsRoom, words, type MiseInput, type MiseRoom,
} from "./mise";

// Wednesday 9 December 2026, 9:40 local time.
const NOW = new Date(2026, 11, 9, 9, 40).getTime();
const at = (daysAgo: number, h: number, m = 0) => { const d = new Date(NOW); d.setDate(d.getDate() - daysAgo); d.setHours(h, m, 0, 0); return d.getTime(); };
const MIN = 60_000;
const time = (t: number) => { const d = new Date(t); return `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`; };
const bundle = (id: string, apps: string[]): SavedLayout => ({ id, name: id, kind: "bundle", pinned: false, mode: apps.length as 1 | 2 | 3, weights: apps.map(() => 1), panes: apps.map((appId, col) => ({ col, appId, viewId: "main" })), createdAt: 0, updatedAt: 0 });
const room = (id: string, name: string, apps: string[], visits: number[] = []): MiseRoom => ({ id, name, layout: bundle(id, apps), visits });
const input = (o: Partial<MiseInput> = {}): MiseInput => ({
  now: NOW, events: [], rooms: [], state: emptyMise(), available: () => true, onScreen: () => false, time, maxCols: 3, ...o,
});

describe("words and titles", () => {
  it("splits titles into plain lower case words", () => {
    expect(words("Café: Design-review (weekly)!")).toEqual(["cafe", "design", "review", "weekly"]);
  });
  it("a room fits an event whose title carries its whole name", () => {
    expect(titleFitsRoom("Weekly design review", "Design review")).toBe(true);
    expect(titleFitsRoom("Design reviewers sync", "Design review")).toBe(false);
    expect(titleFitsRoom("Review the design", "Design review")).toBe(false);
    expect(titleFitsRoom("Anything", "  ")).toBe(false);
  });
});

describe("because lines", () => {
  it("say when the event starts, in the person's clock", () => {
    expect(eventBecause({ id: "e", title: "Design review", start: NOW + 12 * MIN }, NOW, time)).toBe("Because your 9:52 Design review starts in 12 minutes.");
    expect(eventBecause({ id: "e", title: "Standup", start: NOW + MIN }, NOW, time)).toBe("Because your 9:41 Standup starts in 1 minute.");
    expect(eventBecause({ id: "e", title: "Standup", start: NOW }, NOW, time)).toBe("Because Standup starts now.");
    expect(eventBecause({ id: "e", title: "Standup", start: NOW - 4 * MIN }, NOW, time)).toBe("Because Standup started 4 minutes ago.");
  });
});

describe("event desks", () => {
  const ev = { id: "e1", title: "Design review", start: NOW + 12 * MIN };

  it("an event within the lead time gets Schedule beside Notes searched for its title", () => {
    const [p] = proposeMise(input({ events: [ev] }));
    expect(p).toMatchObject({ title: "Get panes ready for Design review", because: "Because your 9:52 Design review starts in 12 minutes.", rule: "event:design review", source: { kind: "event", eventId: "e1" } });
    expect(p!.layout.panes).toEqual([{ col: 0, appId: SCHEDULE_APP, viewId: "main" }, { col: 1, appId: NOTES_APP, viewId: "main", params: { query: "Design review" } }]);
    expect(p!.roomId).toBeUndefined();
    expect(p!.until).toBe(ev.start + 15 * MIN);
  });

  it("outside the lead time, or long started, there is nothing", () => {
    expect(proposeMise(input({ events: [{ ...ev, start: NOW + LEAD_MS + MIN }] }))).toEqual([]);
    expect(proposeMise(input({ events: [{ ...ev, start: NOW - LATE_MS - MIN }] }))).toEqual([]);
    expect(proposeMise(input({ events: [{ ...ev, start: NOW - 5 * MIN }] }))[0]?.because).toBe("Because Design review started 5 minutes ago.");
  });

  it("a room the title names is the desk, and setting it up enters that room", () => {
    const [p] = proposeMise(input({ events: [{ ...ev, title: "Weekly design review" }], rooms: [room("rm_a", "Design review", ["dev.mini.canvas", NOTES_APP])] }));
    expect(p).toMatchObject({ roomId: "rm_a", title: "Get panes ready for Weekly design review" });
    expect(p!.layout.panes!.map((x) => x.appId)).toEqual(["dev.mini.canvas", NOTES_APP]);
  });

  it("without Notes it is Schedule alone; with neither app there is nothing", () => {
    const noNotes = (appId: string) => appId !== NOTES_APP;
    expect(eventLayout(ev, noNotes)?.panes?.map((x) => x.appId)).toEqual([SCHEDULE_APP]);
    expect(eventLayout(ev, () => false)).toBeNull();
    expect(proposeMise(input({ events: [ev], available: () => false }))).toEqual([]);
  });

  it("the sooner event ranks first", () => {
    const later = { id: "e2", title: "Lunch with Sam", start: NOW + 25 * MIN };
    expect(proposeMise(input({ events: [later, ev] })).map((p) => p.title)).toEqual(["Get panes ready for Design review", "Get panes ready for Lunch with Sam"]);
  });
});

describe("habits", () => {
  it("counts earlier days near this time, on the same weekday and on any day", () => {
    const h = habitOf([at(7, 9, 30), at(14, 9, 50), at(1, 9, 45), at(2, 15, 0)], NOW);
    expect(h).toEqual({ weekdayDays: 2, anyDays: 3, usual: 9 * 60 + 45 });
  });
  it("nothing when already opened near now today, or too long ago", () => {
    expect(habitOf([at(7, 9, 30), at(14, 9, 30), at(0, 9, 20)], NOW)).toBeNull();
    expect(habitOf([at(40, 9, 30), at(47, 9, 30)], NOW)).toBeNull();
    expect(habitOf([at(7, 9, 40 + HOUR_WINDOW_MIN + 5)], NOW)).toBeNull();
  });

  it("a room opened on two Wednesdays around now is proposed for this Wednesday", () => {
    const [p] = proposeMise(input({ rooms: [room("rm_w", "Writing", ["dev.mini.editor", NOTES_APP], [at(7, 9, 30), at(14, 9, 40)])] }));
    expect(p).toMatchObject({ title: "Get panes ready for Writing", because: "Because you usually open Writing on Wednesdays around 9:40.", roomId: "rm_w", rule: "room:rm_w" });
  });
  it("a room opened on three different days around now is a daily habit", () => {
    const [p] = proposeMise(input({ rooms: [room("rm_m", "Morning", ["dev.mini.reader"], [at(1, 9, 0), at(2, 9, 10), at(3, 9, 5)])] }));
    expect(p?.because).toBe("Because you open Morning most days around 9:05.");
  });
  it("once is not a habit", () => {
    expect(proposeMise(input({ rooms: [room("rm_x", "Once", ["a"], [at(7, 9, 40)])] }))).toEqual([]);
  });
});

describe("ranking and filtering", () => {
  const ev = { id: "e1", title: "Design review", start: NOW + 10 * MIN };
  const habit = room("rm_d", "Design review", ["dev.mini.canvas"], [at(7, 9, 40), at(14, 9, 40)]);

  it("an event outranks a habit, and the same room from both is one proposal", () => {
    const ps = proposeMise(input({ events: [ev], rooms: [habit] }));
    expect(ps).toHaveLength(1);
    expect(ps[0]).toMatchObject({ roomId: "rm_d", source: { kind: "event" } });
  });

  it("drops what is snoozed, ruled out, already on screen, or cannot open", () => {
    const [p] = proposeMise(input({ events: [ev] }));
    expect(proposeMise(input({ events: [ev], state: snoozeMise(emptyMise(), p!, NOW) }))).toEqual([]);
    // The snooze runs out with the moment.
    expect(proposeMise(input({ now: p!.until + 1, events: [{ ...ev, start: p!.until + 10 * MIN }], state: snoozeMise(emptyMise(), p!, NOW) }))).toHaveLength(1);
    expect(proposeMise(input({ events: [ev], state: neverMise(emptyMise(), p!.rule) }))).toEqual([]);
    // Never for a room covers that room through an event too.
    expect(proposeMise(input({ events: [ev], rooms: [habit], state: neverMise(emptyMise(), "room:rm_d") }))).toEqual([]);
    expect(proposeMise(input({ events: [ev], onScreen: () => true }))).toEqual([]);
    expect(proposeMise(input({ rooms: [habit], available: () => false }))).toEqual([]);
  });

  it("names the apps a desk opens", () => {
    const l = bundle("x", ["a", "b", "c"]);
    expect(miseApps(l, (id) => id.toUpperCase())).toBe("A, B beside C");
    expect(miseApps({ ...bundle("y", ["a"]), dock: { size: 200, span: "first", appId: "t", viewId: "main" } }, (id) => id)).toBe("a with t in the dock");
    expect(layoutSig(l)).toBe("3|a:main,b:main,c:main|");
  });
});

describe("answers", () => {
  it("Not now lasts until its moment ends; old snoozes are pruned", () => {
    const s = snoozeMise(emptyMise(), { key: "k", until: NOW + MIN }, NOW);
    expect(s.snoozed).toEqual({ k: NOW + MIN });
    expect(pruneMise(s, NOW + 2 * MIN).snoozed).toEqual({});
    expect(pruneMise(s, NOW)).toBe(s);
  });
  it("Never for this is remembered once, capped, and can be taken back", () => {
    let s = neverMise(neverMise(emptyMise(), "a"), "a");
    expect(s.never).toEqual(["a"]);
    for (let k = 0; k < MAX_NEVER + 5; k++) s = neverMise(s, `r${k}`);
    expect(s.never).toHaveLength(MAX_NEVER);
    expect(allowMise(s, `r${MAX_NEVER + 4}`).never).not.toContain(`r${MAX_NEVER + 4}`);
  });
  it("reads stored answers and drops anything malformed", () => {
    expect(parseMise(JSON.stringify({ snoozed: { a: 5, b: "x" }, never: ["r", 3, ""] }))).toEqual({ snoozed: { a: 5 }, never: ["r"] });
    expect(parseMise("{oops")).toEqual(emptyMise());
    expect(parseMise(null)).toEqual(emptyMise());
  });
});

describe("Schedule's widget rows", () => {
  it("become events; rows without a title or a time are skipped", () => {
    const data = { kind: "timeline", items: [
      { id: "a", title: "  Design   review ", time: NOW + MIN, private: true },
      { id: "b", title: "", time: NOW },
      { id: "c", title: "No time" },
      "junk",
    ] };
    expect(eventsFromWidget(data)).toEqual([{ id: "a", title: "Design review", start: NOW + MIN, private: true }]);
    expect(eventsFromWidget({ kind: "empty" })).toEqual([]);
    expect(eventsFromWidget(null)).toEqual([]);
  });
});
