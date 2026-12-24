// @vitest-environment happy-dom
// "Since you last looked": the line in a project's sheet and the mark on its card, over a pretend portal and this app's own storage.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({
  tasks: [] as unknown[], summary: {} as Record<string, unknown>, updates: [] as unknown[], shared: [] as unknown[], milestones: [] as unknown[], kv: new Map<string, unknown>(), kvFails: false,
  projects: [] as { id: string; name: string; role: string }[], openView: vi.fn(), go: vi.fn(), readUpdates: vi.fn(), readMilestones: vi.fn(), patch: vi.fn(),
}));
vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  orgTasks: async () => world.tasks, projects: async () => [], projectUpdates: async (p: string) => { world.readUpdates(p); return world.updates; },
  milestones: async (p: string) => { world.readMilestones(p); return world.milestones; }, patchMilestone: async (id: string, b: unknown) => world.patch(id, b),
  projectSummaries: async () => world.projects.map((p) => ({ project: { id: p.id }, lead: null, memberCount: 2, tasks: { total: 3, open: 2, done: 1, overdue: 0, blocked: 0, byColumn: [] }, milestones: { open: 1, closed: 0, nextDue: null }, latestUpdate: null, ...(p.id === "p1" ? world.summary : {}) })),
  snapshots: async () => world.shared, markProjectUpdateSeen: async () => ({}),
}));
vi.mock("./sections/ProjectHome", () => ({ ProjectHome: () => null }));
vi.mock("./sections/AccessNotices", () => ({ useAccessNotices: () => ({ list: [], reload: async () => {} }), NoticeItems: () => null, ProjectUnavailable: () => null }));
vi.mock("./session", () => ({ useSession: () => ({
  account: "acct", people: [], isAdmin: false, role: "member", nav: { section: "projects", params: {} }, me: { user: { id: "me", name: "Asha", email: "a@x.test" } },
  org: { id: "org_1", name: "Acme", role: "member", workspaces: [{ id: "ws_1", name: "Eng", role: "admin", projects: world.projects }] },
  badges: {}, go: world.go, reloadMe: async () => {}, nameOf: (id: string) => id,
}) }));
vi.mock("@mini/sdk", async (orig) => {
  const need = () => { if (world.kvFails) throw new Error("storage is locked"); };
  const kv = {
    get: async (k: string) => { need(); return world.kv.get(k); }, set: async (k: string, v: unknown) => { need(); world.kv.set(k, JSON.parse(JSON.stringify(v))); }, delete: async (k: string) => { need(); world.kv.delete(k); },
    list: async (p = "") => { need(); return [...world.kv.keys()].filter((k) => k.startsWith(p)); }, getPrefix: async (p = "") => { need(); return [...world.kv].filter(([k]) => k.startsWith(p)).map(([key, value]) => ({ key, value })); },
  };
  return { ...(await orig<typeof import("@mini/sdk")>()), mini: { context: {}, kv, portal: { request: async () => ({}) }, ui: { openView: world.openView } } };
});
const { Projects } = await import("./sections/Projects");
const { forgetLooked, SIGHT_MS } = await import("./sections/SinceLooked");

const root = document.body.appendChild(document.createElement("div"));
const task = (id: string, createdAt: number, o: object = {}) => ({ id, title: id, workspaceId: "ws_1", projectId: "p1", createdAt, updatedAt: createdAt, createdBy: { id: "ben", name: "Ben" }, assigneeLabel: "Ben", ...o });
const update = (id: string, who: string, createdAt: number) => ({ id, title: id, body: `${id} body`, health: "at_risk", createdAt, authorId: who, author: { id: who, name: who } });
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const button = (name: string | RegExp) => [...document.querySelectorAll("button")].find((b) => { const n = b.getAttribute("aria-label") ?? b.textContent ?? ""; return typeof name === "string" ? n === name : name.test(n); });
const press = async (name: string | RegExp) => { const b = button(name); if (!b) throw new Error(`no ${name} in ${document.body.textContent}`); await act(async () => { b.click(); }); await settle(); };
const card = (name = "Payments") => document.querySelector(`article[aria-label="${name}"]`)?.textContent ?? "";
const start = async () => { await act(async () => { render(<Projects />, root); }); await settle(); };
/** The window goes away and comes back: nothing is unmounted, and what the page held in memory is gone. */
const reload = async () => { window.dispatchEvent(new Event("pagehide")); const kept = new Map(world.kv); render(null, root); await settle(); world.kv.clear(); for (const [k, v] of kept) world.kv.set(k, v); forgetLooked(); await start(); };
const refetch = async () => { await act(async () => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["tasks"] } })); }); await settle(); };
const openSheet = () => press(/^Payments/);
const line = () => button(/^Since /)?.textContent;
const moveOn = () => {
  world.tasks = [task("Fix login", 10, { done: true, updatedAt: 99 }), task("Write docs", 20), task("Try Safari", 30), task("My own", 31, { createdBy: { id: "me", name: "Asha" } })];
  world.updates = [update("Week 51", "ben", 70), update("Mine", "me", 65), update("Week 50", "ben", 60), update("Week 49", "ben", 5)];
  world.milestones = [{ id: "m1", title: "Beta", status: "closed", updatedAt: 9, totalTasks: 0, doneTasks: 0 }, { id: "m2", title: "Launch", status: "open", totalTasks: 0, doneTasks: 0 }];
  world.summary = { latestUpdate: world.updates[0], milestones: { open: 1, closed: 1, nextDue: null } };
};

beforeEach(() => {
  forgetLooked(); world.kv.clear(); world.kvFails = false; world.shared = [];
  world.projects = [{ id: "p1", name: "Payments", role: "manager" }, { id: "p2", name: "Search", role: "" }];
  world.tasks = [task("Fix login", 10), task("Write docs", 20)];
  world.updates = [update("Week 49", "ben", 5)]; world.milestones = []; world.summary = { latestUpdate: world.updates[0], milestones: { open: 2, closed: 0, nextDue: null } };
});
afterEach(async () => { render(null, root); await settle(); vi.clearAllMocks(); vi.useRealTimers(); });

it("says nothing on a first visit, then what changed, on the card and in the sheet, until the project was closed again", async () => {
  await start();
  await openSheet();
  expect(line()).toBeUndefined();
  await press("Close");
  expect(card()).not.toMatch(/\bnew\b/);
  expect(world.readUpdates).not.toHaveBeenCalled();
  moveOn();
  await refetch();
  expect(card()).toContain("4 new");
  expect(card("Search")).not.toMatch(/\bnew\b/);
  await openSheet();
  expect(line()).toMatch(/^Since today at .*: 1 task finished, 1 new task, 2 new check-ins, 1 milestone closed$/);
  expect(world.readMilestones).not.toHaveBeenCalled();
  await press(/^Since /);
  const items = [...document.querySelectorAll('[aria-label="What changed since you last looked"] button')];
  expect(items.map((b) => b.textContent)).toEqual(["Fix loginFinished · Ben", "Try SafariNew task from Ben · With Ben", "Week 51Check-in from ben · At risk", "Week 50Check-in from ben · At risk", "BetaMilestone closed"]);
  await press("Try SafariNew task from Ben · With Ben");
  expect(world.openView.mock.calls[0]?.[0]).toMatchObject({ params: { task: "Try Safari", project: "p1" } });
  await press("Week 51Check-in from ben · At risk");
  expect(document.querySelector('[aria-label="Project"] [aria-selected="true"]')?.textContent).toBe("Check-ins");
  await press("Close");
  expect(card()).not.toMatch(/\bnew\b/);
  await openSheet();
  expect(line()).toBeUndefined();
});

it("opens to the tasks that changed and what was shared, and does not call them new on the card", async () => {
  await start(); await openSheet(); await press("Close");
  const later = Date.now() + 60_000;
  world.tasks = [task("Fix login", 10), task("Write docs", 20, { updatedAt: later, columnName: "Doing" })];
  world.shared = [{ id: "s1", kind: "note", title: "Launch notes", projectId: "p1", authorId: "ben", authorName: "Ben", createdAt: later }];
  await refetch();
  expect(card()).not.toMatch(/\bnew\b/);
  await openSheet();
  expect(line()).toMatch(/^Since today at .*: 1 task changed, 1 new shared item$/);
  await press(/^Since /);
  await press(/^Launch notes/);
  expect(world.go).toHaveBeenCalledWith("shared", { tab: "snapshots", snapshot: "s1" });
  await press(/^Write docsChanged .* · Doing · With Ben$/);
  expect(world.openView.mock.calls[0]?.[0]).toMatchObject({ params: { task: "Write docs", project: "p1" } });
});

it("keeps the line over a reload, and lets it go once the project was in sight for a while", async () => {
  await start(); await openSheet(); await press("Close");
  moveOn();
  await refetch(); await openSheet();
  expect(line()).toContain("1 task finished");
  await reload(); await openSheet();
  expect(line()).toContain("1 task finished");
  await press("Close");
  world.tasks = world.tasks.map((t) => ({ ...(t as object), done: true }));
  await refetch();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
  await openSheet();
  expect(line()).toContain("3 tasks finished");
  await act(async () => { vi.advanceTimersByTime(SIGHT_MS); });
  vi.useRealTimers();
  await reload(); await openSheet();
  expect(line()).toBeUndefined();
});

it("does not tell a person about the milestone they just closed", async () => {
  world.milestones = [{ id: "m1", title: "Beta", status: "open", totalTasks: 0, doneTasks: 0 }];
  await start(); await openSheet(); await press("Close"); await openSheet();
  world.patch.mockImplementation(async () => { world.summary = { ...world.summary, milestones: { open: 1, closed: 1, nextDue: null } }; });
  await press(/^Milestones/);
  const close = [...document.querySelectorAll("li button")].find((b) => b.textContent === "Close") as HTMLButtonElement;
  await act(async () => { close.click(); });
  await settle();
  await refetch();
  expect(world.patch).toHaveBeenCalledWith("m1", { status: "closed" });
  expect(line()).toBeUndefined();
  // A teammate closes the other one: that is news.
  world.summary = { ...world.summary, milestones: { open: 0, closed: 2, nextDue: null } };
  await refetch();
  expect(line()).toMatch(/: 1 milestone closed$/);
});

it("forgets a project the person can no longer see, and shows nothing when its storage cannot be read", async () => {
  await start(); await openSheet(); await press("Close");
  expect([...world.kv.keys()].filter((k) => k.startsWith("portal.looked."))).toHaveLength(1);
  render(null, root);
  world.projects = world.projects.slice(1);
  world.tasks = [];
  await start();
  expect([...world.kv.keys()].filter((k) => k.startsWith("portal.looked."))).toEqual([]);
  render(null, root);
  forgetLooked(); world.kvFails = true;
  world.projects = [{ id: "p1", name: "Payments", role: "" }];
  await start(); await openSheet(); await press("Close");
  moveOn(); await refetch(); await openSheet();
  expect(line()).toBeUndefined();
  expect(card()).not.toMatch(/\bnew\b/);
});
