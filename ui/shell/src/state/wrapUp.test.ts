// Wrapping up a project: what the Portal's answers come to, where open work can go on, and the words.
import { describe, expect, it } from "vitest";
import type { CollabScope, ContextsTree } from "@mini/types";
import { closedIn, countWords, doneWords, factsOf, firstWords, goesOn, looksDone, looseOf, missedWords, placesFor, wentTo, type Facts, type Loose } from "./wrapUp";

const facts = (o: Partial<Facts> = {}): Facts => ({ status: "active", closed: false, done: 0, open: 0, marks: { open: 0, closed: 0 }, since: 0, said: null, ...o });
const summary = (project: object, more: object = {}) => ({ summary: { project: { status: "active", createdAt: 5, ...project }, tasks: { total: 4, open: 1, done: 3 }, milestones: { open: 1, closed: 2 }, latestUpdate: null, ...more } });

describe("how a project stands", () => {
  it("reads the Portal's summary, and cleans what a teammate wrote", () => {
    expect(factsOf(summary({ status: "completed" }, { latestUpdate: { title: "Done\n\u202e now", body: "It went well.\r\n\r\n\r\n\r\nThank you", author: { name: " Asha " }, createdAt: 9 } }))).toEqual({
      status: "completed", closed: true, done: 3, open: 1, marks: { open: 1, closed: 2 }, since: 5, said: { title: "Done now", body: "It went well.\n\nThank you", by: "Asha", at: 9 },
    });
    expect(factsOf(summary({ status: "archived" }))?.closed).toBe(true);
    for (const bad of [null, {}, { summary: {} }, { summary: { project: {} } }]) expect(factsOf(bad)).toBeNull();
    expect(factsOf({ summary: { project: { status: "active" }, tasks: { done: "3", open: -1 }, latestUpdate: { title: 3 } } })).toMatchObject({ done: 0, open: 0, said: null });
  });
  it("looks done only when there was enough to finish and nothing is open", () => {
    expect(looksDone(facts({ done: 3 }))).toBe(true);
    for (const f of [facts({ done: 2 }), facts({ done: 5, open: 1 }), facts({ done: 5, marks: { open: 1, closed: 0 } }), facts({ done: 5, closed: true })]) expect(looksDone(f)).toBe(false);
  });
  it("counts in words", () => {
    expect(countWords(facts({ done: 12, open: 3, marks: { open: 1, closed: 0 } }))).toBe("12 tasks finished, 3 still open. 1 milestone is still open.");
    expect(countWords(facts({ done: 4 }))).toBe("All 4 tasks are finished.");
    expect(countWords(facts({ done: 1 }))).toBe("The one task is finished.");
    expect(countWords(facts({ open: 1, marks: { open: 2, closed: 0 } }))).toBe("1 task is open, none finished. 2 milestones are still open.");
    expect(countWords(facts())).toBe("There are no tasks in it.");
  });
  it("starts the words with what is known, and says nothing when nothing was finished", () => {
    const since = new Date(2026, 10, 3).getTime(), now = new Date(2026, 11, 24).getTime();
    expect(firstWords(facts({ done: 12, marks: { open: 0, closed: 2 }, since }), now)).toMatch(/^12 tasks finished and 2 milestones reached since .*3.*\.$/);
    expect(firstWords(facts({ done: 1, since }), new Date(2027, 1, 1).getTime())).toContain("2026");
    expect(firstWords(facts({ open: 4 }), now)).toBe("");
  });
});

const board = { board: { columns: [{ id: "todo" }, { id: "done" }] }, tasks: [
  { id: "a", title: "Later", column: "todo", due: null, assignee: "bot:u_1/b", assigneeLabel: "Scout", notes: "", labels: [] },
  { id: "b", title: "Soon", column: "todo", due: "2026-12-30", assignee: "user:u_ben", notes: "See the plan", labels: ["shop", 4], risk: "high" },
  { id: "c", title: "Finished", column: "done", due: null, assignee: null, notes: "" },
  { id: "d", title: "Gone", column: "todo", due: null, assignee: "user:u_gone", assigneeLabel: null, notes: "", risk: "low" },
] };
describe("what is still open", () => {
  const loose = looseOf(board, new Map([["u_ben", "Ben"]]), (d) => d), [soon, gone, later] = loose;
  it("lists it, due first, with who has it", () => {
    expect(loose.map((t) => [t.title, t.sub])).toEqual([["Soon", "Ben, due 2026-12-30"], ["Gone", "Someone who left"], ["Later", "Scout"]]);
  });
  it("goes on with its words, its day and its person, but never starts a bot", () => {
    expect(goesOn(soon, "Atlas", true)).toEqual({ title: "Soon", notes: "From the project Atlas.\n\nSee the plan", due: "2026-12-30", labels: ["shop"], risk: "high", assignee: "user:u_ben" });
    expect(goesOn(soon, "Atlas", false)).not.toHaveProperty("assignee");
    expect(goesOn(later, "Atlas", true)).toEqual({ title: "Later", notes: "From the project Atlas." });
    expect(gone).not.toHaveProperty("risk");
  });
  it("says where it went, and leaves a note that is nearly full as it is", () => {
    const to = { path: "projects/p", name: "Beta", word: "project" as const };
    expect(wentTo(soon, to)).toBe("This goes on in the project Beta.\n\nSee the plan");
    const long: Loose = { ...soon, notes: "x".repeat(9500) };
    expect([wentTo(long, to), goesOn(long, "Atlas", true).notes]).toEqual([long.notes, long.notes]);
  });
});

describe("where it can go on", () => {
  const scope = { kind: "project", account: "acc", orgId: "acc/org", workspaceId: "acc/ws", projectId: "acc/one", role: "manager" } as unknown as CollabScope;
  const tree = (role: string) => ({ active: {}, local: [], accounts: [{ id: "acc", orgs: [{ id: "acc/org", role: "member", workspaces: [{ id: "acc/ws", name: "Design", role, projects: [
    { id: "acc/one", name: "Atlas", role: "manager" }, { id: "acc/two", name: "Zebra", role: "member" }, { id: "acc/three", name: "Beta", role: "member" }, { id: "acc/old", name: "Old", role: "member" }, { id: "acc/look", name: "Look", role: "viewer" },
  ] }] }] }] }) as unknown as ContextsTree;
  it("is the workspace and its projects that are going on and that the person may change", () => {
    const closed = closedIn({ projects: [{ id: "old", status: "archived" }, { id: "two", status: "active" }, { id: 3, status: "completed" }] });
    expect(placesFor(tree("member"), scope, closed)).toEqual([{ path: "workspaces/ws", name: "Design", word: "workspace" }, { path: "projects/three", name: "Beta", word: "project" }, { path: "projects/two", name: "Zebra", word: "project" }]);
    expect(placesFor(tree("viewer"), scope, closed)).toEqual([]);
    expect([placesFor(null, scope, closed), [...closedIn(null)]]).toEqual([[], []]);
  });
});

it("says what was done, and what did not go", () => {
  const to = { path: "p", name: "Beta", word: "project" as const }, none = { carried: 0, stayed: [], free: 0, unsaid: "" };
  expect(doneWords("Atlas", none, true)).toBe("Atlas is completed");
  expect(doneWords("Atlas", { ...none, carried: 3, to, free: 1 }, true)).toBe("Atlas is completed. 3 tasks go on in Beta, 1 without a person");
  expect(doneWords("Atlas", { ...none, carried: 1, to }, false)).toBe("1 task goes on in Beta");
  expect(doneWords("Atlas", none, false)).toBe("How Atlas went is posted");
  expect(missedWords(none)).toBe("");
  expect(missedWords({ ...none, stayed: ["A", "B", "C"], unsaid: "No reason." })).toBe("How it went is not posted: No reason. Still here: “A” and 2 more, because Mini could not move them or someone has just changed them.");
});
