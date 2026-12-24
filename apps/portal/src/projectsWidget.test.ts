// The "Projects" widget: the one fact a row says, the order and the figure, what is read (and what is not), and that nothing
// unread is told as good news.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ICONS } from "@mini/kit";
import { checkWidgetData } from "@mini/sdk";
import { redactWidgetOutput } from "@mini/types";
import { launcherPlace } from "./launcherOpen";
import { placeOf } from "./place";
import { PROJECT_READS, WORKSPACE_READS } from "./projectsWidget";
import type { PortalWidget } from "./widgets";
import worker from "./worker";

const run = worker["portal.widget.projects.v1"];
const CONTEXT = { account: "acct_1", org: "acct_1/org_9", workspace: "acct_1/ws_1" };
type Table = Record<string, unknown>;

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(2026, 11, 24, 15, 0)); });
afterEach(() => { vi.useRealTimers(); });

const project = (id: string, name: string, role: string | null = "member") => ({ id, name, role });
const me = (workspaces: unknown[], o: Record<string, unknown> = {}) => ({ user: { id: "usr_me", name: "Mo" }, orgs: [
  { id: "org_other", name: "Elsewhere", role: "owner", workspaces: [{ id: "ws_x", name: "Secret", projects: [project("prj_x", "Hidden elsewhere")] }] },
  { id: "org_9", name: "Acme", role: "member", workspaces, ...o },
] });
const ws = (id: string, ...projects: unknown[]) => ({ id, name: `Team ${id}`, role: "member", projects });
const sum = (id: string, p: Record<string, unknown> = {}, t: Record<string, unknown> = {}, more: Record<string, unknown> = {}) => ({
  project: { id, status: "active", health: null, targetDate: null, ...p },
  tasks: { total: 0, open: 0, done: 0, overdue: 0, blocked: 0, ...t }, milestones: { open: 0, closed: 0, nextDue: null }, latestUpdate: null, ...more,
});
const task = (projectId: string, due: string | null = null, done = false) => ({ id: "t", title: "Private words", projectId, workspaceId: "ws_1", due, done });

/** `portal.api` answering from a table; a number is a status. Every call is kept. */
async function card(table: Table, context: unknown = CONTEXT): Promise<{ w: PortalWidget; paths: string[]; rows: unknown[][] }> {
  const paths: string[] = [];
  const ctx = {
    actor: { kind: "user" }, context, settings: {}, log() {}, async invoke() { throw new Error("nothing else is called"); },
    async cap(cap: string, op: string, args: { method: string; path: string; account: string }) {
      expect([cap, op, args.method, args.account]).toEqual(["portal.api", "request", "GET", "acct_1"]);
      paths.push(args.path);
      const hit = table[args.path];
      if (typeof hit === "number") return { status: hit, body: { error: { message: `Status ${hit}` } } };
      return hit === undefined ? { status: 404, body: {} } : { status: 200, body: structuredClone(hit) };
    },
  };
  const w = await run({}, ctx as never);
  expect(checkWidgetData(w)).toBeNull();
  for (const i of w.items ?? []) { expect(Object.keys(ICONS)).toContain(i.icon); expect(i.private).toBe(true); }
  if (w.glance) { expect(w.glance.text.length).toBeLessThanOrEqual(24); expect(Object.keys(ICONS)).toContain(w.glance.icon); }
  return { w, paths, rows: (w.items ?? []).map((i) => [i.title, i.subtitle, i.tint]) };
}
/** One workspace whose rollup has these. */
const one = (...sums: ReturnType<typeof sum>[]): Table => ({ me: me([ws("ws_1", ...sums.map((s, i) => project(s.project.id as string, `P${i + 1}`)))]), "workspaces/ws_1/projects/summary": { projects: sums } });
const factOf = async (s: ReturnType<typeof sum>, tasks?: unknown) => (await card({ ...one(s), ...(tasks ? { "orgs/org_9/tasks": tasks } : {}) })).rows[0]?.slice(1);

describe("the one fact of a row", () => {
  it("says overdue tasks before anything else", async () => {
    expect(await factOf(sum("a", { health: "at_risk", targetDate: "2026-12-26" }, { total: 14, open: 8, done: 6, overdue: 2 }))).toEqual(["2 overdue", "danger"]);
    expect(await factOf(sum("a", { health: "on_track" }, { total: 14, open: 8, done: 6, overdue: 1 }))).toEqual(["1 overdue", "danger"]);
  });
  it("then a health the team set, in a manager's words, a check-in's or the status", async () => {
    const open = { total: 9, open: 8, done: 1 };
    expect(await factOf(sum("a", { health: "off_track", targetDate: "2026-12-26" }, open))).toEqual(["Off track", "danger"]);
    expect(await factOf(sum("a", {}, open, { latestUpdate: { health: "at_risk", body: "Waiting on legal" } }))).toEqual(["At risk", "warn"]);
    expect(await factOf(sum("a", { status: "at_risk" }, open))).toEqual(["At risk", "warn"]);
  });
  it("then a target date that passed, also when the team says on track, but not once all is done", async () => {
    const late = { health: "on_track", targetDate: "2026-12-20" };
    expect(await factOf(sum("a", late, { total: 3, open: 1, done: 2 }))).toEqual(["Past its target date", "danger"]);
    expect(await factOf(sum("a", late, { total: 3, open: 0, done: 3 }))).toEqual(["3 of 3 done", undefined]);
  });
  it("then the next date: the target or a milestone, whichever is first, else the next due task", async () => {
    const open = { total: 9, open: 8, done: 1 };
    // A close target date with work open is what the Projects page calls at risk.
    expect(await factOf(sum("a", { targetDate: "2026-12-27" }, open))).toEqual(["Due in 3 days", "warn"]);
    expect(await factOf(sum("a", { targetDate: "2026-12-27", health: "on_track" }, open))).toEqual(["Due in 3 days", undefined]);
    expect(await factOf(sum("a", { targetDate: "2027-03-01" }, open, { milestones: { nextDue: "2026-12-25" } }))).toEqual(["Milestone due tomorrow", undefined]);
    expect(await factOf(sum("a", {}, open), { tasks: [task("a", "2026-12-30"), task("a", "2026-12-24"), task("a", "2026-12-20", true)] })).toEqual(["Next task due today", undefined]);
  });
  it("else how far it is", async () => {
    expect(await factOf(sum("a", {}, { total: 14, open: 8, done: 6 }), { tasks: [task("a")] })).toEqual(["6 of 14 done", undefined]);
    expect(await factOf(sum("a"))).toEqual(["No tasks yet", undefined]);
  });
});

describe("the card", () => {
  const busy = () => one(
    sum("a", {}, { total: 14, open: 0, done: 14 }), sum("b", { health: "at_risk" }, { total: 2, open: 2 }), sum("c", { targetDate: "2027-01-20" }, { total: 2, open: 2 }),
    sum("d", { targetDate: "2027-01-02" }, { total: 2, open: 2 }), sum("e", {}, { total: 4, open: 4, overdue: 3 }), sum("f", { status: "completed" }, { total: 4, open: 4, overdue: 3 }), sum("g", { status: "archived", health: "off_track" }), sum("h"),
  );
  it("puts late first, then at risk, then the nearest date, then the name, and leaves finished projects out", async () => {
    const { w, rows } = await card(busy());
    expect(rows.map((r) => r[0])).toEqual(["P5", "P2", "P4", "P3", "P1", "P8"]);
    expect([w.value, w.unit, w.subtitle]).toEqual([2, "need attention", undefined]);
    expect(w.glance).toEqual({ text: "2 need attention", icon: "kanban", tint: "danger" });
  });
  it("opens a project's Home in the Portal, and Projects from the footer", async () => {
    const { w } = await card(busy());
    const open = w.items?.[0]?.open;
    expect(open).toEqual({ app: "dev.mini.portal", view: "main", params: { section: "projects", project: "e" } });
    expect(launcherPlace(open?.params)).toBeUndefined(); // not on to its board
    expect(placeOf(open?.params)).toEqual({ section: "projects", params: { project: "e" } });
    expect(w.footer).toEqual({ text: "Open projects · Acme", open: { app: "dev.mini.portal", view: "main", params: { section: "projects" } } });
  });
  it("names no trouble when there is none, and counts one in the singular", async () => {
    const { w } = await card(one(sum("a"), sum("b")));
    expect([w.value, w.unit, w.subtitle, w.glance]).toEqual([2, undefined, "all on track", { text: "2 on track", icon: "kanban", tint: "ok" }]);
    expect((await card(one(sum("a")))).w.subtitle).toBe("on track");
    const late = (await card(one(sum("a"), sum("b", { health: "off_track" })))).w;
    expect([late.value, late.unit, late.glance?.text]).toEqual([1, "needs attention", "1 needs attention"]);
  });
  it("keeps names to the person: redacted, only the count is left", async () => {
    const { w } = await card(busy());
    expect(JSON.stringify(redactWidgetOutput(w, "private", { presenting: true }))).not.toMatch(/P5|overdue/);
    expect(redactWidgetOutput(w, "private", { surface: "topbar" }).glance?.text).toBe("2 need attention");
  });
  it("says in plain words that there are no projects, or none going on", async () => {
    const text = async (t: Table) => { const { w } = await card(t); expect(w.kind).toBe("empty"); return w.empty?.text; };
    expect(await text({ me: me([]) })).toBe("You are not in a project yet. A workspace admin can add you.");
    expect(await text({ me: me([ws("ws_1")], { role: "owner" }) })).toBe("No projects yet. Open Projects to add the first one.");
    expect(await text(one(sum("a", { status: "archived" })))).toBe("No project is going on. Finished ones are in Projects.");
  });
});

describe("what is read", () => {
  it("nothing without an account or an organisation, and only the organisation in front", async () => {
    const local = await card({}, { workspace: "local:one" });
    expect([local.w.empty?.text, local.paths]).toEqual(["Open a team workspace to see this, or connect an account.", []]);
    expect((await card({}, { account: "acct_1", workspace: "acct_1/ws_1" })).w.empty?.text).toMatch(/team workspace/);
    expect((await card({ me: { orgs: [] } })).w.empty?.text).toMatch(/team workspace/);
    const { w, paths } = await card(one(sum("a", { targetDate: "2027-02-01" }, { total: 1, open: 1 })));
    expect(JSON.stringify(w)).not.toContain("elsewhere");
    // Every row is told by the rollup, so the tasks stay where they are.
    expect(paths).toEqual(["me", "workspaces/ws_1/projects/summary"]);
  });
  it("the tasks once, however many projects want them, and only their counts and dates leave the read", async () => {
    const { w, paths, rows } = await card({
      me: me([ws("ws_1", project("a", "Alpha"), project("b", "Beta")), ws("ws_2", project("c", "Gamma"))]),
      "workspaces/ws_1/projects": { projects: [{ id: "a", status: "active" }, { id: "b", status: "active", health: "off_track" }] },
      "workspaces/ws_2/projects": { projects: [{ id: "c" }] },
      "orgs/org_9/tasks": { tasks: [task("a", "2026-12-01"), task("a", null, true), task("c", null, true), { scope: { project: { id: "c" } }, done: false }, task("not_listed", "2026-01-01"), "junk"] },
    });
    expect(paths.filter((p) => p === "orgs/org_9/tasks")).toHaveLength(1);
    expect(rows).toEqual([["Alpha", "1 overdue", "danger"], ["Beta", "Off track", "danger"], ["Gamma", "1 of 2 done", undefined]]);
    expect(JSON.stringify(w)).not.toContain("Private words");
  });
  it("one project at a time for someone who may not list its workspace", async () => {
    const { rows, paths } = await card({ me: me([ws("ws_1", project("a", "Alpha"))], { role: "guest" }), "workspaces/ws_1/projects/summary": 403, "workspaces/ws_1/projects": 403, "projects/a/summary": { summary: sum("a", { health: "at_risk" }) } });
    expect(rows).toEqual([["Alpha", "At risk", "warn"]]);
    expect(paths).toContain("projects/a/summary");
  });
  it("a bounded number of places, the person's own projects first, and it says when some are left out", async () => {
    const many = Array.from({ length: WORKSPACE_READS + 3 }, (_, i) => ws(`ws_${i}`, project(`p${i}`, `N${i}`, i > 3 ? "member" : null)));
    const table: Table = { me: me(many) };
    for (let i = 0; i < many.length; i++) table[`workspaces/ws_${i}/projects/summary`] = { projects: [sum(`p${i}`)] };
    const { w, paths, rows } = await card(table);
    expect(paths).toHaveLength(1 + WORKSPACE_READS);
    expect(rows.map((r) => r[0])).toEqual(expect.arrayContaining(["N4", "N5", "N6", "N7", "N8"]));
    expect([w.subtitle, w.footer?.text]).toEqual(["projects", "Some projects are not shown · Acme"]);
    const alone = await card({ me: me([ws("ws_1", ...Array.from({ length: 20 }, (_, i) => project(`q${i}`, `Q${i}`)))]) });
    expect(alone.paths.filter((p) => p.startsWith("projects/"))).toHaveLength(PROJECT_READS);
  });
});

describe("what could not be read", () => {
  const two = (o: Table): Table => ({ me: me([ws("ws_1", project("a", "Alpha")), ws("ws_2", project("b", "Beta"))]), "workspaces/ws_1/projects/summary": { projects: [sum("a")] }, ...o });
  it("a workspace that fails leaves its projects out and is never told as on track", async () => {
    const { w, rows } = await card(two({ "workspaces/ws_2/projects/summary": 500, "workspaces/ws_2/projects": 500 }));
    expect(rows).toEqual([["Alpha", "No tasks yet", undefined]]);
    expect([w.value, w.subtitle, w.glance, w.footer?.text]).toEqual([1, "project", { text: "1 project", icon: "kanban" }, "Some projects are not shown · Acme"]);
  });
  it("tasks that fail leave the counts out, not at zero", async () => {
    for (const refusal of [500, 403]) {
      const { w, rows } = await card(two({ "workspaces/ws_2/projects": { projects: [{ id: "b", status: "active" }] }, "orgs/org_9/tasks": refusal }));
      expect(rows).toEqual([["Alpha", "No tasks yet", undefined], ["Beta", undefined, undefined]]);
      expect([w.subtitle, w.footer?.text]).toEqual(["projects", "Some tasks could not be read · Acme"]);
    }
  });
  it("counts that are no numbers are no counts", async () => {
    const { w, rows } = await card(one(sum("a", {}, { total: "14", overdue: -2 })));
    expect(rows).toEqual([["P1", undefined, undefined]]);
    expect(w.subtitle).toBe("project");
  });
  it("fails as a whole when the person's tree or every project does", async () => {
    await expect(card({ me: 500 })).rejects.toThrow("Status 500");
    await expect(card({ me: me([ws("ws_1", project("a", "Alpha"))]), "workspaces/ws_1/projects/summary": 502 })).rejects.toThrow("Status 502");
  });
  it("reads what teammates wrote as text, and only well-formed ids", async () => {
    const { w } = await card({
      me: me([ws("ws_1", project("a", "<b>Big</b>\n\u202Eplan " + "x".repeat(300)), project("b", ""), project("c d", "Odd id"), null, { id: 7 })]),
      "workspaces/ws_1/projects/summary": { projects: [sum("a", { status: "winning", health: "great", targetDate: "soon" }), sum("b", {}, {}, { latestUpdate: { health: "<i>" }, milestones: { nextDue: "2026-13-40" } }), "x", { project: null }] },
    });
    expect(w.items?.map((i) => i.subtitle)).toEqual(["No tasks yet", "No tasks yet"]);
    const long = w.items?.find((i) => i.id === "a");
    expect([...(long?.title ?? "")].length).toBeLessThanOrEqual(90);
    expect(long?.title).toMatch(/^<b>Big<\/b> plan x/);
    expect(w.items?.find((i) => i.id === "b")?.title).toBe("A project");
  });
});

it("answers the person and the app that draws the card, never an agent or a run", async () => {
  const cap = vi.fn();
  const ask = (actor: unknown, task?: unknown) => run({}, { actor, task, context: { account: "", workspace: "local/w1" }, settings: {}, log() {}, cap } as never);
  for (const kind of ["user", "app", "system"]) expect((await ask({ kind })).kind).toBe("empty");
  await expect(ask({ kind: "agent", runId: "r1" })).rejects.toMatchObject({ code: "forbidden" });
  await expect(ask({ kind: "external" })).rejects.toMatchObject({ code: "forbidden" });
  await expect(ask({ kind: "app", appId: "dev.mini.agent" }, { id: "t1" })).rejects.toMatchObject({ code: "forbidden" });
  expect(cap).not.toHaveBeenCalled();
});
