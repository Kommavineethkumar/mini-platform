import { describe, expect, it } from "vitest";
import { arrived, boardValue, boardsFor, frontFirst, giveProblem, worksIn, type Giver } from "./giveTask";
import type { NamedPlace } from "./teamItems";
import type { MeWorkspace, OrgTask, Person, ScopeMember } from "./types";

const ws = (id: string, role: string | null, ...projects: string[]) => ({ id: `acct/${id}`, name: id.toUpperCase(), role, projects: projects.map((p) => ({ id: p, name: p, role: null })) }) as unknown as MeWorkspace;
const me = (role: string, ...workspaces: MeWorkspace[]): Giver => ({ role, workspaces });
const ben = (o: Partial<Person> = {}, ...teams: [string, string][]): Person => ({ userId: "ben", name: "Ben", role: "member", teams: teams.map(([workspaceId, role]) => ({ workspaceId, name: workspaceId, role, lead: false })), ...o });
const names = (list: readonly NamedPlace[]) => list.map((p) => p.name);
const both = (giver: Giver, person: Person) => names(boardsFor(giver, person).both);

describe("the boards both are on", () => {
  it("are the workspace both work in and its projects; a project elsewhere is asked about first", () => {
    const got = boardsFor(me("member", ws("w1", "member", "launch", "search"), ws("w2", "admin", "payroll")), ben({}, ["w1", "member"]));
    expect(names(got.both)).toEqual(["W1", "W1 › launch", "W1 › search"]);
    expect(names(got.ask)).toEqual(["W2 › payroll"]);
    expect(got.both.map(boardValue)).toEqual(["workspace:w1", "project:launch", "project:search"]);
  });

  it("are asked about where another workspace owns the project: working in this one does not put anybody in it", () => {
    const w = ws("w1", "admin", "launch");
    w.projects[0] = { ...w.projects[0], role: "member", sharedFrom: "Studio" } as MeWorkspace["projects"][number];
    const got = boardsFor(me("member", w), ben({}, ["w1", "member"]));
    expect(names(got.both)).toEqual(["W1"]);
    expect(names(got.ask)).toEqual(["W1 › launch"]);
    expect(worksIn(ben({}, ["w1", "member"]), got.ask[0], [{ userId: "cal", role: "member", name: "", email: "" }])).toBe(false);
  });

  it("never include one where either of them only reads", () => {
    expect(both(me("member", ws("w1", "viewer", "launch")), ben({}, ["w1", "member"]))).toEqual([]);
    expect(boardsFor(me("member", ws("w1", "viewer", "launch")), ben()).ask).toEqual([]);
    expect(both(me("member", ws("w1", "member", "launch")), ben({}, ["w1", "viewer"]))).toEqual([]);
  });

  it("are not those an admin sees without being on them, whichever of the two is the admin", () => {
    expect(boardsFor(me("owner", ws("w1", null, "launch")), ben({}, ["w1", "member"]))).toEqual({ both: [], ask: [] });
    expect(both(me("member", ws("w1", "member", "launch")), ben({ role: "owner" }))).toEqual([]);
  });

  it("are none for a guest, for a teammate who is one, and where the directory said nothing of them", () => {
    const giver = me("member", ws("w1", "member", "launch"));
    expect(boardsFor(me("guest", ws("w1", "member", "launch")), ben({}, ["w1", "member"]))).toEqual({ both: [], ask: [] });
    expect(boardsFor(giver, ben({ role: "guest" }, ["w1", "member"]))).toEqual({ both: [], ask: [] });
    expect(boardsFor(giver, { userId: "ben", name: "Ben" })).toEqual({ both: [], ask: [] });
  });
});

describe("a project the teammate may be in alone", () => {
  const [launch] = boardsFor(me("member", ws("w1", "member", "launch")), ben()).ask as [NamedPlace];
  const member = (userId: string, role: string): ScopeMember => ({ userId, role, name: "", email: "" });
  it("counts when its members say that they work there", () => {
    expect(worksIn(ben(), launch, [member("acct/ben", "member")])).toBe(true);
    expect(worksIn(ben({}, ["w1", "viewer"]), launch, [member("ben", "manager")])).toBe(true);
  });
  it("does not when they are not in it, only read it, or have a role Mini does not know", () => {
    expect(worksIn(ben(), launch, [member("cal", "member")])).toBe(false);
    expect(worksIn(ben(), launch, [member("ben", "viewer")])).toBe(false);
    expect(worksIn(ben(), launch, [member("ben", "wizard")])).toBe(false);
    expect(worksIn(ben(), launch, [])).toBe(false);
  });
});

it("puts the board in front first, then the rest of its workspace", () => {
  const list = boardsFor(me("member", ws("w1", "member", "a"), ws("w2", "member", "b", "c")), ben({}, ["w1", "member"], ["w2", "member"])).both;
  expect(names(frontFirst(list, { workspace: "acct/w2", project: "c" }))).toEqual(["W2 › c", "W2", "W2 › b", "W1", "W1 › a"]);
  expect(names(frontFirst(list, { workspace: "acct/w2" }))[0]).toBe("W2");
  expect(names(frontFirst(list, {}))).toEqual(names(list));
});

it("says why it cannot be given yet", () => {
  expect(giveProblem("  ")).toBe("Give it a name.");
  expect(giveProblem("x".repeat(201))).toBe("A title is at most 200 characters.");
  // As the portal counts: an emoji is one.
  expect(giveProblem("🎉".repeat(200))).toBeNull();
});

it("finds a task whose answer was lost, and takes no other for it", () => {
  const task = (id: string, o: Record<string, unknown> = {}) => ({ id, title: "Book  the hall", workspaceId: "w1", projectId: "p1", assignee: "user:ben", assignedBy: "user:me", ...o }) as unknown as OrgTask;
  const find = (list: OrgTask[], before: string[] = []) => arrived(list, new Set(before), "Book the hall", { workspace: "w1", project: "p1" }, "acct/me", "ben")?.id;
  expect(find([task("t1")])).toBe("t1");
  expect(find([task("t1")], ["t1"])).toBeUndefined();
  expect(find([task("a", { title: "Other" }), task("b", { assignee: "user:cal" }), task("c", { assignedBy: "user:cal" }), task("d", { projectId: null }), task("e", { title: { x: 1 } }), task("")])).toBeUndefined();
  expect(arrived([task("t2", { projectId: null })], new Set(), "Book the hall", { workspace: "w1" }, "me", "ben")?.id).toBe("t2");
});
