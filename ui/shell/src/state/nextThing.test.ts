// The next thing, the pure model (state/nextThing.ts): one suggestion from local signals (Schedule, Cairn, Rooms, Tape and
// Journal, Gravity), its because line, the ranking between sources, and how "Not now" is remembered and teaches it.
import { describe, expect, it } from "vitest";
import type { SavedLayout } from "./savedLayouts";
import { NOTES_APP, SCHEDULE_APP, type MiseRoom } from "./mise";
import {
  DISMISS_DAYS, DISMISS_DROP, DISMISS_PENALTY, DRAFT_HOURS, ITEM_SNOOZE_MS, QUIET_MS, TAB_AWAY_MS, besideWords, deskSig, doWords, doneNext, emptyNext,
  nextThing, notNowNext, opensWords, parseNext, pruneNext, rankNext, recentDismissals, undoNotNowNext, whenWords,
  type DeskVisit, type NextInput, type NextStone, type NextTab,
} from "./nextThing";

// Wednesday 9 December 2026, 9:40 local time.
const NOW = new Date(2026, 11, 9, 9, 40).getTime();
const at = (daysAgo: number, h: number, m = 0) => { const d = new Date(NOW); d.setDate(d.getDate() - daysAgo); d.setHours(h, m, 0, 0); return d.getTime(); };
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const time = (t: number) => { const d = new Date(t); return `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`; };
const bundle = (id: string, apps: string[]): SavedLayout => ({ id, name: id, kind: "bundle", pinned: false, mode: apps.length as 1 | 2 | 3, weights: apps.map(() => 1), panes: apps.map((appId, col) => ({ col, appId, viewId: "main" })), createdAt: 0, updatedAt: 0 });
const room = (id: string, name: string, apps: string[], visits: number[] = []): MiseRoom => ({ id, name, layout: bundle(id, apps), visits });
const stone = (o: Partial<NextStone> = {}): NextStone => ({ id: "st1", paneId: "v9", appId: NOTES_APP, app: "Notes", title: "Launch plan", kind: "edit", state: "draft", createdAt: NOW - 2 * HOUR, ...o });
const desk = (daysAgo: number, h: number, m = 0, o: Partial<DeskVisit> = {}): DeskVisit => ({
  at: at(daysAgo, h, m), sig: "dev.mini.editor/main,dev.mini.terminal/main", names: ["Editor", "Terminal"], ref: { kind: "moment", id: `m${daysAgo}` }, ...o,
});
const tab = (o: Partial<NextTab> = {}): NextTab => ({ key: "dev.mini.browser:t1", appId: "dev.mini.browser", id: "t1", title: "Release dashboard", app: "Browser", weight: 6, lastVisit: NOW - 2 * HOUR, selected: false, ...o });
const input = (o: Partial<NextInput> = {}): NextInput => ({
  now: NOW, events: [], rooms: [], stones: [], desks: [], tabs: [], state: emptyNext(), miseNever: [], miseSnoozed: {},
  available: () => true, onScreen: () => false, paneIds: new Set(), roomId: null, deskSig: "", time, maxCols: 3, ...o,
});

describe("words", () => {
  it("names columns side by side", () => {
    expect(besideWords([])).toBe("");
    expect(besideWords(["Notes"])).toBe("Notes");
    expect(besideWords(["Editor", "Terminal"])).toBe("Editor beside Terminal");
    expect(besideWords(["Browser", "Notes", "Editor"])).toBe("Browser, Notes beside Editor");
  });
  it("says when, relative to today", () => {
    expect(whenWords(at(0, 8, 5), NOW, time)).toBe("at 8:05");
    expect(whenWords(at(1, 17, 30), NOW, time)).toBe("yesterday at 17:30");
    expect(whenWords(at(2, 17, 30), NOW, time)).toBe("on Monday at 17:30");
  });
  it("a desk signature is apps and views by column", () => {
    expect(deskSig([{ appId: "a", viewId: "main" }, null, { appId: "b", viewId: "x" }])).toBe("a/main,-,b/x");
  });
});

describe("one suggestion, not a feed", () => {
  it("nothing to go on means nothing on the card", () => {
    expect(nextThing(input())).toBeNull();
  });

  it("the meeting about to start, with its notes, beats everything else", () => {
    const t = nextThing(input({
      events: [{ id: "e1", title: "Design review", start: NOW + 10 * MIN }],
      stones: [stone()], tabs: [tab()], rooms: [room("rm_w", "Writing", ["dev.mini.notes"], [at(7, 9, 30), at(14, 9, 35)])],
    }))!;
    expect(t).toMatchObject({ kind: "meeting", title: "Open the notes for Design review", because: "Because your 9:50 Design review starts in 10 minutes.", rule: "event:design review" });
    expect(t.act.kind).toBe("layout");
    if (t.act.kind === "layout") expect(t.act.layout.panes).toEqual([{ col: 0, appId: SCHEDULE_APP, viewId: "main" }, { col: 1, appId: NOTES_APP, viewId: "main", params: { query: "Design review" } }]);
    // Only ever one: the rest are ranked behind it.
    expect(rankNext(input({ events: [{ id: "e1", title: "Design review", start: NOW + 10 * MIN }], stones: [stone()], tabs: [tab()] })).map((c) => c.kind)).toEqual(["meeting", "draft", "tab"]);
  });

  it("a meeting whose title names a room goes to that room; none while you are already in it", () => {
    const rooms = [room("rm_d", "Design review", ["dev.mini.canvas", NOTES_APP])];
    const ev = { id: "e1", title: "Weekly design review", start: NOW + 5 * MIN };
    expect(nextThing(input({ events: [ev], rooms }))).toMatchObject({ title: "Go to Design review for Weekly design review", act: { kind: "room", roomId: "rm_d" } });
    expect(nextThing(input({ events: [ev], rooms, roomId: "rm_d" }))).toBeNull();
  });

  it("a private event is never offered, nor one Mise en place was told never to offer", () => {
    expect(nextThing(input({ events: [{ id: "e1", title: "Doctor", start: NOW + 5 * MIN, private: true }] }))).toBeNull();
    expect(nextThing(input({ events: [{ id: "e1", title: "Design review", start: NOW + 5 * MIN }], miseNever: ["event:design review"] }))).toBeNull();
  });

  it("a meeting desk already on screen, or outside the window, is not offered", () => {
    expect(nextThing(input({ events: [{ id: "e1", title: "Standup", start: NOW + 5 * MIN }], onScreen: () => true }))).toBeNull();
    expect(nextThing(input({ events: [{ id: "e1", title: "Standup", start: NOW + 45 * MIN }] }))).toBeNull();
    expect(nextThing(input({ events: [{ id: "e1", title: "Standup", start: NOW - 20 * MIN }] }))).toBeNull();
  });
});

describe("the draft you left", () => {
  it("an editing pane left a while ago, not showing now, is picked up", () => {
    const t = nextThing(input({ stones: [stone()] }))!;
    expect(t).toMatchObject({ kind: "draft", title: "Continue Launch plan", because: "Because you left Launch plan in Notes at 7:40 and haven't been back to it.", act: { kind: "stone", stoneId: "st1" } });
  });
  it("not a reading pane, not one still on screen, not a stale draft; a kept stone lasts longer", () => {
    expect(nextThing(input({ stones: [stone({ kind: "read" })] }))).toBeNull();
    expect(nextThing(input({ stones: [stone()], paneIds: new Set(["v9"]) }))).toBeNull();
    expect(nextThing(input({ stones: [stone({ createdAt: NOW - (DRAFT_HOURS + 1) * HOUR })] }))).toBeNull();
    expect(nextThing(input({ stones: [stone({ state: "kept", createdAt: at(2, 17, 0) })] }))?.because).toBe("Because you left Launch plan in Notes on Monday at 17:00 and haven't been back to it.");
    expect(nextThing(input({ stones: [stone({ state: "dissolved" })] }))).toBeNull();
  });
  it("the more recent draft wins", () => {
    expect(nextThing(input({ stones: [stone({ id: "old", createdAt: NOW - 8 * HOUR }), stone({ id: "new", title: "Essay", createdAt: NOW - HOUR })] }))?.key).toBe("stone:new");
  });
});

describe("habits at this hour", () => {
  it("a room opened at this hour on this weekday", () => {
    const rooms = [room("rm_w", "Writing", [NOTES_APP], [at(7, 9, 30), at(14, 9, 35)])];
    expect(nextThing(input({ rooms }))).toMatchObject({ kind: "room", title: "Open Writing", because: "Because you usually open Writing on Wednesdays around 9:35.", act: { kind: "room", roomId: "rm_w" } });
    expect(nextThing(input({ rooms, roomId: "rm_w" }))).toBeNull();
    expect(nextThing(input({ rooms, miseNever: ["room:rm_w"] }))).toBeNull();
  });

  it("a desk from Tape and Journal kept at this hour, the same desk counted once per day across both", () => {
    const desks = [desk(1, 9, 30), desk(2, 9, 45, { ref: { kind: "journal", id: "jr_a" } }), desk(3, 9, 20), desk(3, 9, 25, { ref: { kind: "journal", id: "jr_b" } })];
    const t = nextThing(input({ desks }))!;
    expect(t).toMatchObject({ kind: "desk", title: "Open Editor beside Terminal", because: "Because you have Editor beside Terminal most days around 9:30.", act: { kind: "moment", momentId: "m1" } });
    // Two days only (a different weekday each): not yet a habit.
    expect(nextThing(input({ desks: desks.slice(0, 2) }))).toBeNull();
    // Already on screen, or already had today near now: nothing.
    expect(nextThing(input({ desks, deskSig: "dev.mini.editor/main,dev.mini.terminal/main" }))).toBeNull();
    expect(nextThing(input({ desks: [...desks, desk(0, 9, 10)] }))).toBeNull();
    // Far from this hour: nothing.
    expect(nextThing(input({ desks: [desk(1, 15), desk(2, 15), desk(3, 15)] }))).toBeNull();
  });

  it("a desk on the same weekday twice says so", () => {
    expect(nextThing(input({ desks: [desk(7, 9, 40), desk(14, 9, 40)] }))?.because).toBe("Because you usually have Editor beside Terminal on Wednesdays around 9:40.");
  });
});

describe("the tab you keep coming back to", () => {
  it("a heavy tab you have been away from", () => {
    expect(nextThing(input({ tabs: [tab()] }))).toMatchObject({ kind: "tab", title: "Go back to Release dashboard", because: "Because it is the Browser tab you keep coming back to, and you left it at 7:40.", act: { kind: "tab", appId: "dev.mini.browser", entryId: "t1" } });
  });
  it("not a light one, not the one in front of you, not one you just left", () => {
    expect(nextThing(input({ tabs: [tab({ weight: 1 })] }))).toBeNull();
    expect(nextThing(input({ tabs: [tab({ selected: true })] }))).toBeNull();
    expect(nextThing(input({ tabs: [tab({ lastVisit: NOW - TAB_AWAY_MS + MIN })] }))).toBeNull();
  });
  it("ranks below a habit and a draft", () => {
    const rooms = [room("rm_w", "Writing", [NOTES_APP], [at(7, 9, 30), at(14, 9, 35)])];
    expect(rankNext(input({ tabs: [tab({ weight: 40 })], rooms, stones: [stone()] })).map((c) => c.kind)).toEqual(["draft", "room", "tab"]);
  });
});

describe("Not now, remembered on this device", () => {
  const base = input({ stones: [stone()], tabs: [tab()] });

  it("hides that suggestion, and the quiet after it holds back the rest except a meeting", () => {
    const t = nextThing(base)!;
    const s = notNowNext(emptyNext(), t, NOW);
    expect(s.snoozed[t.key]).toBe(NOW + ITEM_SNOOZE_MS);
    expect(s.quietUntil).toBe(NOW + QUIET_MS);
    expect(nextThing({ ...base, state: s })).toBeNull();
    expect(nextThing({ ...base, state: s, now: NOW + QUIET_MS + MIN })?.kind).toBe("tab");
    expect(nextThing({ ...base, state: s, events: [{ id: "e", title: "Standup", start: NOW + 5 * MIN }] })?.kind).toBe("meeting");
  });

  it("each dismissal lowers the rule; three in two weeks and it is not offered", () => {
    const t = nextThing(base)!;
    // Each "Not now" snoozed only its own moment, which has passed; what stays is the count against the rule.
    const on = (when: number) => ({ ...t, until: when + 1 });
    let s = notNowNext(emptyNext(), on(NOW - 3 * DAY), NOW - 3 * DAY);
    expect(recentDismissals(s, t.rule, NOW)).toBe(1);
    const once = rankNext({ ...base, state: s }).find((c) => c.rule === t.rule)!;
    expect(once.score).toBe(t.score - DISMISS_PENALTY);
    s = notNowNext(s, on(NOW - 2 * DAY), NOW - 2 * DAY);
    s = notNowNext(s, on(NOW - DAY), NOW - DAY);
    expect(recentDismissals(s, t.rule, NOW)).toBe(DISMISS_DROP);
    expect(rankNext({ ...base, state: s }).some((c) => c.rule === t.rule)).toBe(false);
    // They age out.
    expect(recentDismissals(s, t.rule, NOW + DISMISS_DAYS * DAY)).toBe(0);
  });

  const firstAnswer = { key: "room:writing:today", rule: "room:writing", until: NOW + HOUR };
  const nextAnswer = { key: "event:review:today", rule: "event:review", until: NOW + HOUR };

  it("undoing the newest answer first brings back an older quiet that still belongs to a dismissal", () => {
    const later = NOW + 1000;
    const first = notNowNext(emptyNext(), firstAnswer, NOW);
    const both = notNowNext(first, nextAnswer, later);
    const afterNewest = undoNotNowNext(both, nextAnswer, later, later + 1);
    expect(afterNewest).toEqual(first);
    expect(undoNotNowNext(afterNewest, firstAnswer, NOW, later + 2)).toEqual(emptyNext());
  });

  it("a distinct dismissal at the same millisecond keeps its quiet when the other is undone", () => {
    const both = notNowNext(notNowNext(emptyNext(), firstAnswer, NOW), nextAnswer, NOW);
    const one = undoNotNowNext(both, firstAnswer, NOW, NOW + 1);
    expect(one).toEqual(notNowNext(emptyNext(), nextAnswer, NOW));
    expect(undoNotNowNext(one, nextAnswer, NOW, NOW + 2)).toEqual(emptyNext());
  });

  it("does not bring back an expired quiet or a future timestamp from a saved dismissal", () => {
    const later = NOW + 1000;
    const undoAt = NOW + QUIET_MS + 500;
    const both = notNowNext(notNowNext(emptyNext(), firstAnswer, NOW), nextAnswer, later);
    const saved = parseNext(JSON.stringify({ ...both, dismissed: { ...both.dismissed, "room:clock-ahead": [undoAt + 1] } }));
    const one = undoNotNowNext(saved, nextAnswer, later, undoAt);
    expect(one.dismissed).toEqual({ [firstAnswer.rule]: [NOW], "room:clock-ahead": [undoAt + 1] });
    expect(one.quietUntil).toBe(0);
  });

  it("leaves an existing v1 quiet without a matching dismissal untouched", () => {
    const saved = parseNext(JSON.stringify({ ...emptyNext(), quietUntil: NOW + QUIET_MS }));
    expect(nextThing({ ...base, state: saved })).toBeNull();
    expect(undoNotNowNext(saved, firstAnswer, NOW, NOW + 1)).toEqual(saved);
  });

  it("doing it hides it for this moment without counting as a dismissal", () => {
    const t = nextThing(base)!;
    const s = doneNext(emptyNext(), t, NOW);
    expect(s.snoozed[t.key]).toBe(t.until);
    expect(s.dismissed).toEqual({});
    expect(s.quietUntil).toBe(0);
    expect(nextThing({ ...base, state: s })?.kind).toBe("tab");
  });

  it("prunes what ran out, and keeps the state when nothing did", () => {
    const s = { snoozed: { a: NOW - 1, b: NOW + 1 }, dismissed: { r: [NOW - (DISMISS_DAYS + 1) * DAY, NOW - DAY] }, quietUntil: 0 };
    expect(pruneNext(s, NOW)).toEqual({ snoozed: { b: NOW + 1 }, dismissed: { r: [NOW - DAY] }, quietUntil: 0 });
    const kept = { snoozed: { b: NOW + 1 }, dismissed: { r: [NOW - DAY] }, quietUntil: 0 };
    expect(pruneNext(kept, NOW)).toBe(kept);
  });

  it("reads stored answers, dropping anything malformed", () => {
    expect(parseNext(null)).toEqual(emptyNext());
    expect(parseNext("{not json")).toEqual(emptyNext());
    expect(parseNext(JSON.stringify({ snoozed: { a: 5, b: "x" }, dismissed: { r: [1, "2", 3], q: "no", z: [] }, quietUntil: 9 }))).toEqual({ snoozed: { a: 5 }, dismissed: { r: [1, 3] }, quietUntil: 9 });
    expect(parseNext({ quietUntil: Infinity })).toEqual(emptyNext());
  });
});

describe("what Mise en place's card already heard", () => {
  it("a meeting or a room turned away there is not offered here, until that answer runs out", () => {
    const events = [{ id: "e1", title: "Design review", start: NOW + 10 * MIN }];
    const key = `event:e1:${NOW + 10 * MIN}`;
    expect(nextThing(input({ events, miseSnoozed: { [key]: NOW + 25 * MIN } }))).toBeNull();
    expect(nextThing(input({ events, miseSnoozed: { [key]: NOW - 1 } }))?.kind).toBe("meeting");
    const rooms = [room("rm_w", "Writing", ["dev.mini.editor"], [at(7, 9, 40), at(14, 9, 40)])];
    const offered = nextThing(input({ rooms }));
    expect(offered?.kind).toBe("room");
    expect(nextThing(input({ rooms, miseSnoozed: { [(offered?.key ?? "").replace("room:", "habit:")]: NOW + HOUR } }))).toBeNull();
  });
});

describe("words on the card", () => {
  const name = (id: string) => ({ [SCHEDULE_APP]: "Schedule", [NOTES_APP]: "Notes", "dev.mini.browser": "Browser" }[id] ?? id);
  it("say what the press opens, and that nothing is sent or run", () => {
    const meeting = nextThing(input({ events: [{ id: "e1", title: "Design review", start: NOW + 10 * MIN }] }))!;
    expect(opensWords(meeting, name)).toBe("Opens Schedule beside Notes. Nothing is sent or run.");
    expect(opensWords(nextThing(input({ tabs: [tab()] }))!, name)).toBe("Shows the tab in Browser. Nothing is sent or run.");
    expect(opensWords(nextThing(input({ stones: [stone()] }))!, name)).toBe("Reopens the pane where you left it. Nothing is sent or run.");
    expect(doWords(meeting)).toBe("Open");
    expect(doWords({ kind: "draft" })).toBe("Continue");
    expect(doWords({ kind: "desk" })).toBe("Open");
  });
});
