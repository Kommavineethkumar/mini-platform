// The person's sets of sidebar widgets, the model: reading what is stored, keeping and changing a set, that a switch never loses what
// was there, and which set the clock asks for (days, past midnight, two at once, a choice made meanwhile, what comes back after).
import { describe, expect, it } from "vitest";
import {
  crossing, cleanSetName, dueSet, freeSetName, keepSet, keptAs, nameProblem, NO_SETS, parseMySets, putBackSet, removeSet, renameSet, sameShown, setsFull, setWhen, showingSet, switchSet, turnSets,
  undoSwitch, updateSet, whenWords, widgetsOfSet, MY_SETS_MAX, type MySets, type SetWhen, type Shown,
} from "./mySets";
import { must } from "../testSupport";

const shown = (...names: string[]): Shown => ({ items: names.map((n) => ({ id: n, app: "dev.test", widget: n })), one: false });
const names = (s: Shown | null | undefined) => s?.items.map((w) => w.widget);
const WORK = shown("next", "due"), HOME = shown("chores", "habits"), OWN = shown("cpu", "todos");
const both = (): MySets => keepSet(keepSet(NO_SETS, WORK, "Work", false, "work"), HOME, "Home", false, "home");
const titles = (s: MySets) => s.sets.map((x) => x.name);

// Wednesday 9 December 2026; Saturday is the 12th.
const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
const WEEKDAYS: SetWhen = { days: [1, 2, 3, 4, 5], from: 540, to: 1080 };

describe("what is stored", () => {
  it("reads back what was kept and drops what is not a set", () => {
    const s = setWhen(both(), "work", WEEKDAYS, at(9, 8));
    expect(parseMySets(JSON.parse(JSON.stringify(s)))).toEqual(s);
    expect(parseMySets(null)).toEqual({ sets: [] });
    expect(parseMySets({ on: "gone", back: "gone", turn: 4, sets: [null, 5, { id: "a b", name: "x", items: WORK.items }, { id: "a", name: " ", items: WORK.items }, { id: "b", name: "B", items: [] },
      { id: "c", name: "  C   c ", items: [{ app: "x" }, ...WORK.items], when: { days: [9], from: 1, to: 2 }, one: 1 }, { id: "c", name: "Again", items: WORK.items }] }))
      .toEqual({ sets: [{ id: "c", name: "C c", items: WORK.items, one: false }] });
  });
  it("keeps eight of the person's and one of Mini's at most", () => {
    const sets = Array.from({ length: 12 }, (_, i) => ({ id: `s${i}`, name: `S${i}`, items: WORK.items, auto: i < 3 }));
    const s = parseMySets({ sets });
    expect(s.sets.filter((x) => x.auto)).toHaveLength(1);
    expect(s.sets.filter((x) => !x.auto)).toHaveLength(MY_SETS_MAX);
    expect(setsFull(s)).toBe(true);
    expect(keepSet(s, HOME, "One more", true)).toBe(s);
  });
});

describe("keeping and changing", () => {
  it("compares widgets, order, size and look, not ids", () => {
    expect(sameShown(WORK, { ...WORK, items: WORK.items.map((w) => ({ ...w, id: `other-${w.id}`, size: "s" as const })) })).toBe(true);
    expect(sameShown(WORK, { ...WORK, items: [...WORK.items].reverse() })).toBe(false);
    expect(sameShown(WORK, { ...WORK, one: true })).toBe(false);
    expect(sameShown(shown("a"), { ...shown("a"), one: true })).toBe(true);
  });
  it("asks for a name of its own", () => {
    expect(cleanSetName(`  My   ${"x".repeat(40)}`)).toHaveLength(24);
    expect(nameProblem(both(), " ")).toBe("Give the set a name.");
    expect(nameProblem(both(), "work")).toBe("You have a set with this name.");
    expect(nameProblem(both(), "Work", "work")).toBe("");
    expect(freeSetName(both(), "Work")).toBe("Work 2");
  });
  it("says which set shows, and that it was changed since", () => {
    const s = keepSet(NO_SETS, WORK, "Work", true, "work");
    expect(showingSet(s, WORK)).toMatchObject({ set: { id: "work" }, changed: false });
    expect(showingSet(s, OWN)).toMatchObject({ set: { id: "work" }, changed: true });
    expect(showingSet(s, shown())).toBeNull();
    expect(showingSet(updateSet(s, "work", OWN), OWN)).toMatchObject({ changed: false });
    // One that comes by itself takes the changes, so there is nothing to update.
    const timed = setWhen(s, "work", WEEKDAYS, at(9, 8));
    expect(showingSet(timed, OWN)).toMatchObject({ changed: false });
    expect(widgetsOfSet(timed, must(timed.sets[0]), OWN)).toBe(OWN.items);
  });
  it("puts a removed set back where it was, and still showing", () => {
    const s = { ...both(), on: "work" };
    const gone = removeSet(s, "work");
    expect(gone.on).toBeUndefined();
    expect(putBackSet(gone, must(s.sets[0]), 0, s)).toEqual(s);
  });
});

describe("what a widget was chosen to show", () => {
  it("is part of the set: the same widget twice with different choices is kept, told apart and shown again", () => {
    const open = (id: string, project?: string) => ({ id, app: "dev.mini.teamboard", widget: "my-open", ...(project ? { input: { project } } : {}) });
    const two = { items: [open("a"), open("b", "prj_2")], one: false };
    const kept = parseMySets(JSON.parse(JSON.stringify(keepSet(NO_SETS, two, "Work", true))));
    expect(kept.sets[0]?.items.map((w) => w.input)).toEqual([undefined, { project: "prj_2" }]);
    expect(sameShown(two, { ...two, items: [open("a"), open("b", "prj_3")] })).toBe(false);
    expect(switchSet(kept, { items: [open("c")], one: false }, kept.sets[0]?.id ?? "")?.show.items.map((w) => w.input)).toEqual([undefined, { project: "prj_2" }]);
  });
});

describe("switching", () => {
  it("shows a set and says nothing when what was there is kept already", () => {
    const r = must(switchSet(both(), WORK, "home"));
    expect(names(r.show)).toEqual(["chores", "habits"]);
    expect([r.kept, r.lost, r.state.on, titles(r.state)]).toEqual([undefined, undefined, "home", ["Work", "Home"]]);
    expect(switchSet(both(), WORK, "nope")).toBeNull();
  });
  it("keeps what is in no set as one copy, and says what that took the place of", () => {
    const one = must(switchSet(both(), OWN, "work"));
    expect(one.kept).toMatchObject({ name: "Before Work", auto: true, items: OWN.items });
    // Work changed by hand and left: the copy of it takes the place of the first one, in words.
    const two = must(switchSet(one.state, shown("next", "due", "x"), "home"));
    expect([two.kept?.name, two.lost]).toEqual(["Before Home", "Before Work"]);
    expect(two.state.sets.filter((x) => x.auto)).toHaveLength(1);
  });
  it("swaps with Mini's copy without calling it lost, and takes changes made to it", () => {
    const one = must(switchSet(both(), OWN, "work")).state;
    const copy = must(one.sets.find((x) => x.auto));
    const back = must(switchSet(one, shown("next", "z"), copy.id));
    expect(names(back.show)).toEqual(["cpu", "todos"]);
    expect([back.kept?.name, back.lost]).toEqual(["Earlier widgets", undefined]);
    const there = must(switchSet(one, WORK, copy.id)).state;
    const left = must(switchSet(there, shown("cpu", "more"), "home"));
    expect(left.kept).toBeUndefined();
    expect(names(left.state.sets.find((x) => x.auto))).toEqual(["cpu", "more"]);
  });
  it("is undone whole, and leaves a set made since", () => {
    const before = both(), after = must(switchSet(before, OWN, "work")).state;
    expect(undoSwitch(before, after, after)).toEqual(before);
    const since = keepSet(after, shown("q", "r"), "New", false, "new");
    expect(titles(undoSwitch(before, after, since))).toEqual(["Work", "Home", "New"]);
  });
  it("names Mini's copy to keep it, while there is room", () => {
    const s = must(switchSet(both(), OWN, "work")).state;
    const copy = must(s.sets.find((x) => x.auto));
    expect(renameSet(s, copy.id, "Mine").sets.find((x) => x.id === copy.id)).toEqual({ id: copy.id, name: "Mine", items: OWN.items, one: false });
  });
});

describe("by itself", () => {
  const timed = () => setWhen(both(), "work", WEEKDAYS, at(9, 8));

  it("finds the set whose time it is", () => {
    const s = timed().sets;
    expect(dueSet(s, at(9, 8, 59))).toBeNull();
    expect(dueSet(s, at(9, 9))).toMatchObject({ set: { id: "work" }, from: at(9, 9) });
    expect(dueSet(s, at(9, 18))).toBeNull();
    expect(dueSet(s, at(12, 10))).toBeNull();
    // Past midnight, the days are the ones it starts on.
    const night = setWhen(both(), "home", { days: [5], from: 1320, to: 360 }, at(9, 8)).sets;
    expect(dueSet(night, at(12, 5))?.set.id).toBe("home");
    expect(dueSet(night, at(11, 5))).toBeNull();
    // Of two at once, the one that started last.
    const lunch = setWhen(timed(), "home", { days: [3], from: 720, to: 780 }, at(9, 8)).sets;
    expect(dueSet(lunch, at(9, 12, 30))?.set.id).toBe("home");
    expect(dueSet(lunch, at(9, 13))?.set.id).toBe("work");
  });

  it("comes at its time and goes back to what was there, day after day", () => {
    let s = timed(), now: Shown = OWN;
    expect(turnSets(s, now, at(9, 8, 30))).toBeNull();
    for (const day of [9, 10]) {
      const start = must(turnSets(s, now, at(day, 9)));
      expect([names(start.show), start.set?.name, titles(start.state)]).toEqual([["next", "due"], "Work", ["Work", "Home", "Before Work"]]);
      s = parseMySets(start.state); now = must(start.show);
      expect(turnSets(s, now, at(day, 14))).toBeNull();
      const end = must(turnSets(s, now, at(day, 18)));
      expect([names(end.show), end.ended]).toEqual([["cpu", "todos"], true]);
      s = parseMySets(end.state); now = must(end.show);
    }
  });

  it("does not start when it is set, but at the next change of time", () => {
    const s = setWhen(both(), "work", WEEKDAYS, at(9, 10));
    expect(turnSets(s, HOME, at(9, 11))).toBeNull();
    expect(turnSets(s, HOME, at(9, 18))?.show).toBeNull();
    expect(names(turnSets({ ...s, turn: undefined }, HOME, at(10, 9))?.show)).toEqual(["next", "due"]);
  });

  it("leaves alone what the person shows meanwhile, until the next change of time", () => {
    const came = must(turnSets(timed(), OWN, at(9, 9)));
    const chosen = must(switchSet(came.state, must(came.show), "home"));
    expect(turnSets(chosen.state, chosen.show, at(9, 15))).toBeNull();
    const evening = must(turnSets(chosen.state, chosen.show, at(9, 18)));
    expect(evening.show).toBeNull();
    expect(names(turnSets(evening.state, chosen.show, at(10, 9))?.show)).toEqual(["next", "due"]);
  });

  it("keeps the changes made while it shows, and brings them the next day", () => {
    const came = must(turnSets(timed(), OWN, at(9, 9)));
    const end = must(turnSets(came.state, shown("next", "due", "mail"), at(9, 18)));
    expect(names(end.show)).toEqual(["cpu", "todos"]);
    expect(names(turnSets(end.state, must(end.show), at(10, 9))?.show)).toEqual(["next", "due", "mail"]);
  });

  it("goes from one set to another and back to the first list, and empties a sidebar that was empty", () => {
    const s = setWhen(timed(), "home", { days: [3], from: 720, to: 780 }, at(9, 8));
    const a = must(turnSets(s, OWN, at(9, 9)));
    const b = must(turnSets(a.state, must(a.show), at(9, 12)));
    const c = must(turnSets(b.state, must(b.show), at(9, 13)));
    const d = must(turnSets(c.state, must(c.show), at(9, 18)));
    expect([a, b, c, d].map((x) => names(x.show))).toEqual([["next", "due"], ["chores", "habits"], ["next", "due"], ["cpu", "todos"]]);
    const empty = must(turnSets(timed(), shown(), at(9, 9)));
    expect(empty.state.sets).toHaveLength(2);
    expect(names(turnSets(parseMySets(empty.state), must(empty.show), at(9, 18))?.show)).toEqual([]);
  });

  it("does not push out a copy that is kept nowhere else", () => {
    const s = { ...must(switchSet(timed(), OWN, "home")).state };
    const changed = shown("chores", "new");
    const r = must(turnSets(s, changed, at(9, 9)));
    expect(r.show).toBeNull();
    expect(names(s.sets.find((x) => x.auto))).toEqual(["cpu", "todos"]);
    expect(keptAs(r.state, OWN)?.auto).toBe(true);
  });

  it("says the times in plain words and names a set they cross", () => {
    const clock = (m: number) => `${m / 60}h`;
    expect(whenWords(WEEKDAYS, clock)).toBe("9h to 18h on weekdays");
    expect(whenWords({ days: [0, 1, 2, 3, 4, 5, 6], from: 480, to: 1440 }, clock)).toBe("8h to midnight every day");
    const s = timed().sets;
    expect(crossing(s, "home", { days: [3], from: 720, to: 780 }).map((x) => x.name)).toEqual(["Work"]);
    expect(crossing(s, "home", { days: [0], from: 1320, to: 600 }).map((x) => x.name)).toEqual(["Work"]);
    expect(crossing(s, "home", { days: [0, 6], from: 540, to: 1080 })).toEqual([]);
    expect(crossing(s, "work", WEEKDAYS)).toEqual([]);
  });
});
