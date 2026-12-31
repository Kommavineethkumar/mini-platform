// @vitest-environment happy-dom
// "Copy to another board…" on the real board: a project's task to another project, a personal task to a team, and every way it fails.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Ctx, Task } from "../src/core";
import { personalApi } from "../src/personal";
import { privateKey, readPrivate } from "../src/privateWork";
import { forgetSent } from "../src/useCopyTo";
import { device, teamNet, teamScope } from "./team";

const h = vi.hoisted(() => ({
  request: vi.fn(), collab: undefined as unknown, context: {} as unknown, kv: new Map<string, unknown>(), on: new Map<string, Set<(c: unknown) => void>>(), contexts: undefined as unknown, audience: {} as Record<string, unknown>,
  toast: vi.fn(), toastError: vi.fn(), openView: vi.fn(),
}));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, get context() { return h.context; }, settings: {}, get collab() { return h.collab; }, get audience() { return h.audience; },
  kv: { get: async (k: string) => structuredClone(h.kv.get(k)), set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); }, delete: async (k: string) => { h.kv.delete(k); } },
  cap: async (cap: string, op: string) => { if (cap === "storage.person" && op === "contexts") { if (h.contexts instanceof Error) throw h.contexts; return h.contexts; } if (cap === "storage.person") return { keys: [] }; throw new Error("not supported"); },
  call: async () => ({}), ui: { toast: h.toast, toastError: h.toastError, openView: h.openView, setTitle() {} },
  on: (name: string, cb: (c: unknown) => void) => { const s = h.on.get(name) ?? new Set(); s.add(cb); h.on.set(name, s); return () => { s.delete(cb); }; },
  onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: h.request }, request: async () => ({ comments: [] }),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: vi.fn(async () => {}), onSidebarActivate: () => () => {} }));

import { Board } from "../src/Board";

const TEAM: Ctx = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }, MINE: Ctx = { workspace: "local:home" };
const ANA = { id: "ana", name: "Ana" };
const NOTES = "Ask Sam.\n- [ ] Logo\n- [x] Menu";
const task = (id: string, o: Partial<Task> = {}): Task => ({ id, title: `Task ${id}`, order: 0, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: ANA, via: null, createdAt: 1, updatedAt: 10, commentCount: 0, ...o });
const projects = (n: number) => [{ id: "prj_1", name: "Launch", role: "member" }, { id: "prj_2", name: "Website", role: "member" }, ...Array.from({ length: n }, (_, i) => ({ id: `x${i}`, name: `Extra ${i}`, role: "member" }))];
let there: Task[] = [], posts: [string, string, Record<string, unknown>][] = [], me: unknown, extra = 0, canWrite = true, canHere = true, required = false;
let fail: { read?: unknown; post?: unknown; lost?: unknown; answer?: unknown } = {};
let net = teamNet();
const tree = () => ({ user: { ...ANA, email: "" }, orgs: [{ id: "org_1", name: "Acme", role: "member", workspaces: [{ id: "ws_1", name: "Team", role: "member", projects: projects(extra) }, { id: "ws_2", name: "Sales", role: "member", projects: [] }] },
  { id: "org_2", name: "Beta", role: "member", workspaces: [{ id: "ws_9", name: "Office", role: "member", projects: [] }] }] });
const err = (code: string, message = code) => Object.assign(new Error(message), { code });
const root = document.body.appendChild(document.createElement("div"));

beforeEach(() => {
  there = [task("w1")]; posts = []; me = tree(); extra = 0; canWrite = true; canHere = true; required = false; fail = {}; net = teamNet(); forgetSent();
  h.kv.clear(); h.audience = {}; h.contexts = { workspaces: [{ id: "local:home", name: "Home", kind: "local", projects: [] }, { id: "acct/ws_1", name: "Team", kind: "org", account: "acct", org: { id: "org_1", name: "Acme" }, projects: [] }] };
  h.request.mockImplementation(async (account: string, _method: string, route: string, body?: Record<string, unknown>) => {
    const path = route.replace(/^\//, "");
    if (path === "me") { if (me instanceof Error) throw me; return me; }
    const board = /^(projects|workspaces)\/([^/]+)\/(board|tasks)$/.exec(path);
    if (!board) return path.includes("milestones") ? { milestones: [] } : /^tasks\//.test(path) ? { task: task("t1"), comments: [] } : {};
    const id = board[2] ?? "", own = id === "prj_1", project = board[1] === "projects" ? { id, name: own ? "Launch" : "Website" } : null;
    if (board[3] === "board") {
      if (!own && fail.read) throw fail.read;
      return { board: { id: `b_${id}`, orgId: "org_1", workspaceId: project ? "ws_1" : id, projectId: project?.id ?? null, workspace: { id: "ws_1", name: "Team" }, project, onboarded: true,
        fields: !own && required ? [{ id: "area", name: "Area", type: "text", required: true }] : [], columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] },
        tasks: own ? [task("t1", { title: "Fix the header", notes: NOTES, due: "2020-01-01", labels: ["x"], commentCount: 2, assignee: "user:sam", assigneeLabel: "Sam" })] : there, people: [], can: { write: own ? canHere : canWrite, delete: true, columns: false } };
    }
    posts.push([account, path, body ?? {}]);
    if (fail.post) throw fail.post;
    const made = task(`new${posts.length}`, { ...body, projectId: id });
    there = [...there, made];
    if (fail.lost) throw fail.lost;
    return "answer" in fail ? fail.answer : { task: made };
  });
});
afterEach(async () => { await act(() => render(null, root)); document.getElementById("mini-overlay-root")?.remove(); h.on.clear(); for (const f of [h.request, h.toast, h.toastError, h.openView]) f.mockReset(); });

const settle = async (n = 10) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const until = (check: () => void) => vi.waitFor(async () => { await settle(1); check(); }, { timeout: 5000 });
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not on the page"); return v; };
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const press = async (b: HTMLElement | null | undefined) => { const el = must(b); await act(async () => { el.focus(); el.click(); }); await settle(); };
const row = () => [...document.querySelectorAll<HTMLButtonElement>("[role=menuitem]")].find((b) => b.textContent?.trim() === "Copy to another board…");
const dialog = () => document.querySelector<HTMLElement>(".copy-dialog");
const said = () => dialog()?.textContent ?? "";
const radios = () => [...(dialog()?.querySelectorAll<HTMLInputElement>("input[type=radio]") ?? [])];
const nameOf = (i: HTMLInputElement) => i.closest("label")?.textContent?.trim() ?? "";
const box = (words: string) => must([...(dialog()?.querySelectorAll<HTMLInputElement>("input[type=checkbox]") ?? [])].find((i) => nameOf(i).startsWith(words)));
const pick = async (name: string) => { await press(must(radios().find((r) => nameOf(r).startsWith(name)))); };
const go = () => press(dialog()?.querySelector<HTMLElement>(".df .btn.primary, .df button:last-child"));
const type = async (el: HTMLInputElement, text: string) => { await act(async () => { el.value = text; el.dispatchEvent(new InputEvent("input", { bubbles: true })); }); await settle(); };
const openMenu = async (ctx: Ctx, id: string) => {
  h.context = ctx;
  if (ctx.org) h.collab = device(net, teamScope(ANA)); else h.collab = undefined;
  await act(async () => render(<Board ctx={ctx} />, root));
  await until(() => expect(root.querySelector(`[data-task="${id}"]`)).toBeTruthy());
  await press(root.querySelector<HTMLElement>(`[data-task="${id}"]`));
  await until(() => expect(document.querySelector(".mini-sheet")).toBeTruthy());
  await settle();
  await press(document.querySelector<HTMLElement>('[aria-label="More task actions"]'));
};
const ask = async (ctx: Ctx = TEAM, id = "t1") => { await openMenu(ctx, id); await press(row()); await until(() => expect(dialog()).toBeTruthy()); await until(() => expect(said()).not.toContain("Looking for")); };
const mine = (ctx: Ctx) => readPrivate(h.kv.get(privateKey(ctx)));
const personalTask = () => {
  const kv = { get: async (k: string) => structuredClone(h.kv.get(k)) as never, set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); } };
  return personalApi(kv, { workspace: "local:home" }).createTask({ title: "Fix the header", notes: NOTES, column: "todo" });
};

it("copies to another project: what goes is on screen, nobody and no label goes, and both tasks know it for this person alone", async () => {
  await ask();
  expect(radios().map(nameOf)).toEqual(["TeamThe whole workspace", "Website", "SalesThe whole workspace"]);
  expect(said()).not.toContain("Beta");
  expect(said()).toContain("Fix the header");
  expect(said()).toContain("Ask Sam.");
  expect(said()).toContain("2 steps, 1 ticked");
  expect(said()).toContain("Stays here: 2 comments, who has it and labels.");
  expect(box("Due").checked).toBe(false);
  expect(posts).toEqual([]);
  await pick("Website");
  expect(said()).toContain("Everyone in Website sees it.");
  await go();
  expect(posts).toEqual([["acct", "projects/prj_2/tasks", { clientId: expect.any(String), title: "Fix the header", notes: NOTES }]]);
  expect(dialog()).toBeNull();
  expect(h.toast).toHaveBeenCalledWith("Copied to Website", "Open it");
  expect(mine(TEAM)).toMatchObject([{ task: "t1", title: "Copied to Website: Fix the header" }]);
  expect(mine({ ...TEAM, project: "prj_2" })).toMatchObject([{ task: "new1", title: "Copied from Launch: Fix the header", back: { params: { task: "t1", project: "prj_1" } } }]);
  expect(net.stored("board.work")).toEqual({});
  await act(async () => { for (const cb of [...h.on.get("command") ?? []]) cb({ name: "toast.action", args: { action: "Open it" } }); });
  expect(h.openView).toHaveBeenLastCalledWith(expect.objectContaining({ view: "main", params: { task: "new1" }, beside: true, context: { account: "acct", org: "org_1", workspace: "acct/ws_1", project: "prj_2" } }));
});

it("sends only what is ticked", async () => {
  await ask();
  await press(box("Notes"));
  await press(box("Due"));
  await pick("Website");
  await go();
  expect(posts[0]?.[2]).toEqual({ clientId: expect.any(String), title: "Fix the header", notes: "- [ ] Logo\n- [x] Menu", due: "2020-01-01" });
});

it("copies a personal task to a team, says which organisation sees it, and the team's task never says where it came from", async () => {
  const t = await personalTask();
  await ask(MINE, t.id);
  expect(said()).toContain("Office, Beta");
  await pick("Website");
  expect(said()).toContain("Everyone in Website at Acme sees it.");
  await go();
  expect(posts).toEqual([["acct", "projects/prj_2/tasks", { clientId: expect.any(String), title: "Fix the header", notes: NOTES }]]);
  expect(mine(MINE)).toMatchObject([{ task: t.id, title: "Copied to Website: Fix the header" }]);
  expect(JSON.stringify(h.request.mock.calls)).not.toContain("local:home");
  expect(JSON.stringify(h.request.mock.calls)).not.toContain(t.id);
  expect([...h.kv.keys()].filter((k) => k.startsWith("teamboard.links"))).toEqual([privateKey(MINE)]);
});

it("is not in the menu of a personal board without an organisation, or while someone else may be looking", async () => {
  const t = await personalTask();
  h.contexts = { workspaces: [{ id: "local:home", name: "Home", kind: "local", projects: [] }] };
  await openMenu(MINE, t.id);
  expect(row()).toBeUndefined();
  await act(() => render(null, root));
  h.contexts = err("capability_not_granted");
  await openMenu(MINE, t.id);
  expect(row()).toBeUndefined();
  await act(() => render(null, root));
  h.audience = { presenting: true };
  await openMenu(TEAM, "t1");
  expect(row()).toBeUndefined();
});

it("is offered to somebody who may only look at this board once another board takes their tasks", async () => {
  canHere = false;
  const roles = (website: string) => { const t = tree(), o = must(t.orgs[0]) as { workspaces: unknown[] }; o.workspaces = [{ id: "ws_1", name: "Team", role: "viewer", projects: [{ id: "prj_1", name: "Launch", role: "viewer" }] }, { id: "ws_2", name: "Site", role: website, projects: [] }]; return { ...t, orgs: [o] }; };
  me = roles("viewer");
  await openMenu(TEAM, "t1");
  expect(row()).toBeUndefined();
  await act(() => render(null, root));
  me = roles("member");
  await openMenu(TEAM, "t1");
  expect(row()).toBeTruthy();
});

it("makes one copy of two presses", async () => {
  await ask();
  await pick("Website");
  const b = must(dialog()?.querySelector<HTMLElement>(".df button:last-child"));
  await act(async () => { b.click(); b.click(); });
  await settle();
  expect(posts).toHaveLength(1);
});

it("looks for a copy that was never answered before it sends again, also after the dialog was closed", async () => {
  fail = { lost: err("timeout") };
  await ask();
  await pick("Website");
  await go();
  expect(said()).toContain("The copy may not have arrived.");
  expect(box("Notes").matches(":disabled") || box("Notes").disabled).toBe(true);
  fail = { read: err("upstream_error") };
  await go();
  expect(said()).toContain("so it was not sent again");
  fail = {};
  await press(button("Cancel"));
  await press(document.querySelector<HTMLElement>('[aria-label="More task actions"]'));
  await press(row());
  await until(() => expect(radios().length).toBeGreaterThan(0));
  await pick("Website");
  await go();
  expect(posts).toHaveLength(1);
  expect(h.toast).toHaveBeenCalledWith("Copied to Website", "Open it");
});

it("sends it again when the board shows that it never arrived", async () => {
  await ask();
  await pick("Website");
  fail = { post: err("timeout") };
  await go();
  fail = {};
  await go();
  expect(posts).toHaveLength(2);
  expect(there.filter((t) => t.title === "Fix the header")).toHaveLength(1);
});

it("does not call an answer it cannot read a copy", async () => {
  fail = { answer: { task: { id: 7 } } };
  await ask();
  await pick("Website");
  await go();
  expect(said()).toContain("Website did not confirm the copy.");
  expect(h.toast).not.toHaveBeenCalled();
  await go();
  expect(posts).toHaveLength(1);
});

it("says so when the board is gone, closed to them, or out of reach, and copies nothing", async () => {
  await ask();
  fail = { read: err("not_found") };
  await pick("Website");
  expect(said()).toContain("Website is gone, or you can no longer open it.");
  expect(must(button("Copy")).disabled).toBe(true);
  fail = {}; canWrite = false;
  await press(button("Check again"));
  expect(said()).toContain("You cannot add tasks to Website.");
  canWrite = true;
  await press(button("Check again"));
  fail = { post: err("forbidden") };
  await go();
  expect(said()).toContain("Nothing was copied. You cannot add tasks to Website.");
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  fail = { post: err("not_ready") };
  await go();
  expect(said()).toContain("Nothing was copied. You are offline.");
  online.mockRestore();
  expect(there).toHaveLength(1);
  expect(mine(TEAM)).toEqual([]);
});

it("says when the boards cannot be listed, or the answer is not one, and tries again", async () => {
  me = err("upstream_error");
  await ask();
  expect(said()).toContain("The portal could not be reached.");
  me = { orgs: "no" };
  await press(button("Try again"));
  expect(said()).toContain("incomplete list of boards");
  me = { ...tree(), orgs: [] };
  await press(button("Try again"));
  expect(said()).toContain("There is no other board here that you can add a task to.");
  me = tree();
  await press(button("Cancel"));
  expect(dialog()).toBeNull();
});

it("has a field to find a board once there are many, and never copies to one that is out of sight", async () => {
  extra = 6; me = tree();
  await ask();
  const field = must(dialog()?.querySelector<HTMLInputElement>('input[aria-label="Find a board"]'));
  expect(document.activeElement).toBe(field);
  await pick("Website");
  await type(field, "extra 3");
  expect(radios().map(nameOf)).toEqual(["Extra 3"]);
  expect(must(button("Copy. Pick a board first.")).disabled).toBe(true);
  await type(field, "nothing");
  expect(said()).toContain("No board matches “nothing”.");
});

it("asks for what the other board needs on each task", async () => {
  required = true;
  await ask();
  await pick("Website");
  expect(must(button("Fill in Area first")).disabled).toBe(true);
  await type(must(dialog()?.querySelector<HTMLInputElement>("#copy-area")), "Web");
  await go();
  expect(posts[0]?.[2]).toMatchObject({ fields: { area: "Web" } });
});
