// My tasks everywhere: which places there are, what each may answer, and one list of it all. Everything read is untrusted.
import { describe, expect, it } from "vitest";
import { CHIPS_FROM, FOLD, MAX_DIGEST, contextOf, dayGroups, digestOf, everyGroups, folded, listed, localTasks, nameHere, onThisBoard, orgTasksOf, placeColours, placeLabels, placesWithTasks, readDigest, readPlaces, sameDigest, sourceHere, sourcesOf } from "../src/everywhere";
import { seedState } from "../src/personal";
import type { PersonalState } from "../src/personal";
import type { Task } from "../src/core";

const must = <T,>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("nothing there"); return v; };
const TODAY = "2026-12-24";
const local = (id: string, name: string) => ({ id, name, kind: "local", projects: [] });
const org = (account: string, orgId: string, orgName: string, id: string, name: string, projects: unknown[] = []) => ({ id: `${account}/${id}`, name, kind: "org", account, org: { id: orgId, name: orgName }, projects });
const RAW = { active: {}, workspaces: [
  local("local:home", "Home"), local("local:side", "Design"),
  org("a1", "o1", "Acme", "w1", "Design", [{ id: "p1", name: "Launch" }]), org("a1", "o1", "Acme", "w2", "Sales"),
  org("a2", "o1", "Beta", "w1", "Office"),
] };
const places = must(readPlaces(RAW));
const sources = sourcesOf(places);
const orgAt = (n: number) => { const s = sources[n]; if (s?.kind !== "org") throw new Error("not an organisation"); return s; };
const row = (id: string, o: Record<string, unknown> = {}) => ({ id, title: `Task ${id}`, due: null, updatedAt: 1, columnName: "To do", done: false, scope: { workspace: { id: "w1", name: "Design" }, project: null }, ...o });
const task = (id: string, o: Partial<Task> = {}): Task => ({ id, title: `Task ${id}`, order: 0, boardId: "b", workspaceId: "local:home", projectId: null, column: "todo", notes: "a private note", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {}, createdBy: { id: "me", name: "You" }, via: null, createdAt: 1, updatedAt: 2, commentCount: 0, ...o });
const board = (tasks: unknown[]): PersonalState => ({ v: 1, seq: 1, createdAt: 1, tasks: tasks as Task[], comments: [] });

describe("places", () => {
  it("asks every personal workspace, and each organisation once for each account", () => {
    expect(places.map((p) => p.key)).toEqual(["local|local:home", "local|local:side", "org|a1|o1|w1", "org|a1|o1|w2", "org|a2|o1|w1"]);
    expect(sources.map((s) => [s.key, s.name, s.kind === "org" ? s.places.length : 1])).toEqual([["local|local:home", "Home", 1], ["local|local:side", "Design", 1], ["org|a1|o1", "Acme", 2], ["org|a2|o1", "Beta", 1]]);
  });

  it("leaves out what is not a place, and says when there is no list at all", () => {
    expect(must(readPlaces({ workspaces: [null, 4, "x", {}, { id: 7, kind: "local" }, { id: "w", kind: "other" }, { id: "a/w", kind: "org", account: "a" }, { id: "a/w", kind: "org", org: { id: "o" } }, local("local:x", "  \u202eName\n"), local("local:x", "Twice")] })).map((p) => [p.id, p.name])).toEqual([["local:x", "Twice"]]);
    expect(must(readPlaces({ workspaces: [{ id: "local:y", kind: "local" }] }))[0]?.name).toBe("Workspace");
    for (const bad of [null, undefined, [], "x", {}, { workspaces: {} }]) expect(readPlaces(bad)).toBeNull();
  });

  it("knows the place in front, by the ids an app is given", () => {
    const ctx = { account: "a1", org: "o1", workspace: "a1/w1", project: "p1" };
    expect(sourceHere(ctx)).toBe("org|a1|o1");
    expect(sourceHere({ workspace: "local:home" })).toBe("local|local:home");
    expect(nameHere(places, ctx)).toBe("Launch");
    expect(nameHere(places, { ...ctx, project: undefined })).toBe("Design");
    expect(nameHere(places, { workspace: "local:home" })).toBe("Home");
    expect(nameHere(places, { workspace: "local:gone" })).toBe("");
  });

  it("names the organisation only where two places share a name, and never shows an id", () => {
    expect([...placeLabels(places).values()]).toEqual(["Home", "Design, on this device", "Design, Acme", "Sales", "Office"]);
    const twins = must(readPlaces({ workspaces: [local("local:1", "Home"), local("local:2", "home"), org("a1", "o1", "Acme", "w", "Work"), org("a2", "o1", "Acme", "w", "Work")] }));
    expect([...placeLabels(twins).values()]).toEqual(["Home, on this device (1)", "home, on this device (2)", "Work, Acme (1)", "Work, Acme (2)"]);
  });

  it("gives each place a colour of its own while there are enough, the same whatever the order", () => {
    const c = placeColours(places, 7);
    expect(new Set(c.values()).size).toBe(5);
    expect(placeColours([...places].reverse(), 7)).toEqual(c);
    expect([...placeColours(places, 2).values()].every((n) => n === 0 || n === 1)).toBe(true);
  });
});

describe("an organisation's answer", () => {
  const acme = orgAt(2);
  it("is read as open tasks, each with its own place and project", () => {
    const [a, b] = orgTasksOf([row("t1", { due: TODAY, scope: { workspace: { id: "w1", name: "Old name" }, project: { id: "p1", name: "Launch" } } }), row("t2", { scope: { workspace: { id: "w9", name: "New place" }, project: null } })], acme);
    expect(a).toMatchObject({ id: "t1", column: "To do", due: TODAY, place: { name: "Design", id: "a1/w1" }, project: { id: "p1", name: "Launch" } });
    // The host has not listed that workspace yet: it still opens.
    expect(b?.place.name).toBe("New place");
    expect(contextOf(must(b))).toEqual({ account: "a1", org: "o1", workspace: "a1/w9" });
  });

  it("drops finished and malformed tasks, a date that is no date and a task sent twice", () => {
    const got = orgTasksOf([null, 1, {}, row("done", { done: true }), row("x", { scope: null }), row("x", { scope: { workspace: {} } }), row("x", { title: 5 }), row("", {}), row("ok", { due: "soon" }), row("ok", { due: "2026-99-99", title: "a\nb" })], acme);
    expect(got.map((t) => [t.id, t.title, t.due])).toEqual([["ok", "a b", null]]);
    for (const bad of [null, undefined, {}, "x"]) expect(() => orgTasksOf(bad, acme)).toThrow("incomplete list");
  });

  it("keeps apart tasks of one id on two accounts", () => {
    const all = [...orgTasksOf([row("t1")], acme), ...orgTasksOf([row("t1")], orgAt(3))];
    expect(new Set(all.map((t) => t.key)).size).toBe(2);
    expect(all.map(contextOf)).toEqual([{ account: "a1", org: "o1", workspace: "a1/w1" }, { account: "a2", org: "o1", workspace: "a2/w1" }]);
  });

  it("opens in place only on the very board in front", () => {
    const [t] = orgTasksOf([row("t1", { scope: { workspace: { id: "w1" }, project: { id: "p1", name: "Launch" } } })], acme);
    const ctx = { account: "a1", org: "o1", workspace: "a1/w1" };
    expect(onThisBoard(must(t), { ...ctx, project: "p1" })).toBe(true);
    expect(onThisBoard(must(t), ctx)).toBe(false);
    expect(onThisBoard(must(t), { account: "a2", org: "o1", workspace: "a2/w1", project: "p1" })).toBe(false);
    const [home] = localTasks({ v: 1, at: 1, total: 1, tasks: [{ id: "t", title: "T", column: "To do", due: null, updatedAt: 1 }] }, must(places[0]));
    expect(onThisBoard(must(home), { workspace: "local:home" })).toBe(true);
    expect(onThisBoard(must(home), ctx)).toBe(false);
    expect(contextOf(must(home))).toEqual({ workspace: "local:home" });
  });
});

describe("a personal board's digest", () => {
  it("holds what is open for the person and nothing private beyond it", () => {
    const starter = seedState("local:home", 5).tasks[0];
    const d = must(digestOf(board([task("late"), task("due", { due: TODAY, column: "doing" }), task("done", { column: "done" }), task("bot", { assignee: "bot:me/b1" as Task["assignee"] }), starter]), 9));
    expect(d).toEqual({ v: 1, at: 9, total: 2, tasks: [
      { id: "due", title: "Task due", column: "Doing", due: TODAY, updatedAt: 2 }, { id: "late", title: "Task late", column: "To do", due: null, updatedAt: 2 },
    ] });
    expect(JSON.stringify(d)).not.toContain("private");
  });

  it("keeps at most 200, dated ones first, and says how many there were", () => {
    const d = must(digestOf(board([...Array.from({ length: 250 }, (_, n) => task(`t${n}`, { updatedAt: n })), task("dated", { due: TODAY })]), 1));
    expect([d.tasks.length, d.total, d.tasks[0]?.id, d.tasks[1]?.id]).toEqual([MAX_DIGEST, 251, "dated", "t249"]);
  });

  it("is none for what is no board, and leaves out broken cards", () => {
    for (const bad of [null, undefined, {}, { v: 2, tasks: [], comments: [] }, "x"]) expect(digestOf(bad, 1)).toBeNull();
    expect(must(digestOf(board([null, 4, task("ok"), { id: "x" }]), 1)).tasks.map((t) => t.id)).toEqual(["ok"]);
  });

  it("is read back strictly", () => {
    const d = must(digestOf(board([task("a")]), 1));
    expect(readDigest(JSON.parse(JSON.stringify(d)))).toEqual(d);
    for (const bad of [null, 1, [], { v: 2, tasks: [] }, { v: 1 }, { v: 1, tasks: "x" }]) expect(readDigest(bad)).toBeNull();
    expect(readDigest({ v: 1, total: "many", tasks: [null, { id: "a", title: "" }, { id: "b", title: "B", due: 4 }] })).toEqual({ v: 1, at: 0, total: 1, tasks: [{ id: "b", title: "B", column: "", due: null, updatedAt: 0 }] });
    expect(must(readDigest({ v: 1, tasks: Array.from({ length: 900 }, (_, n) => ({ id: `t${n}`, title: "T" })) })).tasks).toHaveLength(MAX_DIGEST);
  });

  it("is the same when only the time it was made differs", () => {
    const a = must(digestOf(board([task("a")]), 1));
    expect(sameDigest(a, { ...a, at: 99 })).toBe(true);
    expect(sameDigest(a, must(digestOf(board([task("a", { title: "Other" })]), 1)))).toBe(false);
  });
});

describe("the list", () => {
  const all = orgTasksOf([row("none", { updatedAt: 9 }), row("far", { due: "2027-02-01" }), row("near", { due: "2026-12-26" }), row("late", { due: "2026-12-01" }), row("later", { due: "2026-12-20" }), row("now", { due: TODAY }), row("new", { updatedAt: 10 })], orgAt(2));
  it("goes by day, the nearest date first, and what has no date by its last change", () => {
    expect(everyGroups(all, TODAY).map((g) => [g.label, g.items.map((t) => t.id)])).toEqual([["Overdue", ["late", "later"]], ["Today", ["now"]], ["Upcoming", ["near", "far"]], ["No date", ["new", "none"]]]);
    expect(dayGroups([], TODAY)).toEqual([]);
  });

  it("folds a long group after eight, but not for a single row", () => {
    const n = (k: number) => Array.from({ length: k }, (_, i) => i);
    expect(folded(n(FOLD + 1), false)).toHaveLength(FOLD + 1);
    expect(folded(n(FOLD + 2), false)).toHaveLength(FOLD);
    expect(folded(n(FOLD + 2), true)).toHaveLength(FOLD + 2);
  });

  it("counts only the places that have tasks", () => {
    expect(placesWithTasks(all, places).map((x) => [x.place.name, x.count])).toEqual([["Design", 7]]);
    expect(CHIPS_FROM).toBe(3);
  });

  it("lists names in a sentence", () => {
    expect([[], ["A"], ["A", "B"], ["A", "B", "C"], ["A", "B", "C", "D"]].map(listed)).toEqual(["", "A", "A and B", "A, B and C", "A, B and 2 more"]);
  });
});
