// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { arrange, lastOpen, laterRows, LATER_GROUP_KEY } from "../frame/palette/opening";
import { OWN_GROUP_KEY } from "../frame/palette/bar";
import { KEPT_GROUP_KEY } from "../frame/palette/keptRows";
import { PICK_UP_GROUP_KEY } from "../frame/palette/pickUp";
import { NEXT_GROUP_KEY } from "../frame/palette/reminders";
import type { Thing } from "./dayGlance";
import type { PaletteItem } from "./rank";
import { canBeHabit, changeOpening, DEFAULT_LAYOUT, habits, HABITS_KEY, LAYOUT_KEY, movedSection, noteRun, openingLayout, pinnedSection, readLayout, sectionsShown, SECTIONS, shownSection, slotOf, usualNow, withHabit, type Habit } from "./openingView";

beforeEach(() => { localStorage.clear(); openingLayout.value = DEFAULT_LAYOUT; habits.value = []; });
const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 5).getTime(); // 21 December 2026 is a Monday.
const row = (id: string): PaletteItem => ({ id, kind: "view", title: id, data: {} });
const g = (key: string | undefined, ...ids: string[]) => ({ kind: "view" as const, key, title: key ?? "Commands", items: ids.map(row) });
const none: Parameters<typeof arrange>[2] = { later: [], usual: [], late: { again: null, next: null, later: null } };

describe("the parts of the opening view", () => {
  it("reads what was kept, and puts a part it does not know yet where it belongs", () => {
    expect(readLayout(null)).toEqual(DEFAULT_LAYOUT);
    expect(readLayout({ order: ["usual", "next", "nonsense", "next"], hidden: ["kept"] })).toMatchObject({ on: true, hidden: ["kept"], pinned: [] });
    expect([...readLayout({ order: ["usual", "next"] }).order].sort()).toEqual([...SECTIONS].sort());
  });
  it("moves a part past the next one in sight, keeps the pinned first and leaves out the hidden", () => {
    let l = movedSection(DEFAULT_LAYOUT, "usual", -1);
    expect(sectionsShown(l).slice(-2)).toEqual(["usual", "kept"]);
    l = movedSection(DEFAULT_LAYOUT, "kept", -1, ["own", "kept"]);
    expect(sectionsShown(l).slice(0, 3)).toEqual(["next", "kept", "own"]);
    expect(sectionsShown(shownSection(pinnedSection(DEFAULT_LAYOUT, "kept", true), "next", false))[0]).toBe("kept");
    expect(movedSection(DEFAULT_LAYOUT, "next", -1)).toBe(DEFAULT_LAYOUT);
  });
  it("keeps only a layout that was changed", () => {
    changeOpening((l) => shownSection(l, "own", false));
    expect(localStorage.getItem(LAYOUT_KEY)).toContain("own");
    changeOpening(() => DEFAULT_LAYOUT);
    expect(localStorage.getItem(LAYOUT_KEY)).toBeNull();
  });
});

describe("usual around now", () => {
  it("tells the parts of the day apart, and workdays from the weekend", () => {
    expect(slotOf(at(21, 9))).toBe(slotOf(at(22, 11)));
    expect(slotOf(at(21, 9))).not.toBe(slotOf(at(21, 14)));
    expect(slotOf(at(26, 9))).not.toBe(slotOf(at(25, 9)));
  });
  it("lists what was run twice or more at this time, those mostly run now first", () => {
    let l: Habit[] = [];
    for (const [id, ...times] of [["command:standup", at(21, 9), at(22, 9), at(23, 9)], ["command:allday", at(21, 9), at(22, 9), at(23, 9), at(21, 14), at(22, 20)], ["command:once", at(21, 9)], ["command:late", at(21, 20), at(22, 21)]] as [string, ...number[]][]) for (const t of times) l = withHabit(l, id, t);
    expect(usualNow(l, at(24, 10), 4)).toEqual(["command:standup", "command:allday"]);
    expect(usualNow(l, at(24, 21), 4)).toEqual(["command:late"]);
  });
  it("counts commands alone, on this device, and nothing while it is off", () => {
    expect(["command:x", "launch:a/b", "note:1", "calc", "agent:ask", "kept:1"].map(canBeHabit)).toEqual([true, true, false, false, false, false]);
    noteRun("command:x"); noteRun("note:secret");
    expect(localStorage.getItem(HABITS_KEY)).toContain("command:x");
    expect(localStorage.getItem(HABITS_KEY)).not.toContain("secret");
    changeOpening((l) => shownSection(l, "usual", false)); noteRun("command:y");
    expect(habits.value.map((h) => h.row)).toEqual(["command:x"]);
  });
});

describe("laid out", () => {
  const groups = [g("launcher:asked", "u"), g(NEXT_GROUP_KEY, "n"), g(OWN_GROUP_KEY, "o"), g("bar:answers", "ans"), g(PICK_UP_GROUP_KEY, "a1", "view:x"), g(KEPT_GROUP_KEY, "k"), g(undefined, "c", "view:x")];
  const keys = (l = DEFAULT_LAYOUT, more = none) => arrange(groups, l, more).map((x) => x.key ?? "commands");
  it("keeps what the bar was opened for first and the long lists last, each thing once", () => {
    expect(keys()).toEqual(["launcher:asked", NEXT_GROUP_KEY, OWN_GROUP_KEY, "bar:answers", PICK_UP_GROUP_KEY, KEPT_GROUP_KEY, "commands"]);
    expect(arrange(groups, DEFAULT_LAYOUT, none).at(-1)?.items.map((i) => i.id)).toEqual(["c"]);
    expect(keys(pinnedSection(shownSection(DEFAULT_LAYOUT, "own", false), "kept", true))).toEqual(["launcher:asked", "bar:answers", KEPT_GROUP_KEY, NEXT_GROUP_KEY, PICK_UP_GROUP_KEY, "commands"]);
    expect(keys({ ...DEFAULT_LAYOUT, on: false })).toEqual(["launcher:asked", NEXT_GROUP_KEY, OWN_GROUP_KEY, "bar:answers", "commands"]);
  });
  it("puts an answer that comes late under the row that is selected", () => {
    const l = pinnedSection(DEFAULT_LAYOUT, "later", true), more = { ...none, later: [row("later:1")] };
    expect(keys(l, more)[1]).toBe(LATER_GROUP_KEY);
    expect(keys(l, { ...more, late: { again: null, next: null, later: "o" } }).slice(0, 4)).toEqual(["launcher:asked", NEXT_GROUP_KEY, OWN_GROUP_KEY, LATER_GROUP_KEY]);
  });
  it("takes the last open notes, pages and chats, not the one in front nor the agent's", () => {
    const rows = [{ appId: "n", id: "1", kind: "item", title: "Old", lastActiveAt: 1 }, { appId: "n", id: "2", kind: "item", title: "New", openedAt: 5 }, { appId: "b", id: "3", kind: "tab", title: "Page", url: "https://a.test", lastActiveAt: 9 }, { appId: "b", id: "4", kind: "tab", title: "Front", url: "https://b.test", lastActiveAt: 10, state: { active: true } }, { appId: "x", id: "5", kind: "item", title: "Other", lastActiveAt: 11 }, { appId: "b", id: "6", kind: "tab", title: "Hidden", url: "https://c.test", lastActiveAt: 12, private: true }];
    expect(lastOpen(rows, { n: "note", b: "tab" }, "ws").map((o) => o.id)).toEqual(["tab:b:3", "note:n:2", "note:n:1"]);
  });
  it("lists what is still to come today, without what Next says", () => {
    const now = at(21, 9), ev = (ref: string, t: number, over = false) => ({ kind: "event", ref, title: ref, appId: "s", day: 0, at: t, end: t + 1, late: false, over, who: "", where: "", hit: { id: `event:${ref}` } }) as unknown as Thing;
    expect(laterRows([ev("past", at(21, 8), true), ev("next", at(21, 9) + 60_000), ev("lunch", at(21, 12)), ev("tomorrow", at(22, 9))], "event:next", now).map((i) => i.title)).toEqual(["lunch"]);
  });
});
