import { expect, it } from "vitest";
import type { FieldDef, Milestone, Person, Task } from "../src/core";
import { BY_DUE, BY_LABEL, BY_MILESTONE, BY_PERSON, FOLDED_MAX, dayOfRow, dueRow, lanesOf, placeInColumn, rowBack, rowChoices, stillIn, toLane, toggleFold, type RowBy, type RowFacts } from "../src/rows";

const TODAY = "2026-12-16"; // a Wednesday
const task = (id: string, o: Partial<Task> = {}): Task => ({ id, title: id, notes: "", column: "todo", order: 1, assignee: null, assigneeLabel: null, due: null, labels: [], fields: {}, createdAt: 1, updatedAt: 1, commentCount: 0, ...o }) as Task;
const people = [{ id: "zed", name: "Zed" }, { id: "ana", name: "Ana" }, { id: "me", name: "Mo" }].map((p) => ({ ...p, email: `${p.id}@x.test`, role: "member" })) as Person[];
const milestones = [{ id: "m1", title: "Beta", dueDate: "2026-12-20", status: "open" }] as Milestone[];
const PRIO: FieldDef = { id: "prio", name: "Priority", type: "select", options: [{ id: "hi", label: "High", color: "red" }, { id: "lo", label: "Low", color: "gray" }] };
const facts = (tasks: Task[], o: Partial<RowFacts> = {}): RowFacts => ({ people, milestones, today: TODAY, meId: "me", doneColumn: "done", tasks, ...o });
const by = (id: string, def?: FieldDef): RowBy => ({ id, name: def?.name ?? id, ...(def ? { def } : {}) });
const rows = (r: RowBy, tasks: Task[]) => lanesOf(r, tasks, facts(tasks));
const said = (r: RowBy, tasks: Task[]) => rows(r, tasks).map((l) => `${l.label}: ${l.tasks.map((t) => t.id).join(" ")}`);
const lane = (r: RowBy, tasks: Task[], key: string) => { const l = rows(r, tasks).find((x) => x.key === key); if (!l) throw new Error(`no row ${key}`); return l; };

it("offers what the board has, and keeps the one that is on", () => {
  const ids = (o: Partial<Parameters<typeof rowChoices>[0]>) => rowChoices({ defs: [PRIO, { id: "n", name: "N", type: "number" }], tasks: [], milestones: [], personal: true, ...o }).map((r) => r.id);
  expect(ids({})).toEqual([BY_DUE, "prio"]);
  expect(ids({ personal: false, milestones })).toEqual([BY_PERSON, BY_MILESTONE, BY_DUE, "prio"]);
  expect(ids({ now: BY_LABEL })).toEqual([BY_LABEL, BY_DUE, "prio"]);
});

it("puts me first, the others by name, then bots, and nobody last", () => {
  const list = [task("a", { assignee: "user:zed", assigneeLabel: "Zed" }), task("b"), task("c", { assignee: "bot:me/helper" as Task["assignee"], assigneeLabel: "Helper" }), task("d", { assignee: "user:me", assigneeLabel: "Mo" })];
  expect(said(by(BY_PERSON), list)).toEqual(["Mo (you): d", "Ana: ", "Zed: a", "Helper: c", "Unassigned: b"]);
  // A bot starts to work on what it is given, so that is not done by letting go of a card.
  expect(lane(by(BY_PERSON), list, "bot:me/helper").shut).toMatch(/hand it to an agent/);
});

it("stands a task in the row of its first label, and changes only that one", () => {
  const list = [task("a", { labels: ["Bug", "Web"] }), task("b", { labels: ["web"] }), task("c")], r = by(BY_LABEL), [a] = list as [Task];
  expect(said(r, list)).toEqual(["Bug: a", "Web: b", "No label: c"]);
  expect(toLane(r, lane(r, list, "web"), a, facts(list))).toMatchObject({ patch: { labels: ["Web"] }, said: "Labelled Web" });
  expect(toLane(r, lane(r, list, ""), a, facts(list))).toMatchObject({ patch: { labels: [] }, said: "Labels removed" });
  expect(toLane(r, lane(r, list, "bug"), a, facts(list))).toBeNull();
});

it("cuts days into rows, and never calls finished work overdue", () => {
  expect(["2026-12-15", TODAY, "2026-12-20", "2026-12-21", "2026-12-28", null].map((d) => dueRow(d, TODAY, false))).toEqual(["overdue", "today", "week", "next", "later", ""]);
  expect(dueRow("2026-12-15", TODAY, true)).toBe("past");
  expect(["today", "week", "next", "later", "", "overdue"].map((r) => dayOfRow(r, TODAY))).toEqual([TODAY, "2026-12-18", "2026-12-25", "2027-01-01", null, undefined]);
  // On a Saturday this week ends the next day, and on a Sunday it has gone.
  expect([dayOfRow("week", "2026-12-19"), dayOfRow("week", "2026-12-20")]).toEqual(["2026-12-20", undefined]);
  for (const today of ["2026-12-14", "2026-12-18", "2026-12-19", "2026-12-20"]) for (const r of ["today", "week", "next", "later"]) { const d = dayOfRow(r, today); if (d) expect(dueRow(d, today, false)).toBe(r); }
});

it("gives a task the value of its new row, and takes exactly that back", () => {
  const list = [task("a", { assignee: "user:zed", assigneeLabel: "Zed", milestoneId: "m1", due: "2026-12-01", fields: { prio: "hi", other: 3 } })], [a] = list as [Task], f = facts(list);
  for (const [r, key, patch] of [[by(BY_PERSON), "user:ana", { assignee: "user:ana" }], [by(BY_PERSON), "", { assignee: null }], [by(BY_MILESTONE), "", { milestoneId: null }], [by(BY_DUE), "today", { due: TODAY }], [by("prio", PRIO), "lo", { fields: { prio: "lo" } }], [by("prio", PRIO), "", { fields: { prio: null } }]] as const) {
    const change = toLane(r, lane(r, list, key), a, f);
    if (!change) throw new Error("no change");
    expect(change.patch).toEqual(patch);
    const now = { ...a, ...change.shows }, back = rowBack(change, a);
    expect([stillIn(change, now), stillIn(change, a)]).toEqual([true, false]);
    expect({ ...now, ...back.shows }).toEqual(a);
    expect(now.fields?.other).toBe(3);
  }
});

it("does not empty a field every task needs, nor give one that is gone", () => {
  const need = { ...PRIO, required: true }, list = [task("a", { fields: { prio: "hi" } }), task("b", { fields: { prio: "old" } })], r = by("prio", need);
  expect(rows(r, list).map((l) => [l.key, !!l.shut])).toEqual([["hi", false], ["lo", false], ["old", true], ["", true]]);
});

it("finds the place in the whole column for a place in one row of it", () => {
  const full = ["a", "b", "c", "d", "e"].map((id) => task(id)), of = (...ids: string[]) => full.filter((t) => ids.includes(t.id));
  expect(placeInColumn(full, of("b", "d"), "x", "d")).toBe(3);
  expect(placeInColumn(full, of("b", "d"), "x", null)).toBe(4);
  expect(placeInColumn(full, of("b", "d"), "a", null)).toBe(3);
  expect(placeInColumn(full, [], "c", null)).toBe(2); // the row is empty there: it stays where it is in the column
  expect(placeInColumn(full, [], "x", null)).toBeUndefined();
});

it("keeps the last folded rows only", () => {
  let folded: string[] = [];
  for (let i = 0; i < FOLDED_MAX + 5; i++) folded = toggleFold(folded, `p/${i}`);
  expect([folded.length, folded.at(-1)]).toEqual([FOLDED_MAX, `p/${FOLDED_MAX + 4}`]);
  expect(toggleFold(["a", "b"], "a")).toEqual(["b"]);
});
