import { describe, expect, it } from "vitest";
import {
  ALERTS, EMPTY_MOMENTS, EMPTY_TRACK, MANY_OPEN, MAX_OPENS, MAX_SETS, MOMENT_IDS, QUIET_START_MS, RETURNS, SWAPS_WITHIN_MS, UNUSED_MS, dayOf, gateVerdict, markDone, markShown,
  momentNow, momentWords, noteAlert, noteFront, noteOpened, noteSet, parseMoments, serializeMoments, setKey, swappedWith,
  type Gate, type MomentMemory, type Scene, type Track,
} from "./momentsModel";

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;
const scene = (over: Partial<Scene> = {}): Scene => ({
  now: NOW, front: "a", panes: ["a"], roomBeside: true, pinned: [], pinnedSelf: false, savedLayouts: 0, dnd: false, last: "b", lastHasKey: true, open: [], ...over,
});
const fronts = (apps: string[], step = 10_000, byKey = false): Track => apps.reduce((t, app, i) => noteFront(t, app, NOW - (apps.length - 1 - i) * step, byKey), EMPTY_TRACK);
const mem = (over: Partial<MomentMemory> = {}): MomentMemory => ({ ...EMPTY_MOMENTS, ...over });
const now = (m: MomentMemory, t: Track, s: Scene) => momentNow(m, t, s)?.id ?? null;

describe("what this device remembers", () => {
  it("reads nothing, junk and hostile JSON as the empty memory", () => {
    for (const raw of [null, undefined, "", "{", "[]", "7", "null", '"x"', '{"opens":[1],"sets":7,"shown":"pin","done":{},"lastDay":3}']) expect(parseMoments(raw)).toEqual(EMPTY_MOMENTS);
  });
  it("round-trips, and drops ids, keys and days that are not ours", () => {
    const m = mem({ shown: ["pin"], done: ["quiet"], lastDay: "2026-12-24", sets: { "a+b": ["2026-12-01", "2026-12-02"] } });
    expect(parseMoments(serializeMoments(m))).toEqual(m);
    const bad = parseMoments(JSON.stringify({ shown: ["nope", "beside"], lastDay: "Thursday", opens: { "https://x.example/?q=1": { n: 9, s: 1 }, ok: { n: "9", s: 1 }, fine: { n: 2, s: 5 } }, sets: { "b+a": ["2026-12-01"], "a": ["2026-12-01"], "a+b": ["today", "2026-12-01"] } }));
    expect(bad).toEqual(mem({ shown: ["beside"], opens: { fine: { n: 2, s: 5 } }, sets: { "a+b": ["2026-12-01"] } }));
  });
  it("stays within its limits, whatever is opened, and forgets what a settled moment counted", () => {
    let m = EMPTY_MOMENTS;
    for (let i = 0; i < 80; i++) { m = noteOpened(m, `app.${i}`, i); m = noteSet(m, setKey([`app.${i}`, "z"]) ?? "", dayOf(NOW + i * DAY)); }
    expect(Object.keys(m.opens)).toHaveLength(MAX_OPENS);
    expect(Object.keys(m.sets)).toHaveLength(MAX_SETS);
    expect(m.opens["app.79"]).toBeTruthy();
    expect(serializeMoments(m).length).toBeLessThan(4000);
    m = markShown(m, "pin", "2026-12-24");
    m = markDone(m, "arrangement");
    expect([m.opens, m.sets]).toEqual([{}, {}]);
    expect(noteOpened(m, "app.1", 99)).toBe(m);
    expect(noteSet(m, "a+b", "2026-12-24")).toBe(m);
  });
  it("counts an app once a session and a set of panes once a day", () => {
    let m = noteOpened(EMPTY_MOMENTS, "a", 1);
    expect(noteOpened(m, "a", 1)).toBe(m);
    m = noteOpened(m, "a", 2);
    expect(m.opens.a).toEqual({ n: 2, s: 2 });
    const s = noteSet(m, "a+b", "2026-12-24");
    expect(noteSet(s, "a+b", "2026-12-24")).toBe(s);
  });
  it("names panes alike in any order, and only two or three different apps", () => {
    expect(setKey(["b", "a"])).toBe("a+b");
    expect(setKey(["a", "a"])).toBeNull();
    expect(setKey(["a", "b", "c", "d"])).toBeNull();
    expect(setKey(["a", "x y"])).toBeNull();
  });
});

describe("side by side", () => {
  it("comes after going back and forth four times between the same two apps", () => {
    expect(swappedWith(fronts(["a", "b", "a", "b"]), NOW)).toBeNull();
    expect(swappedWith(fronts(["b", "a", "b", "a", "c"]), NOW)).toBeNull();
    expect(swappedWith(fronts(["a", "b", "a", "b", "a"]), NOW)).toBe("b");
    expect(momentNow(EMPTY_MOMENTS, fronts(["a", "b", "a", "b", "a"]), scene())).toEqual({ id: "beside", apps: ["a", "b"] });
  });
  it("does not come for slow changes, a third app between, a split window, or a window too narrow for two", () => {
    expect(swappedWith(fronts(["a", "b", "a", "b", "a"], SWAPS_WITHIN_MS / 3), NOW)).toBeNull();
    expect(swappedWith(fronts(["a", "b", "c", "b", "a"]), NOW)).toBeNull();
    const t = fronts(["a", "b", "a", "b", "a"]);
    expect(now(EMPTY_MOMENTS, t, scene({ panes: ["a", "b"] }))).toBeNull();
    expect(now(EMPTY_MOMENTS, t, scene({ roomBeside: false }))).toBeNull();
    expect(now(EMPTY_MOMENTS, t, scene({ front: null }))).toBeNull();
  });
});

describe("the other moments", () => {
  it("offers a pin for the app opened from the list in three sessions, until the person has pinned something", () => {
    const m = mem({ opens: { a: { n: 3, s: 9 } } });
    expect(now(m, EMPTY_TRACK, scene())).toBe("pin");
    expect(now(mem({ opens: { a: { n: 2, s: 9 } } }), EMPTY_TRACK, scene())).toBeNull();
    expect(now(m, EMPTY_TRACK, scene({ front: "b" }))).toBeNull();
    expect(now(m, EMPTY_TRACK, scene({ pinned: ["a"] }))).toBeNull();
    expect(now(m, EMPTY_TRACK, scene({ pinnedSelf: true }))).toBeNull();
  });
  it("teaches the way back after five returns by hand, never by key", () => {
    const m = mem({ done: ["beside"] });
    const trip = ["a", "b", "a", "b", "a", "b", "a"];
    expect(fronts(trip).returns).toHaveLength(RETURNS);
    expect(now(m, fronts(trip), scene())).toBe("lastApp");
    expect(now(m, fronts(trip.slice(1)), scene())).toBeNull();
    expect(now(m, fronts(trip, 1000, true), scene())).toBeNull();
    expect(now(m, fronts(trip), scene({ lastHasKey: false }))).toBeNull();
  });
  it("says that things can be ticked off in the sidebar once an app with such a widget was opened three times", () => {
    const widget = { id: "open", title: "My open tasks", opens: 3 };
    const m = momentNow(EMPTY_MOMENTS, EMPTY_TRACK, scene({ widget }));
    expect(m).toEqual({ id: "widget", apps: ["a"], widget: { id: "open", title: "My open tasks" } });
    expect(m && momentWords(m, () => "Board")).toEqual({ text: "Tick things off in the sidebar, without opening Board.", action: "Add My open tasks" });
    expect(now(EMPTY_MOMENTS, EMPTY_TRACK, scene({ widget: { ...widget, opens: 2 } }))).toBeNull();
    expect(now(EMPTY_MOMENTS, EMPTY_TRACK, scene({ widget, front: null }))).toBeNull();
    expect(now(mem({ done: ["widget"] }), EMPTY_TRACK, scene({ widget }))).toBeNull();
    expect(now(mem({ shown: ["widget"] }), EMPTY_TRACK, scene({ widget }))).toBeNull();
  });
  it("offers to save panes put together on three days, while nothing is saved", () => {
    const m = mem({ sets: { "a+b": ["2026-12-01", "2026-12-02", "2026-12-03"] } });
    expect(now(m, EMPTY_TRACK, scene({ panes: ["b", "a"] }))).toBe("arrangement");
    expect(now(m, EMPTY_TRACK, scene({ panes: ["b", "c"] }))).toBeNull();
    expect(now(m, EMPTY_TRACK, scene({ panes: ["b", "a"], savedLayouts: 1 }))).toBeNull();
  });
  it("offers quiet after four alerts in ten minutes, not in Do Not Disturb", () => {
    let t = EMPTY_TRACK;
    for (let i = 0; i < ALERTS - 1; i++) t = noteAlert(t, NOW - 60_000);
    expect(now(EMPTY_MOMENTS, t, scene())).toBeNull();
    t = noteAlert(t, NOW);
    expect(now(EMPTY_MOMENTS, t, scene())).toBe("quiet");
    expect(now(EMPTY_MOMENTS, t, scene({ dnd: true }))).toBeNull();
    expect(now(EMPTY_MOMENTS, t, scene({ now: NOW + 11 * 60_000 }))).toBeNull();
  });
  it("offers to close only what sat unused for a day and nothing holds", () => {
    const open = Array.from({ length: MANY_OPEN }, (_, i) => ({ appId: `x${i}`, at: NOW - (i < 5 ? 2 * UNUSED_MS : 1000), held: i === 0 }));
    expect(momentNow(EMPTY_MOMENTS, EMPTY_TRACK, scene({ open }))).toEqual({ id: "closeUnused", apps: ["x1", "x2", "x3", "x4"], open: MANY_OPEN });
    expect(now(EMPTY_MOMENTS, EMPTY_TRACK, scene({ open: open.slice(1) }))).toBeNull();
    expect(now(EMPTY_MOMENTS, EMPTY_TRACK, scene({ open: open.map((o) => ({ ...o, at: 0 })) }))).toBeNull();
  });
  it("never repeats one that showed or that the person did, and names one at a time", () => {
    const t = fronts(["a", "b", "a", "b", "a"]);
    const m = mem({ opens: { a: { n: 3, s: 9 } } });
    expect(now(m, t, scene())).toBe("beside");
    expect(now({ ...m, shown: ["beside"] }, t, scene())).toBe("pin");
    expect(now({ ...m, done: ["beside", "pin"] }, t, scene())).toBeNull();
  });
});

describe("what holds one back", () => {
  const ok: Gate = { off: false, hidden: false, dnd: false, call: false, typing: false, busy: false, up: QUIET_START_MS };
  it("shows only when nothing does", () => {
    expect(gateVerdict(EMPTY_MOMENTS, ok, "2026-12-24")).toBe("show");
    for (const k of ["off", "hidden", "dnd", "call", "typing", "busy"] as const) expect(gateVerdict(EMPTY_MOMENTS, { ...ok, [k]: true }, "2026-12-24")).toBe(k);
    expect(gateVerdict(EMPTY_MOMENTS, { ...ok, up: QUIET_START_MS - 1 }, "2026-12-24")).toBe("early");
    expect(gateVerdict(EMPTY_MOMENTS, { ...ok, up: 5, quietStart: 0 }, "2026-12-24")).toBe("show");
  });
  it("shows one a day over all of them", () => {
    const m = markShown(EMPTY_MOMENTS, "beside", "2026-12-24");
    expect(gateVerdict(m, ok, "2026-12-24")).toBe("today");
    expect(gateVerdict(m, ok, "2026-12-25")).toBe("show");
  });
});

it("says each in one plain line, with one button", () => {
  for (const id of MOMENT_IDS) {
    const w = momentWords({ id, apps: ["a", "b"], open: 12 }, (x) => ({ a: "Notes", b: "Reader" })[x] ?? "");
    expect(w.text.length, id).toBeLessThanOrEqual(60);
    expect(w.action, id).toMatch(/^[A-Z][a-z]/);
    expect(`${w.text} ${w.action}`, id).not.toMatch(/!|dev\.|undefined/);
  }
});
