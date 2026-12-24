// @vitest-environment happy-dom
// Flow TAB-18 (state/roomsToday.ts): today's stays per room on one shared strip, and every room's tabs in one list.
import { describe, expect, it } from "vitest";
import { allTabs, STAY_CAP_MS, staysWords, startOfDay, todayStrips } from "./roomsToday";
import type { Room } from "./rooms";
import type { SbEntry } from "./sidebarModel";

function must<T>(v: T | null | undefined): T {
  if (v === null || v === undefined) throw new Error("missing a value");
  return v;
}

const day = new Date(2026, 11, 11, 0, 0, 0, 0).getTime();
const at = (h: number, m = 0) => day + h * 3_600_000 + m * 60_000;
const r = (id: string, visits: number[]) => ({ id, visits });

describe("todayStrips", () => {
  it("ends a stay at the next room you enter, and the last one at now", () => {
    const s = todayStrips([r("a", [at(9)]), r("b", [at(9, 40)])], at(10, 10));
    expect(s.stays.a?.map((x) => [x.from, x.to])).toEqual([[at(9), at(9, 40)]]);
    expect(s.stays.b?.map((x) => [x.from, x.to])).toEqual([[at(9, 40), at(10, 10)]]);
    // One shared strip from the first stay's hour to the end of this hour.
    expect([s.from, s.to]).toEqual([at(9), at(11)]);
    expect(s.stays.a?.[0]?.a).toBe(0);
    expect(s.stays.b?.[0]?.b).toBeCloseTo((at(10, 10) - at(9)) / (2 * 3_600_000));
  });

  it("caps a stay that nothing ended, and leaves out rooms not visited today", () => {
    const s = todayStrips([r("a", [at(8)]), r("old", [at(8) - 2 * 86_400_000])], at(14));
    const st = must(s.stays.a?.[0]);
    expect(st.to - st.from).toBe(STAY_CAP_MS);
    expect(s.stays.old).toBeUndefined();
  });

  it("starts at midnight for a stay that began yesterday, and joins back-to-back entries into one stay", () => {
    const s = todayStrips([r("a", [day - 30 * 60_000, at(1, 0), at(1, 0) + 30_000])], at(1, 20));
    expect(s.from).toBe(day);
    expect(s.stays.a?.map((x) => [x.from, x.to])).toEqual([[day, at(1, 20)]]);
  });

  it("with no visits today draws the last hour only", () => {
    const s = todayStrips([], at(15, 30));
    expect([s.from, s.to]).toEqual([at(14), at(16)]);
    expect(s.stays).toEqual({});
  });

  it("says the stays in words, with now for one still going", () => {
    const clock = (t: number) => `${new Date(t).getHours()}:${String(new Date(t).getMinutes()).padStart(2, "0")}`;
    expect(staysWords([{ from: at(9, 10), to: at(10, 5) }, { from: at(14), to: at(14, 30) }], at(14, 30), clock)).toBe("9:10 to 10:05, 14:00 to now");
    expect(startOfDay(at(13))).toBe(day);
  });
});

const e = (appId: string, id: string, t?: number, extra: Partial<SbEntry> = {}): SbEntry => ({ appId, id, kind: "tab", title: id, ...(t === undefined ? {} : { lastActiveAt: t }), ...extra });
const room = (id: string, name: string, members: { appId: string; id: string }[]): Room => ({
  id, name, layout: { kind: "bundle", panes: [] } as never, tabs: {}, members, focus: "c0", zoom: null, origin: "save", pinned: false,
  visitedAt: 0, visits: [], createdAt: 0, updatedAt: 0,
});

describe("allTabs", () => {
  it("lists every room's rows and the hallway in one list, newest first, each with its room", () => {
    const live = [e("b", "x", 10), e("b", "y", 30), e("b", "z", 20), e("b", "loose", 25), e("b", "nolater")];
    const rows = allTabs([room("rm_1", "Write", [{ appId: "b", id: "x" }, { appId: "b", id: "y" }]), room("rm_2", "Run", [{ appId: "b", id: "z" }])], live);
    expect(rows.map((x) => [x.entry.id, x.roomName, x.roomId])).toEqual([
      ["y", "Write", "rm_1"], ["loose", "Not in a room", null], ["z", "Run", "rm_2"], ["x", "Write", "rm_1"], ["nolater", "Not in a room", null],
    ]);
  });

  it("lists an entry once, under the first room that has it, and leaves out references whose entry is gone", () => {
    const live = [e("b", "x", 10)];
    const rows = allTabs([room("rm_1", "A", [{ appId: "b", id: "x" }, { appId: "b", id: "gone" }]), room("rm_2", "B", [{ appId: "b", id: "x" }])], live);
    expect(rows.map((x) => [x.entry.id, x.roomName])).toEqual([["x", "A"]]);
  });
});
