// @vitest-environment happy-dom
// The team's own words in a project's check-ins: marked while the project is in the workspace in front, whose words they are.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";

const spy = vi.hoisted(() => ({ getUpdates: vi.fn(async (_project?: string): Promise<unknown[]> => []), seen: vi.fn(async (_id: string): Promise<unknown> => ({ recorded: true })) }));
vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  projectUpdates: (project: string) => spy.getUpdates(project),
  markProjectUpdateSeen: (id: string) => spy.seen(id),
}));
const words = vi.hoisted(() => ({ workspace: "acct/ws_1", open: vi.fn() }));
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini: { on: () => () => {}, get context() { return { account: "acct", org: "org_1", workspace: words.workspace }; },
  words: { list: () => [{ id: "w:1", word: "NPI", means: "New product introduction" }], onChange: () => () => {}, open: words.open } } }));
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

afterEach(() => { act(() => render(null, root)); });
const marks = async () => { spy.getUpdates.mockResolvedValue([{ ...update("pu_1", "teammate", "Week 50"), body: "The NPI slipped" }]); await show(); await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); return [...root.querySelectorAll<HTMLElement>(".portal-prose .mini-word")]; };

it("marks a word, and a press opens the list at it", async () => {
  const [word, ...more] = await marks();
  expect([word?.textContent, more.length]).toEqual(["NPI", 0]);
  await act(() => word?.click());
  expect(words.open).toHaveBeenCalledWith("NPI");
});
it("marks nothing in a project of another workspace", async () => {
  words.workspace = "acct/ws_2";
  expect(await marks()).toEqual([]);
  expect(root.querySelector(".portal-prose")?.textContent).toBe("The NPI slipped");
});
it("draws the parts of a check-in from Check-ins as headings and lists, words marked", async () => {
  words.workspace = "acct/ws_1";
  spy.getUpdates.mockResolvedValue([{ ...update("pu_1", "teammate", "Week 50"), body: "## Completed\n\n- The NPI plan\n- Booked\n\n## Up next\n\nNothing" }]);
  await show(); await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
  const body = root.querySelector(".portal-words");
  expect([...body?.querySelectorAll("h4, li, p") ?? []].map((e) => `${e.tagName} ${e.textContent}`)).toEqual(["H4 Completed", "LI The NPI plan", "LI Booked", "H4 Up next", "P Nothing"]);
  expect(body?.querySelector("button")?.textContent ?? body?.querySelector("[role=button]")?.textContent).toBe("NPI");
});
