// "Copy to another board…", the pure half: where a copy may go, what goes in it, and which side is told of the other.
import { describe, expect, it } from "vitest";
import type { Ctx, Task } from "../src/core";
import { copiedBefore, copyFor, copyLink, findTargets, firstPicks, foundCopy, groupTargets, mayCopy, partsOf, readTarget, seenBy, staysWords, targetsOf } from "../src/copyTo";
import type { Target } from "../src/copyTo";
import { readPlaces } from "../src/everywhere";
import { BOARD, openAny, privateLinkOf, readPrivate } from "../src/privateWork";
import { readTaskLink } from "../src/taskLinks";
import { linkOf } from "../src/linkedWork";

const TODAY = "2026-12-24";
const HERE: Ctx = { account: "a1", org: "a1/o1", workspace: "a1/w1", project: "p1" }, MINE: Ctx = { workspace: "local:home" };
const project = (id: string, name: string, role?: string) => ({ id, name, role });
const ws = (id: string, name: string, role: string, projects: unknown[] = []) => ({ id, name, role, projects });
const ME = { user: { id: "u1", name: "Ana" }, orgs: [
  { id: "o1", name: "Acme", role: "member", workspaces: [ws("w1", "Design", "member", [project("p1", "Launch", "member"), project("p2", "Website", "member"), project("p3", "Audit", "viewer")]), ws("w2", "Sales", "member", [project("p9", "Leads", "member")]), ws("w3", "Board room", "viewer", [])] },
  { id: "o2", name: "Beta", role: "member", workspaces: [ws("w1", "Office", "member", [])] },
] };
const names = (ctx: Ctx, raw: unknown = ME, account = "a1") => (targetsOf(raw, account, ctx)?.targets ?? []).map((t) => `${t.place.org.name}/${t.place.name}/${t.project?.name ?? "-"}`);
const at = (name: string, ctx = HERE): Target => { const t = targetsOf(ME, "a1", ctx)?.targets.find((x) => x.name === name); if (!t) throw new Error(`no ${name}`); return t; };
const task = (o: Partial<Task> = {}): Task => ({ id: "tsk_1", boardId: "b1", workspaceId: "w1", projectId: "p1", title: "Fix the header", notes: "", column: "todo", order: 0, due: null, labels: [], fields: {}, assignee: null, assigneeLabel: null,
  createdBy: { id: "u1", name: "Ana" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...o });

describe("where a copy may go", () => {
  it("offers a team's task the boards of its own organisation that the person can write to, and never the one it is on", () => {
    expect(names(HERE)).toEqual(["Acme/Design/-", "Acme/Design/Website", "Acme/Sales/-", "Acme/Sales/Leads"]);
  });
  it("goes by the role in the project for one another workspace shares, not by the role in this workspace", () => {
    const shared = (role: string) => ({ ...project("p7", "Handover", role), sharedFrom: "Studio" });
    const raw = (ws2: string, role: string) => ({ user: { id: "u1" }, orgs: [{ id: "o1", name: "Acme", role: "member", workspaces: [ws("w2", "Sales", ws2, [shared(role)])] }] });
    expect(names(HERE, raw("admin", "viewer"))).toEqual(["Acme/Sales/-"]);
    expect(names(HERE, raw("viewer", "member"))).toEqual(["Acme/Sales/Handover"]);
  });
  it("never offers another organisation's board, another account's, or a personal one to a team's task", () => {
    expect(names(HERE).join()).not.toContain("Beta");
    expect(names(HERE, ME, "a2")).toEqual([]);
    expect(mayCopy(HERE, at("Office", MINE))).toBe(false);
    expect(mayCopy({ ...HERE, account: "a2" }, at("Website"))).toBe(false);
    expect(targetsOf(ME, "a1", HERE)?.targets.every((t) => t.place.kind === "org")).toBe(true);
  });
  it("offers a personal task every team board the person can write to", () => {
    expect(names(MINE)).toEqual(["Acme/Design/-", "Acme/Design/Launch", "Acme/Design/Website", "Acme/Sales/-", "Acme/Sales/Leads", "Beta/Office/-"]);
  });
  it("leaves out what it cannot read, and an unknown role gives no right", () => {
    for (const bad of [null, [], "x", {}, { user: {}, orgs: [] }, { user: { id: "u1" } }]) expect(targetsOf(bad, "a1", HERE)).toBeNull();
    const odd = { user: { id: "u1" }, orgs: [null, 3, { id: "", name: "x" }, { id: "o1", name: "Acme", role: "member", workspaces: [null, { id: 4 }, ws("w1", "Design", "emperor", [project("p2", "Website", "member")]), { id: "w4", name: "Ops\u202e", role: "member", projects: "no" }] }] };
    expect(names(HERE, odd)).toEqual(["Acme/Ops/-"]);
  });
  it("puts this workspace first, finds by any name, and says who sees it", () => {
    const all = targetsOf(ME, "a1", { ...HERE, workspace: "a1/w2", project: undefined })?.targets ?? [];
    expect(groupTargets(all, { ...HERE, workspace: "a1/w2", project: undefined }).map((g) => g.label)).toEqual(["Sales", "Design"]);
    expect(groupTargets(targetsOf(ME, "a1", MINE)?.targets ?? [], MINE).map((g) => g.label)).toEqual(["Design, Acme", "Sales, Acme", "Office, Beta"]);
    expect(findTargets(all, "design web").map((t) => t.name)).toEqual(["Website"]);
    expect(seenBy(at("Website"), HERE)).toBe("Everyone in Website sees it.");
    expect(seenBy(at("Website", MINE), MINE)).toBe("Everyone in Website at Acme sees it.");
  });
  it("takes only the answer of the board it asked for", () => {
    const good = { board: { workspaceId: "w1", projectId: "p2" }, can: { write: true }, tasks: [null, task()] };
    expect(readTarget(good, at("Website"))?.tasks).toHaveLength(1);
    for (const bad of [null, {}, { ...good, tasks: {} }, { ...good, can: null }, { ...good, board: { workspaceId: "w1", projectId: "p1" } }, { ...good, board: { workspaceId: "w1", projectId: null } }]) expect(readTarget(bad, at("Website"))).toBeNull();
  });
});

describe("what goes", () => {
  const NOTES = "Ask Sam first.\n\n- [ ] Logo\n  - [x] Colours\n- [x] Menu\n\nThen ship.";
  it("takes the notes as they are, with their ticks", () => {
    expect(copyFor(task({ notes: NOTES, due: "2026-12-30" }), { notes: true, steps: true, due: true })).toEqual({ title: "Fix the header", notes: NOTES, due: "2026-12-30" });
    expect(partsOf(NOTES)).toMatchObject({ count: 3, done: 2 });
  });
  it("leaves out what is not ticked", () => {
    const t = task({ notes: NOTES, due: "2026-12-30" });
    expect(copyFor(t, { notes: true, steps: false, due: false })).toEqual({ title: "Fix the header", notes: "Ask Sam first.\n\nThen ship." });
    expect(copyFor(t, { notes: false, steps: true, due: false })).toEqual({ title: "Fix the header", notes: "- [ ] Logo\n  - [x] Colours\n- [x] Menu" });
    expect(copyFor(t, { notes: false, steps: false, due: false })).toEqual({ title: "Fix the header" });
    expect(copyFor(task({ notes: "a\r\n- [ ] b\r\nc" }), { notes: true, steps: false, due: false }).notes).toBe("a\n\nc");
  });
  it("leaves out that the first one was asked for with a form", () => {
    const t = task({ notes: "For the site.\n\nAsked with the form “Design request”.\n- [ ] Logo" });
    expect(copyFor(t, { notes: true, steps: true, due: false }).notes).toBe("For the site.\n- [ ] Logo");
    expect(copyFor(t, { notes: true, steps: false, due: false }).notes).toBe("For the site.");
    expect(copyFor(task({ notes: "Asked with the form “Design request”." }), { notes: true, steps: true, due: false })).toEqual({ title: "Fix the header" });
  });
  it("does not start with a date that has passed", () => {
    expect(firstPicks(task({ due: "2026-12-23" }), TODAY).due).toBe(false);
    expect(firstPicks(task({ due: TODAY }), TODAY)).toEqual({ notes: true, steps: true, due: true });
  });
  it("never takes who has it, its column or anything else, and says what stays", () => {
    const full = task({ column: "doing", assignee: "user:u2", assigneeLabel: "Sam", labels: ["x"], fields: { f: 1 }, risk: "high", milestoneId: "m1", commentCount: 3, blockedBy: [{ id: "z", title: "z" }] as unknown as NonNullable<Task["blockedBy"]> });
    expect(copyFor(full, { notes: true, steps: true, due: true })).toEqual({ title: "Fix the header" });
    expect(staysWords(full, 2)).toBe("Stays here: 3 comments, who has it, labels, its milestone, other fields, what it waits for and linked work.");
    expect(staysWords(task({ commentCount: 1 }), 0)).toBe("Stays here: 1 comment.");
    expect(staysWords(task(), 0)).toBe("");
  });
  it("finds a copy that was sent before, not a teammate's or one that was there", () => {
    const sent = { title: "Fix the header", before: new Set(["old"]) };
    const by = (id: string, who: string) => task({ id, createdBy: { id: who, name: "" } });
    expect(foundCopy([by("old", "u1"), by("theirs", "u2")], sent, "u1")).toBeUndefined();
    expect(foundCopy([by("old", "u1"), by("new", "u1")], sent, "u1")?.id).toBe("new");
  });
});

describe("the two know each other", () => {
  const to = () => copyLink("to", { name: "Website", context: { account: "a1", org: "o1", workspace: "a1/w1", project: "p2" } }, { id: "tsk_2", title: "Fix the header" });
  it("is a link only this person sees, which opens the task beside", async () => {
    const work = to();
    expect(work).toEqual({ app: BOARD, title: "Copied to Website: Fix the header", back: { view: "main", params: { task: "tsk_2", account: "a1", org: "o1", workspace: "w1", project: "p2" } } });
    if (!work) return;
    const kept = readPrivate({ v: 1, links: [privateLinkOf("tsk_1", work, 5)] });
    expect(kept).toHaveLength(1);
    const opened: unknown[] = [];
    expect(await openAny(work, { request: async () => [], openView: (o) => opened.push(o) })).toBeNull();
    expect(opened).toEqual([{ app: BOARD, view: "main", params: { task: "tsk_2" }, beside: true, context: { account: "a1", org: "o1", workspace: "a1/w1", project: "p2" } }]);
    expect([...copiedBefore(kept)]).toEqual([at("Website").key]);
  });
  it("can never name a personal board, be put in the team's room, or be sent by another app", () => {
    expect(copyLink("from", { name: "Home", context: MINE }, task())).toBeNull();
    expect(readPrivate({ v: 1, links: [{ task: "tsk_1", at: 1, app: BOARD, title: "x", back: { view: "main", params: { task: "t", workspace: "local:home" } } }] })).toEqual([]);
    expect(linkOf("tsk_1", { ...to(), from: "board" } as never, 1)).not.toMatchObject({ from: "notes" });
    expect(readTaskLink({ from: BOARD, data: { title: "x", back: to()?.back } }).ok).toBe(false);
  });
});

it("reads the same places from the host as the list it is offered by", () => {
  expect(readPlaces({ workspaces: [{ id: "a1/w1", name: "Design", kind: "org", account: "a1", org: { id: "o1", name: "Acme" }, projects: [] }] })?.[0]?.key).toBe(at("Website").place.key);
});
