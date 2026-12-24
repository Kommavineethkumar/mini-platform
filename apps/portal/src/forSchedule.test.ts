// The Portal's answer to Schedule's "Dates from your apps" (`dates.items`): who may ask, which days are given and in what words,
// what is read, and that a read that failed is never told as "no dates".
import { ICONS } from "@mini/kit";
import { findDatesProviders, parseDatesList } from "@mini/sdk/dates";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { MILESTONE_PROJECTS } from "./forSchedule";
import { placeOf } from "./place";
import { PROJECT_READS, WORKSPACE_READS } from "./projectsWidget";
import worker from "./worker";

const ACTION = "portal.dates.list.v1";
const SCHEDULE = { kind: "app", appId: "dev.mini.schedule" };
const CONTEXT = { account: "acct_1", org: "acct_1/org_9", workspace: "acct_1/ws_1" };
const YEAR = { from: "2026-12-01", to: "2027-11-30" };
type Table = Record<string, unknown>;

// Thursday 24 December 2026.
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(2026, 11, 24, 15, 0)); });
afterEach(() => { vi.useRealTimers(); });

const project = (id: string, name: unknown, role: string | null = "member") => ({ id, name, role });
const ws = (id: string, ...projects: unknown[]) => ({ id, name: `Team ${id}`, role: "member", projects });
const me = (...workspaces: unknown[]) => ({ user: { id: "usr_me" }, orgs: [
  { id: "org_other", name: "Elsewhere", role: "owner", workspaces: [ws("ws_x", project("prj_x", "Hidden elsewhere"))] },
  { id: "org_9", name: "Acme", role: "member", workspaces },
] });
const sum = (id: string, targetDate: unknown = null, o: { status?: string; open?: unknown; next?: string; tasks?: number } = {}) => ({
  project: { id, status: o.status ?? "active", health: null, targetDate },
  tasks: { total: 3, open: o.tasks ?? 2, done: 1, overdue: 0, blocked: 0 }, milestones: { open: o.open ?? 0, closed: 0, nextDue: o.next ?? null }, latestUpdate: null,
});
const milestone = (id: unknown, title: unknown, dueDate: unknown, status = "open") => ({ id, title, dueDate, status, projectId: "p1", description: "Private words", totalTasks: 0, doneTasks: 0 });
const launch = (o: Table = {}): Table => ({
  me: me(ws("ws_1", project("p1", "Spring launch"))), "workspaces/ws_1/projects/summary": { projects: [sum("p1", "2027-03-31", { open: 1 })] },
  "projects/p1/milestones": { milestones: [milestone("m1", "Public launch", "2027-03-12")] }, ...o,
});

/** `portal.api` answering from a table; a number is a status, nothing is a 404. Every path asked is kept. */
async function ask(table: Table, o: { range?: unknown; actor?: unknown; task?: unknown; context?: unknown } = {}) {
  const paths: string[] = [];
  let now = 0, most = 0;
  const ctx = {
    actor: o.actor ?? SCHEDULE, task: o.task, context: o.context ?? CONTEXT, settings: {}, log() {}, async invoke() { throw new Error("nothing else is called"); },
    async cap(cap: string, op: string, args: { method: string; path: string; account: string }) {
      expect([cap, op, args.method, args.account]).toEqual(["portal.api", "request", "GET", "acct_1"]);
      paths.push(args.path);
      most = Math.max(most, ++now); await Promise.resolve(); now--;
      const hit = table[args.path];
      if (typeof hit === "number") return { status: hit, body: { error: { message: `Status ${hit}` } } };
      return hit === undefined ? { status: 404, body: {} } : { status: 200, body: structuredClone(hit) };
    },
  };
  const out = await worker[ACTION]((o.range ?? YEAR) as never, ctx as never);
  // What Schedule reads is all of it: nothing was dropped or cut at the boundary.
  expect(parseDatesList(out)).toEqual(out);
  return { out, dates: out.dates, paths, most, said: out.dates.map((d) => [d.day, d.title, d.detail]) };
}

describe("who may ask", () => {
  it("Schedule and the person, and nobody else: the portal is not asked for them", async () => {
    for (const who of [{ actor: { kind: "app", appId: "dev.mini.notes" } }, { actor: { kind: "agent", appId: "dev.mini.agent", runId: "r1" } }, { actor: { kind: "external" } }, { actor: SCHEDULE, task: "run_1" }, { actor: { kind: "user" }, task: "run_1" }]) {
      const cap = vi.fn();
      await expect(worker[ACTION](YEAR, { settings: {}, log() {}, context: CONTEXT, cap, ...who } as never)).rejects.toMatchObject({ code: "forbidden" });
      expect(cap).not.toHaveBeenCalled();
    }
    expect((await ask(launch(), { actor: { kind: "user" } })).dates).toHaveLength(2);
  });
  it("for a range that is one", async () => {
    await expect(ask(launch(), { range: { from: "2026-12-31", to: "2026-12-01" } })).rejects.toThrow("Give from and to");
    await expect(ask(launch(), { range: {} })).rejects.toThrow("Give from and to");
  });
  it("is how Schedule finds it", () => {
    expect(manifest.provides).toContainEqual({ id: "dates.items", version: "1.0.0" });
    expect(findDatesProviders(manifest.actions.map((a) => ({ ...a, appId: manifest.id, appName: manifest.name })))).toEqual([{ appId: "dev.mini.portal", appName: "Portal", list: ACTION }]);
  });
});

describe("the days", () => {
  it("gives a project's target date and its open milestones, and opens the project there", async () => {
    const { out, dates } = await ask(launch());
    expect(Object.keys(ICONS)).toContain(out.icon);
    expect(dates).toEqual([
      { id: "milestone/m1/2027-03-12", title: "Public launch · Spring launch", day: "2027-03-12", detail: "Milestone", open: { view: "main", params: { section: "projects", project: "p1", milestone: "m1" } } },
      { id: "target/p1/2027-03-31", title: "Spring launch: target date", day: "2027-03-31", open: { view: "main", params: { section: "projects", project: "p1" } } },
    ]);
    // The Portal's own reader of view params takes each of them whole.
    for (const d of dates) expect(placeOf(d.open.params)).toEqual({ section: "projects", params: Object.fromEntries(Object.entries(d.open.params ?? {}).filter(([k]) => k !== "section")) });
    expect(JSON.stringify(out)).not.toMatch(/Private words|elsewhere/);
  });
  it("leaves out closed milestones, ones without a day, and finished or archived projects", async () => {
    const { said, paths } = await ask({
      me: me(ws("ws_1", project("p1", "Spring launch"), project("p2", "Done one"), project("p3", "Old one"), project("p4", "No dates"))),
      "workspaces/ws_1/projects/summary": { projects: [sum("p1", null, { open: 2 }), sum("p2", "2027-01-10", { status: "completed", open: 1 }), sum("p3", "2027-01-11", { status: "archived", open: 1 }), sum("p4")] },
      "projects/p1/milestones": { milestones: [milestone("m1", "Closed", "2027-01-05", "closed"), milestone("m2", "Some day", null), milestone("m3", "Beta", "2027-01-20")] },
    });
    expect(said).toEqual([["2027-01-20", "Beta · Spring launch", "Milestone"]]);
    expect(paths.filter((p) => p.endsWith("/milestones"))).toEqual(["projects/p1/milestones"]);
  });
  it("puts what is late on today and says so, but not a target date with nothing left to do", async () => {
    const { said } = await ask({
      me: me(ws("ws_1", project("p1", "Spring launch"), project("p2", "All done"))),
      "workspaces/ws_1/projects/summary": { projects: [sum("p1", "2026-12-22", { open: 1 }), sum("p2", "2026-12-20", { tasks: 0 })] },
      "projects/p1/milestones": { milestones: [milestone("m1", "Beta", "2026-12-23"), milestone("m2", "Freeze", "2026-12-24")] },
    });
    expect(said).toEqual([["2026-12-24", "Beta · Spring launch", "Milestone, 1 day overdue"], ["2026-12-24", "Freeze · Spring launch", "Milestone"], ["2026-12-24", "Spring launch: target date", "2 days overdue"]]);
  });
  it("gives only the range that was asked for", async () => {
    expect((await ask(launch(), { range: { from: "2027-03-01", to: "2027-03-15" } })).said.map((s) => s[1])).toEqual(["Public launch · Spring launch"]);
  });
  it("reads what teammates wrote as one line of text, and drops what is not a date or an id", async () => {
    const { dates } = await ask({
      me: me(ws("ws_1", project("p1", "<b>Big</b>\n\u202Eplan " + "x".repeat(300)), project("p2", "\u200B"), project("p 3", "Odd id"), project("p4", "token=abc123"), null)),
      "workspaces/ws_1/projects/summary": { projects: [sum("p1", "2027-02-30", { open: 9 }), sum("p2", "2027-01-02", { status: "winning" }), sum("p 3", "2027-01-03"), sum("p4", "2027-01-04"), sum("not_listed", "2027-01-05"), "x", { project: null }] },
      "projects/p1/milestones": { milestones: [milestone("m1", "One\ntwo\u0007 " + "y".repeat(300), "2027-01-20"), milestone("m2", "password: hunter2", "2027-01-21"), milestone("m3", 7, "2027-01-22"), milestone("m 4", "Bad id", "2027-01-23"), milestone("m5", "Bad day", "soon"), "junk", null] },
    });
    expect(dates.map((d) => d.day)).toEqual(["2027-01-02", "2027-01-04", "2027-01-20", "2027-01-21", "2027-01-22"]);
    expect(dates.slice(0, 2).map((d) => d.title)).toEqual(["A project: target date", "A project: target date"]);
    expect(dates[2]?.title).toMatch(/^One two y+… · <b>Big<\/b> plan x+…$/);
    expect(dates.slice(3).map((d) => d.title.split(" · ")[0])).toEqual(["Milestone", "Milestone"]);
    expect(JSON.stringify(dates)).not.toMatch(/hunter2|abc123/);
  });
  it("shortens long names so that a title says both, whatever they are written in", async () => {
    const { dates } = await ask(launch({ me: me(ws("ws_1", project("p1", "🚀".repeat(200)))), "projects/p1/milestones": { milestones: [milestone("m1", "🎉".repeat(200), "2027-03-12")] } }));
    expect(dates[0]?.title).toMatch(/^(🎉)+… · (🚀)+…$/u);
    expect(dates[1]?.title).toMatch(/^(🚀)+…: target date$/u);
  });
  it("keeps an id inside the limit, however long the portal's are", async () => {
    const p = "p".repeat(100), m = "m".repeat(100);
    expect((await ask({ me: me(ws("ws_1", project(p, "Long"))), "workspaces/ws_1/projects/summary": { projects: [sum(p, "2027-01-02", { open: 1 })] }, [`projects/${p}/milestones`]: { milestones: [milestone(m, "Beta", "2027-01-03")] } })).dates).toHaveLength(2);
  });
});

describe("what is read", () => {
  it("nothing in a personal workspace or without an organisation, and nothing of another one", async () => {
    for (const context of [{ account: "", workspace: "local/w1" }, { account: "acct_1", workspace: "acct_1/ws_1" }]) expect(await ask({}, { context })).toMatchObject({ dates: [], paths: [] });
    expect(await ask({ me: { orgs: [] } })).toMatchObject({ dates: [], paths: ["me"] });
    expect((await ask(launch())).paths).toEqual(["me", "workspaces/ws_1/projects/summary", "projects/p1/milestones"]);
  });
  it("a bounded number of places, and of projects for their milestones, the nearest first and a few at a time", async () => {
    const n = MILESTONE_PROJECTS + 3, ids = Array.from({ length: n }, (_, i) => `p${i}`);
    const table: Table = { me: me(ws("ws_1", ...ids.map((id) => project(id, id)))), "workspaces/ws_1/projects/summary": { projects: ids.map((id, i) => sum(id, null, { open: 1, next: `2027-01-${String(n - i + 9)}` })) } };
    for (const id of ids) table[`projects/${id}/milestones`] = { milestones: [milestone(`m_${id}`, "Beta", "2027-01-10")] };
    const { paths, most } = await ask(table), asked = paths.filter((p) => p.endsWith("/milestones"));
    expect(asked).toHaveLength(MILESTONE_PROJECTS);
    expect(asked[0]).toBe(`projects/p${n - 1}/milestones`);
    expect(asked).not.toContain("projects/p0/milestones");
    expect(most).toBeLessThanOrEqual(4);
    const many = Array.from({ length: WORKSPACE_READS + 3 }, (_, i) => ws(`ws_${i}`, project(`q${i}`, `Q${i}`)));
    const wide: Table = { me: me(...many) };
    for (let i = 0; i < many.length; i++) wide[`workspaces/ws_${i}/projects/summary`] = { projects: [sum(`q${i}`)] };
    expect((await ask(wide)).paths).toHaveLength(1 + WORKSPACE_READS);
  });
  it("one project at a time for someone who may not list its workspace", async () => {
    const shut = { "workspaces/ws_1/projects/summary": 403, "workspaces/ws_1/projects": 403 };
    expect((await ask(launch({ ...shut, "projects/p1/summary": { summary: sum("p1", "2027-03-31", { open: 1 }) } }))).dates).toHaveLength(2);
    await expect(ask(launch({ ...shut, "projects/p1/summary": {} }))).rejects.toThrow("could not be read");
    const { paths } = await ask({ ...shut, me: me(ws("ws_1", ...Array.from({ length: 20 }, (_, i) => project(`p${i}`, `P${i}`)))) });
    expect(paths.filter((p) => /^projects\/[^/]+\/summary$/.test(p))).toHaveLength(PROJECT_READS);
  });
  it("the target dates alone from a portal without rollups", async () => {
    const { said, paths } = await ask(launch({ "workspaces/ws_1/projects/summary": 404, "workspaces/ws_1/projects": { projects: [{ id: "p1", status: "active", targetDate: "2027-03-31" }] } }));
    expect(said.map((s) => s[1])).toEqual(["Spring launch: target date"]);
    expect(paths).not.toContain("projects/p1/milestones");
  });
});

describe("what could not be read", () => {
  it("fails the answer, so Schedule keeps what it had, and never reads as no dates", async () => {
    for (const path of ["me", "workspaces/ws_1/projects/summary", "projects/p1/milestones"]) {
      for (const status of [500, 401]) await expect(ask(launch({ [path]: status }))).rejects.toThrow(`Status ${status}`);
      await expect(ask(launch({ [path]: { odd: true } }))).rejects.toThrow("could not be read");
    }
    const two = { me: me(ws("ws_1", project("p1", "Spring launch")), ws("ws_2", project("p2", "Beta"))) };
    await expect(ask(launch({ ...two, "workspaces/ws_2/projects/summary": 502 }))).rejects.toThrow("Status 502");
  });
  it("what the person may not see is not there, and is no failure", async () => {
    expect((await ask(launch({ "projects/p1/milestones": 403 }))).said.map((s) => s[1])).toEqual(["Spring launch: target date"]);
  });
});
