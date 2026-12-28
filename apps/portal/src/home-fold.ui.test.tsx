// @vitest-environment happy-dom
// Home's calm layout: greeting and facts, Needs you, Your work (no stat cards), Your workspaces and projects, then one
// closed "More on Home" fold. Every block moved into the fold stays in the DOM, and the fold opens by itself when a
// workspace is chosen or something inside failed.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { forgetFolds } from "./fold";
import { Home } from "./sections/Home";

const fx = vi.hoisted(() => ({
  role: "admin", one: false,
  apps: vi.fn(async () => [{ packageId: "notes.app", name: "Notes", required: true }] as unknown[]),
  skills: vi.fn(async () => [{ id: "k1", name: "Plain replies", updatedAt: 1 }] as unknown[]),
  snapshots: vi.fn(async () => [{ id: "s1", kind: "board", title: "Launch board", authorName: "Bo", createdAt: 1 }] as unknown[]),
  tasks: vi.fn(async () => [] as unknown[]),
  catalog: vi.fn(async () => [{ packageId: "notes.app", name: "Notes", version: "1.0.0", approvedAt: 1 }] as unknown[]),
  go: vi.fn(),
  studio: [] as { id: string; name: string; role: string }[],
  projects: vi.fn(async () => [] as unknown[]),
  devices: vi.fn(async () => [{ id: "d1", status: "pending" }, { id: "d2", status: "approved" }]),
  needs: vi.fn((_: { approvals?: number }) => null),
}));
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini: { kv: { get: async () => undefined, set: async () => undefined } } }));
vi.mock("./session", () => ({ useSession: () => ({
  account: "acct", role: fx.role, isOperator: false,
  me: { user: { id: "me", name: "Ari" } },
  org: { id: "acme", name: "Halcyon Works", workspaces: [
    { id: "a", name: "Studio", role: "admin", projects: fx.studio },
    { id: "b", name: "Ops", role: "member", projects: [] },
  ].slice(0, fx.one ? 1 : 2) },
  nav: { params: {} }, go: fx.go, nameOf: (id: string) => id,
}) }));
vi.mock("./portal", () => ({
  effectiveTemplate: fx.apps, effectivePolicy: async () => ({}), skills: fx.skills, orgTasks: fx.tasks,
  snapshots: fx.snapshots, people: async () => [], catalog: fx.catalog, audit: async () => [],
  agentRequests: async () => [{ id: "a1" }], pendingListings: async () => [{ id: "l1" }], projects: fx.projects, devices: fx.devices,
  jointRuns: async () => { throw new Error("no such route"); }, projectAccessToDecide: async () => [{ id: "r1" }],
}));
vi.mock("./sections/CollaborationInbox", () => ({
  CollaborationInbox: ({ layout: Layout }: { layout: (props: { needs: () => null }) => ReturnType<typeof h> }) => h(Layout, { needs: fx.needs as unknown as () => null }),
}));
vi.mock("./sections/AccessNotices", () => ({ AccessNotices: () => null }));
vi.mock("./sections/FederationSettings", () => ({ OutsideMail: () => h("section", { "data-testid": "outside-mail" }, "Mail from outside your organisations") }));
vi.mock("./sections/Floor", () => ({ FloorOnHome: () => null }));
vi.mock("./sections/PolicyRead", () => ({ usePolicyReadSwitch: () => false }));

const root = document.createElement("div");
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const paint = async () => { await act(() => render(h(Home, {}), root)); await flush(); };
const fold = () => root.querySelector<HTMLElement>("#fold-home-more");
const head = () => fold()?.querySelector<HTMLButtonElement>(".mini-disc-head");
const body = () => fold()?.querySelector<HTMLElement>(".mini-disc-body");
const titled = (title: string) => [...root.querySelectorAll("section")].find((el) => el.querySelector("h3")?.textContent === title);

beforeEach(() => { forgetFolds(); fx.role = "admin"; fx.studio = []; document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); vi.clearAllMocks(); });

it("retires a shared Home row at its deadline without a late open or another fetch", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  const now = Date.now(), expires = now + 5_000;
  const item = (id: string, title: string, expiresAt?: number) => ({ id, kind: "board", title, authorName: "Bo", createdAt: now, expiresAt });
  fx.snapshots.mockResolvedValueOnce([
    item("past", "Already ended", now - 1), item("soon", "Launch review", expires), item("available", "Design review"),
  ]);
  const button = (title: string) => [...root.querySelectorAll<HTMLButtonElement>('[aria-label="Recently shared"] button')]
    .find(b => b.textContent?.includes(title));
  try {
    await act(async () => render(h(Home, {}), root));
    await vi.waitFor(() => expect(button("Launch review")).toBeDefined());
    expect.soft(button("Already ended")).toBeUndefined();
    await act(() => head()?.click());
    const old = button("Launch review");
    if (!old) throw new Error("Missing initial shared item");
    await act(() => { vi.setSystemTime(expires); old.click(); });
    expect.soft(fx.go).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect.soft(button("Launch review")).toBeUndefined();
    const available = button("Design review");
    if (!available) throw new Error("Missing share without a deadline");
    await act(() => available.click());
    expect(fx.go.mock.calls).toEqual([["shared", { tab: "snapshots", snapshot: "available" }]]);
    expect(fx.snapshots).toHaveBeenCalledTimes(1);
  } finally {
    await act(() => render(null, root));
    vi.useRealTimers();
  }
});

it("says who manages the organisation in the facts line, with no role pill per workspace but Workspace admin", async () => {
  await paint();
  expect(root.querySelector("h1")?.nextElementSibling?.textContent).toContain("You manage Halcyon Works");
  const rows = root.querySelector('[aria-label="Your workspaces"]')?.textContent ?? "";
  expect(rows).toContain("Workspace admin");
  expect(rows).not.toContain("Org admin");
  fx.role = "member";
  await paint();
  expect(root.querySelector("h1")?.nextElementSibling?.textContent).toContain("Member of Halcyon Works");
});

it("shows Your work only when something comes after Needs you, with no stat cards", async () => {
  await paint();
  // Nothing assigned: a heading over nothing would only push the workspaces down.
  await vi.waitFor(() => expect(titled("Your work")).toBeUndefined());
  expect(root.querySelector(".portal-stats")).toBeNull();
  expect(root.textContent).not.toContain("Assigned to you");
  await act(() => render(null, root));
  fx.tasks.mockResolvedValue([{ id: "t1", title: "Write the guide", assignee: "user:me", workspaceId: "a", projectId: null }, { id: "t2", title: "Pay the printer", assignee: "user:me", workspaceId: "a", projectId: null, due: "2020-01-02" }]);
  try {
    await paint();
    await vi.waitFor(() => expect(titled("Your work")?.textContent ?? "").toContain("Write the guide"));
    // The overdue one is a row of Needs you, so it is neither listed nor counted here.
    expect(titled("Your work")?.textContent).toContain("1 open");
    expect(titled("Your work")?.textContent).not.toContain("Pay the printer");
  } finally { fx.tasks.mockResolvedValue([]); }
});

it("names only what is in More on Home, and shows no fold over nothing", async () => {
  await paint();
  await vi.waitFor(() => expect(head()?.textContent).toContain("Apps, shared items, team skills and the catalog"));
  await act(() => render(null, root));
  fx.apps.mockResolvedValue([]); fx.skills.mockResolvedValue([]); fx.snapshots.mockResolvedValue([]); fx.catalog.mockResolvedValue([]);
  fx.one = true;
  try {
    await paint();
    await vi.waitFor(() => expect(fold()?.closest("[hidden]")).not.toBeNull());
  } finally {
    fx.one = false;
    fx.apps.mockResolvedValue([{ packageId: "notes.app", name: "Notes", required: true }]); fx.skills.mockResolvedValue([{ id: "k1", name: "Plain replies", updatedAt: 1 }]);
    fx.snapshots.mockResolvedValue([{ id: "s1", kind: "board", title: "Launch board", authorName: "Bo", createdAt: 1 }]); fx.catalog.mockResolvedValue([{ packageId: "notes.app", name: "Notes", version: "1.0.0", approvedAt: 1 }]);
  }
});

it("keeps every moved block inside one closed More on Home fold, still in the DOM", async () => {
  await paint();
  expect(head()?.textContent).toContain("More on Home");
  expect(head()?.getAttribute("aria-expanded")).toBe("false");
  expect(body()?.hidden).toBe(true);
  for (const title of ["Apps for your workspace", "Shared with you", "Team skills", "Recently added to the catalog"]) {
    expect(body()?.contains(titled(title) ?? null), title).toBe(true);
  }
  expect(body()?.querySelector('[data-testid="outside-mail"]')).not.toBeNull();
  // The workspace picker in Apps is gone; each workspace row still switches.
  expect(titled("Apps for your workspace")?.querySelector("select, [role='combobox']")).toBeNull();
  expect(root.querySelector('button[aria-label="Ops: show its apps"]')).not.toBeNull();
});

it("opens More on Home when a workspace row is chosen, so its apps show", async () => {
  await paint();
  await act(() => root.querySelector<HTMLButtonElement>('button[aria-label="Ops: show its apps"]')?.click());
  await flush();
  expect(head()?.getAttribute("aria-expanded")).toBe("true");
  expect(body()?.hidden).toBe(false);
  expect(titled("Apps for your workspace")?.textContent).toContain("Ops");
});

it("opens More on Home by itself when something inside failed", async () => {
  fx.snapshots.mockRejectedValueOnce(new Error("Shared items unavailable"));
  await paint();
  expect(head()?.getAttribute("aria-expanded")).toBe("true");
  expect(body()?.textContent).toContain("Shared items unavailable");
});

it("folds a workspace's archived projects into one line, and counts only the ones still going on", async () => {
  fx.studio = [{ id: "p1", name: "Payments", role: "" }, { id: "p2", name: "Old website", role: "" }];
  fx.projects.mockResolvedValue([{ id: "p1", name: "Payments", status: "active" }, { id: "p2", name: "Old website", status: "archived" }]);
  await paint();
  const card = () => root.querySelector('[aria-label="Your workspaces"] > li');
  await vi.waitFor(() => expect(card()?.textContent).toContain("1 archived project"));
  expect(card()?.textContent).toContain("1 project");
  expect(card()?.textContent).not.toContain("Old website");
  const line = [...(card()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "1 archived project");
  expect(line?.getAttribute("aria-expanded")).toBe("false");
  await act(() => line?.click());
  const old = [...(card()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Old website");
  await act(() => old?.click());
  expect(fx.go).toHaveBeenCalledWith("projects", { project: "p2" });
});

it("keeps every project in its place when what is archived cannot be read", async () => {
  fx.studio = [{ id: "p2", name: "Old website", role: "" }];
  fx.projects.mockRejectedValue(new Error("offline"));
  await paint();
  await vi.waitFor(() => expect(fx.projects).toHaveBeenCalled());
  expect(root.querySelector('[aria-label="Projects in Studio"]')?.textContent).toContain("Old website");
  expect(root.textContent).not.toContain("archived project");
});

it("counts what the Approvals page lists, without the kinds that cannot be read or decided", async () => {
  await paint();
  await vi.waitFor(() => expect(fx.needs.mock.lastCall?.[0].approvals).toBe(4));
  await act(() => render(null, root));
  // Only someone who manages members decides on devices.
  fx.role = "approver"; fx.devices.mockClear();
  await paint();
  await vi.waitFor(() => expect(fx.needs.mock.lastCall?.[0].approvals).toBe(3));
  expect(fx.devices).not.toHaveBeenCalled();
});
