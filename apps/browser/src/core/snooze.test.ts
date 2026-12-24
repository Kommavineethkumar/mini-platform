import { afterEach, describe, expect, it } from "vitest";
import { backWords, isPreset, keepsTime, nextReturn, returnsAt, snoozeLabel, snoozeStateFor, snoozeTime, validSnoozeUntil } from "./snooze";
import { emptyTabs, restoreTabs, tabsReducer, type TabAction } from "./tabs";
import type { Tab, TabsState } from "./types";

const at = (y: number, mo: number, d: number, h: number, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();
const parts = (ms: number) => { const d = new Date(ms); return [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes()]; };

describe("snooze presets", () => {
  it("tonight is 19:00 today in the morning and afternoon", () => {
    expect(parts(snoozeTime("tonight", at(2026, 11, 4, 9)))).toEqual([2026, 11, 4, 19, 0]);
    expect(parts(snoozeTime("tonight", at(2026, 11, 4, 16, 59)))).toEqual([2026, 11, 4, 19, 0]);
  });
  it("tonight, asked in the evening, is a few hours from now, and past 21:00 it means tomorrow morning", () => {
    expect(parts(snoozeTime("tonight", at(2026, 11, 4, 18)))).toEqual([2026, 11, 4, 21, 0]);
    expect(parts(snoozeTime("tonight", at(2026, 11, 4, 22)))).toEqual([2026, 11, 5, 9, 0]);
  });
  it("tomorrow is 09:00 the next day, across a month end", () => {
    expect(parts(snoozeTime("tomorrow", at(2026, 11, 30, 23, 30)))).toEqual([2026, 12, 1, 9, 0]);
  });
  it("next week is the coming Monday at 09:00 (a Monday asks for the Monday after)", () => {
    expect(parts(snoozeTime("nextweek", at(2026, 11, 4, 10)))).toEqual([2026, 11, 9, 9, 0]); // Wed -> Mon
    expect(parts(snoozeTime("nextweek", at(2026, 11, 8, 10)))).toEqual([2026, 11, 9, 9, 0]); // Sun -> Mon
    expect(parts(snoozeTime("nextweek", at(2026, 11, 9, 10)))).toEqual([2026, 11, 16, 9, 0]); // Mon -> next Mon
  });
  it("every preset is in the future", () => {
    const now = at(2026, 11, 4, 23, 59);
    for (const p of ["tonight", "tomorrow", "nextweek"] as const) expect(snoozeTime(p, now)).toBeGreaterThan(now);
  });
});

describe("snooze input checks", () => {
  const now = at(2026, 11, 4, 10);
  it("accepts a time in the future within a year, rejects the rest", () => {
    expect(validSnoozeUntil(now + 3_600_000, now)).toBe(now + 3_600_000);
    for (const bad of [now - 1, now, now + 500, now + 400 * 86_400_000, NaN, Infinity, "soon", null, undefined, {}]) expect(validSnoozeUntil(bad, now)).toBeNull();
  });
  it("knows its presets", () => { expect(isPreset("tonight")).toBe(true); expect(isPreset("never")).toBe(false); });
  it("labels when a tab returns", () => {
    expect(snoozeLabel(at(2026, 11, 4, 19), now)).toMatch(/^Tonight /);
    expect(snoozeLabel(at(2026, 11, 5, 9), now)).toMatch(/^Tomorrow /);
    expect(snoozeLabel(at(2026, 11, 9, 9), now)).toMatch(/^Mon /);
  });
});

describe("a page that comes back again and again", () => {
  const WEEKDAYS = { at: "09:00", days: [1, 2, 3, 4, 5] };
  const run = (s: TabsState, ...actions: TabAction[]) => actions.reduce(tabsReducer, s);
  const tab = (s: TabsState, id = "a"): Tab => { const t = s.tabs.find((x) => x.id === id); if (!t) throw new Error(`no tab ${id}`); return t; };
  const now = at(2026, 12, 24, 10), friday = at(2026, 12, 25, 9), monday = at(2026, 12, 28, 9); // now is a Thursday
  const opened = () => run(emptyTabs(), { type: "open", id: "a", url: "https://a.example/", now }, { type: "open", id: "b", url: "https://b.example/", now });
  const away = () => run(opened(), { type: "snooze", id: "a", until: friday, now, repeat: WEEKDAYS });
  const zone = process.env.TZ;
  afterEach(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });

  it("comes back at its time, keeps its rule while it is open, and goes on to its next time", () => {
    const s = run(away(), { type: "wakeDue", now: friday });
    expect(tab(s)).toMatchObject({ snoozedUntil: null, snoozeRepeat: WEEKDAYS, lastActive: friday });
    expect(tab(s).snoozeDay).toBeUndefined();
    expect(nextReturn(tab(s), friday + 60_000)).toBe(monday);
    expect(nextReturn(tab(away()), now)).toBeNull(); // away already
    expect(nextReturn(tab(s, "b"), now)).toBeNull(); // does not repeat
  });

  it("comes back once after a computer was asleep over several of its times", () => {
    const wednesday = at(2026, 12, 30, 14);
    const s = run(away(), { type: "wakeDue", now: wednesday });
    expect(tab(s).snoozedUntil).toBeNull();
    expect(nextReturn(tab(s), wednesday)).toBe(at(2026, 12, 31, 9));
  });

  it("goes on repeating when it is put off by a short choice, and stops for once or null", () => {
    const tonight = at(2026, 12, 24, 19);
    const off = run(away(), { type: "snooze", id: "a", until: tonight, now });
    expect(tab(off)).toMatchObject({ snoozedUntil: tonight, snoozeRepeat: WEEKDAYS });
    expect(tab(off).snoozeDay).toBeUndefined(); // not one of the rule's own times
    expect(tab(run(away(), { type: "snooze", id: "a", until: tonight, now, repeat: null })).snoozeRepeat).toBeUndefined();
    const stopped = tab(run(away(), { type: "stopRepeat", id: "a" }));
    expect(stopped.snoozeRepeat).toBeUndefined();
    expect(stopped.snoozedUntil).toBe(friday); // once more, then no more
  });

  it("stays at 9:00 on the wall after a trip, and only its time moves until then", () => {
    process.env.TZ = "Asia/Kolkata";
    const start = at(2026, 12, 24, 10), until = at(2026, 12, 25, 9);
    const s = run(emptyTabs(), { type: "open", id: "a", url: "https://a.example/", now: start }, { type: "snooze", id: "a", until, now: start, repeat: WEEKDAYS });
    process.env.TZ = "Europe/London";
    const there = at(2026, 12, 25, 9);
    expect(there - until).toBe(5.5 * 3_600_000);
    expect(returnsAt(tab(s))).toBe(there);
    // 9:00 in Kolkata has come, 9:00 in London has not.
    const moved = run(s, { type: "wakeDue", now: until + 1000 });
    expect(tab(moved).snoozedUntil).toBe(there);
    expect(run(moved, { type: "wakeDue", now: until + 2000 })).toBe(moved); // nothing more to do
    expect(tab(run(moved, { type: "wakeDue", now: there })).snoozedUntil).toBeNull();
    // A time picked for once is a moment, and stays that moment.
    expect(returnsAt({ snoozedUntil: until })).toBe(until);
  });

  it("is undone to what it was, only while it is as the snooze left it", () => {
    const before = opened(), was = { snoozedUntil: null }, s = away();
    const expected = { snoozedUntil: friday, snoozeRepeat: WEEKDAYS, snoozeDay: "2026-12-25" };
    expect(tab(run(s, { type: "undoSnooze", id: "a", was: { ...was, snoozeRepeat: undefined, snoozeDay: undefined }, expected, now }))).toEqual({ ...tab(before), snoozedUntil: null, sleeping: false });
    const later = run(s, { type: "snooze", id: "a", until: monday, now });
    expect(run(later, { type: "undoSnooze", id: "a", was, expected, now })).toBe(later);
  });

  it("never repeats for a private tab", () => {
    expect(snoozeStateFor({ private: true }, friday, WEEKDAYS)).toEqual({ snoozedUntil: friday });
    expect(nextReturn({ private: true, agent: false, snoozeRepeat: WEEKDAYS }, now)).toBeNull();
  });

  it("survives a restart, and a wrong rule or day in storage is left out", () => {
    const back = restoreTabs(JSON.parse(JSON.stringify(away())), "shared");
    expect(tab(back)).toMatchObject({ snoozedUntil: friday, snoozeRepeat: WEEKDAYS, snoozeDay: "2026-12-25" });
    const raw = JSON.parse(JSON.stringify(away()));
    Object.assign(raw.tabs.find((t: Tab) => t.id === "a"), { snoozeRepeat: { at: "nine" }, snoozeDay: "soon" });
    const odd = tab(restoreTabs(raw, "shared"));
    expect(odd.snoozedUntil).toBe(friday);
    expect(odd.snoozeRepeat).toBeUndefined();
    expect(odd.snoozeDay).toBeUndefined();
  });

  it("is left alone when many tabs are closed at once", () => {
    expect(keepsTime({ snoozeRepeat: WEEKDAYS })).toBe(true);
    expect(keepsTime({ snoozedUntil: friday })).toBe(true);
    expect(keepsTime({ snoozedUntil: null })).toBe(false);
  });
});

it("says one line for every tab that came back together", () => {
  expect(backWords(["News"])).toBe("News is back");
  expect(backWords(["News", "Mail"])).toBe("News and 1 more tab are back");
  expect(backWords(["x".repeat(60), "b", "c"])).toBe(`${"x".repeat(40)} and 2 more tabs are back`);
});
