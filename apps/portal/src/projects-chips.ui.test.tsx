// @vitest-environment happy-dom
// The Projects page: chips with counts instead of a folded filter, and closed projects that no longer ask for attention.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import type { Project } from "./types";

const world = vi.hoisted(() => ({ tasks: [] as unknown[], projects: [] as unknown[] }));
vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  orgTasks: async () => world.tasks, projects: async () => world.projects, projectSummaries: async () => null,
}));
vi.mock("./session", () => ({ useSession: () => session }));
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<typeof import("@mini/sdk")>()), mini: { context: {}, portal: { request: async () => ({}) } } }));
const session = {
  account: "acct", people: [], isAdmin: false, role: "member", nav: { section: "projects", params: {} }, me: { user: { id: "u1", name: "Uma", email: "u@x.test" } },
  org: { id: "org_1", name: "Acme", role: "member", workspaces: [{ id: "ws_1", name: "Engineering", role: "member", projects: [{ id: "p1", name: "Payments", role: "member" }, { id: "p2", name: "Search", role: "" }, { id: "p3", name: "Old site", role: "" }] }] },
  badges: { approvals: 0, catalog: 0, devices: 0, members: 0, invited: 0 }, go: () => {}, reloadMe: async () => {},
} as never;

const { Projects } = await import("./sections/Projects");
const root = document.body.appendChild(document.createElement("div"));
afterEach(() => { render(null, root); });

const project = (id: string, name: string, o: Partial<Project> = {}): Project => ({ id, slug: id, name, ...o });
const late = (id: string, projectId: string) => ({ id, workspaceId: "ws_1", projectId, title: id, due: "2020-01-01" });
const chips = () => [...root.querySelectorAll<HTMLButtonElement>('[role="group"][aria-label="Show"] button')];
const cards = () => [...root.querySelectorAll('ul[aria-label="Projects"] article')].map((a) => a.getAttribute("aria-label"));
/** What the page's lines for a screen reader hold. */
const said = () => [...root.querySelectorAll('.sr-only[role="status"]')].map((x) => x.textContent);
const open = async () => {
  await act(async () => { render(<Projects />, root); });
  await vi.waitFor(() => expect(root.querySelector('article[aria-label="Payments"]')?.textContent).toContain("Off track"));
};

it("filters from chips that say how many projects each one shows", async () => {
  world.tasks = [late("t1", "p1"), late("t2", "p3")];
  world.projects = [project("p1", "Payments"), project("p2", "Search"), project("p3", "Old site", { status: "archived", targetDate: "2020-01-01" })];
  await open();
  expect(said()).toEqual([""]);
  expect(chips().map((c) => c.textContent)).toEqual(["All3", "Yours1", "Needs attention1", "With overdue tasks1"]);
  await act(async () => { chips()[2]?.click(); });
  expect(chips()[2]?.getAttribute("aria-pressed")).toBe("true");
  expect(cards()).toEqual(["Payments"]);
  await vi.waitFor(() => expect(said()).toContain("1 project found"));
  await act(async () => { chips()[0]?.click(); });
  expect(cards()).toEqual(["Payments", "Search"]);
});

it("does not count an archived project's old work, or call the project off track", async () => {
  world.tasks = [late("t1", "p1"), late("t2", "p3")];
  world.projects = [project("p1", "Payments"), project("p3", "Old site", { status: "archived", targetDate: "2020-01-01" })];
  await open();
  await vi.waitFor(() => expect(root.querySelector('article[aria-label="Old site"]')?.textContent).toContain("Archived"));
  expect(root.querySelector('article[aria-label="Old site"]')?.textContent).not.toContain("Off track");
  expect([...root.querySelectorAll(".portal-stats > .card")].map((c) => c.textContent)).toEqual(["1Open tasks", "1Overdue"]);
});

it("offers no chips when there is nothing to choose between", async () => {
  world.tasks = [];
  world.projects = [];
  await act(async () => { render(<Projects />, root); });
  await vi.waitFor(() => expect(root.querySelector('article[aria-label="Search"]')?.textContent).toContain("No tasks yet"));
  // One of three is this person's, so "Yours" is worth a chip; nothing is late or at risk.
  expect(chips().map((c) => c.textContent)).toEqual(["All3", "Yours1"]);
});

it("says each fact about a card once, whole, and no longer rates a completed project", async () => {
  world.tasks = [late("t1", "p1"), late("t2", "p2")];
  world.projects = [project("p1", "Payments", { status: "active", health: "off_track" }), project("p2", "Search", { status: "completed", health: "off_track" }),
    project("p3", "Old site", { status: "at_risk", targetDate: "2030-02-01", lead: { id: "u2", name: "Tomas Lind" } })];
  await open();
  const text = (name: string) => root.querySelector(`article[aria-label="${name}"]`)?.textContent ?? "";
  await vi.waitFor(() => expect(text("Search")).toContain("Completed"));
  expect(text("Search")).not.toContain("Off track");
  expect(text("Old site").split("At risk")).toHaveLength(2);
  expect([...root.querySelectorAll('article[aria-label="Old site"] .portal-parts > span')].map((p) => p.textContent)).toEqual(["Engineering · ", expect.stringContaining("Target"), "Lead Tomas Lind"]);
});

it("keeps a completed project's leftover tasks out of the red number, and says them quietly on its card", async () => {
  world.tasks = [late("t1", "p1"), late("t2", "p2"), late("t3", "p2")];
  world.projects = [project("p1", "Payments"), project("p2", "Search", { status: "completed" })];
  await open();
  const text = () => root.querySelector('article[aria-label="Search"]')?.textContent ?? "";
  await vi.waitFor(() => expect(text()).toContain("Completed"));
  expect(text()).toContain("2 tasks left open");
  expect(text()).not.toContain("overdue");
  expect(root.querySelector('article[aria-label="Search"] [role="img"]')?.getAttribute("aria-label")).toBe("0 of 2 done");
  expect([...root.querySelectorAll(".portal-stats > .card")].map((c) => c.textContent)).toEqual(["1Open tasks", "1Overdue"]);
  expect(chips().map((c) => c.textContent)).toContain("With overdue tasks1");
});

const card = (name: string) => root.querySelector<HTMLElement>(`article[aria-label="${name}"]`);

it("a target date that went by says so on the card, and one a long way off is only a date", async () => {
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  world.tasks = [late("t1", "p1")];
  world.projects = [project("p1", "Payments", { targetDate: "2020-01-01" }), project("p2", "Search", { targetDate: day(90) })];
  await open();
  await vi.waitFor(() => expect(card("Payments")?.textContent).toMatch(/Target .*2020, \d+ days ago/));
  expect(card("Search")?.textContent).toContain("Target ");
  expect(card("Search")?.textContent).not.toMatch(/ago|in \d+ days/);
});

it("finished projects stand after the ones still going on, and one with no tasks draws no empty bar", async () => {
  world.tasks = [late("t1", "p1")];
  world.projects = [project("p1", "Payments", { status: "completed" }), project("p2", "Search"), project("p3", "Old site", { status: "archived" })];
  await act(async () => { render(<Projects />, root); });
  await vi.waitFor(() => expect(card("Payments")?.textContent).toContain("Completed"));
  expect(cards()).toEqual(["Search", "Payments"]);
  expect(card("Search")?.textContent).toContain("No tasks yet");
  expect(card("Search")?.querySelector('[role="img"]')).toBeNull();
  expect(card("Payments")?.querySelector('[role="img"]')).toBeTruthy();
});
