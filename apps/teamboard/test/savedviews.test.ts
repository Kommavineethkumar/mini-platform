// Your own views of the board (Labs), the pure part: what is kept, the name that is suggested, what a view shows, and what
// happens when something it names has gone.
import { describe, expect, it } from "vitest";
import type { FieldDef, Milestone, Person, Task } from "../src/core";
import { EVERYTHING, NAME_MAX, VIEWS_MAX, goneWords, moveView, parseViews, resolveView, sameState, splitViews, suggestName, viewTasks, withView, withoutView, worthSaving } from "../src/savedViews";
import type { SavedView, ViewBoard, ViewState } from "../src/savedViews";

const today = "2026-03-11";
const state = (o: Partial<ViewState> = {}): ViewState => ({ ...EVERYTHING, ...o });
const task = (id: string, o: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, order: 0, boardId: "b1", workspaceId: "ws_1", projectId: null, column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "ana", name: "Ana" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...o,
});
const people: Person[] = [{ id: "ana", name: "Ana", email: "", role: "member" }, { id: "asha", name: "Asha Rao", email: "", role: "member" }];
const defs: FieldDef[] = [{ id: "prio", name: "Priority", type: "select", options: [{ id: "hi", label: "High", color: "red" }] }, { id: "own", name: "Owner", type: "person" }];
const milestones: Milestone[] = [{ id: "m1", title: "Launch", dueDate: null, status: "open" }];
const tasks = [task("a", { assignee: "user:ana", due: "2026-03-10", fields: { prio: "hi", own: "asha" } }), task("b", { assignee: "user:ana", due: "2026-03-12", milestoneId: "m1" }), task("c", { labels: ["blocked", "launch"], due: "2026-03-01" }), task("d", { column: "done", assignee: "user:ana", due: "2026-03-01" })];
const board: ViewBoard = { tasks, people, defs, filterable: defs, groupable: defs, meId: "ana", today, doneColumn: "done", milestones, quiet: null };
const ids = (s: ViewState, b = board) => viewTasks(resolveView(s, b).state, b).map((t) => t.id);
const HIGH = { id: "prio", value: "hi", name: "Priority", label: "High" };

describe("a name for it", () => {
  it.each<[Partial<ViewState>, string]>([
    [{ who: "me", quick: ["soon"] }, "Mine, due soon"],
    [{ quick: ["blocked", "overdue"] }, "Overdue, blocked"],
    [{ who: "agents", kind: "decisions" }, "Agents, decisions"],
    [{ field: HIGH, group: { id: "own", name: "Owner" } }, "High, by Owner"],
    [{ field: { ...HIGH, value: "none", label: "None" } }, "Priority: None"],
    [{ milestone: { id: "m1", name: "Launch" }, quiet: true }, "Gone quiet, Launch"],
    [{ query: " invoice " }, "“invoice”"],
    [{ who: "me", view: "table", sort: { key: "due", dir: "asc", name: "Due date" } }, "Mine, table by due date"],
    [{ who: "me", view: "timeline", sort: { key: "due", dir: "asc", name: "Due date" } }, "Mine, timeline"],
  ])("suggests for %o", (o, want) => { expect(suggestName(state(o))).toBe(want); });
  it("never suggests a name that is taken, or one that is too long", () => {
    expect(suggestName(state({ who: "me" }), ["mine", "Mine 2"])).toBe("Mine 3");
    const long = suggestName(state({ who: "me", quick: ["overdue", "soon", "blocked"], query: "the front desk badges upstairs" }));
    expect(long.length).toBeLessThanOrEqual(NAME_MAX);
    expect(long).toBe("Mine, overdue, due soon, blocked…");
  });
});

describe("what it shows", () => {
  it("shows what the board's own filters show", () => {
    expect(ids(state({ who: "me" }))).toEqual(["a", "b", "d"]);
    expect(ids(state({ who: "me", quick: ["overdue", "soon"] }))).toEqual(["a", "b"]);
    expect(ids(state({ field: HIGH }))).toEqual(["a"]);
    expect(ids(state({ query: "launch" }))).toEqual(["c"]);
    expect(ids(state({ milestone: { id: "m1", name: "Launch" } }))).toEqual(["b"]);
    expect(ids(state({ quiet: true, quick: ["blocked"] }), { ...board, quiet: new Map([["b", 9]]) })).toEqual(["b", "c"]);
  });
  it("works with the rest when something it names has gone, and says what", () => {
    const s = state({ who: "me", field: { id: "own", value: "theo", name: "Owner", label: "Theo" }, milestone: { id: "m9", name: "Beta" }, group: { id: "size", name: "Size" }, quiet: true });
    const r = resolveView(s, board);
    expect(r.gone).toEqual(["Theo", "Beta", "Size", "Gone quiet"]);
    expect(viewTasks(r.state, board).map((t) => t.id)).toEqual(["a", "b", "d"]);
    expect(resolveView(state({ view: "table", sort: { key: "field:size", dir: "asc", name: "Size" } }), board)).toMatchObject({ gone: ["Size"], state: { sort: null } });
    expect(resolveView(state({ field: { ...HIGH, id: "gone" } }), board).gone).toEqual(["Priority"]);
    expect(goneWords(["Theo"])).toBe("“Theo” is not on this board any more, so this view works with the rest.");
    expect(goneWords(["Theo", "Beta", "Size"])).toBe("“Theo”, “Beta” and “Size” are not on this board any more, so this view works with the rest.");
  });
  it("does not say a milestone has gone while milestones could not be read", () => {
    expect(resolveView(state({ milestone: { id: "m9", name: "Beta" } }), { ...board, milestones: null }).gone).toEqual([]);
    expect(resolveView(state({ milestone: { id: "none", name: "No milestone" } }), board).gone).toEqual([]);
  });
});

describe("the same view", () => {
  it("counts only what is on screen", () => {
    expect(sameState(state({ quick: ["soon", "overdue"], query: "A" }), state({ quick: ["overdue", "soon"], query: "a " }))).toBe(true);
    expect(sameState(state({ sort: { key: "due", dir: "asc", name: "Due" } }), state())).toBe(true); // a sort shows in the table only
    expect(sameState(state({ view: "table", sort: { key: "due", dir: "asc", name: "Due" } }), state({ view: "table" }))).toBe(false);
  });
  it("is worth saving when a filter, a search, a grouping or a sort is on, not for another view alone", () => {
    expect([state(), state({ view: "timeline" }), state({ view: "table", group: { id: "prio", name: "Priority" } })].map(worthSaving)).toEqual([false, false, false]);
    expect([state({ who: "me" }), state({ query: "x" }), state({ group: { id: "prio", name: "Priority" } }), state({ view: "table", sort: { key: "due", dir: "asc", name: "Due" } })].map(worthSaving)).toEqual([true, true, true, true]);
  });
});

describe("the list", () => {
  const v = (id: string): SavedView => ({ id, name: id.toUpperCase(), state: state({ who: "me" }) }), abc = ["a", "b", "c"].map(v);
  it("reads what was stored, and leaves out what is not a view", () => {
    expect(parseViews(JSON.parse(JSON.stringify({ v: 1, views: abc })))).toEqual(abc);
    expect(parseViews({ views: [{ id: "x", name: "  My   view ", state: { view: "wall", who: "me", quick: ["soon", "later"], field: { id: "prio" }, sort: { key: "due", dir: "up" } } }, { id: "x", name: "Twice" }, { id: "y", name: " " }, 7] }))
      .toEqual([{ id: "x", name: "My view", state: state({ who: "me", quick: ["soon"] }) }]);
    for (const bad of [undefined, null, 7, "x", [], { views: 7 }]) expect(parseViews(bad)).toEqual([]);
    expect(parseViews({ views: Array.from({ length: 50 }, (_, i) => v(`v${i}`)) })).toHaveLength(VIEWS_MAX);
  });
  it("adds, changes, moves and takes out", () => {
    const names = (x: SavedView[]) => x.map((y) => y.name).join("");
    expect([names(withView(abc, v("d"))), names(withView(abc, { ...v("b"), name: "!" })), names(withoutView(abc, "a")), names(moveView(abc, "c", -1)), names(moveView(abc, "c", 1)), names(moveView(abc, "z", 1))]).toEqual(["ABCD", "A!C", "BC", "ACB", "ABC", "ABC"]);
  });
  it("keeps the one that is on in sight", () => {
    const say = (room: number, on: string | null) => { const s = splitViews(abc, room, on); return [s.shown.map((x) => x.id).join(""), s.more.map((x) => x.id).join("")]; };
    expect([say(3, null), say(2, null), say(2, "c"), say(2, "a"), say(1, "b"), say(0, null)]).toEqual([["abc", ""], ["ab", "c"], ["ac", "b"], ["ab", "c"], ["b", "ac"], ["a", "bc"]]);
  });
});
