// @vitest-environment happy-dom
// Typing in the project search filters the list once, 250 ms after the last keystroke, not on every keystroke.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const spy = vi.hoisted(() => ({ filterRows: vi.fn(), postCheckIn:vi.fn() }));
vi.mock("./projects", async (orig) => {
  const real = await orig<typeof import("./projects")>();
  spy.filterRows.mockImplementation(real.filterRows);
  return { ...real, filterRows: spy.filterRows };
});
vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  orgTasks: async () => [], projects: async () => [], projectSummaries: async () => null,
  projectUpdates:async () => [], postProjectUpdate:spy.postCheckIn,
}));
vi.mock("./session", async (orig) => ({
  ...(await orig<typeof import("./session")>()),
  useSession: () => session,
}));
const session = {
  account: "acct", isAdmin: true, role: "owner", nav: { section: "projects", params: {} }, me: { user: { id: "u1", name: "Uma", email: "u@x.test" } },
  org: { id: "org_1", name: "Acme", role: "owner", workspaces: [{ id: "ws_1", name: "Engineering", projects: [{ id: "p1", name: "Payments" }, { id: "p2", name: "Search" }] }] },
  badges: { approvals: 0, catalog: 0, devices: 0, members: 0, invited: 0 }, go: () => {},
} as never;

const { Projects } = await import("./sections/Projects");
const { ProjectSheet } = await import("./sections/ProjectSheet");
const { rollupProjects } = await import("./projects");
import type { MeWorkspace } from "./types";
const root = document.createElement("div");
document.body.append(root);
const advance = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const type = async (value: string) => {
  const input = root.querySelector<HTMLInputElement>('input[type="search"]');
  if (!input) throw new Error("no search box");
  await act(async () => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
};

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { render(null, root); vi.useRealTimers(); vi.clearAllMocks(); });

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


it("posts a project check-in only once and locks its reviewed contents until the reply", async () => {
  const workspaces: MeWorkspace[] = [{ id:"ws_1", name:"Engineering", role:"admin", projects:[{ id:"p1", name:"Payments", role:"manager" }] }];
  const row = rollupProjects({ workspaces, tasks:[], meId:"u1", today:"2026-12-08", orgAdmin:true })[0]!;
  let finish!: () => void;
  const gate = new Promise<void>(resolve => { finish = resolve; });
  spy.postCheckIn.mockReturnValue(gate);
  const onChanged = vi.fn(async () => {});
  await act(() => render(h(ProjectSheet, { row, initialTab:"updates", tasks:[], today:"2026-12-08", onClose:() => {}, onChanged }), root));
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label)!;
  await advance(0);
  await act(() => button("Post the first check-in").click());
  const input = root.querySelector("textarea")!;
  await act(() => { input.value = "Finished the synthetic review."; input.dispatchEvent(new Event("input", { bubbles:true })); });
  try {
    await act(() => {
      const dialog = root.querySelector('[aria-modal="true"].dialog') ?? [...root.querySelectorAll('[role="dialog"]')].at(-1)!;
      const post = [...dialog.querySelectorAll("button")].find(b => b.textContent?.trim() === "Post check-in")!;
      post.click(); post.click();
    });
    expect(spy.postCheckIn.mock.calls).toEqual([["p1", { body:"Finished the synthetic review.", health:row.health }]]);
    expect(input.disabled).toBe(true);
  } finally { await act(async () => { finish(); await gate; }); }
  await advance(0);
  expect(onChanged).toHaveBeenCalledTimes(1);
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
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label)!;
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
