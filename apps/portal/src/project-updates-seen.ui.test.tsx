// @vitest-environment happy-dom
// CR P34-1: the project's Check-ins list records a view of each check-in it shows (POST /project-updates/{id}/seen),
// once per check-in, skipping the reader's own, and a failed record never shows an error to the person.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const spy = vi.hoisted(() => ({ getUpdates: vi.fn(async (_project?: string): Promise<unknown[]> => []), seen: vi.fn(async (_id: string): Promise<unknown> => ({ recorded: true })) }));
vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  projectUpdates: (project: string) => spy.getUpdates(project),
  markProjectUpdateSeen: (id: string) => spy.seen(id),
}));
vi.mock("./session", async (orig) => ({
  ...(await orig<typeof import("./session")>()),
  useSession: () => session,
}));
vi.mock("./sections/ProjectAccess", () => ({ ProjectAccess: () => h("section", { "aria-label": "Fixture access editor" }) }));
const session = {
  account: "acct", people: [], isAdmin: true, role: "owner", nav: { section: "projects", params: {} }, me: { user: { id: "u1", name: "Uma", email: "u@x.test" } },
  org: { id: "org_1", name: "Acme", role: "owner", workspaces: [{ id: "ws_1", name: "Engineering", projects: [{ id: "p1", name: "Payments" }] }] },
  badges: { approvals: 0, catalog: 0, devices: 0, members: 0, invited: 0 }, go: () => {}, nameOf: (id: string) => id,
} as never;

const { ProjectSheet } = await import("./sections/ProjectSheet");
const { rollupProjects } = await import("./projects");
import type { MeWorkspace } from "./types";

const root = document.createElement("div");
document.body.append(root);
const workspaces: MeWorkspace[] = [{ id: "ws_1", name: "Engineering", role: "admin", projects: [{ id: "p1", name: "Payments", role: "member" }] }];
const [row] = rollupProjects({ workspaces, tasks: [], meId: "u1", today: "2026-12-16", orgAdmin: true });
if (!row) throw new Error("missing project row");
const update = (id: string, authorId: string, title: string) => ({ id, title, body: `${title} body`, health: "on_track", createdAt: 1700000000000, authorId, author: { name: authorId } });
const show = () => act(() => render(h(ProjectSheet, { row, initialTab: "updates", tasks: [], today: "2026-12-16", onClose: () => {}, onChanged: async () => {} }), root));
const advance = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const refetch = () => act(() => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["tasks"] } })); });
const list = () => root.querySelector('[aria-label="Check-ins for Payments"]');

beforeEach(() => { vi.useFakeTimers(); spy.seen.mockResolvedValue({ recorded: true }); });
afterEach(() => { render(null, root); vi.useRealTimers(); vi.clearAllMocks(); });

it("records each shown check-in once, skips the reader's own, and does not record again on a re-render or refetch", async () => {
  spy.getUpdates.mockResolvedValue([update("pu_1", "teammate", "Digest week 50"), update("pu_2", "lead", "Shipped search"), update("pu_mine", "u1", "My own check-in")]);
  await show();
  await advance(0);
  expect(list()?.textContent).toContain("Digest week 50");
  expect(spy.seen.mock.calls).toEqual([["pu_1"], ["pu_2"]]);

  await show();
  await advance(0);
  await refetch();
  await advance(0);
  expect(spy.getUpdates.mock.calls.length).toBeGreaterThan(1);
  expect(spy.seen.mock.calls).toEqual([["pu_1"], ["pu_2"]]);

  // A new check-in that arrives on a later read is recorded, and only it.
  spy.getUpdates.mockResolvedValue([update("pu_3", "teammate", "Digest week 51"), update("pu_1", "teammate", "Digest week 50"), update("pu_2", "lead", "Shipped search")]);
  await refetch();
  await advance(0);
  expect(list()?.textContent).toContain("Digest week 51");
  expect(spy.seen.mock.calls).toEqual([["pu_1"], ["pu_2"], ["pu_3"]]);
});

it("keeps the page working and says nothing when recording a view fails", async () => {
  spy.getUpdates.mockResolvedValue([update("pu_1", "teammate", "Digest week 50")]);
  spy.seen.mockRejectedValue(new Error("Fixture seen offline"));
  await show();
  await advance(0);
  expect(spy.seen.mock.calls).toEqual([["pu_1"]]);
  expect(list()?.textContent).toContain("Digest week 50");
  expect(document.body.textContent).not.toContain("Fixture seen offline");
  expect(root.querySelector('[role="alert"]')).toBeNull();
  expect([...root.querySelectorAll("button")].some(b => b.textContent?.trim() === "Post check-in")).toBe(true);
});
