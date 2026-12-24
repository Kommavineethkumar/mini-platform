import { expect, it } from "vitest";
import type { FieldDef, Person, Task } from "../src/core";
import { MAX_VIEWS, goneWords, isPlain, nameTaken, newViewId, readView, readViews, showingKey, takeView, viewProblem, viewWords, type BoardFacts, type Showing, type ViewEntry } from "../src/savedViews";

const AREA = { id: "area", name: "Area", type: "select", options: [{ id: "web", label: "Website" }, { id: "app", label: "App" }] } as unknown as FieldDef;
const REVIEWER = { id: "rev", name: "Reviewer", type: "person" } as unknown as FieldDef;
const BOT = { id: "bot", name: "Helper", type: "agent" } as unknown as FieldDef;
const facts = (o: Partial<BoardFacts> = {}): BoardFacts => ({ filterDefs: [AREA, REVIEWER, BOT], groupDefs: [AREA, REVIEWER], milestones: [{ id: "m1", title: "Beta" }], milestonesRead: true, tasks: [] as Task[], people: [{ id: "asha", name: "Asha" }] as Person[], ...o });
const NOTHING: Showing = { who: "everyone", kind: "all", quick: [], words: "", field: null, milestone: "", group: "", as: "board" };
const ALL: Showing = { who: "me", kind: "tasks", quick: ["blocked", "overdue"], words: "  api   docs ", field: { id: "area", value: "web" }, milestone: "m1", group: "rev", as: "table" };
const entry = (o: Partial<ViewEntry> = {}): ViewEntry => ({ v: 1, name: "Stand-up", by: { id: "asha", name: "Asha" }, at: 5, shows: { quick: ["overdue"], as: "board" }, ...o });
const ID = "view.abcdef";

it("keeps everything that means the same to everybody, and gives the same board back", () => {
  const shows = takeView(ALL, facts());
  expect(viewProblem(ID, entry({ shows }))).toBeNull();
  const back = readView(JSON.parse(JSON.stringify(shows)), facts());
  expect(back.gone).toEqual([]);
  expect(showingKey(back.showing)).toBe(showingKey(ALL));
  expect(showingKey({ ...ALL, as: "board" })).not.toBe(showingKey(ALL));
  expect([isPlain(NOTHING), isPlain({ ...NOTHING, as: "table", words: " " }), isPlain({ ...NOTHING, group: "area" })]).toEqual([true, true, false]);
});

it("says what it shows, and that Me is whoever opens it", () => {
  const shows = takeView(ALL, facts());
  expect(viewWords(shows, true)).toBe("Each person’s own tasks · Tasks only · Overdue or Blocked · Area: Website · Beta · Search “api docs” · Grouped by Reviewer · As a table");
  expect(viewWords(shows, false)).toMatch(/^Your own tasks/);
  // Named as the board names it now.
  expect(viewWords(shows, true, facts({ milestones: [{ id: "m1", title: "Beta 2" }] }))).toContain("Beta 2");
});

it("leaves out what is gone, and names it", () => {
  const shows = takeView({ ...ALL, field: { id: "rev", value: "asha" }, group: "area" }, facts());
  const { showing, gone } = readView(shows, facts({ milestones: [], people: [], groupDefs: [REVIEWER] }));
  expect([showing.field, showing.milestone, showing.group, showing.quick]).toEqual([null, "", "", ["overdue", "blocked"]]);
  expect(goneWords(gone)).toBe("Left out, not on this board any more: Reviewer “Asha”, the milestone “Beta” and grouping by “Area”.");
  expect(readView(shows, facts({ filterDefs: [] })).gone).toEqual(["the field “Reviewer”"]);
  expect(goneWords([])).toBe("");
});

it("calls no milestone gone while they could not be read, and no agent that has nothing to do now", () => {
  expect(readView(takeView(ALL, facts()), facts({ milestones: [], milestonesRead: false }))).toMatchObject({ gone: [], showing: { milestone: "m1" } });
  const bot = takeView({ ...NOTHING, field: { id: "bot", value: "Scout" } }, facts());
  expect(readView(bot, facts())).toMatchObject({ gone: [], showing: { field: { id: "bot", value: "Scout" } } });
});

it.each<[string, string, unknown]>([
  ["another id", "f:t1", entry()], ["another version", ID, { ...entry(), v: 2 }], ["no name", ID, entry({ name: "" })], ["a name on two lines", ID, entry({ name: "a\nb" })], ["a long name", ID, entry({ name: "x".repeat(61) })],
  ["nobody", ID, { ...entry(), by: null }], ["no time", ID, { ...entry(), at: "now" }], ["nothing to show", ID, entry({ shows: { as: "board" } })], ["another layout", ID, { ...entry(), shows: { who: "me", as: "wall" } }],
  ["a person in place of me", ID, { ...entry(), shows: { who: "asha", as: "board" } }], ["an unknown quick filter", ID, { ...entry(), shows: { quick: ["late"], as: "board" } }], ["long words", ID, entry({ shows: { words: "x".repeat(201), as: "board" } })],
  ["half a field", ID, { ...entry(), shows: { field: { id: "area" }, as: "board" } }], ["a milestone without a name", ID, { ...entry(), shows: { milestone: { id: "m1" }, as: "board" } }],
])("does not take %s", (_, id, value) => { expect(viewProblem(id, value)).not.toBeNull(); expect(readViews([{ id, value }])).toEqual([]); });

it("lists views by name, and knows a name that is taken", () => {
  const list = readViews([{ id: "view.bbbbbb", value: entry({ name: "Week 10" }) }, { id: "view.aaaaaa", value: entry({ name: "Week 2" }) }]);
  expect(list.map((v) => v.name)).toEqual(["Week 2", "Week 10"]);
  expect([nameTaken(" week  2 ", list), nameTaken("Week 2", list, "view.aaaaaa"), nameTaken("Week 3", list)]).toEqual([true, false, false]);
  expect(viewProblem(newViewId(), entry())).toBeNull();
  expect(MAX_VIEWS).toBe(20);
});

it("cuts long names and an emoji at the edge to something the room takes", () => {
  const long = { ...AREA, name: `${"n".repeat(119)}😀` } as FieldDef, shows = takeView({ ...NOTHING, field: { id: "area", value: "web" } }, facts({ filterDefs: [long] }));
  expect(shows.field?.name).toBe("n".repeat(119));
  expect(viewProblem(ID, entry({ shows }))).toBeNull();
});
