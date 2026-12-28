// @vitest-environment happy-dom
// "Coming up" on a project's Home and a workspace's, over a pretend portal and Schedule: the rows, where each goes, what is asked
// and when, and what a read that fails says.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MiniApiError } from "@mini/sdk";
import { clearPortalGetCache, setAccount } from "./portal";
import { addDays, isoDay, type ProjectRow } from "./projects";
import { forgetRoomReads } from "./teamRoom";

const fx = vi.hoisted(() => ({ request: vi.fn(), appsAt: vi.fn(), invoke: vi.fn(), openView: vi.fn(), go: vi.fn(), active: new Set<(on: boolean) => void>(), seen: null as ((on: { isIntersecting: boolean }[]) => void) | null, workspaces: [] as unknown[] }));
vi.stubGlobal("IntersectionObserver", class { constructor(f: typeof fx.seen) { fx.seen = f; } observe() {} disconnect() {} });
vi.mock("./host", async (orig) => ({
  ...(await orig<typeof import("./host")>()), appsAt: fx.appsAt,
  mini: { context: {}, portal: { request: fx.request }, invoke: fx.invoke, shared: { openItem: () => {}, show: () => {} }, ui: { openView: fx.openView }, onActive: (f: (on: boolean) => void) => { fx.active.add(f); f(true); return () => { fx.active.delete(f); }; } },
}));
vi.mock("./session", () => ({ useSession: () => ({
  account: "acct", role: "member", isAdmin: false, me: { user: { id: "me", name: "Asha" } }, nameOf: (id: string) => id, org: { id: "org_1", name: "Acme", role: "member", workspaces: fx.workspaces }, go: fx.go,
}) }));
const { ProjectComingUp } = await import("./sections/ComingUp");
const { WorkspaceHome } = await import("./sections/WorkspaceHome");
const { forgetTeamItems } = await import("./sections/TeamItems");

const TODAY = isoDay(), SCHEDULE = "dev.mini.schedule", MINUTE = 60_000, day = (n: number) => addDays(TODAY, n);
const base = { kind: "project", key: "p1", projectId: "p1", workspaceId: "ws1", workspaceName: "Design", name: "Launch", status: "active", targetDate: null } as unknown as ProjectRow;
const board = { ...base, kind: "workspace", key: "ws:ws1", projectId: null, name: "Design board" } as unknown as ProjectRow;
const stone = (id: string, dueDate: string, o: object = {}) => ({ id, title: id, projectId: "p1", status: "open", dueDate, ...o });
const event = (id: string, on: string, o: object = {}) => ({ id, title: id, start: `${on}T10:00`, end: `${on}T11:00`, day: on, ...o });
const clock = new Date(2026, 0, 1, 10).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

let answers: Record<string, unknown> = {}, events: unknown[] | Error = [];
const onTarget = vi.fn(), root = document.body.appendChild(document.createElement("div"));
const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const look = async () => { await act(async () => { fx.seen?.([{ isIntersecting: true }]); }); await settle(); };
const show = async (row: Partial<ProjectRow> = {}) => { await act(async () => { render(h(ProjectComingUp, { row: { ...base, ...row }, today: TODAY, onTarget }), root); }); await settle(); };
const showWorkspace = async () => { await act(async () => { render(h(WorkspaceHome, { row: board, tasks: [], today: TODAY }), root); }); await settle(); };
const rows = () => [...root.querySelectorAll('ul[aria-label^="Coming up"] > li button')].map((b) => b.getAttribute("aria-label"));
const press = async (name: RegExp) => { const b = [...root.querySelectorAll("button")].find((x) => name.test(x.getAttribute("aria-label") ?? x.textContent ?? "")); if (!b) throw new Error(`no ${name}: ${root.textContent}`); await act(async () => { b.click(); }); await settle(); };
const comeBack = async (after: number) => { const t = Date.now(); vi.spyOn(Date, "now").mockReturnValue(t + after); await act(async () => { for (const f of fx.active) f(true); }); await settle(); };

beforeEach(() => {
  setAccount("acct"); clearPortalGetCache(); forgetTeamItems(); events = [];
  fx.workspaces = [{ id: "acct/ws1", name: "Design", role: "member", projects: [{ id: "acct/p1", name: "Launch", role: "member" }] }];
  answers = { "/projects/p1/milestones": { milestones: [] } };
  fx.request.mockImplementation(async (_a: string, _m: string, path: string) => { const r = answers[path]; if (r instanceof Error) throw r; return r ?? {}; });
  fx.appsAt.mockResolvedValue([{ id: SCHEDULE, name: "Schedule", enabled: true }]);
  fx.invoke.mockImplementation(async () => { if (events instanceof Error) throw events; return { status: "ok", output: { events } }; });
});
afterEach(async () => { render(null, root); await settle(); vi.restoreAllMocks(); vi.clearAllMocks(); });

describe("on a project's Home", () => {
  it("asks nothing before it is on screen, then once, for the project itself", async () => {
    await show();
    expect(fx.request.mock.calls.length + fx.invoke.mock.calls.length + fx.appsAt.mock.calls.length).toBe(0);
    await look();
    expect(fx.request).toHaveBeenCalledTimes(1);
    expect(fx.invoke.mock.calls).toEqual([["schedule.events.list.v1", { from: TODAY, to: day(14), limit: 100 }, { context: { account: "acct", org: "org_1", workspace: "acct/ws1", project: "p1" } }]]);
    expect(root.textContent).toBe("");
  });

  it("lists what is ahead by time, and each row opens its own thing", async () => {
    answers["/projects/p1/milestones"] = { milestones: [stone("Beta", day(1)), stone("Done", day(1), { status: "closed" })] };
    events = [event("Review", day(1)), event("Dentist", day(1), { private: true }), { title: "A private event", start: `${day(1)}T10:00`, end: `${day(1)}T11:00`, busy: true }];
    await show({ targetDate: TODAY }); await look();
    expect(root.querySelector("h3")?.textContent).toBe("Coming up");
    expect(rows()).toEqual(["Target date. Today. Open the project", "Beta. Milestone. Tomorrow. Open the milestone", `Review. Schedule. Tomorrow, ${clock}. Open in Schedule`]);
    await press(/^Target date/);
    expect(onTarget).toHaveBeenCalledTimes(1);
    await press(/^Beta/);
    expect(fx.go).toHaveBeenCalledWith("projects", { project: "p1", milestone: "Beta", at: expect.any(String) });
    await press(/^Review/);
    expect(fx.openView.mock.calls).toEqual([[{ app: SCHEDULE, view: "main", params: { eventId: "Review", day: day(1) }, context: { account: "acct", org: "org_1", workspace: "acct/ws1", project: "p1" } }]]);
  });

  it("shows five, then all", async () => {
    events = Array.from({ length: 7 }, (_, n) => event(`e${n}`, day(n + 1)));
    await show(); await look();
    expect(rows()).toHaveLength(5);
    await press(/^Show all \(7\)$/);
    expect(rows()).toHaveLength(7);
    await press(/^Show fewer$/);
    expect(rows()).toHaveLength(5);
  });

  it("draws a teammate's words as text", async () => {
    events = [event("x", day(1), { title: "<img src=x onerror=alert(1)>" })];
    await show(); await look();
    expect(root.querySelector("img")).toBeNull();
    expect(root.textContent).toContain("<img src=x");
  });

  it("does not ask Schedule where it is off, nor for a place Mini would answer for another one", async () => {
    fx.appsAt.mockResolvedValue([{ id: SCHEDULE, name: "Schedule", enabled: false }]);
    await show(); await look();
    render(null, root);
    fx.appsAt.mockClear();
    fx.workspaces = [];
    answers["/projects/p1/milestones"] = { milestones: [stone("Beta", day(1))] };
    clearPortalGetCache(); forgetRoomReads();
    await show(); await look();
    expect(rows()).toHaveLength(1);
    expect(fx.appsAt).not.toHaveBeenCalled();
    expect(fx.invoke).not.toHaveBeenCalled();
  });

  it("says nothing of an answer that is held back by a rule, or of a list that is not this person's to read", async () => {
    fx.invoke.mockResolvedValue({ status: "denied", error: { code: "denied_by_rule", message: "no" } });
    answers["/projects/p1/milestones"] = Object.assign(new MiniApiError("forbidden", "no"), { status: 403 });
    await show(); await look();
    expect(root.textContent).toBe("");
  });

  it("says so when a read fails, keeps the rest, and tries again", async () => {
    answers["/projects/p1/milestones"] = { milestones: [stone("Beta", day(2))] };
    events = new Error("no answer");
    await show(); await look();
    expect(rows()).toHaveLength(1);
    expect(root.textContent).toContain("Some of this could not be checked.");
    events = [event("Review", day(1))];
    await press(/^Try again$/);
    expect(rows()).toHaveLength(2);
    expect(root.textContent).not.toContain("could not be checked");
  });

  it("reads again when it is come back to after more than five minutes, and not before", async () => {
    await show(); await look();
    await comeBack(4 * MINUTE);
    expect(fx.invoke).toHaveBeenCalledTimes(1);
    await comeBack(6 * MINUTE);
    expect(fx.invoke).toHaveBeenCalledTimes(2);
  });

  it("is not there for a finished project", async () => {
    await show({ status: "completed", targetDate: day(1) });
    expect(root.innerHTML).toBe("");
  });
});

describe("on a workspace's Home", () => {
  beforeEach(() => {
    answers["/workspaces/ws1/projects"] = { projects: [{ id: "p1", name: "Launch", status: "active", targetDate: day(3) }] };
    answers["/workspaces/ws1/projects/summary"] = Object.assign(new MiniApiError("not_found", "no route"), { status: 404 });
    answers["/workspaces/ws1/milestones"] = { milestones: [stone("Beta", day(5)), stone("Loose", day(5), { projectId: null })] };
  });

  it("shows the workspace's events and its projects' dates by name, except the one the project's own line says", async () => {
    events = [event("Review", day(1))];
    await showWorkspace(); await look();
    expect(fx.invoke.mock.calls[0]?.[2]).toEqual({ context: { account: "acct", org: "org_1", workspace: "acct/ws1" } });
    expect(root.textContent).toContain("Due in 3 days");
    expect(rows()).toEqual([`Review. Schedule. Tomorrow, ${clock}. Open in Schedule`, expect.stringMatching(/^Beta\. Milestone · Launch\. .*Open the milestone$/)]);
  });

  it("does not call a workspace empty that has something ahead", async () => {
    answers["/workspaces/ws1/projects"] = { projects: [] };
    fx.workspaces = [{ id: "ws1", name: "Design", role: "viewer", projects: [] }];
    await showWorkspace();
    expect(root.textContent).toContain("Nothing is going on here right now.");
    events = [event("Review", day(1))];
    await look();
    expect(rows()).toHaveLength(1);
    expect(root.textContent).not.toContain("Nothing is going on");
  });
});
