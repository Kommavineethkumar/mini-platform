// @vitest-environment happy-dom
// A project's page says on one line what others did since the person last had it open, and nothing when nothing did.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MeWorkspace, OrgTask, SnapshotMeta } from "./types";

const world = vi.hoisted(() => ({ store: new Map<string, unknown>(), broken: false, shared: [] as unknown[] }));
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<typeof import("@mini/sdk")>()), mini: { kv: {
  get: async (k: string) => { if (world.broken) throw new Error("no kv"); return world.store.get(k); },
  set: async (k: string, v: unknown) => { if (world.broken) throw new Error("no kv"); world.store.set(k, v); },
} } }));
vi.mock("./portal", async (orig) => ({ ...(await orig<typeof import("./portal")>()), snapshots: async () => world.shared, readProjectLinkPortfolios: async () => [] }));
vi.mock("./session", () => ({ useSession: () => ({ account: "acct", org: { id: "org" }, me: { user: { id: "acct/me" } }, nameOf: (id: string) => id, go: () => {} }) }));
vi.mock("./sections/DocumentReviews", () => ({ DocumentReviews: () => null }));
vi.mock("./sections/Projects", () => ({ openBoard: vi.fn() }));

const { ProjectHome } = await import("./sections/ProjectHome");
const { SAME_VISIT_MS, forgetVisits, nextVisit, sinceVisit, visitKey } = await import("./lastVisit");
const { rollupProjects } = await import("./projects");

const DAY = 86_400_000;
const task = (id: string, o: Partial<OrgTask> = {}): OrgTask => ({ id, title: id, workspaceId: "ws", projectId: "p", createdAt: 1, updatedAt: 1, ...o });
const shared = (id: string, createdAt: number, authorId = "u2"): SnapshotMeta => ({ id, kind: "note", title: id, authorId, projectId: "p", createdAt });

describe("what counts as news", () => {
  it("counts what others added, what changed and a new check-in, and says nothing about the person's own", () => {
    const at = 100;
    expect(sinceVisit(at, { meId: "me", tasks: [
      task("new", { createdAt: 150, updatedAt: 160, createdBy: { id: "u2", name: "Bo" } }), task("own", { createdAt: 150, updatedAt: 150, createdBy: { id: "acct/me", name: "Me" } }),
      task("moved", { updatedAt: 170 }), task("still"),
    ], shared: [shared("s1", 120), shared("s2", 120, "me"), shared("s3", 90)], checkIn: { id: "u", health: "on_track", body: "", authorId: "u2", createdAt: 130 } }))
      .toBe("1 new task, 1 task changed, 1 new shared item and a new check-in");
    expect(sinceVisit(at, { meId: "me", tasks: [task("still")], shared: [], checkIn: null })).toBe("");
    expect(sinceVisit(at, { meId: "me", tasks: [task("a", { updatedAt: 101 }), task("b", { updatedAt: 102 })], shared: [] })).toBe("2 tasks changed");
  });

  it("treats a quick return as the same visit", () => {
    expect(nextVisit(undefined, 5)).toEqual({ last: 5 });
    const second = nextVisit({ last: 0 }, DAY);
    expect(second).toEqual({ last: DAY, before: 0 });
    expect(nextVisit(second, DAY + SAME_VISIT_MS - 1)).toEqual({ last: DAY + SAME_VISIT_MS - 1, before: 0 });
    // A clock that went back is a first visit, not news from the future.
    expect(nextVisit({ last: 50 }, 10)).toEqual({ last: 10 });
  });
});

describe("the line on the page", () => {
  const root = document.body.appendChild(document.createElement("div"));
  const workspaces: MeWorkspace[] = [{ id: "ws", name: "Engineering", role: "member", projects: [{ id: "p", name: "Payments", role: "member" }] }];
  const [row] = rollupProjects({ workspaces, tasks: [], meId: "me", today: "2026-12-16", orgAdmin: false });
  const show = async (tasks: OrgTask[]) => {
    render(null, root);
    if (!row) throw new Error("missing project row");
    await act(async () => { render(<ProjectHome row={row} tasks={tasks} today="2026-12-16" />, root); });
  };
  const line = () => root.querySelector(".portal-since")?.textContent;
  const key = visitKey("acct", "p");
  beforeEach(() => { world.store.clear(); world.broken = false; world.shared = []; forgetVisits(); });
  afterEach(() => { render(null, root); });

  it("is not there on a first visit, and says what is new on the next one", async () => {
    const tasks = [task("new", { createdAt: Date.now() - 1000, createdBy: { id: "u2", name: "Bo" } })];
    await show(tasks);
    await vi.waitFor(() => expect(world.store.get(key)).toMatchObject({ last: expect.any(Number) }));
    expect(line()).toBeUndefined();
    world.store.set(key, { last: Date.now() - 2 * DAY });
    forgetVisits();
    await show(tasks);
    await vi.waitFor(() => expect(line()).toMatch(/^Since your last visit .+: 1 new task\.$/));
    // Closed and opened again at once: the same visit, the same news.
    await show(tasks);
    await vi.waitFor(() => expect(line()).toContain("1 new task"));
    expect(world.store.get(key)).toMatchObject({ before: expect.any(Number) });
  });

  it("stays silent when nothing changed, when what is kept is not a visit, and when nothing can be kept", async () => {
    world.store.set(key, { last: Date.now() - DAY });
    await show([task("old")]);
    await vi.waitFor(() => expect(world.store.get(key)).toHaveProperty("before"));
    expect(line()).toBeUndefined();
    world.store.set(key, "yesterday");
    forgetVisits();
    await show([task("a", { updatedAt: Date.now() })]);
    await vi.waitFor(() => expect(world.store.get(key)).toHaveProperty("last"));
    expect(line()).toBeUndefined();
    world.broken = true;
    forgetVisits();
    await show([task("a", { updatedAt: Date.now() })]);
    expect(root.textContent).toContain("Next up");
    expect(line()).toBeUndefined();
  });

  it("names a task's row by what the row shows, and not by its title alone", async () => {
    await show([task("Pay", { title: "Pay the printer", due: "2026-12-14", assigneeId: "u2", assigneeLabel: "Bo" } as Partial<OrgTask>)]);
    await vi.waitFor(() => expect(root.querySelector('[role="list"][aria-label="Next tasks in Payments"] button')?.getAttribute("aria-label")).toBe("Pay the printer. To do. Bo. 2 days overdue. Open in Team Board"));
  });
});
