import { describe, expect, it, vi } from "vitest";
import { PortalError } from "./host";
import type { BoardTask } from "./portal";
import { bringFrom, dateWords, heldWords, madeWords, makeLike, milestoneWords, NotSure, nothingMade, placesToStart, planOf, projectsToLike, startProblem, taskWords, type Choice, type Ports } from "./projectLike";
import type { ProjectRow } from "./projects";
import type { MeWorkspace, Milestone, Project } from "./types";

const stone = (id: string, o: object = {}) => ({ id, title: id, status: "open", dueDate: null, totalTasks: 0, doneTasks: 0, ...o }) as Milestone;
const task = (id: string, o: object = {}) => ({ id, title: id, workspaceId: "Eng", projectId: "p1", labels: [], due: null, notes: "", milestoneId: null, ...o }) as unknown as BoardTask;
const from = (o: Partial<Parameters<typeof bringFrom>[0]> = {}) => bringFrom({ milestones: [], tasks: [], ownColumns: [], ...o });
const all: Choice = { name: "Autumn launch", workspace: "Eng", targetDate: "", milestones: true, tasks: true, columns: true, description: true };

describe("where", () => {
  const spaces = [{ id: "a/Ops", name: "Ops", role: "admin", projects: [] }, { id: "a/Eng", name: "Eng", role: "admin", projects: [] }, { id: "a/HR", name: "HR", role: "member", projects: [] }] as MeWorkspace[];
  it("offers the workspaces they run, this project's first, and none to a guest", () => {
    expect(placesToStart("member", spaces, "Eng").map((p) => p.id)).toEqual(["Eng", "Ops"]);
    expect(placesToStart("owner", spaces, "a/HR").map((p) => p.id)).toEqual(["HR", "Ops", "Eng"]);
    expect(placesToStart("guest", spaces, "Eng")).toEqual([]);
    expect(placesToStart("developer", spaces.slice(2), "HR")).toEqual([]);
  });
});

describe("what to start from", () => {
  const row = (id: string | null, name: unknown, o: object = {}) => ({ projectId: id, name, workspaceName: "Eng", status: null, ...o }) as ProjectRow;
  it("offers projects by name, closed ones last, and no board, blank or odd name", () => {
    const rows = [row("a", "Old", { status: "archived" }), row("b", "Done", { status: "completed" }), row("c", "Site"), row("d", "App\nstore", { status: "paused" }), row(null, "Eng board"), row("e", " "), row("f", { a: 1 })];
    expect(projectsToLike(rows).map((p) => [p.id, p.label])).toEqual([["d", "App store"], ["c", "Site"], ["b", "Done"], ["a", "Old"]]);
  });
  it("says the workspace only where a name is used twice", () => {
    expect(projectsToLike([row("a", "Launch"), row("b", "launch", { workspaceName: "Ops" }), row("c", "Site")]).map((p) => p.label)).toEqual(["Launch (Eng)", "launch (Ops)", "Site"]);
  });
});

describe("what comes along", () => {
  it("takes over no request: nobody asked for the new task with a form", () => {
    expect(planOf(from({ tasks: [task("t1", { notes: "For the site\n\nAsked with the form “Design request”." })] }), all).tasks[0]?.body.notes).toBe("For the site");
  });
  it("takes title, notes and labels of a task and nothing else, with its steps not done", () => {
    const b = from({ tasks: [task("t1", { title: "Book\nthe hall", notes: "Call first\n- [x] ask\n1. [X] pay\nnot [x] this\u0007\n", labels: ["Venue", "venue", 7, "x"], done: true, assignee: "user:ben", assigneeLabel: "Ben", fields: { f: 1 }, commentCount: 3, risk: "high" })] });
    expect(planOf(b, all).tasks).toEqual([{ key: "t1", body: { title: "Book the hall", notes: "Call first\n- [ ] ask\n1. [ ] pay\nnot [x] this", labels: ["Venue", "x"] } }]);
  });

  it("links a task to its milestone only when that one comes along", () => {
    const b = from({ milestones: [stone("m1", { description: "Site\nis live" })], tasks: [task("t1", { milestoneId: "m1" }), task("t2", { milestoneId: "ws-wide" })] });
    expect(planOf(b, all).tasks.map((t) => t.milestone)).toEqual(["m1", undefined]);
    expect(planOf(b, all).milestones[0]?.body).toEqual({ title: "m1", description: "Site is live" });
    expect(planOf(b, { ...all, milestones: false })).toMatchObject({ milestones: [], tasks: [{ key: "t1" }, { key: "t2" }] });
    expect(planOf(b, { ...all, milestones: false }).tasks[0]?.milestone).toBeUndefined();
  });

  it("leaves what looks like a password behind and says how much, of what is ticked", () => {
    const secret = "password: hunter22";
    const b = from({ description: secret, milestones: [stone("m1", { description: secret }), stone("m2", { title: secret })],
      tasks: [task("t1", { notes: secret }), task("t2", { title: "token=abc123" }), task("t3")] });
    expect(JSON.stringify(planOf(b, all))).not.toMatch(/hunter22|abc123/);
    expect(planOf(b, all).tasks.map((t) => t.key)).toEqual(["t1", "t3"]);
    expect(heldWords(b, all)).toBe("The description, 1 milestone, 1 task and 2 notes are left behind because they look like they hold a password.");
    expect(heldWords(from({ tasks: [task("t1", { notes: secret })] }), all)).toBe("1 note is left behind because it looks like it holds a password.");
    expect(heldWords(from({ tasks: [task("t1", { notes: secret })] }), { ...all, tasks: false })).toBe("");
  });

  it("stops at 200 tasks and 50 milestones and says so", () => {
    const b = from({ tasks: Array.from({ length: 201 }, (_, i) => task(`t${i}`)), milestones: Array.from({ length: 51 }, (_, i) => stone(`m${i}`)) });
    expect([planOf(b, all).tasks.length, planOf(b, all).milestones.length]).toEqual([200, 50]);
    expect([taskWords(b), milestoneWords(b)]).toEqual(["The first 200 tasks", "The first 50 milestones"]);
    expect(taskWords(from({ tasks: [task("t1")] }))).toBe("1 task");
  });

  it("takes columns as a whole or not at all, and reads odd values as nothing", () => {
    expect(from({ ownColumns: ["Ideas", " Done "] }).columns).toEqual(["Ideas", "Done"]);
    for (const bad of [["Ideas", ""], ["A", "a"], Array.from({ length: 9 }, (_, i) => `c${i}`)]) expect(from({ ownColumns: bad }).columns).toEqual([]);
    const b = from({ description: 5 as never, targetDate: "2027-02-31", milestones: [stone("", {}), stone("m", { title: {} }), stone("ok", { dueDate: "soon" })], tasks: [task("t", { title: null, labels: "x" })] });
    expect(b).toMatchObject({ description: "", from: null, tasks: [], milestones: [{ key: "ok", due: undefined }] });
  });
});

describe("dates", () => {
  const items = { milestones: [stone("m1", { dueDate: "2027-02-20" }), stone("m0", { dueDate: "2027-02-01" })], tasks: [task("t1", { due: "2027-02-27" }), task("t2")] };
  const dues = (p: ReturnType<typeof planOf>) => [...p.milestones.map((m) => m.body.dueDate), ...p.tasks.map((t) => t.body.due)];

  it("moves everything by the days between the target dates, over a leap day and a clock change", () => {
    const b = from({ targetDate: "2027-03-01", ...items }), plan = planOf(b, { ...all, targetDate: "2028-03-01" });
    expect(plan.project.targetDate).toBe("2028-03-01");
    expect(dues(plan)).toEqual(["2028-02-02", "2028-02-21", "2028-02-28", undefined]);
    expect(dateWords(b, { ...all, targetDate: "2028-03-01" }, "Spring launch")).toBe("Milestones and due dates move 366 days later.");
    expect(dateWords(b, { ...all, targetDate: "2027-02-28" }, "Spring launch")).toBe("Milestones and due dates move 1 day earlier.");
    expect(dateWords(b, { ...all, targetDate: "2027-03-01" }, "Spring launch")).toBe("Milestones and due dates stay on the same days.");
  });

  it("counts from the last milestone when there was no target date", () => {
    const b = from(items);
    expect(dues(planOf(b, { ...all, targetDate: "2027-03-02" }))).toEqual(["2027-02-11", "2027-03-02", "2027-03-09", undefined]);
    expect(dateWords(b, { ...all, targetDate: "2027-03-02" }, "Spring launch")).toBe("Milestones and due dates move 10 days later, counted from the last milestone.");
  });

  it("brings no dates without a new one, and says so only where there are any", () => {
    const b = from({ targetDate: "2027-03-01", ...items });
    expect(dues(planOf(b, all)).filter(Boolean)).toEqual([]);
    expect(planOf(b, all).project).not.toHaveProperty("targetDate");
    expect(dateWords(b, all, "Spring launch")).toBe("Milestones and due dates move with it. Without one, they come along without dates.");
    expect(dateWords(b, { ...all, milestones: false, tasks: false }, "Spring launch")).toBe("");
    const alone = from({ tasks: items.tasks });
    expect(dateWords(alone, { ...all, targetDate: "2027-03-02" }, "Spring launch")).toBe("Spring launch has no date to count from, so what you bring along comes without dates.");
    expect(dues(planOf(alone, { ...all, targetDate: "2027-03-02" })).filter(Boolean)).toEqual([]);
  });

  it("asks for a name and a real day", () => {
    expect(startProblem({ name: " ", targetDate: "" })).toBe("Give it a name.");
    expect(startProblem({ name: "x".repeat(121), targetDate: "" })).toContain("at most 120");
    expect(startProblem({ name: "x", targetDate: "0002-03-01" })).toContain("between 1970 and 2200");
    expect(startProblem({ name: "x", targetDate: "2027-03-01" })).toBeNull();
  });
});

describe("making it", () => {
  const lost = () => new PortalError("upstream_error", "offline", 502), refused = () => new PortalError("invalid_input", "Priority is required.", 400);
  type Stored = { id: string; title?: string; milestoneId?: string };
  /** A pretend portal. `on` runs before a create is stored ("before") and after it ("after"), and may throw. */
  function portal(on: (when: "before" | "after", what: string) => void = () => {}) {
    const db = { projects: [{ id: "old", slug: "spring-launch", name: "Spring launch" }] as Project[], milestones: [] as Stored[], tasks: [] as Stored[], columns: [] as string[] };
    const put = <T extends object>(rows: T[], prefix: string, body: object, what: string): T => {
      on("before", what);
      const made = { id: `${prefix}${rows.length + 1}`, ...body } as unknown as T;
      rows.push(made);
      on("after", what);
      return made;
    };
    const ports: Ports = {
      projects: vi.fn(async () => [...db.projects]), milestones: vi.fn(async () => [...db.milestones]), tasks: vi.fn(async () => [...db.tasks]),
      createProject: async (b) => put(db.projects, "p", b, "project"), putColumns: async (_p, names) => { on("before", "columns"); db.columns = [...names]; },
      createMilestone: async (_p, b) => put(db.milestones, "m", b, b.title), createTask: async (_p, b) => put(db.tasks, "t", b, b.title),
    };
    return { db, ports };
  }
  const plan = (o: Partial<Choice> = {}) => planOf(from({ ownColumns: ["Ideas", "Done"], milestones: [stone("Beta"), stone("Live")], tasks: [task("a", { title: "Test" }), task("b", { title: "Test" }), task("c", { title: "Ship", milestoneId: "Live" })] }), { ...all, ...o });

  it("makes the project, its columns, its milestones and then its tasks", async () => {
    const { db, ports } = portal(), step = vi.fn(), made = nothingMade();
    expect(await makeLike(plan(), made, ports, "me", step)).toBe("p2");
    expect(db.projects[1]).toMatchObject({ name: "Autumn launch", slug: "autumn-launch" });
    expect([db.columns, db.milestones.map((m) => m.title), step.mock.calls.length]).toEqual([["Ideas", "Done"], ["Beta", "Live"], 5]);
    expect(db.tasks.find((t) => t.title === "Ship")).toMatchObject({ milestoneId: db.milestones.find((m) => m.title === "Live")?.id });
    expect(ports.tasks).not.toHaveBeenCalled();
  });

  it("finds a free short name, and refuses a name that is taken", async () => {
    const { db, ports } = portal();
    await makeLike(plan({ name: "Spring: launch" }), nothingMade(), ports, "me");
    await makeLike(plan({ name: "春" }), nothingMade(), ports, "me");
    expect(db.projects.map((p) => p.slug)).toEqual(["spring-launch", "spring-launch-2", "project"]);
    const made = nothingMade();
    await expect(makeLike(plan({ name: "spring LAUNCH" }), made, ports, "me")).rejects.toThrow("already a project with this name");
    expect(made.trying).toBeUndefined();
    expect(db.projects).toHaveLength(3);
  });

  it("stops at a refusal, says what is there, and goes on with the rest", async () => {
    let ok = false;
    const { db, ports } = portal((when, what) => { if (when === "before" && what === "Ship" && !ok) throw refused(); }), made = nothingMade(), p = plan();
    await expect(makeLike(p, made, ports, "me")).rejects.toThrow("Priority is required.");
    expect(madeWords(p, made)).toBe("Made so far: the project, 2 milestones and 2 of 3 tasks.");
    ok = true;
    await makeLike(p, made, ports, "me");
    expect([db.projects.length, db.milestones.length, db.tasks.map((t) => t.title).sort()]).toEqual([2, 2, ["Ship", "Test", "Test"]]);
  });

  it("carries on by itself where every lost answer turns out to have arrived, twins included", async () => {
    const { db, ports } = portal((when) => { if (when === "after") throw lost(); });
    await makeLike(plan(), nothingMade(), ports, "me");
    expect([db.projects.length, db.milestones.length, db.tasks.length]).toEqual([2, 2, 3]);
    expect(db.tasks.find((t) => t.title === "Ship")?.milestoneId).toBe(db.milestones.find((m) => m.title === "Live")?.id);
  });

  it("cannot tell while the list cannot be read either, and looks before it sends again", async () => {
    let down = true;
    const { db, ports } = portal((when, what) => { if (down && when === "after" && what === "project") throw lost(); }), made = nothingMade();
    const read = ports.projects;
    let reads = 0;
    ports.projects = async () => { if (down && reads++) throw lost(); return read(); };
    await expect(makeLike(plan(), made, ports, "me")).rejects.toBeInstanceOf(NotSure);
    expect(madeWords(plan(), made)).toBe("");
    down = false;
    expect(await makeLike(plan(), made, ports, "me")).toBe("p2");
    expect(db.projects).toHaveLength(2);
  });

  it("takes nobody else's project for its own, and sends again what never arrived", async () => {
    let first = true;
    const { db, ports } = portal((when, what) => {
      if (when !== "before" || what !== "project" || !first) return;
      first = false;
      db.projects.push({ id: "theirs", slug: "autumn-launch", name: "Autumn launch", createdBy: "ben" } as unknown as Project);
      throw lost();
    }), made = nothingMade();
    await expect(makeLike(plan(), made, ports, "me")).rejects.toThrow("offline");
    db.projects.pop();
    expect(await makeLike(plan(), made, ports, "me")).toBe("p2");
  });
});
