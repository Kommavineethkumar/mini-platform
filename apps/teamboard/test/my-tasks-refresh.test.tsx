// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { ContextsTree } from "@mini/types";
import { resolveContext, sameContext } from "../../../ui/shell/src/state/contextSwitch";
import type { MyTask } from "../src/core";

const fixture = vi.hoisted(() => ({ read: vi.fn(), sidebar: vi.fn(), openView: vi.fn(), toastError: vi.fn(),
  onSidebar: vi.fn((_event: string, _handle: (input: { id: string }) => { opened: boolean }) => () => {}),
  board: vi.fn(async () => ({ can: { write: false } })) }));
vi.mock("@mini/sdk", () => ({ mini: {
  on: () => () => {}, activeInterval: () => () => {}, sidebar: { on: fixture.onSidebar },
  ui: { setTitle() {}, openView: fixture.openView, toastError: fixture.toastError },
} }));
vi.mock("../src/api", () => ({
  apiFor: (ctx: { account: string }) => ({ board: fixture.board, orgTasks: async (f?: { assignee?: string }) => f?.assignee ? fixture.read(ctx.account) : [] }),
  whoAmI: async () => ({ id: "usr_fixture" }),
}));
vi.mock("../src/sidebar", async original => ({ ...await original<typeof import("../src/sidebar")>(), publishSidebar: fixture.sidebar }));
vi.mock("../src/live", () => ({ useLiveSync: () => false }));
import { MyTasks } from "../src/MyTasks";

const root = document.createElement("div");
afterEach(() => {
  render(null, root); root.remove();
  fixture.read.mockReset(); fixture.sidebar.mockReset(); fixture.openView.mockReset(); fixture.onSidebar.mockClear(); fixture.toastError.mockReset();
});
const renderPanel = (account: string) => act(async () => {
  document.body.append(root);
  render(<MyTasks key={account} ctx={{ account, org: "fixture-org", workspace: "fixture-workspace" }} />, root);
});
const tasks = (title: string) => [{
  id: title, title, workspaceId: "fixture-workspace", done: false, createdAt: 100, columnName: "To Do",
  scope: { workspace: { name: "Fixture workspace" } },
}] as MyTask[];
const listText = () => root.querySelector(".mine-title")?.textContent;
const must = <T,>(value: T | null | undefined, what = "value"): T => {
  if (value == null) throw new Error(`missing ${what}`);
  return value;
};
const refresh = () => act(() => must(root.querySelector<HTMLButtonElement>('[aria-label="Refresh my tasks"]'), "refresh button").click());

it("keeps the newest assigned-task refresh on screen and in the sidebar", async () => {
  let release!: (rows: MyTask[]) => void;
  fixture.read.mockImplementationOnce(() => new Promise(resolve => { release = resolve; })).mockResolvedValueOnce(tasks("New task list"));
  await renderPanel("a");
  await vi.waitFor(() => expect(release).toBeTypeOf("function"));
  await refresh();
  await vi.waitFor(() => expect(listText()).toBe("New task list"));
  await act(async () => release(tasks("Old task list")));
  expect(listText()).toBe("New task list");
  expect(fixture.sidebar.mock.calls.map(([rows]) => rows[0].title)).toEqual(["New task list"]);
});

it("does not publish a task refresh after leaving the account", async () => {
  let release!: (rows: MyTask[]) => void;
  fixture.read.mockImplementationOnce(() => new Promise(resolve => { release = resolve; })).mockResolvedValueOnce(tasks("New account task"));
  await renderPanel("a");
  await vi.waitFor(() => expect(release).toBeTypeOf("function"));
  await renderPanel("b");
  await vi.waitFor(() => expect(listText()).toBe("New account task"));
  await act(async () => release(tasks("Previous account task")));
  expect(listText()).toBe("New account task");
  expect(fixture.sidebar.mock.calls.map(([rows]) => rows[0].title)).toEqual(["New account task"]);
});

it("can recover when a background refresh fails before the first task list loads", async () => {
  let release!: (rows: MyTask[]) => void;
  fixture.read.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }))
    .mockRejectedValueOnce(new Error("Could not refresh assigned tasks"))
    .mockResolvedValueOnce(tasks("Recovered task list"));
  await renderPanel("a");
  await vi.waitFor(() => expect(release).toBeTypeOf("function"));
  await act(() => { window.dispatchEvent(new Event("focus")); });
  await vi.waitFor(() => expect(root.textContent).toContain("Could not refresh assigned tasks"));
  await act(async () => release(tasks("Outdated first response")));
  expect(listText()).toBeUndefined();
  await refresh();
  await vi.waitFor(() => expect(listText()).toBe("Recovered task list"));
  expect(fixture.sidebar.mock.calls.map(([rows]) => rows[0].title)).toEqual(["Recovered task list"]);
});

it.each([false,true])("labels previously loaded tasks as last confirmed on an unsuccessful refresh (incomplete list: %s)", async incomplete => {
  const message = incomplete ? "Board received an incomplete assigned-task list." : "Could not refresh assigned tasks";
  fixture.read.mockResolvedValueOnce(tasks("Last confirmed task"));
  if (incomplete) fixture.read.mockResolvedValueOnce(undefined);
  else fixture.read.mockRejectedValueOnce(new Error(message));
  fixture.read.mockResolvedValueOnce(tasks("Current task"));
  await renderPanel("a");
  await vi.waitFor(() => expect(listText()).toBe("Last confirmed task"));
  await act(() => { window.dispatchEvent(new Event("focus")); });
  await vi.waitFor(() => expect(root.textContent).toContain("Showing your last confirmed tasks."));
  expect(root.textContent).toContain(message);
  expect(listText()).toBe("Last confirmed task");
  expect(fixture.sidebar).toHaveBeenCalledTimes(1);
  const retry = must([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Try again"), "retry button");
  await act(() => { retry.click(); });
  await vi.waitFor(() => expect(listText()).toBe("Current task"));
  expect(root.textContent).not.toContain("Showing your last confirmed tasks.");
  expect(fixture.sidebar.mock.calls.map(([rows]) => rows[0].title)).toEqual(["Last confirmed task", "Current task"]);
});

it("moves the keyboard to the next task when the one it was on is finished elsewhere", async () => {
  // Nothing is laid out here: everything counts as showing, in a window that has the keyboard.
  const shows = [vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList), vi.spyOn(document, "hasFocus").mockReturnValue(true)];
  try {
    const three = ["One", "Two", "Three"].flatMap(tasks);
    fixture.read.mockResolvedValueOnce(three).mockResolvedValueOnce(three.filter(t => t.title !== "Two"));
    await renderPanel("a");
    const rows = () => [...root.querySelectorAll<HTMLButtonElement>("button.mine")];
    await vi.waitFor(() => expect(rows()).toHaveLength(3));
    must(rows().find(r => r.textContent?.includes("Two"))).focus();
    await act(() => { window.dispatchEvent(new Event("focus")); });
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    await vi.waitFor(() => expect(document.activeElement).toBe(rows()[1]));
  } finally { for (const s of shows) s.mockRestore(); }
});

it("distinguishes completed assignments from an empty confirmed list", async () => {
  const completed = tasks("Finished rollout checklist").map(task => ({ ...task, done: true }));
  fixture.read.mockResolvedValueOnce(completed)
    .mockRejectedValueOnce(new Error("Could not refresh assigned tasks"))
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([...completed, ...tasks("New rollout checklist")]);
  await renderPanel("a");
  await vi.waitFor(() => expect(root.textContent).toContain("No open tasks assigned to you"));
  expect(root.textContent).toContain("Your completed tasks aren't shown here.");
  expect(root.textContent).not.toContain("Nothing assigned to you");
  expect(root.querySelector(".mine")).toBeNull();

  await refresh();
  await vi.waitFor(() => expect(root.textContent).toContain("Showing your last confirmed tasks."));
  expect(root.textContent).not.toContain("No open tasks assigned to you");

  await refresh();
  await vi.waitFor(() => expect(root.textContent).toContain("Nothing assigned to you"));
  expect(root.textContent).not.toContain("Your completed tasks aren't shown here.");

  await refresh();
  await vi.waitFor(() => expect(listText()).toBe("New rollout checklist"));
  expect([...root.querySelectorAll(".mine-title")].map(row => row.textContent)).toEqual(["New rollout checklist"]);
  expect(root.textContent).not.toContain("Nothing assigned to you");
  expect(root.textContent).not.toContain("No open tasks assigned to you");
  expect(fixture.read).toHaveBeenCalledTimes(4);
  expect(fixture.openView).not.toHaveBeenCalled();
});

it("opens each identical-title task on the exact workspace or project where it was assigned", async () => {
  const [task] = tasks("Release checklist");
  if (!task) throw new Error("Missing assignment fixture");
  const active = { account: "acct", org: "org", workspace: "acct/current-ws", project: "current-project" };
  const shell: ContextsTree = {
    active, local: [], accounts: [{ id: "acct", portalUrl: "http://127.0.0.1:1", user: { id: "fixture", name: "Fixture", email: "fixture@example.test" },
      orgs: [{ id: "org", name: "Team", role: "member", workspaces: [
        { id: "acct/current-ws", name: "Current workspace", role: "member", projects: [{ id: "current-project", name: "Current project", role: "member" }] },
        { id: "acct/release-ws", name: "Release team", role: "member", projects: [{ id: "rollout", name: "Rollout project", role: "member" }] },
      ] }] }],
  };
  fixture.read.mockResolvedValue([
    { ...task, id: "target", workspaceId: "release-ws", projectId: "rollout", scope: {
      workspace: { id: "release-ws", name: "Release team" }, project: { id: "rollout", name: "Rollout project" },
    } },
    { ...task, id: "decoy", workspaceId: "current-ws", projectId: null, scope: {
      workspace: { id: "current-ws", name: "Current workspace" }, project: null,
    } },
    { ...task, id: "local-project", workspaceId: "current-ws", projectId: "current-project", scope: {
      workspace: { id: "current-ws", name: "Current workspace" }, project: { id: "current-project", name: "Current project" },
    } },
  ]);
  document.body.append(root);
  await act(() => render(<MyTasks ctx={{ ...active, org: "acct/org" }} />, root));
  const row = (scope: string) => [...root.querySelectorAll<HTMLButtonElement>("button.mine")].find(b => b.textContent?.includes(scope));
  await vi.waitFor(() => expect(row("Rollout project")).toBeDefined());
  await act(() => row("Rollout project")?.click());
  await act(() => row("Current workspace")?.click());
  await act(() => row("Current project")?.click());
  expect(fixture.openView.mock.calls).toEqual([
    [{ view: "main", context: { account: "acct", org: "org", workspace: "acct/release-ws", project: "rollout" }, params: { task: "target" }, beside: true }],
    [{ view: "main", context: { account: "acct", org: "org", workspace: "acct/current-ws" }, params: { task: "decoy" }, beside: true }],
    [{ view: "main", params: { task: "local-project" } }],
  ]);
  const workspace = resolveContext(shell, fixture.openView.mock.calls[1]?.[0]?.context);
  expect(workspace).toEqual({ account: "acct", org: "org", workspace: "acct/current-ws" });
  expect(sameContext(workspace, shell.active)).toBe(false);
});

it("shows the workspace for identical Workshop assignments in same-named projects", async () => {
  const [base] = tasks("Write the checklist");
  if (!base) throw new Error("Missing assignment fixture");
  const assigned = (id: string, scope: MyTask["scope"], projectId: string) => ({
    ...base, id, workspaceId: scope.workspace.id, projectId, scope,
  });
  const decoy = assigned("decoy-task", {
    workspace: { id: "planning-ws", name: "Current planning" }, project: { id: "planning-project", name: "Launch" },
  }, "planning-project");
  const handoff = assigned("workshop-task", {
    workspace: { id: "delivery-ws", name: "Workshop delivery" }, project: { id: "delivery-project", name: "Launch" },
  }, "delivery-project");
  fixture.read.mockResolvedValueOnce([decoy, handoff]);
  await renderPanel("acct");
  const rows = () => [...root.querySelectorAll<HTMLButtonElement>("button.mine")];
  await vi.waitFor(() => expect(rows()).toHaveLength(2));
  expect(rows().map(row => row.querySelector(".mine-meta")?.textContent)).toEqual([
    "Launch · Current planning · To Do", "Launch · Workshop delivery · To Do",
  ]);
  const target = must(rows().find(row => row.textContent?.includes("Workshop delivery")), "named destination");
  await act(() => { target.focus(); });
  expect(document.activeElement).toBe(target);
  await act(() => { target.click(); });
  expect(fixture.openView).toHaveBeenCalledExactlyOnceWith({
    view: "main", context: { account: "acct", org: "fixture-org", workspace: "acct/delivery-ws", project: "delivery-project" },
    params: { task: "workshop-task" }, beside: true,
  });
  expect(fixture.read).toHaveBeenCalledTimes(1);
});

it("keeps project-only labels when the parent workspace cannot be confirmed", async () => {
  const [base] = tasks("Published follow-up");
  if (!base) throw new Error("Missing assignment fixture");
  const project = { id: "rollout", name: "Rollout" };
  fixture.read.mockResolvedValueOnce([
    { ...base, id: "blank", workspaceId: "delivery", projectId: project.id,
      scope: { workspace: { id: "delivery", name: " " }, project } },
    { ...base, id: "mismatched", workspaceId: "delivery", projectId: project.id,
      scope: { workspace: { id: "other", name: "Not the parent" }, project } },
    { ...base, id: "missing", workspaceId: "delivery", projectId: project.id, scope: { project } },
    { ...base, id: "wrong-account", workspaceId: "acct/delivery", projectId: project.id,
      scope: { workspace: { id: "other/delivery", name: "Not the parent" }, project } },
    { ...base, id: "workspace", workspaceId: "delivery", projectId: null,
      scope: { workspace: { id: "delivery", name: "Delivery" }, project: null } },
  ]);
  await renderPanel("acct");
  const labels = () => [...root.querySelectorAll(".mine-meta")].map(row => row.textContent);
  await vi.waitFor(() => expect(labels()).toHaveLength(5));
  expect(labels()).toEqual(["Rollout · To Do", "Rollout · To Do", "Rollout · To Do", "Rollout · To Do", "Delivery · To Do"]);
  expect(fixture.openView).not.toHaveBeenCalled();
  expect(fixture.read).toHaveBeenCalledTimes(1);
});

it("opens an assignment from its visible My Tasks owner in the exact project and stops after it is reassigned", async () => {
  const [source] = tasks("Release checklist");
  if (!source) throw new Error("Missing assignment fixture");
  const workspace = { id: "here", name: "Fixture team" };
  const assigned = (id: string, project: string) => ({
    ...source, id, workspaceId: workspace.id, projectId: project, scope: { workspace, project: { id: project, name: project } },
  });
  const target = assigned("exact", "rollout");
  const sibling = assigned("sibling", "planning");
  fixture.read.mockResolvedValueOnce([target, sibling]).mockResolvedValue([sibling]);
  document.body.append(root);
  await act(() => render(<MyTasks ctx={{ account: "acct", org: "acct/org", workspace: "acct/here", project: "planning" }} />, root));
  await vi.waitFor(() => expect(root.querySelectorAll(".mine-title")).toHaveLength(2));
  const onActivate = fixture.onSidebar.mock.lastCall?.[1];
  if (!onActivate) throw new Error("Missing Shell activate listener");
  expect(onActivate({ id: target.id })).toEqual({ opened: true });
  expect(onActivate({ id: sibling.id })).toEqual({ opened: true });
  expect(fixture.openView.mock.calls).toEqual([
    [{ view: "main", params: { task: "exact" }, context: { account: "acct", org: "org", workspace: "acct/here", project: "rollout" }, beside: true }],
    [{ view: "main", params: { task: "sibling" } }],
  ]);
  expect(fixture.read).toHaveBeenCalledTimes(1);

  await refresh();
  await vi.waitFor(() => expect(root.querySelectorAll(".mine-title")).toHaveLength(1));
  expect(onActivate({ id: target.id })).toEqual({ opened: false });
  expect(fixture.toastError).toHaveBeenCalledWith(expect.stringContaining("could not confirm that assignment"));
  expect(fixture.openView).toHaveBeenCalledTimes(2);
  expect(fixture.read).toHaveBeenCalledTimes(2);
});

it.each(["unavailable", "reassigned", "moved"] as const)(
  "does not open an outdated visible My Tasks assignment when its refresh is %s", async outcome => {
    const [base] = tasks("Release checklist");
    if (!base) throw new Error("Missing assignment fixture");
    const team = { id: "release", name: "Release team" };
    const assignment = (id: string, project: string) => ({
      ...base, id, workspaceId: team.id, projectId: project, scope: { workspace: team, project: { id: project, name: project } },
    });
    const original = assignment("exact", "Original project");
    const decoy = assignment("decoy", "Parallel project");
    const moved = assignment("exact", "New project");
    fixture.read.mockResolvedValueOnce([original, decoy]);
    if (outcome === "unavailable") fixture.read.mockRejectedValueOnce(new Error("Could not refresh assigned tasks"));
    fixture.read.mockResolvedValueOnce(outcome === "reassigned" ? [decoy] : [decoy, moved]);
    await renderPanel("acct");
    const row = (project: string) => [...root.querySelectorAll<HTMLButtonElement>("button.mine")].find(b => b.textContent?.includes(project));
    await vi.waitFor(() => expect(row("Original project")).toBeDefined());
    const earlier = must(row("Original project"), "original project row");
    let attempted = false;
    if (outcome === "unavailable") {
      await refresh();
      await vi.waitFor(() => expect(root.textContent).toContain("Showing your last confirmed tasks."));
      await act(() => { attempted = true; earlier.click(); });
    } else {
      // The accepted list is available to handlers before the preceding rendered row has repainted.
      fixture.sidebar.mockImplementationOnce(() => { attempted = true; earlier.click(); });
      await refresh();
      await vi.waitFor(() => expect(fixture.sidebar).toHaveBeenCalledTimes(2));
    }
    expect(attempted).toBe(true);
    expect(fixture.openView).not.toHaveBeenCalled();
    expect(fixture.toastError).toHaveBeenCalledWith(expect.stringContaining("could not confirm that assignment"));
    expect(fixture.read).toHaveBeenCalledTimes(2);

    if (outcome === "unavailable") await refresh();
    await vi.waitFor(() => expect(row("Original project")).toBeUndefined());
    const fresh = outcome === "reassigned" ? decoy : moved;
    const freshRow = row(fresh.projectId);
    expect(freshRow).toBeDefined();
    await act(() => freshRow?.click());
    expect(fixture.openView).toHaveBeenCalledExactlyOnceWith({
      view: "main", params: { task: fresh.id }, context: { account: "acct", org: "fixture-org", workspace: "acct/release", project: fresh.projectId }, beside: true,
    });
    expect(fixture.read).toHaveBeenCalledTimes(outcome === "unavailable" ? 3 : 2);
  },
);

it.each(["empty", "completed only", "cached open task"] as const)(
  "does not claim a stale zero while checking for current assignments: %s", async previous => {
    const first = previous === "empty" ? [] : tasks("Previous assignment").map(task => ({ ...task, done: previous === "completed only" }));
    let finish = (_rows: MyTask[]) => {};
    let older = (_rows: MyTask[]) => {};
    const currentRead = new Promise<MyTask[]>(resolve => { finish = resolve; });
    const olderRead = new Promise<MyTask[]>(resolve => { older = resolve; });
    fixture.read.mockResolvedValueOnce(first);
    if (previous === "empty") fixture.read.mockReturnValueOnce(olderRead);
    fixture.read.mockReturnValueOnce(currentRead);
    await renderPanel("a");
    await vi.waitFor(() => expect(fixture.sidebar).toHaveBeenCalledExactlyOnceWith(first, expect.anything()));

    const badge = () => root.querySelector(".panel-head .mini-badge");
    if (previous === "cached open task") {
      expect(listText()).toBe("Previous assignment");
      expect(badge()?.textContent).toBe("1");
    } else {
      expect(root.textContent).toContain(previous === "empty" ? "Nothing assigned to you" : "No open tasks assigned to you");
      expect(badge()).toBeNull(); // no "0" readout when nothing is open
    }
    if (previous === "empty") await act(() => { window.dispatchEvent(new Event("focus")); });
    await refresh();

    const checking = () => expect(root.querySelector('[role="status"]')?.textContent).toBe("Checking for assigned tasks…");
    if (previous === "cached open task") {
      expect(listText()).toBe("Previous assignment");
      expect(badge()?.textContent).toBe("1");
    } else {
      checking();
      expect(root.textContent).not.toContain("Nothing assigned to you");
      expect(root.textContent).not.toContain("No open tasks assigned to you");
      expect(badge()).toBeNull();
    }
    if (previous === "empty") {
      await act(async () => { older([]); await olderRead; });
      checking();
    }
    expect(fixture.sidebar).toHaveBeenCalledTimes(1);

    const latest = previous === "completed only" ? [] : tasks("New teammate assignment");
    await act(async () => { finish(latest); await currentRead; });
    expect(root.textContent).not.toContain("Checking for assigned tasks…");
    if (previous === "completed only") {
      expect(root.textContent).toContain("Nothing assigned to you");
      expect(badge()).toBeNull(); // no "0" readout when nothing is open
    } else expect(listText()).toBe("New teammate assignment");
    expect(fixture.read).toHaveBeenCalledTimes(previous === "empty" ? 3 : 2);
    expect(fixture.sidebar.mock.calls.map(([rows]) => rows)).toEqual([first, latest]);
    expect(fixture.openView).not.toHaveBeenCalled();
  },
);
