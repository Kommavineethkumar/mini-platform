// @vitest-environment happy-dom
// A workspace's Home, over a pretend portal and host: from its card on the Projects page, with the page and the sheet as they are.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MiniApiError } from "@mini/sdk";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import { clearPortalGetCache, setAccount } from "./portal";
import { addDays, isoDay } from "./projects";

type Ws = { id: string; name: string; role: string; projects: { id: string; name: string; role: string }[] };
const fx = vi.hoisted(() => ({ request: vi.fn(), appsAt: vi.fn(), openItem: vi.fn(), openView: vi.fn(), params: {} as Record<string, string>, role: "member", workspaces: [] as unknown[] }));
vi.mock("./host", async (orig) => ({
  ...(await orig<typeof import("./host")>()), appsAt: fx.appsAt,
  mini: { context: {}, portal: { request: fx.request }, shared: { openItem: fx.openItem, show: () => {} }, ui: { openView: fx.openView }, onActive: () => () => {},
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {}, list: async () => [], getPrefix: async () => [] } },
}));
vi.mock("./session", () => ({ useSession: () => ({
  account: "acct", role: "member", isAdmin: false, isOperator: false, people: [], badges: {}, me: { user: { id: "acct/me", name: "Asha" }, orgs: [] }, nameOf: (id: string) => id, reloadMe: async () => {},
  org: { id: "org_1", name: "Acme", role: "member", workspaces: fx.workspaces }, nav: { section: "projects", params: fx.params },
  go: (section: string, params: Record<string, string> = {}) => { if (section === "projects") { fx.params = params; paint(); } },
}) }));
vi.mock("./sections/AccessNotices", () => ({ useAccessNotices: () => ({ list: [], reload: async () => {} }), NoticeItems: () => null, ProjectUnavailable: () => null }));
vi.mock("./sections/Memberships", () => ({ MembershipEditor: () => null }));
// A project's own Home has its tests; here it only has to be the one that opened.
vi.mock("./sections/ProjectHome", async (orig) => ({ ...(await orig<typeof import("./sections/ProjectHome")>()), ProjectHome: () => null }));
const { Projects } = await import("./sections/Projects");
const { forgetTeamItems } = await import("./sections/TeamItems");

const CANVAS = "dev.mini.canvas", NOTES = "dev.mini.notes", FILES = "dev.mini.files", HOUR = 3_600_000;
const shelf = (app: string, key: string, o: object = {}) => [discussionEntryId(app, key), { seq: 1, value: { v: 1, app, key, title: key, by: "priya", byName: "Priya", at: Date.now() - 24 * HOUR, pos: 0, ...o } }] as const;
const withMe = () => ({ conversation: "c1", count: 1, lastSeq: 1, lastAt: Date.now() - 2 * HOUR, lastBy: "sara", lastByName: "Sara", with: { to: "me", toName: "Asha", by: "sara", byName: "Sara", at: Date.now() - HOUR } });
const task = (id: string, o: object = {}) => ({ id, title: id, workspaceId: "ws1", projectId: null, done: false, columnName: "To do", approvalStatus: null, blocked: false, ...o });
const context = { account: "acct", org: "org_1", workspace: "acct/ws1" };

let answers: Record<string, unknown> = {};
const root = document.body.appendChild(document.createElement("div"));
const paint = () => { render(<Projects />, root); };
const settle = async () => { for (let i = 0; i < 12; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const sheet = () => { const all = document.querySelectorAll<HTMLElement>('[role="dialog"]'); return all[all.length - 1]; };
const button = (name: string | RegExp, at: ParentNode = document) => [...at.querySelectorAll("button")].find((b) => { const t = b.getAttribute("aria-label") ?? b.textContent ?? ""; return typeof name === "string" ? t === name : name.test(t); });
const press = async (name: string | RegExp, at?: ParentNode) => { const b = button(name, at); if (!b) throw new Error(`no ${name} in ${document.body.textContent}`); await act(async () => { b.click(); }); await settle(); };
const open = async () => { await act(async () => paint()); await settle(); await press(/^Design board/); };
const tabs = () => [...(sheet()?.querySelectorAll('[role="tab"]') ?? [])].map((t) => `${t.textContent}${t.getAttribute("aria-selected") === "true" ? "*" : ""}`);
const headings = () => [...(sheet()?.querySelectorAll("h3") ?? [])].map((h) => h.textContent);
const rows = (label: string) => [...(sheet()?.querySelectorAll(`ul[aria-label="${label}"] > li`) ?? [])];
const texts = (label: string) => rows(label).map((l) => [...l.querySelectorAll("button span")].filter((e) => !e.querySelector("span") && !e.closest(".pt-team-end, .pt-appicon") && e.textContent).map((e) => e.textContent).join(" | "));
const reads = (part: RegExp) => fx.request.mock.calls.map((c) => String(c[2])).filter((p) => part.test(p));
const room = (place: string, name = "shelf") => `/orgs/org_1/collab/${place}/core/${name}`;

beforeEach(() => {
  setAccount("acct"); clearPortalGetCache(); forgetTeamItems(); fx.params = {};
  fx.workspaces = [{ id: "acct/ws1", name: "Design", role: "member", projects: [{ id: "acct/p1", name: "Launch", role: "" }, { id: "acct/p2", name: "Brand", role: "" }, { id: "acct/p3", name: "Old site", role: "" }] }] satisfies Ws[];
  answers = {
    "/orgs/org_1/tasks": { tasks: [task("Book the room"), task("Print posters", { projectId: "p1", due: addDays(isoDay(), -2) })] },
    "/workspaces/ws1/projects": { projects: [{ id: "p1", name: "Launch", status: "active" }, { id: "p2", name: "Brand", status: "active" }, { id: "p3", name: "Old site", status: "archived" }] },
    "/workspaces/ws1/projects/summary": new MiniApiError("not_found", "no route"),
  };
  fx.request.mockImplementation(async (_a: string, _m: string, path: string) => {
    const r = answers[path];
    if (r instanceof Error) throw r instanceof MiniApiError ? Object.assign(r, { status: r.code === "forbidden" ? 403 : 404 }) : r;
    return path.includes("/collab/") ? { head: 1, entries: Object.fromEntries((r ?? []) as [string, unknown][]) } : r ?? {};
  });
  fx.appsAt.mockResolvedValue([[CANVAS, "Canvas"], [NOTES, "Notes"], [FILES, "Files"], ["dev.mini.checkin", "Check-ins"], ["dev.mini.teamboard", "Board"]].map(([id, name]) => ({ id, name, enabled: true })));
});
afterEach(async () => { render(null, root); await settle(); vi.clearAllMocks(); });

const ITEMS = "What people in Design are working from", PROJECTS = "Projects in Design", NEXT = "Next tasks in Design board";

describe("a workspace's Home", () => {
  it("comes first, with the apps, the projects, what the team works from and the board's next work, and leaves Overview as it was", async () => {
    answers[room("workspace/ws1")] = [shelf(CANVAS, "roadmap")];
    answers[room("project/p1")] = [shelf(NOTES, "brief")];
    await open();
    expect(tabs()).toEqual(["Home*", "Overview"]);
    expect(headings()).toEqual(["Projects here", "What we are working from", "Next up"]);
    expect(texts(PROJECTS)).toEqual(["Launch | 1 overdue", "Brand | No tasks yet"]);
    expect(texts(ITEMS)).toEqual(["roadmap | Canvas · Kept by Priya", "brief | Notes · Kept by Priya · Launch"]);
    expect(texts(NEXT)).toEqual(["Book the room | To do · Unassigned"]);
    await press("Overview", sheet());
    expect(tabs()).toEqual(["Home", "Overview*"]);
    expect(headings()).toEqual(["Open tasks", "Members"]);
  });

  it("opens an app in the workspace with no project along, without the one that is only for projects", async () => {
    await open();
    expect([...(sheet()?.querySelectorAll(".pt-apps button") ?? [])].map((b) => b.textContent)).toEqual(["Notes", "Canvas", "Files"]);
    await press("Open Notes");
    expect(fx.openView.mock.calls).toEqual([[{ app: NOTES, view: "main", context }]]);
  });

  it("opens the project in place of the workspace, also when a link had led to it before", async () => {
    fx.params = { project: "p1" };
    await act(async () => paint()); await settle();
    await press("Close", sheet());
    await press(/^Design board/);
    await press("Launch. 1 overdue. Open the project");
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    expect(tabs()).toEqual(["Home*", "Overview", "Check-ins", "Milestones", "Search", "Reviews"]);
    expect(sheet()?.textContent).toContain("Launch");
  });

  it("opens a thing in the place it is in, and a task on the workspace's board", async () => {
    answers[room("workspace/ws1")] = [shelf(CANVAS, "roadmap")];
    answers[room("project/p1", "items")] = [shelf(NOTES, "brief", withMe())];
    await open();
    expect(texts(ITEMS)[0]).toContain("brief | Notes · From Sara · Launch");
    await press(/^brief\./);
    await press(/^roadmap\./);
    expect(fx.openItem.mock.calls.map((c) => c[0])).toEqual([{ app: NOTES, key: "brief", context: { ...context, project: "p1" } }, { app: CANVAS, key: "roadmap", context }]);
    await press(/^Book the room\..*Open in Team Board$/);
    expect(fx.openView).toHaveBeenLastCalledWith(expect.objectContaining({ app: "dev.mini.teamboard", context, params: expect.objectContaining({ workspace: "ws1", project: undefined, task: "Book the room" }) }));
  });

  it("asks nothing of a finished project, nor for the projects a second time, and reads the workspace once for the apps and the list", async () => {
    await open();
    expect(reads(/collab\/.*p3/)).toEqual([]);
    expect(reads(/collab\//).sort()).toEqual([room("project/p1", "items"), room("project/p1"), room("project/p2", "items"), room("project/p2"), room("workspace/ws1", "items"), room("workspace/ws1")]);
    expect(reads(/\/tasks$/)).toHaveLength(1);
    expect(reads(/\/projects$/)).toHaveLength(1);
  });

  it("follows a change through the page under it, with that page's read and no other", async () => {
    await open();
    answers["/orgs/org_1/tasks"] = { tasks: [task("Book the room", { done: true }), task("Hang posters")] };
    await act(async () => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["tasks"] } })); });
    await settle();
    expect(texts(NEXT)).toEqual(["Hang posters | To do · Unassigned"]);
    expect(texts(PROJECTS)).toEqual(["Brand | No tasks yet", "Launch | No tasks yet"]);
    expect(reads(/\/tasks$/)).toHaveLength(2);
  });

  it("shows five projects, then all of them", async () => {
    const many = Array.from({ length: 7 }, (_, n) => ({ id: `q${n}`, name: `Project ${n}`, role: "" }));
    fx.workspaces = [{ id: "ws1", name: "Design", role: "member", projects: many }];
    answers["/workspaces/ws1/projects"] = { projects: many };
    answers["/orgs/org_1/tasks"] = { tasks: [task("Book the room")] };
    await open();
    expect(rows(PROJECTS)).toHaveLength(5);
    await press("Show all (7)");
    expect(rows(PROJECTS)).toHaveLength(7);
    await press("Show fewer");
    expect(rows(PROJECTS)).toHaveLength(5);
  });

  it("reads 24 places at most and says so", async () => {
    const many = Array.from({ length: 30 }, (_, n) => ({ id: `q${n}`, name: `Project ${n}`, role: "" }));
    fx.workspaces = [{ id: "ws1", name: "Design", role: "member", projects: many }];
    answers["/workspaces/ws1/projects"] = { projects: many };
    answers["/orgs/org_1/tasks"] = { tasks: [task("Book the room")] };
    answers[room("workspace/ws1")] = [shelf(CANVAS, "roadmap")];
    await open();
    await vi.waitFor(() => expect(texts(ITEMS)).toHaveLength(1));
    expect(new Set(reads(/collab\//).map((p) => p.split("/core/")[0])).size).toBe(24);
    expect(sheet()?.textContent).toContain("These are from the workspace and 23 of its 30 open projects.");
  });
});

describe("with little or nothing to say", () => {
  const nothing = () => {
    fx.workspaces = [{ id: "ws1", name: "Design", role: "member", projects: [] }];
    answers["/orgs/org_1/tasks"] = { tasks: [task("Book the room", { done: true })] };
    answers["/workspaces/ws1/projects"] = { projects: [] };
  };

  it("has one plain line, and tells how things get here only to someone who may write", async () => {
    nothing();
    await open();
    expect(headings()).toEqual([]);
    expect(sheet()?.querySelector(".pt-team-note")?.textContent).toBe("Nothing is going on here right now. Keep a board, note or file for the team from its own menu and it shows up here.");
    render(null, root); await settle();
    fx.workspaces = [{ id: "ws1", name: "Design", role: "viewer", projects: [] }];
    await open();
    expect(sheet()?.querySelector(".pt-team-note")?.textContent).toBe("Nothing is going on here right now.");
  });

  it("does not draw a part that is empty, and never calls a board that waits for review empty", async () => {
    nothing();
    answers["/orgs/org_1/tasks"] = { tasks: [task("Check copy", { columnName: "In review" })] };
    await open();
    expect(headings()).toEqual(["Next up"]);
    expect(sheet()?.textContent).toContain("Every open task on this board is waiting for review.");
    expect(sheet()?.textContent).not.toContain("Nothing is going on");
  });
});

describe("when a read fails or is not to be believed", () => {
  it("still lists the projects, says that something is missing, and tries again", async () => {
    answers["/workspaces/ws1/projects"] = new Error("offline");
    await open();
    expect(texts(PROJECTS)).toEqual(["Launch | 1 overdue", "Brand | No tasks yet", "Old site | No tasks yet"]);
    expect(sheet()?.querySelector('[role="status"]')?.textContent).toContain("Some of this could not be checked.");
    answers["/workspaces/ws1/projects"] = { projects: [{ id: "p3", status: "archived" }] };
    await press("Try again", sheet());
    expect(texts(PROJECTS)).toEqual(["Launch | 1 overdue", "Brand | No tasks yet"]);
    expect(sheet()?.querySelector('[role="status"]')).toBeNull();
  });

  it("does not call the workspace empty when the team's things could not be read, but takes a refusal as nothing here", async () => {
    fx.workspaces = [{ id: "ws1", name: "Design", role: "member", projects: [] }];
    answers["/orgs/org_1/tasks"] = { tasks: [task("Book the room", { done: true })] };
    answers["/workspaces/ws1/projects"] = { projects: [] };
    answers[room("workspace/ws1")] = new Error("offline");
    await open();
    expect(headings()).toEqual(["What we are working from"]);
    expect(sheet()?.textContent).toContain("This could not be checked.");
    expect(sheet()?.textContent).not.toContain("Nothing is going on");
    answers[room("workspace/ws1")] = new MiniApiError("forbidden", "no");
    await press("Try again", sheet());
    expect(headings()).toEqual([]);
    expect(sheet()?.textContent).toContain("Nothing is going on here right now.");
  });

  it("draws names and titles as text", async () => {
    fx.workspaces = [{ id: "ws1", name: "Design", role: "member", projects: [{ id: "p1", name: "<img src=x>", role: "" }] }];
    answers[room("project/p1")] = [shelf(CANVAS, "x", { title: "<b>Plan</b>" }), shelf(CANVAS, "y", { title: "comments:dev.mini.vault:secret" })];
    await open();
    expect(texts(PROJECTS)).toEqual(["<img src=x> | 1 overdue"]);
    expect(texts(ITEMS)).toEqual(["<b>Plan</b> | Canvas · Kept by Priya · <img src=x>"]);
    expect(sheet()?.querySelector('img[src="x"]')).toBeNull();
    expect(sheet()?.textContent).not.toMatch(/comments:|dev\.mini/);
  });
});
