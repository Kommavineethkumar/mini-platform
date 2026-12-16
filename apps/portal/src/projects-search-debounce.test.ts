// @vitest-environment happy-dom
// Typing in the project search filters the list once, 250 ms after the last keystroke, not on every keystroke.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const spy = vi.hoisted(() => ({ filterRows: vi.fn(), orgTasks: vi.fn(async (..._args: Parameters<typeof import("./portal").orgTasks>): Promise<unknown[]> => []), postCheckIn:vi.fn(), getUpdates:vi.fn(async (_project?: string):Promise<unknown[]> => []), getMilestones:vi.fn(async ():Promise<unknown[]> => []), deleteUpdate:vi.fn(), deleteMilestone:vi.fn(), patchProject:vi.fn(), createMilestone:vi.fn(), patchMilestone:vi.fn(), useRealUpdates:false, wire:vi.fn() }));
vi.mock("./projects", async (orig) => {
  const real = await orig<typeof import("./projects")>();
  spy.filterRows.mockImplementation(real.filterRows);
  return { ...real, filterRows: spy.filterRows };
});
vi.mock("./portal", async (orig) => {
  const actual = await orig<typeof import("./portal")>();
  return {
    ...actual,
  orgTasks: spy.orgTasks, projects: async () => [], projectSummaries: async () => null,
  projectUpdates: (project: string) => spy.useRealUpdates ? actual.projectUpdates(project) : spy.getUpdates(project),
    checkRecentProjectUpdates: (account: string, project: string) => spy.useRealUpdates ? actual.checkRecentProjectUpdates(account, project) : spy.getUpdates(project), postProjectUpdate:spy.postCheckIn, deleteProjectUpdate:spy.deleteUpdate,
  milestones:spy.getMilestones, deleteMilestone:spy.deleteMilestone, patchProject:spy.patchProject, createMilestone:spy.createMilestone, patchMilestone:spy.patchMilestone,
  };
});
vi.mock("./session", async (orig) => ({
  ...(await orig<typeof import("./session")>()),
  useSession: () => session,
}));
vi.mock("@mini/sdk", async original => ({
  ...await original<typeof import("@mini/sdk")>(),
  mini: { context: { workspace: "acct/ws_1" }, portal: { request: spy.wire } },
}));
const session = {
  account: "acct", people: [], isAdmin: true, role: "owner", nav: { section: "projects", params: {} }, me: { user: { id: "u1", name: "Uma", email: "u@x.test" } },
  org: { id: "org_1", name: "Acme", role: "owner", workspaces: [{ id: "ws_1", name: "Engineering", projects: [{ id: "p1", name: "Payments" }, { id: "p2", name: "Search" }] }] },
  badges: { approvals: 0, catalog: 0, devices: 0, members: 0, invited: 0 }, go: () => {},
} as never;

vi.mock("./sections/ProjectAccess", () => ({ ProjectAccess: () => h("section", { "aria-label": "Fixture access editor" }) }));
const { Projects } = await import("./sections/Projects");
const { ConfirmHost } = await import("./kitx");
const { ProjectSheet } = await import("./sections/ProjectSheet");
const { rollupProjects } = await import("./projects");
import type { MeWorkspace } from "./types";

const must = <T>(value: T | null | undefined, what: string): T => {
  if (value == null) throw new Error(`missing ${what}`);
  return value;
};
const root = document.createElement("div");
document.body.append(root);
/** Opens a "⋯" menu by its button's label (the last one, so a sheet's own menu wins) and picks one of its rows. Menus
 *  render through a portal into `document.body`, so rows are looked up there. */
const pick = async (menu: string, row: string) => {
  await act(() => must([...document.querySelectorAll<HTMLButtonElement>("button[aria-label]")].filter(b => b.getAttribute("aria-label") === menu).at(-1), menu).click());
  const item = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(b => b.textContent?.trim() === row);
  await vi.waitFor(() => must(item(), row));
  await act(() => must(item(), row).click());
};
const advance = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const type = async (value: string) => {
  const input = root.querySelector<HTMLInputElement>('input[type="search"]');
  if (!input) throw new Error("no search box");
  await act(async () => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
};

beforeEach(() => { vi.useFakeTimers(); spy.getUpdates.mockResolvedValue([]); spy.getMilestones.mockResolvedValue([]); });
afterEach(() => { render(null, root); vi.useRealTimers(); vi.clearAllMocks(); });

it("does not show empty project task counts when the first task read fails", async () => {
  spy.orgTasks.mockRejectedValueOnce(new Error("Fixture counts offline"));
  await act(async () => { render(h(Projects, {}), root); });
  await advance(0);
  expect(root.textContent).toContain("Task counts are not available right now");
  const card = root.querySelector('article[aria-label="Payments"]');
  if (!card) throw new Error("Missing Payments project");
  expect(card.textContent).not.toContain("No tasks yet");
  expect(card.textContent).toContain("Task counts unavailable");
  const stats = () => [...root.querySelectorAll(".portal-stats > .card")].map(el => el.querySelector(".num")?.textContent);
  // Only "Open tasks" holds its place while the counts are unknown; the others show only above zero.
  expect(stats()).toEqual(["–"]);
  const retry = [...root.querySelectorAll("button")].find(b => b.textContent === "Try again");
  if (!retry) throw new Error("Missing task count retry");
  await act(async () => { retry.click(); });
  await advance(0);
  expect(spy.orgTasks).toHaveBeenCalledTimes(2);
  expect(card.textContent).toContain("No tasks yet");
  expect(stats()).toEqual(["0"]);
  expect(root.querySelector(".portal-stats")?.textContent).toContain("Open tasks");
  expect(root.querySelector(".portal-stats")?.textContent).not.toContain("Overdue");
});

it("does not claim the project task and review lists are empty after a read fails", async () => {
  spy.orgTasks.mockRejectedValueOnce(new Error("Fixture tasks offline"));
  await act(async () => { render(h(Projects, {}), root); });
  await advance(0);
  const control = (scope: ParentNode, label: string) => {
    const button = [...scope.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    if (!button) throw new Error(`Missing ${label}`);
    return button;
  };
  const card = root.querySelector('article[aria-label="Payments"]');
  if (!card) throw new Error("Missing Payments project");
  // The project's name opens its details; the card has no separate "Details" button.
  expect([...card.querySelectorAll("button")].some(b => b.textContent?.trim() === "Details")).toBe(false);
  await act(() => must(card.querySelector<HTMLButtonElement>('button[title="Details"]'), "name button").click());
  await advance(0);
  const sheet = () => {
    const dialog = root.querySelector('[role="dialog"]');
    if (!dialog) throw new Error("Missing Project details");
    return dialog;
  };
  expect(sheet().textContent).not.toContain("Nothing is waiting for review");
  expect(sheet().textContent).not.toContain("No open tasks outside review");
  expect(sheet().textContent).toContain("Task list unavailable");
  await act(() => control(sheet(), "Overview").click());
  expect(sheet().textContent).not.toContain("No tasks yet");
  expect(sheet().textContent).not.toContain("Nothing open here");
  expect(sheet().textContent).toContain("Task list unavailable");
  await act(async () => { control(root, "Try again").click(); });
  await advance(0);
  expect(sheet().textContent).toContain("Nothing open here");
  expect(sheet().textContent).toContain("No tasks yet");
});

// An old task can itself create a board row, even after the project has left the tree.
it("checks the new roster once and never calls a teammate’s project empty while checking or retrying", async () => {
  const org = (session as { org: { workspaces: MeWorkspace[] } }).org;
  const original = org.workspaces;
  const show = async (id: string, name: string) => {
    org.workspaces = [{ ...original[0], projects: [{ id, name, role: "member" }] }];
    await act(() => render(h(Projects, {}), root));
    await advance(0);
  };
  const task = (id: string, name: string) => ({ id, title: "Review " + name, workspaceId: "ws_1", projectId: id,
    scope: { workspace: { id: "ws_1", name: "Engineering" }, project: { id, name } } });
  const card = (name: string) => root.querySelector('article[aria-label="' + name + '"]');
  const button = (name: string) => must([...root.querySelectorAll("button")].find(b => b.textContent === name), name);
  const actual = await vi.importActual<typeof import("./portal")>("./portal");
  const saved = actual.getAccount();
  actual.setAccount("acct");
  const read = vi.fn().mockResolvedValueOnce({ tasks: [task("atlas", "Atlas")] });
  let fail!: (err: Error) => void;
  read.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }))
    .mockResolvedValueOnce({ tasks: [task("orion", "Orion"), task("other", "Other board")] });
  spy.orgTasks.mockImplementation(actual.orgTasks);
  spy.wire.mockImplementation(async (account, method, path) => path === "/orgs/org_1/tasks" ? read(account, method) : {});
  try {
    await show("atlas", "Atlas");
    expect(card("Atlas")?.textContent).toContain("0 of 1 done");
    await show("orion", "Orion");
    await show("orion", "Orion");
    expect(card("Atlas")).toBeNull();
    expect(card("Orion")?.textContent).toContain("Checking task counts");
    expect(read.mock.calls).toEqual([["acct", "GET"], ["acct", "GET"]]);
    await act(() => must(card("Orion")?.querySelector<HTMLButtonElement>('button[title="Details"]'), "Orion").click());
    await advance(0);
    const sheet = () => must(root.querySelector('[role="dialog"]'), "project").textContent;
    expect(sheet()).toContain("Checking tasks");
    expect(sheet()).toContain("Checking reviews");
    expect(sheet()).not.toMatch(/No open tasks|Nothing is waiting|unavailable/);
    await act(() => button("Overview").click());
    expect(sheet()).toContain("Checking tasks");
    await act(() => fail(new Error("Fixture offline")));
    await advance(0);
    expect(card("Atlas")).toBeNull();
    expect(sheet()).toContain("Task list unavailable");
    expect(sheet()).not.toContain("Nothing open here");
    await act(() => button("Home").click());
    expect(sheet()).toContain("Review list unavailable");
    const retry = button("Retry tasks");
    await act(() => { retry.click(); retry.click(); });
    await advance(0);
    expect(read).toHaveBeenCalledTimes(3);
    expect(sheet()).toContain("Review Orion");
    expect(card("Other board")).not.toBeNull();
    expect(card("Atlas")).toBeNull();
  } finally {
    org.workspaces = original;
    actual.clearPortalGetCache("acct");
    actual.setAccount(saved);
    spy.orgTasks.mockReset();
    spy.wire.mockReset();
  }
});

it("does not revive a previous visit’s tasks when a roster switches back before a late read", async () => {
  const org = (session as { org: { workspaces: MeWorkspace[] } }).org;
  const original = org.workspaces;
  const show = async (projects: MeWorkspace["projects"]) => {
    org.workspaces = [{ ...original[0], projects }];
    await act(() => render(h(Projects, {}), root));
    await advance(0);
  };
  let late!: (tasks: unknown[]) => void;
  let current!: (tasks: unknown[]) => void;
  spy.orgTasks.mockResolvedValueOnce([{ id: "old", projectId: "p1", workspaceId: "ws_1" }])
    .mockImplementationOnce(() => new Promise(resolve => { late = resolve; }))
    .mockImplementationOnce(() => new Promise(resolve => { current = resolve; }));
  try {
    await show(original[0].projects);
    await show([{ id: "orion", name: "Orion", role: "member" }]);
    await show(original[0].projects);
    expect(root.textContent).toContain("Checking task counts");
    await act(() => current([]));
    await advance(0);
    expect(root.textContent).toContain("No tasks yet");
    await act(() => late([{ id: "late", projectId: "orion", workspaceId: "ws_1" }]));
    await advance(0);
    expect(root.querySelectorAll("article")).toHaveLength(2);
    expect(root.textContent).not.toContain("0 of 1 done");
    expect(spy.orgTasks).toHaveBeenCalledTimes(3);
  } finally {
    org.workspaces = original;
    spy.orgTasks.mockReset();
  }
});

it("filters once for a burst of keystrokes, after the pause", async () => {
  await act(async () => { render(h(Projects, {}), root); });
  await advance(0);
  const atMount = spy.filterRows.mock.calls.length;
  for (const v of ["p", "pa", "pay", "paym", "payme"]) { await type(v); await advance(40); }
  expect(spy.filterRows.mock.calls.length - atMount).toBe(0); // still typing
  await advance(300);
  const after = spy.filterRows.mock.calls.slice(atMount);
  expect(after).toHaveLength(1);
  expect(after[0][1]).toMatchObject({ q: "payme" });
});


it("saves current Portal project fields once and ignores a canceled editor", async () => {
  const workspaces: MeWorkspace[] = [{ id: "ws_1", name: "Engineering", role: "admin", projects: [{ id: "p1", name: "Payments", role: "manager" }] }];
  const row = rollupProjects({ workspaces, tasks: [], meId: "u1", today: "2026-12-08", orgAdmin: true }).find(row => row.projectId === "p1");
  if (!row) throw new Error("Missing project");
  await act(() => render(h(ProjectSheet, { row, initialTab: "updates", tasks: [], today: "2026-12-08", onClose: () => {}, onChanged: async () => {} }), root));
  const button = (label: string) => {
    const found = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    if (!found) throw new Error(`Missing ${label}`);
    return found;
  };
  const type = (value: string) => {
    const field = root.querySelector<HTMLTextAreaElement>('textarea[placeholder="What this project delivers and for whom"]');
    if (!field) throw new Error("Missing project description");
    field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  await pick("More for Payments", "Edit project");
  await act(() => type("First draft"));
  await act(() => { const save = button("Save project"); button("Cancel").click(); save.click(); });
  expect(spy.patchProject).not.toHaveBeenCalled();
  await pick("More for Payments", "Edit project");
  await act(() => type("Previous draft"));
  await act(() => { type("Latest reviewed scope"); const save = button("Save project"); save.click(); save.click(); });
  expect(spy.patchProject).toHaveBeenCalledExactlyOnceWith("p1", { description: "Latest reviewed scope" });
});

it("does not overwrite a teammate's updated metadata while saving a project description", async () => {
  const workspaces: MeWorkspace[] = [{ id: "ws_1", name: "Engineering", role: "admin",
    projects: [{ id: "p1", name: "Payments", role: "manager" }] }];
  const row = rollupProjects({ workspaces, tasks: [], meId: "u1", today: "2026-12-08", orgAdmin: true })[0];
  if (!row) throw new Error("Missing project");
  const show = (current: typeof row) => render(h(ProjectSheet, {
    row: current, initialTab: "overview", tasks: [], today: "2026-12-08", onClose: () => {}, onChanged: async () => {},
  }), root);
  const button = (label: string) => {
    const found = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    if (!found) throw new Error(`Missing ${label}`);
    return found;
  };
  await act(() => show({ ...row, status: "planned" }));
  await pick("More for Payments", "Edit project");
  const description = root.querySelector<HTMLTextAreaElement>('textarea[placeholder="What this project delivers and for whom"]');
  if (!description) throw new Error("Missing project description");
  await act(() => {
    description.value = "Current project description";
    description.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() => show({ ...row, status: "active", leadUserId: "teammate" }));
  await act(async () => button("Save project").click());
  expect(spy.patchProject).toHaveBeenCalledExactlyOnceWith("p1", { description: "Current project description" });
});

it("adds only the current milestone draft and honors Cancel", async () => {
  const workspaces: MeWorkspace[] = [{ id: "ws_1", name: "Engineering", role: "admin", projects: [{ id: "p1", name: "Payments", role: "manager" }] }];
  const row = rollupProjects({ workspaces, tasks: [], meId: "u1", today: "2026-12-08", orgAdmin: true }).find(row => row.projectId === "p1");
  if (!row) throw new Error("Missing project");
  await act(() => render(h(ProjectSheet, { row, initialTab: "milestones", tasks: [], today: "2026-12-08", onClose: () => {}, onChanged: async () => {} }), root));
  const button = (label: string) => {
    const found = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    if (!found) throw new Error(`Missing ${label}`);
    return found;
  };
  const input = (placeholder: string, text: string) => {
    const field = root.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[placeholder="${placeholder}"]`);
    if (!field) throw new Error(`Missing ${placeholder}`);
    field.value = text;
    field.dispatchEvent(new Event("input", { bubbles: true }));
    return field;
  };
  await act(() => button("New milestone").click());
  await act(() => { input("Beta", "Canceled milestone"); });
  await act(() => { const stale = button("Add milestone"); button("Cancel").click(); stale.click(); });
  expect(spy.createMilestone).not.toHaveBeenCalled();
  await act(() => button("New milestone").click());
  await act(() => { input("Beta", "Earlier milestone"); });
  await act(() => { input("Beta", " "); button("Add milestone").click(); });
  expect(spy.createMilestone).not.toHaveBeenCalled();
  await act(() => {
    const name = input("Beta", "Latest milestone");
    input("Optional: what is done when this is done", "Latest description");
    name.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    button("Add milestone").click();
  });
  expect(spy.createMilestone).toHaveBeenCalledExactlyOnceWith("p1", { title: "Latest milestone", description: "Latest description" });
});

it.each(["title", "description"] as const)("changes only the edited Portal milestone field: %s", async field => {
  const workspaces: MeWorkspace[] = [{ id: "ws_1", name: "Engineering", role: "admin", projects: [{ id: "p1", name: "Payments", role: "manager" }] }];
  const row = must(rollupProjects({ workspaces, tasks: [], meId: "u1", today: "2026-12-08", orgAdmin: true }).find(row => row.projectId === "p1"), "row");
  let stored = { id: "m1", title: "Original milestone", description: "Opening notes", dueDate: "2026-12-15", status: "open", doneTasks: 0, totalTasks: 0 };
  spy.getMilestones.mockImplementation(async () => [{ ...stored }]);
  spy.patchMilestone.mockImplementation(async (_id, patch) => (stored = { ...stored, ...patch }));
  try {
    await act(() => render(h(ProjectSheet, { row, initialTab: "milestones", tasks: [], today: "2026-12-08", onClose: () => {}, onChanged: async () => {} }), root));
    await advance(0);
    // Edit and Delete sit in the milestone row's "More for …" menu, next to Close.
    await pick("More for Original milestone", "Edit");
    const save = must([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Save milestone"), "save");
    const initiallyDisabled = save.disabled;
    if (field === "title") stored = { ...stored, description: "Teammate notes", dueDate: "2027-01-12", status: "closed" };
    else stored = { ...stored, title: "Teammate title", dueDate: "2027-01-12", status: "closed" };
    const input = must(field === "title" ? root.querySelector<HTMLInputElement>('input[placeholder="Beta"]')
      : root.querySelector<HTMLTextAreaElement>('textarea[placeholder="Optional: what is done when this is done"]'), `${field} field`);
    await act(() => {
      input.value = field === "title" ? "Renamed milestone" : "";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(() => save.click());
    expect(spy.patchMilestone, "only reviewed milestone fields are sent")
      .toHaveBeenCalledExactlyOnceWith("m1", field === "title" ? { title: "Renamed milestone" } : { description: null });
    expect(stored).toMatchObject({
      title: field === "title" ? "Renamed milestone" : "Teammate title",
      description: field === "title" ? "Teammate notes" : null,
      dueDate: "2027-01-12", status: "closed",
    });
    expect(initiallyDisabled).toBe(true);
  } finally {
    spy.getMilestones.mockReset();
    spy.patchMilestone.mockReset();
  }
});

it("does not report an old empty check-in list while checking or after the refresh fails", async () => {
  const workspaces: MeWorkspace[] = [{ id: "ws_1", name: "Engineering", role: "admin", projects: [{ id: "p1", name: "Payments", role: "manager" }] }];
  const row = rollupProjects({ workspaces, tasks: [], meId: "u1", today: "2026-12-08", orgAdmin: true })[0]!;
  await act(() => render(h(ProjectSheet, { row, initialTab: "updates", tasks: [], today: "2026-12-08", onClose: () => {}, onChanged: async () => {} }), root));
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  await advance(0);
  expect(root.textContent).toContain("No check-ins yet");
  expect(button("Post the first check-in")).toBeDefined();
  let rejectRead!: (e: Error) => void;
  const held = new Promise<never>((_resolve, reject) => { rejectRead = reject; });
  spy.getUpdates.mockReturnValueOnce(held);
  try {
    await act(() => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["tasks"] } })); });
    expect(root.textContent, "Check-ins cannot confirm an old empty list during refresh").not.toContain("No check-ins yet");
    expect(button("Post the first check-in")).toBeUndefined();
    expect(root.querySelector('[aria-label="Loading"]')).not.toBeNull();
  } finally { await act(async () => { rejectRead(new Error("The check-in read failed")); await held.catch(() => undefined); }); }
  await advance(0);
  expect(root.textContent).toContain("The check-in read failed");
  expect(root.textContent).not.toContain("No check-ins yet");
  expect(button("Post the first check-in")).toBeUndefined();
  expect(button("Post check-in")).toBeDefined();

  spy.getUpdates.mockResolvedValueOnce([{ id: "check_1", title: "A teammate checked in", body: "Ready for review", createdAt: 1700000000000,
    authorId: "teammate", author: { name: "Teammate" } }]);
  const retry = button("Try again") ?? button("Retry");
  expect(retry).toBeDefined();
  await act(async () => { retry?.click(); });
  await advance(0);
  expect(root.querySelector('[aria-label="Check-ins for Payments"]')?.textContent).toContain("A teammate checked in");
  expect(root.textContent).not.toContain("No check-ins yet");
  expect(spy.getUpdates.mock.calls).toEqual([["p1"], ["p1"], ["p1"]]);
  expect(spy.postCheckIn).not.toHaveBeenCalled();
  expect(spy.deleteUpdate).not.toHaveBeenCalled();
});

it("posts a project check-in only once and locks its reviewed contents until the reply", async () => {
  const workspaces: MeWorkspace[] = [{ id:"ws_1", name:"Engineering", role:"admin", projects:[{ id:"p1", name:"Payments", role:"manager" }] }];
  const row = must(rollupProjects({ workspaces, tasks:[], meId:"u1", today:"2026-12-08", orgAdmin:true })[0], "row");
  let finish!: () => void;
  const gate = new Promise<void>(resolve => { finish = resolve; });
  spy.postCheckIn.mockReturnValue(gate);
  const onChanged = vi.fn(async () => {});
  await act(() => render(h(ProjectSheet, { row, initialTab:"updates", tasks:[], today:"2026-12-08", onClose:() => {}, onChanged }), root));
  const button = (label: string) => must([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label), `${label} button`);
  await advance(0);
  await act(() => button("Post the first check-in").click());
  const input = must(root.querySelector("textarea"), "input");
  await act(() => { input.value = "Finished the synthetic review."; input.dispatchEvent(new Event("input", { bubbles:true })); });
  try {
    await act(() => {
      const dialog = root.querySelector('[aria-modal="true"].dialog') ?? [...root.querySelectorAll('[role="dialog"]')].at(-1)!;
      const post = must([...dialog.querySelectorAll("button")].find(b => b.textContent?.trim() === "Post check-in"), "Post check-in button");
      post.click(); post.click();
    });
    expect(spy.postCheckIn.mock.calls).toEqual([["p1", { body:"Finished the synthetic review.", health:row.health }]]);
    expect(input.disabled).toBe(true);
  } finally { await act(async () => { finish(); await gate; }); }
  await advance(0);
  expect(onChanged).toHaveBeenCalledTimes(1);
});

it("posts the latest project health and check-in text when changes arrive before repaint", async () => {
  const row = rollupProjects({ workspaces: [{ id: "eng", name: "Engineering", role: "admin",
    projects: [{ id: "p1", name: "Release", role: "manager" }] }], tasks: [], meId: "u1", today: "2026-12-08", orgAdmin: true })[0];
  if (!row) throw new Error("Missing Release project");
  spy.postCheckIn.mockResolvedValue(undefined);
  await act(() => render(h(ProjectSheet, { row, initialTab: "updates", tasks: [], today: "2026-12-08",
    onClose: () => {}, onChanged: async () => {} }), root));
  await advance(0);
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  await act(() => button("Post the first check-in")?.click());
  const dialog = [...root.querySelectorAll('[role="dialog"]')].at(-1);
  const title = dialog?.querySelector<HTMLInputElement>('input');
  const body = dialog?.querySelector<HTMLTextAreaElement>('textarea');
  const atRisk = [...(dialog?.querySelectorAll<HTMLButtonElement>('[role="radio"]') ?? [])].find(b => /at risk/i.test(b.textContent ?? ""));
  if (!title || !body || !atRisk) throw new Error("Missing check-in controls");
  const type = (field: HTMLInputElement | HTMLTextAreaElement, text: string) => {
    field.value = text; field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  await act(() => type(body, "Earlier draft"));
  const post = [...(dialog?.querySelectorAll("button") ?? [])].find(b => b.textContent?.trim() === "Post check-in");
  if (!post || post.disabled || !post.isConnected) throw new Error("Missing enabled check-in button after editing");
  await act(async () => { atRisk.click(); type(title, "Release review"); type(body, "Current handoff details"); post.click(); });
  expect(spy.postCheckIn, root.textContent ?? "").toHaveBeenCalledExactlyOnceWith("p1", {
    health: "at_risk", title: "Release review", body: "Current handoff details",
  });
});

it("requires a fresh check-in after the sheet switches to another project", async () => {
  const sharedName = "Weekly review";
  const workspaces: MeWorkspace[] = [
    { id:"ws_1", name:"Engineering", role:"admin", projects:[{ id:"p1", name:sharedName, role:"manager" }] },
    { id:"ws_2", name:"Support", role:"admin", projects:[{ id:"p2", name:sharedName, role:"manager" }] },
  ];
  const rows = rollupProjects({ workspaces, tasks:[], meId:"u1", today:"2026-12-08", orgAdmin:true });
  const draw = (id: string) => act(() => render(h(ProjectSheet, { row:rows.find(row => row.projectId === id)!, initialTab:"updates",
    tasks:[], today:"2026-12-08", onClose:() => {}, onChanged:async () => {} }), root));
  const button = (label: string) => must([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label), `${label} button`);
  const begin = () => act(() => button("Post the first check-in").click());
  const fill = (value: string) => act(() => { const input = root.querySelector("textarea")!; input.value = value; input.dispatchEvent(new Event("input", { bubbles:true })); });
  await draw("p1"); await advance(0);
  await begin();
  await fill("Private draft for engineering");
  await draw("p2"); await advance(0);
  expect(root.textContent).not.toContain("Private draft for engineering");
  expect(root.querySelector("textarea")).toBeNull();
  expect(spy.postCheckIn).not.toHaveBeenCalled();
  await begin();
  expect(root.querySelector("textarea")?.value).toBe("");
  await fill("Fresh update for support");
  spy.postCheckIn.mockResolvedValue({});
  await act(() => { [...root.querySelectorAll('[role="dialog"]')].at(-1)!.querySelector<HTMLButtonElement>("button.primary")!.click(); });
  expect(spy.postCheckIn).toHaveBeenCalledExactlyOnceWith("p2", expect.objectContaining({ body:"Fresh update for support" }));
});

it.skipIf(!process.env.MINI_P196_URL)("keeps a delayed check-in on its disposable Portal project", async () => {
  vi.useRealTimers();
  const base = new URL(process.env.MINI_P196_URL!);
  expect(base.origin).toBe(`http://127.0.0.1:${base.port}`);
  expect(base.pathname).toBe("/portal/v1");
  const { MINI_P196_ADMIN:admin, MINI_P196_ENG:eng, MINI_P196_SUPPORT:support,
    MINI_P196_PROJECT:primary, MINI_P196_OTHER:secondary } = process.env;
  if (!admin || !eng || !support || !primary || !secondary) throw new Error("Missing disposable Portal fixture values");
  const rows = rollupProjects({ workspaces:[
    { id:eng, name:"Engineering", role:"admin", projects:[{ id:primary, name:"Mini 1.4", role:"manager" }] },
    { id:support, name:"Support", role:"admin", projects:[{ id:secondary, name:"Mini 1.4", role:"manager" }] },
  ], tasks:[], meId:"u1", today:"2026-12-08", orgAdmin:true });
  const update = "One recorded synthetic check-in";
  let release!: () => void;
  let committed = false;
  const gate = new Promise<void>(resolve => { release = resolve; });
  spy.postCheckIn.mockImplementation(async (id: string, body: Record<string, unknown>) => {
    const response = await fetch(`${base.href}/projects/${encodeURIComponent(id)}/updates`, {
      method:"POST", headers:{ Authorization:`Bearer ${admin}`, "Content-Type":"application/json" },
      body:JSON.stringify({ ...body, syncProjectHealth:false }), signal:AbortSignal.timeout(3000),
    });
    if (!response.ok) throw new Error(`Check-in fixture returned ${response.status}`);
    committed = true;
    await gate;
    throw new Error("Simulated missing confirmation");
  });
  const draw = (id: string) => act(() => render(h(ProjectSheet, { row:rows.find(row => row.projectId === id)!,
    initialTab:"updates", tasks:[], today:"2026-12-08", onClose:() => {}, onChanged:async () => {} }), root));
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  const begin = async () => {
    await vi.waitFor(() => expect(button("Post the first check-in")).toBeTruthy());
    await act(() => button("Post the first check-in")!.click());
  };
  const fill = (value: string) => act(() => {
    const input = root.querySelector("textarea")!;
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles:true }));
  });
  try {
    await draw(secondary);
    await begin();
    await fill("Private draft for support");
    await draw(primary);
    expect(root.querySelector("textarea")).toBeNull();
    await begin();
    expect(root.querySelector("textarea")?.value).toBe("");
    await fill(update);
    await act(() => {
      const post = [...root.querySelectorAll('[role="dialog"]')].at(-1)!.querySelector<HTMLButtonElement>("button.primary")!;
      post.click();
      post.click();
    });
    await vi.waitFor(() => expect(committed).toBe(true));
    expect(root.querySelector("textarea")?.disabled).toBe(true);
    await act(async () => { release(); await gate; });
    await vi.waitFor(() => expect(root.querySelector("textarea")?.disabled).toBe(false));
    expect(root.querySelector("textarea")?.value).toBe(update);
    expect(root.textContent).toContain("Portal did not confirm this check-in");
    const followUp = () => [...root.querySelectorAll('[role="dialog"]')].at(-1)!;
    expect(followUp().querySelector<HTMLButtonElement>("button.primary")?.disabled).toBe(true);
    spy.getUpdates.mockImplementation(async (id?: string) => {
      const response = await fetch(`${base.href}/projects/${encodeURIComponent(id!)}/updates`, {
        headers:{ Authorization:`Bearer ${admin}` }, signal:AbortSignal.timeout(3000),
      });
      if (!response.ok) throw new Error(`Check-in lookup returned ${response.status}`);
      return (await response.json()).updates;
    });
    await act(async () => { button("Check recent posts")!.click(); });
    await vi.waitFor(() => expect(followUp().querySelector("ul")?.textContent).toContain(update));
    expect(spy.getUpdates.mock.calls.at(-1)).toEqual([primary]);
    expect(spy.postCheckIn).toHaveBeenCalledExactlyOnceWith(primary, expect.objectContaining({ body:update }));
  } finally { release(); }
});

it.each(["updates", "milestones"] as const)("cancels the old %s delete when the project changes", async (tab) => {
  const rows = rollupProjects({ workspaces:[
    { id:"eng", name:"Engineering", role:"admin", projects:[{ id:"p1", name:"Release", role:"manager" }] },
    { id:"support", name:"Support", role:"admin", projects:[{ id:"p2", name:"Release", role:"manager" }] },
  ], tasks:[], meId:"u1", today:"2026-12-08", orgAdmin:true });
  spy.getUpdates.mockImplementation(async (projectId?: string) => [{ id:`update-${projectId}`, author:{ id:"u1", name:"Uma" }, body:"Update", health:"on_track", createdAt:Date.now() }]);
  spy.getMilestones.mockImplementation(async (projectId?: string) => [{ id:`milestone-${projectId}`, title:"Milestone", status:"open", totalTasks:0, doneTasks:0 }]);
  const remove = tab === "updates" ? spy.deleteUpdate : spy.deleteMilestone;
  remove.mockResolvedValue(undefined);
  const draw = async (projectId: string) => {
    await act(() => render(h("div", {}, h(ProjectSheet, { row:rows.find(r => r.projectId === projectId)!,
      initialTab:tab, tasks:[], today:"2026-12-08", onClose:() => {}, onChanged:async () => {} }), h(ConfirmHost, {})), root));
    await advance(0);
  };
  const choose = () => tab === "updates" ? act(() => root.querySelector<HTMLButtonElement>('button[aria-label^="Delete "]')!.click())
    : pick("More for Milestone", "Delete");
  const confirm = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === (tab === "updates" ? "Delete check-in" : "Delete milestone"));
  await draw("p1");
  try {
    await choose();
    expect(confirm()).toBeTruthy();
    await draw("p2");
    expect(confirm()).toBeUndefined();
    expect(remove).not.toHaveBeenCalled();

    await choose();
    expect(confirm()).toBeTruthy();
    await act(() => confirm()!.click());
    expect(remove).toHaveBeenCalledExactlyOnceWith(tab === "updates" ? "update-p2" : "milestone-p2");
  } finally {
    const cancel = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Cancel");
    if (cancel) await act(() => cancel.click());
  }
});


it("keeps a check-in draft from being resent before checking after an unconfirmed reply", async () => {
  const row = rollupProjects({ workspaces:[{ id:"eng", name:"Engineering", role:"admin",
    projects:[{ id:"p1", name:"Release", role:"manager" }] }], tasks:[], meId:"u1", today:"2026-12-08", orgAdmin:true })[0]!;
  spy.postCheckIn.mockRejectedValue(new Error("No reply"));
  await act(() => render(h(ProjectSheet, { row, initialTab:"updates", tasks:[], today:"2026-12-08",
    onClose:() => {}, onChanged:async () => {} }), root));
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  await advance(0);
  await act(() => button("Post the first check-in")!.click());
  const dialog = () => [...root.querySelectorAll('[role="dialog"]')].at(-1)!;
  const input = dialog().querySelector("textarea")!;
  await act(() => { input.value = "My draft"; input.dispatchEvent(new Event("input", { bubbles:true })); });
  await act(async () => { dialog().querySelector<HTMLButtonElement>("button.primary")!.click(); });
  await advance(0);
  expect(dialog().textContent).toContain("Portal did not confirm this check-in");
  expect(input.value).toBe("My draft");
  expect(dialog().querySelector<HTMLButtonElement>("button.primary")?.disabled).toBe(true);
  spy.getUpdates.mockRejectedValueOnce(new Error("Connection unavailable"));
  await act(async () => { button("Check recent posts")!.click(); });
  await advance(0);
  expect(dialog().textContent).toContain("Could not load recent check-ins");
  expect(dialog().querySelector<HTMLButtonElement>("button.primary")?.disabled).toBe(true);
  await act(async () => { button("Check recent posts")!.click(); });
  await advance(0);
  expect(dialog().textContent).toContain("That doesn't prove this post wasn't recorded");
  expect(button("Post again")?.disabled).toBe(false);
  expect(spy.postCheckIn).toHaveBeenCalledTimes(1);
});

it("checks Portal directly rather than replaying the cached check-in list after a lost post reply", async () => {
  const { setAccount, clearPortalGetCache } = await import("./portal");
  const row = rollupProjects({ workspaces: [{ id: "eng", name: "Engineering", role: "admin",
    projects: [{ id: "p1", name: "Release", role: "manager" }] }], tasks: [], meId: "u1", today: "2026-12-08", orgAdmin: true })[0]!;
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  let recorded = false;
  spy.useRealUpdates = true;
  clearPortalGetCache("acct");
  setAccount("acct");
  spy.wire.mockImplementation(async (_account, _method, path) => {
    expect(path).toMatch(/^\/projects\/p1\/updates\?limit=(50|3)$/);
    return { updates: recorded ? [{ id: "saved", body: "Shared release status", health: "on_track", createdAt: Date.now() }] : [] };
  });
  spy.postCheckIn.mockImplementationOnce(async () => { recorded = true; throw new Error("Response lost"); });
  try {
    await act(() => render(h(ProjectSheet, { row, initialTab: "updates", tasks: [], today: "2026-12-08",
      onClose: () => {}, onChanged: async () => {} }), root));
    await advance(0);
    expect(spy.wire.mock.calls).toEqual([["acct", "GET", "/projects/p1/updates?limit=50", undefined]]);
    await act(() => button("Post the first check-in")?.click());
    const input = root.querySelector("textarea")!;
    await act(() => { input.value = "Shared release status"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => [...root.querySelectorAll('[role="dialog"]')].at(-1)?.querySelector<HTMLButtonElement>("button.primary")?.click());
    await advance(0);
    expect(root.textContent).toContain("Portal did not confirm this check-in");
    await act(async () => button("Check recent posts")?.click());
    await advance(0);
    expect(spy.wire.mock.calls.at(-1)).toEqual(["acct", "GET", "/projects/p1/updates?limit=3", undefined]);
    expect(root.querySelector('[aria-label="Recent check-ins"]')?.textContent).toContain("Shared release status");
    expect(input.value).toBe("Shared release status");
    expect(spy.postCheckIn).toHaveBeenCalledTimes(1);
  } finally {
    spy.useRealUpdates = false;
    spy.wire.mockReset();
    clearPortalGetCache("acct");
    setAccount("");
  }
});

it("keeps the selected project tab consistent when Access is unavailable", async () => {
  const workspaces: MeWorkspace[] = [{ id: "ws_1", name: "Engineering", role: "admin",
    projects: [{ id: "p1", name: "Payments", role: "manager" }] }];
  const row = rollupProjects({ workspaces, tasks: [], meId: "u1", today: "2026-12-08", orgAdmin: true })[0];
  if (!row) throw new Error("Missing project");
  const show = (manages: boolean, initialTab?: string) => act(() => render(h(ProjectSheet, {
    row: { ...row, manages }, initialTab, tasks: [], today: "2026-12-08", onClose: () => {}, onChanged: async () => {},
  }), root));
  const access = () => root.querySelector('[aria-label="Fixture access editor"]');
  const overview = () => [...root.querySelectorAll('[role="tab"]')].find(b => b.textContent?.trim() === "Overview");
  await show(false, "access");
  expect(access()).toBeNull();
  await show(true);
  const accessTab = () => [...root.querySelectorAll('[role="tab"]')].find(b => b.textContent?.trim() === "Access");
  // Access is a tab only while it is open; the sheet's "More" menu opens it.
  expect(accessTab()).toBeUndefined();
  await pick("More for Payments", "Who has access");
  expect(access()).not.toBeNull();
  expect(accessTab()?.getAttribute("aria-selected")).toBe("true");
  await show(false);
  expect(access()).toBeNull();
  expect(overview()?.getAttribute("aria-selected")).toBe("true");
});

it.each(["title", "body"] as const)("posts only the final composed check-in %s", async field => {
  const row = rollupProjects({ workspaces: [{ id: "eng", name: "Engineering", role: "admin",
    projects: [{ id: "p1", name: "Release", role: "manager" }] }], tasks: [], meId: "u1", today: "2026-12-08", orgAdmin: true })[0];
  if (!row) throw new Error("Missing project");
  spy.postCheckIn.mockReset().mockResolvedValue(undefined);
  await act(() => render(h(ProjectSheet, { row, initialTab: "updates", tasks: [], today: "2026-12-08",
    onClose: () => {}, onChanged: async () => {} }), root));
  await advance(0);
  const first = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Post the first check-in");
  if (!first) throw new Error("Missing check-in opener");
  await act(() => { first.click(); });
  const dialog = [...root.querySelectorAll('[role="dialog"]')].at(-1);
  const target = dialog?.querySelector<HTMLInputElement | HTMLTextAreaElement>(field === "title" ? 'input[placeholder^="Optional"]' : "textarea");
  const body = dialog?.querySelector("textarea");
  const post = dialog?.querySelector<HTMLButtonElement>("button.primary");
  if (!target || !body || !post) throw new Error("Missing check-in controls");
  await act(() => {
    body.value = "Initial progress";
    body.dispatchEvent(new Event("input", { bubbles: true }));
    target.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    target.value = "sekkei";
    target.dispatchEvent(new Event("input", { bubbles: true }));
    post.click();
  });
  expect(spy.postCheckIn).not.toHaveBeenCalled();
  expect(post.disabled).toBe(true);
  await act(() => {
    target.value = "設計を完了";
    target.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
  });
  await act(async () => { post.click(); post.click(); });
  expect(spy.postCheckIn).toHaveBeenCalledExactlyOnceWith("p1", expect.objectContaining({ [field]: "設計を完了" }));
});

it("adds a milestone only after its name finishes composing", async () => {
  const row = rollupProjects({ workspaces: (session as { org: { workspaces: MeWorkspace[] } }).org.workspaces, meId: "u1", tasks: [],
    today: "2026-12-08", orgAdmin: true }).find(r => r.projectId === "p1");
  if (!row) throw new Error("Missing project fixture");
  spy.createMilestone.mockResolvedValue(undefined);
  await act(() => render(h(ProjectSheet, { row, initialTab: "milestones", tasks: [], today: "2026-12-08", onClose: () => {}, onChanged: async () => {} }), root));
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  await vi.waitFor(() => expect(button("New milestone")).toBeTruthy());
  await act(() => button("New milestone")?.click());
  const field = root.querySelector<HTMLInputElement>('input[placeholder="Beta"]');
  const add = button("Add milestone");
  if (!field || !add) throw new Error("Missing milestone editor");
  await act(() => {
    field.dispatchEvent(new Event("compositionstart", { bubbles: true }));
    field.value = "設";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    add.click();
  });
  expect(spy.createMilestone).not.toHaveBeenCalled();
  await act(() => {
    field.value = "設計完了";
    field.dispatchEvent(new Event("compositionend", { bubbles: true }));
    add.click();
    add.click();
  });
  expect(spy.createMilestone).toHaveBeenCalledExactlyOnceWith("p1", { title: "設計完了" });
});

it("closes a milestone once per deliberate action despite rapid repeat clicks", async () => {
  const workspace = (session as { org: { workspaces: MeWorkspace[] } }).org.workspaces;
  const row = rollupProjects({ workspaces: workspace, meId: "u1", tasks: [], today: "2026-12-08", orgAdmin: true }).find(r => r.projectId === "p1");
  if (!row) throw new Error("Missing project fixture");
  const milestone = { id: "checkpoint", title: "Design review", status: "open", totalTasks: 0, doneTasks: 0 };
  spy.getMilestones.mockResolvedValueOnce([milestone]).mockResolvedValueOnce([{ ...milestone, status: "closed" }]).mockResolvedValueOnce([milestone]);
  spy.patchMilestone.mockResolvedValue(undefined);
  await act(() => render(h(ProjectSheet, { row, initialTab: "milestones", tasks: [], today: "2026-12-08", onClose: () => {}, onChanged: async () => {} }), root));
  const action = (label: string) => [...root.querySelectorAll<HTMLButtonElement>('ul[aria-label="Milestones for Payments"] button')].find(b => b.textContent?.trim() === label);
  await vi.waitFor(() => expect(action("Close")?.disabled).toBe(false));
  await act(() => { action("Close")?.click(); action("Close")?.click(); });
  expect(spy.patchMilestone).toHaveBeenCalledExactlyOnceWith("checkpoint", { status: "closed" });
  await vi.waitFor(() => expect(action("Reopen")?.disabled).toBe(false));
  await act(() => action("Reopen")?.click());
  expect(spy.patchMilestone.mock.calls).toEqual([["checkpoint", { status: "closed" }], ["checkpoint", { status: "open" }]]);
});

it("waits for a composed project description before saving shared metadata", async () => {
  const workspaces: MeWorkspace[] = [{ id: "ws_1", name: "Engineering", role: "admin", projects: [{ id: "p1", name: "Payments", role: "manager" }] }];
  const row = rollupProjects({ workspaces, tasks: [], meId: "u1", today: "2026-12-08", orgAdmin: true })[0];
  if (!row) throw new Error("Missing project");
  const button = (label: string) => {
    const found = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    if (!found) throw new Error(`Missing ${label}`);
    return found;
  };
  await act(() => render(h(ProjectSheet, { row, initialTab: "overview", tasks: [], today: "2026-12-08", onClose: () => {}, onChanged: async () => {} }), root));
  await pick("More for Payments", "Edit project");
  const field = root.querySelector<HTMLTextAreaElement>('textarea[placeholder="What this project delivers and for whom"]');
  if (!field) throw new Error("Missing project description");
  const input = (description: string) => { field.value = description; field.dispatchEvent(new Event("input", { bubbles: true })); };
  await act(() => input("Draft before composition"));
  const save = button("Save project");
  await act(() => {
    field.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    input("設");
    save.click();
  });
  expect(spy.patchProject).not.toHaveBeenCalled();
  expect(save.disabled).toBe(true);
  await act(() => {
    field.value = "設計を確認済み";
    field.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
  });
  await act(() => { save.click(); save.click(); });
  expect(spy.patchProject).toHaveBeenCalledExactlyOnceWith("p1", { description: "設計を確認済み" });
});

it("adds a milestone only after its description finishes composing", async () => {
  const row = rollupProjects({ workspaces: (session as { org: { workspaces: MeWorkspace[] } }).org.workspaces, meId: "u1", tasks: [],
    today: "2026-12-08", orgAdmin: true }).find(r => r.projectId === "p1");
  if (!row) throw new Error("Missing project fixture");
  spy.createMilestone.mockResolvedValue(undefined);
  await act(() => render(h(ProjectSheet, { row, initialTab: "milestones", tasks: [], today: "2026-12-08", onClose: () => {}, onChanged: async () => {} }), root));
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  await vi.waitFor(() => expect(button("New milestone")).toBeTruthy());
  await act(() => button("New milestone")?.click());
  const name = root.querySelector<HTMLInputElement>('input[placeholder="Beta"]');
  const field = root.querySelector<HTMLTextAreaElement>('textarea[placeholder="Optional: what is done when this is done"]');
  const add = button("Add milestone");
  if (!name || !field || !add) throw new Error("Missing milestone editor");
  await act(() => {
    name.value = "Design review";
    name.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() => {
    field.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    field.value = "確";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    add.click();
  });
  expect(spy.createMilestone).not.toHaveBeenCalled();
  expect(add.disabled).toBe(true);
  await act(() => {
    field.value = "確認をお願いします";
    field.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
  });
  await act(() => { add.click(); add.click(); });
  expect(spy.createMilestone).toHaveBeenCalledExactlyOnceWith("p1", { title: "Design review", description: "確認をお願いします" });
});

it.each(["new", "existing"] as const)("keeps an unsaved %s milestone on incidental close", async kind => {
  const workspaces: MeWorkspace[] = [{ id: "ws_1", name: "Studio", role: "admin", projects: [{ id: "p1", name: "Planning", role: "manager" }] }];
  const today = "2026-12-08";
  const row = rollupProjects({ workspaces, tasks: [], meId: "u1", today, orgAdmin: true }).find(r => r.projectId === "p1");
  if (!row) throw new Error("Missing milestone project");
  spy.getMilestones.mockResolvedValue([{ id: "checkpoint", title: "Design review", status: "open", totalTasks: 0, doneTasks: 0 }]);
  await act(() => render(h(ProjectSheet, { row, initialTab: "milestones", tasks: [], today, onClose: () => {}, onChanged: async () => {} }), root));
  const editor = () => [...root.querySelectorAll('[role="dialog"]')].find(el => el.getAttribute("aria-label") === (kind === "new" ? "New milestone in Planning" : "Edit Design review"));
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  const opener = () => kind === "new" ? button("New milestone") : root.querySelector<HTMLButtonElement>('button[aria-label="More for Design review"]');
  const scrim = () => editor()?.previousElementSibling as HTMLElement | null;
  await vi.waitFor(() => expect(opener()).toBeTruthy());
  if (kind === "new") await act(() => { opener()?.click(); });
  else await pick("More for Design review", "Edit");
  const name = editor()?.querySelector<HTMLInputElement>('input[placeholder="Beta"]');
  const backdrop = scrim();
  const close = editor()?.querySelector<HTMLButtonElement>('button[aria-label="Close"]');
  if (!name || !backdrop?.classList.contains("mini-scrim") || !close) throw new Error("Missing milestone controls");
  const draft = kind === "new" ? "Unsent date plan" : "";
  await act(() => {
    name.value = draft;
    name.dispatchEvent(new Event("input", { bubbles: true }));
    backdrop.click();
  });
  expect(editor()?.querySelector('input[placeholder="Beta"]')).toBe(name);
  expect(editor()?.querySelector('[role="status"]')?.textContent).toContain("Unsaved milestone changes");
  expect(name.value).toBe(draft);
  await act(() => { close.click(); });
  await act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(editor()?.querySelector('input[placeholder="Beta"]')).toBe(name);
  await act(() => { button("Cancel")?.click(); });
  expect(editor()).toBeUndefined();
  if (kind === "new") await act(() => { opener()?.click(); });
  else await pick("More for Design review", "Edit");
  expect(editor()?.querySelector<HTMLInputElement>('input[placeholder="Beta"]')?.value).toBe(kind === "new" ? "" : "Design review");
  await act(() => { scrim()?.click(); });
  expect(editor()).toBeUndefined();
  expect(spy.createMilestone).not.toHaveBeenCalled();
  expect(spy.patchMilestone).not.toHaveBeenCalled();
  expect(spy.deleteMilestone).not.toHaveBeenCalled();
});

it.each([false, true])("does not incidentally dismiss a project metadata draft (composing: %s)", async composing => {
  const workspaces: MeWorkspace[] = [{ id: "ws_1", name: "Engineering", role: "admin", projects: [{ id: "p1", name: "Payments", role: "manager" }] }];
  const row = rollupProjects({ workspaces, tasks: [], meId: "u1", today: "2026-12-08", orgAdmin: true })[0];
  if (!row) throw new Error("Missing project");
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  const editor = () => root.querySelector('[role="dialog"][aria-label="Edit Payments"]');
  const field = () => editor()?.querySelector<HTMLTextAreaElement>("textarea");
  await act(() => render(h(ProjectSheet, { row, initialTab: "overview", tasks: [], today: "2026-12-08", onClose: () => {}, onChanged: async () => {} }), root));
  await pick("More for Payments", "Edit project");
  const input = field();
  const scrim = editor()?.previousElementSibling;
  if (!input || !(scrim instanceof HTMLElement) || !scrim.classList.contains("mini-scrim")) throw new Error("Missing editor controls");
  const text = composing ? "設計" : "New private description";
  await act(() => {
    if (composing) input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    input.value = text;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    scrim.click();
  });
  expect(field()).toBe(input);
  expect(input.value).toBe(text);
  expect(editor()?.querySelector('[role="status"]')?.textContent).toContain("Unsaved project changes");
  await act(() => editor()?.querySelector<HTMLButtonElement>('button[aria-label="Close"]')?.click());
  await act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(field()).toBe(input);
  expect(input.value).toBe(text);
  await act(() => button("Cancel")?.click());
  expect(editor()).toBeNull();
  await pick("More for Payments", "Edit project");
  expect(field()?.value).toBe("");
  await act(() => editor()?.querySelector<HTMLButtonElement>('button[aria-label="Close"]')?.click());
  expect(editor()).toBeNull();
  expect(spy.patchProject).not.toHaveBeenCalled();
});

it("keeps a private project check-in draft after accidental dismissal", async () => {
  const row = rollupProjects({ workspaces:[{ id:"eng", name:"Engineering", role:"admin",
    projects:[{ id:"p1", name:"Release", role:"manager" }] }], tasks:[], meId:"u1", today:"2026-12-08", orgAdmin:true })[0]!;
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  const editor = () => root.querySelector('[role="dialog"][aria-label="Check in on Release"]');
  await act(() => render(h(ProjectSheet, { row, initialTab:"updates", tasks:[], today:"2026-12-08",
    onClose:() => {}, onChanged:async () => {} }), root));
  await advance(0);
  await act(() => button("Post the first check-in")?.click());
  const field = editor()?.querySelector("textarea");
  const scrim = editor()?.previousElementSibling;
  if (!field || !(scrim instanceof HTMLElement)) throw new Error("Missing check-in draft controls");
  await act(() => {
    field.value = "Keep these private release notes.";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    scrim.click();
  });
  expect(editor()?.querySelector("textarea")).toBe(field);
  expect(editor()?.querySelector('[role="status"]')?.textContent).toContain("Unsaved check-in");
  await act(() => editor()?.querySelector<HTMLButtonElement>('button[aria-label="Close"]')?.click());
  await act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(field.value).toBe("Keep these private release notes.");
  expect(editor()?.querySelector("textarea")).toBe(field);
  await act(() => button("Cancel")?.click());
  expect(editor()).toBeNull();
  await act(() => button("Post the first check-in")?.click());
  await act(() => editor()?.querySelector<HTMLButtonElement>('button[aria-label="Close"]')?.click());
  expect(editor()).toBeNull();
  expect(spy.postCheckIn).not.toHaveBeenCalled();
});

it("keeps one primary in the Projects head and one calm action on each card", async () => {
  spy.orgTasks.mockResolvedValueOnce([
    { id: "t1", workspaceId: "ws_1", projectId: "p1", title: "Late and waiting", due: "2020-01-01", blockedBy: ["t9"], assignee: "user:u1" },
  ] as never);
  await act(async () => { render(h(Projects, {}), root); });
  await advance(0);
  const card = must(root.querySelector('article[aria-label="Payments"]'), "Payments card");
  // The board is a normal button and there is no "Details" button: the name opens the details.
  expect(card.querySelector("button.primary")).toBeNull();
  expect([...card.querySelectorAll("button")].map(b => b.textContent?.trim())).not.toContain("Details");
  expect(card.querySelector('button[title="Details"]')?.textContent).toContain("Payments");
  // The most pressing pills, without the person's role (the sheet's sub line says it).
  expect(card.textContent).toContain("1 overdue task");
  expect(card.textContent).toContain("1 blocked");
  expect(card.textContent).toContain("1 yours");
  expect(card.textContent).not.toContain("Org admin");
  // The other counts show because they are above zero.
  expect(root.querySelector(".portal-stats")?.textContent).toContain("Overdue");
  expect(root.querySelector(".portal-stats")?.textContent).toContain("Assigned to you");
  // "New project" is the page's one primary; importing is one menu away.
  const primaries = [...root.querySelectorAll<HTMLButtonElement>("button.primary")].map(b => b.textContent?.trim());
  expect(primaries).toEqual(["New project"]);
  expect([...root.querySelectorAll("button")].map(b => b.textContent?.trim())).not.toContain("Import project");
  await pick("More actions", "Import project…");
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
});
