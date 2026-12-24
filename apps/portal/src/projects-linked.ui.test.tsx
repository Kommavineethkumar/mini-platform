// @vitest-environment happy-dom
// The Projects page opened from Mini's search, over a pretend portal: on a workspace, with or without a task on its board, on one the
// person does not have, and on a project with a new check-in begun.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MiniApiError } from "@mini/sdk";
import { clearPortalGetCache, setAccount } from "./portal";

const fx = vi.hoisted(() => ({ request: vi.fn(), params: {} as Record<string, string>, role: "member", workspaces: [] as unknown[] }));
vi.mock("./host", async (orig) => ({
  ...(await orig<typeof import("./host")>()), appsAt: async () => [],
  mini: { context: {}, portal: { request: fx.request }, shared: { openItem: () => {}, show: () => {} }, ui: { openView: () => {} }, onActive: () => () => {},
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {}, list: async () => [], getPrefix: async () => [] } },
}));
vi.mock("./session", () => ({ useLive: () => {}, useSession: () => ({
  account: "acct", role: fx.role, isAdmin: false, isOperator: false, people: [], badges: {}, me: { user: { id: "me", name: "Asha" }, orgs: [] }, nameOf: (id: string) => id, reloadMe: async () => {},
  org: { id: "org_1", name: "Acme", role: fx.role, workspaces: fx.workspaces }, nav: { section: "projects", params: fx.params }, go: () => {},
}) }));
vi.mock("./sections/Memberships", () => ({ MembershipEditor: () => null }));
vi.mock("./sections/ProjectHome", async (orig) => ({ ...(await orig<typeof import("./sections/ProjectHome")>()), ProjectHome: () => null }));
const { Projects } = await import("./sections/Projects");

const root = document.body.appendChild(document.createElement("div"));
let answers: Record<string, unknown> = {};
const settle = async () => { for (let i = 0; i < 12; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const paint = async () => { await act(async () => { render(<Projects />, root); }); await settle(); };
const follow = async (params: Record<string, string>) => { fx.params = params; await paint(); };
const dialogs = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')];
const sheet = () => dialogs()[0];
const form = () => document.querySelector<HTMLElement>(".mini-dialog");
const button = (name: string | RegExp, at: ParentNode = document) => [...at.querySelectorAll("button")].find((b) => { const t = b.getAttribute("aria-label") ?? b.textContent ?? ""; return typeof name === "string" ? t === name : name.test(t); });
const press = async (name: string | RegExp, at?: ParentNode) => { const b = button(name, at); if (!b) throw new Error(`no ${name} in ${document.body.textContent}`); await act(async () => { b.click(); }); await settle(); };
const tab = () => sheet()?.querySelector('[role="tab"][aria-selected="true"]')?.textContent;
const cards = () => [...root.querySelectorAll('ul[aria-label="Projects"] article')].map((a) => a.getAttribute("aria-label"));
const writes = () => fx.request.mock.calls.filter((c) => c[1] !== "GET" && !String(c[2]).endsWith("/seen"));
const refusal = (status: number, message: string, detail?: object) => Object.assign(new MiniApiError(status === 403 ? "forbidden" : status === 404 ? "not_found" : "upstream_error", message, status, detail), { status });

const TASKS = "/orgs/org_1/tasks", UPDATES = "/projects/p1/updates", SUMMARY = "/workspaces/ws1/projects/summary";
beforeEach(() => {
  setAccount("acct"); clearPortalGetCache(); fx.params = {}; fx.role = "member";
  fx.workspaces = [
    { id: "acct/ws1", name: "Design", role: "member", projects: [{ id: "acct/p1", name: "Launch", role: "member" }, { id: "p2", name: "Brand", role: "" }] },
    { id: "ws2", name: "<b>Sales</b>", role: "viewer", projects: [] },
  ];
  answers = { [TASKS]: { tasks: [] }, [SUMMARY]: refusal(404, "no route"), "/workspaces/ws2/projects/summary": refusal(404, "no route"), [UPDATES]: { updates: [] }, "/projects/p2/updates": { updates: [] } };
  fx.request.mockImplementation(async (_a: string, _m: string, path: string) => {
    const said = answers[path.split("?")[0] ?? ""], r = await (typeof said === "function" ? said() : said);
    if (r instanceof Error) throw r;
    return r ?? (path.includes("/collab/") ? { head: 1, entries: {} } : {});
  });
});
afterEach(async () => { render(null, root); await settle(); vi.clearAllMocks(); });

describe("a workspace", () => {
  it("opens on its Home though its board has no task, makes no card for it, and says nothing about its health", async () => {
    await follow({ openWorkspace: "ws2", workspace: "ws1" });
    expect(sheet()?.getAttribute("aria-label")).toBe("<b>Sales</b> board");
    expect(tab()).toBe("Home");
    expect(sheet()?.textContent).toContain("Nothing is going on here right now.");
    expect(sheet()?.textContent).not.toContain("On track");
    expect(document.querySelector("b b, h2 b")).toBeNull();
    expect(cards()).toEqual(["Brand", "Launch"]);
    await press("Close", sheet());
    expect(dialogs()).toEqual([]);
    await paint();
    expect(dialogs()).toEqual([]);
  });

  it("opens on the row of its card when its board has tasks, also one that comes while the sheet is open", async () => {
    await follow({ openWorkspace: "ws1" });
    expect(sheet()?.textContent).toContain("Projects here");
    answers[TASKS] = { tasks: [{ id: "t1", title: "Book the room", workspaceId: "ws1", projectId: null, columnName: "To do" }] };
    await act(async () => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["tasks"] } })); });
    await settle();
    expect(dialogs()).toHaveLength(1);
    expect(sheet()?.textContent).toContain("Book the room");
    expect(cards()).toContain("Design board");
  });

  it("that the person does not have is said, with nothing opened", async () => {
    answers["/workspaces/ws9/projects"] = refusal(404, "Workspace not found.");
    await follow({ openWorkspace: "ws9" });
    expect(dialogs()).toEqual([]);
    expect(root.textContent).toContain("Workspace not found.");
    expect(root.textContent).not.toContain("ws9");
    expect(cards()).toEqual(["Brand", "Launch"]);
  });

  it("they were removed from says who did it", async () => {
    const notice = { id: "n1", orgId: "org_1", scopeKind: "workspace", scopeId: "ws9", scopeName: "Legal", removedBy: { id: "u2", name: "Priya", email: "p@x.test" }, via: "members", at: 0, message: "Removed." };
    answers["/workspaces/ws9/projects"] = refusal(404, "Not found", { code: "access_removed", notice });
    await follow({ openWorkspace: "ws9" });
    expect(root.textContent).toContain("Priya removed you from Legal.");
    expect(button("Request access again")).toBeDefined();
  });

  it("that cannot be checked is not called missing, and is checked again when asked", async () => {
    answers["/workspaces/ws9/projects"] = refusal(503, "down");
    await follow({ openWorkspace: "ws9" });
    expect(root.textContent).toContain("Could not check workspace access.");
    answers["/workspaces/ws9/projects"] = { projects: [] };
    await press("Retry workspace access");
    expect(root.textContent).toContain("This workspace isn’t in your current list.");
  });
});

describe("a new check-in", () => {
  it("is begun on Check-ins once everything it starts from is read, posts nothing, and is not begun again by hand", async () => {
    let answer: (v: unknown) => void = () => {};
    answers[SUMMARY] = () => new Promise((r) => { answer = r; });
    await follow({ project: "p1", checkin: "1" });
    expect(tab()).toBe("Check-ins");
    // The page still reads what the project's health is made of, and the form would start from a wrong one.
    expect(form()).toBeNull();
    answer([{ project: { id: "p1", name: "Launch", health: "off_track" }, tasks: { total: 0, open: 0, done: 0, overdue: 0, blocked: 0 }, memberCount: 1, milestones: { open: 0, closed: 0, nextDue: null }, latestUpdate: null, lead: null }]);
    await settle();
    expect(form()).not.toBeNull();
    expect(form()?.querySelector('[aria-checked="true"], input:checked')?.closest("label, [role=radio]")?.textContent).toContain("Off track");
    expect(writes()).toEqual([]);
    await press("Cancel", form() ?? document);
    expect(form()).toBeNull();
    await press("Close", sheet());
    await press(/^Launch/);
    expect(tab()).toBe("Home");
    await press("Check-ins", sheet());
    expect(form()).toBeNull();
    expect(writes()).toEqual([]);
  });

  it("is only the tab for someone who may not post one", async () => {
    await follow({ project: "p2", checkin: "1" });
    expect(tab()).toBe("Check-ins");
    expect(sheet()?.textContent).toContain("No check-ins yet");
    expect(form()).toBeNull();
    fx.role = "guest";
    await follow({ project: "p1", checkin: "1", at: "2" });
    expect(tab()).toBe("Check-ins");
    expect(form()).toBeNull();
  });

  it("is only the tab after a failed read, and does not jump up when a second try works", async () => {
    answers[UPDATES] = refusal(503, "down");
    await follow({ project: "p1", checkin: "1" });
    expect(tab()).toBe("Check-ins");
    expect(form()).toBeNull();
    answers[UPDATES] = { updates: [] };
    await press("Try again", sheet());
    expect(sheet()?.textContent).toContain("No check-ins yet");
    expect(form()).toBeNull();
  });

  it("does not come up over something else the person went to meanwhile", async () => {
    let answer: (v: unknown) => void = () => {};
    answers[UPDATES] = () => new Promise((r) => { answer = r; });
    await follow({ project: "p1", checkin: "1" });
    await press("Overview", sheet());
    answer({ updates: [] });
    await settle();
    await press("Check-ins", sheet());
    expect(form()).toBeNull();
  });
});
