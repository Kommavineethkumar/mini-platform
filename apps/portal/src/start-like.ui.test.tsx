// @vitest-environment happy-dom
// "Start another like this…" in a project's sheet, over a pretend portal: who is offered it, what comes along, the days it moves,
// another workspace, a stop half way, two quick presses, a failed read, and a teammate's odd data.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ProjectRow } from "./projects";

const fx = vi.hoisted(() => ({
  posts: [] as [string, string, Record<string, unknown>][], board: {} as Record<string, unknown>, milestones: [] as unknown[], projects: [] as Record<string, unknown>[],
  boardFails: false, on: null as null | ((path: string, body: Record<string, unknown>) => unknown), request: vi.fn(), role: "member", spaces: [] as unknown[], go: vi.fn(),
}));
vi.mock("./host", async (orig) => ({ ...(await orig<typeof import("./host")>()), mini: { portal: { request: fx.request }, ui: {} } }));
vi.mock("./sections/ProjectHome", () => ({ ProjectHome: () => null }));
vi.mock("./sections/SinceLooked", () => ({ SinceLooked: () => null, milestoneByMe: () => {} }));
vi.mock("./session", async (orig) => ({ ...(await orig<typeof import("./session")>()), useSession: () => ({
  account: "acct", role: fx.role, isAdmin: fx.role === "owner", people: [], nav: { section: "projects", params: {} }, me: { user: { id: "me", name: "Asha" } }, nameOf: (id: string) => id, go: fx.go,
  org: { id: "acct/org_1", name: "Acme", role: fx.role, workspaces: fx.spaces },
}) }));
const { ProjectSheet } = await import("./sections/ProjectSheet");
const { rollupProjects } = await import("./projects");
const { ToastHost } = await import("./kitx");
const { clearPortalGetCache, setAccount } = await import("./portal");
const { PortalError } = await import("./host");

const root = document.body.appendChild(document.createElement("div"));
const TODAY = "2026-12-24", onChanged = vi.fn(async () => {});
const space = (id: string, role: string, name = id) => ({ id: `acct/${id}`, name, role, projects: id === "Eng" ? [{ id: "p1", name: "Spring launch", role: "manager" }] : [] });
const settle = async () => { for (let i = 0; i < 12; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const show = async (over: Partial<ProjectRow> = {}) => {
  const row = { ...rollupProjects({ workspaces: [space("Eng", "admin")] as never, tasks: [], meId: "me", today: TODAY })[0], targetDate: "2027-03-01", description: "Ship it.", ...over } as ProjectRow;
  await act(async () => { render(<><ProjectSheet row={row} tasks={[]} today={TODAY} onClose={() => {}} onChanged={onChanged} /><ToastHost /></>, root); });
  await settle();
};
const name = (b: Element) => (b.getAttribute("aria-label") ?? b.querySelector(".t")?.textContent ?? b.textContent ?? "").trim();
const button = (label: string) => [...document.querySelectorAll("button")].find((b) => name(b) === label);
const press = async (label: string, times = 1) => { const b = button(label); if (!b) throw new Error(`missing ${label} in ${document.body.textContent}`); await act(async () => { for (let i = 0; i < times; i++) b.click(); }); await settle(); };
const dialog = () => document.querySelector<HTMLElement>(".mini-dialog");
const said = () => dialog()?.textContent ?? "";
const alert = () => dialog()?.querySelector('[role="alert"]')?.textContent ?? "";
const field = <T extends HTMLElement>(label: string) => { const l = [...(dialog()?.querySelectorAll("label") ?? [])].find((x) => x.textContent === label); return document.getElementById(l?.getAttribute("for") ?? "") as T | null; };
const type = async (label: string, value: string, kind = "input") => { const el = field<HTMLInputElement>(label); if (!el) throw new Error(`missing ${label}`); await act(async () => { el.value = value; el.dispatchEvent(new Event(kind, { bubbles: true })); }); };
const tick = async (label: string) => { const l = [...(dialog()?.querySelectorAll(".mini-check") ?? [])].find((x) => x.textContent?.startsWith(label)); await act(async () => { l?.querySelector("input")?.click(); }); };
const open = async (title = "Autumn launch") => { await show(); await press("More for Spring launch"); await press("Start another like this…"); if (title) await type("Name", title); };
const sent = (path: string) => fx.posts.filter((p) => p[1] === path).map((p) => p[2]);
const tasksOf = (...rows: object[]) => rows.map((t, i) => ({ id: `old${i}`, projectId: "p1", notes: "", labels: [], due: null, milestoneId: null, ...t }));

beforeEach(() => {
  setAccount("acct"); clearPortalGetCache();
  Object.assign(fx, { posts: [], boardFails: false, on: null, role: "member", spaces: [space("Eng", "admin")], projects: [{ id: "p1", slug: "spring-launch", name: "Spring launch" }],
    milestones: [{ id: "m1", title: "Beta", description: "First users", dueDate: "2027-02-20", status: "closed" }],
    board: { board: { columns: [{ id: "a", name: "Ideas" }, { id: "b", name: "Done" }], sources: { columns: "project" } },
      tasks: tasksOf({ title: "Book the hall", notes: "Call first", labels: ["Venue"], due: "2027-02-10", milestoneId: "m1", assignee: "user:ben", assigneeLabel: "Ben", done: true }, { title: "Print" }) } });
  const made: Record<string, Record<string, unknown>[]> = { milestones: [], tasks: [] };
  fx.request.mockImplementation(async (_account: string, method: string, path: string, body: Record<string, unknown>) => {
    if (method !== "GET") {
      fx.posts.push([method, path, body]);
      if (method === "PUT") return {};
      const kind = path.split("/").at(-1) as string;
      const row = { id: `new-${kind}-${fx.posts.length}`, ...body }, store = () => { (kind === "projects" ? fx.projects : made[kind] ?? []).push(row); };
      const odd = fx.on?.(path, body);
      if (odd === "lost") store();
      if (odd) throw odd === "lost" ? new PortalError("upstream_error", "The portal did not answer.", 502) : odd;
      store();
      return { [kind.slice(0, -1)]: row };
    }
    if (path === "/projects/p1/milestones") return { milestones: fx.milestones };
    if (path === "/projects/p1/board") { if (fx.boardFails) throw new PortalError("upstream_error", "The board did not load.", 503); return fx.board; }
    if (path.endsWith("/milestones")) return { milestones: made.milestones };
    if (path.endsWith("/board")) return { board: {}, tasks: made.tasks };
    return path.endsWith("/projects") ? { projects: [...fx.projects] } : {};
  });
});
afterEach(async () => {
  for (const b of [...document.querySelectorAll("button")].filter((x) => x.textContent === "Dismiss" || x.textContent === "Open")) await act(async () => { b.click(); });
  act(() => render(null, root)); vi.clearAllMocks();
});

it("starts one like it: what comes along, moved by the same days, and the way to it", async () => {
  await open();
  expect(said()).toContain("Start another like Spring launch");
  // One workspace is no choice.
  expect(field("Workspace")).toBeNull();
  for (const words of ["1 milestone", "2 tasks", "The board's columnsIdeas, Done", "The description", "People, comments and shared items stay behind."]) expect(said()).toContain(words);
  expect(said()).toContain("Without one, they come along without dates.");
  expect(said()).not.toContain("Everyone in");
  await type("Target date (optional)", "2027-03-11");
  expect(said()).toContain("Milestones and due dates move 10 days later.");
  await press("Start project");
  expect(fx.posts.map((p) => `${p[0]} ${p[1]}`).slice(0, 2)).toEqual(["POST /workspaces/Eng/projects", "PUT /projects/new-projects-1/board"]);
  expect(sent("/workspaces/Eng/projects")).toEqual([{ name: "Autumn launch", slug: "autumn-launch", description: "Ship it.", targetDate: "2027-03-11" }]);
  expect(sent("/projects/new-projects-1/board")).toEqual([{ columns: [{ name: "Ideas" }, { name: "Done" }] }]);
  expect(sent("/projects/new-projects-1/milestones")).toEqual([{ title: "Beta", description: "First users", dueDate: "2027-03-02" }]);
  expect(sent("/projects/new-projects-1/tasks")).toEqual([{ title: "Book the hall", notes: "Call first", labels: ["Venue"], due: "2027-02-20", milestoneId: "new-milestones-3" }, { title: "Print" }]);
  expect(dialog()).toBeNull();
  expect(onChanged).toHaveBeenCalled();
  expect(root.textContent).toContain("Started Autumn launch");
  await press("Open");
  expect(fx.go).toHaveBeenCalledWith("projects", { project: "new-projects-1" });
});

it("counts from the target date the portal has now, not from one the page had", async () => {
  fx.projects = [{ id: "p1", slug: "spring-launch", name: "Spring launch", targetDate: "2027-03-08", description: null }];
  await open();
  // The project is picked already, so what to start from is not asked again.
  expect(field("Start from")).toBeNull();
  await type("Target date (optional)", "2027-03-11");
  expect(said()).toContain("Milestones and due dates move 3 days later.");
  expect(said()).not.toContain("The description");
});

it("goes by what the page knows for someone who may not list the workspace", async () => {
  const answer = fx.request.getMockImplementation();
  fx.request.mockImplementation(async (...a: [string, string, string, Record<string, unknown>]) => { if (a[1] === "GET" && a[2] === "/workspaces/Eng/projects") throw new PortalError("forbidden", "No.", 403); return answer?.(...a); });
  await open();
  await type("Target date (optional)", "2027-03-11");
  expect(said()).toContain("Milestones and due dates move 10 days later.");
  expect(said()).toContain("The description");
});

it("brings only what is ticked", async () => {
  await open();
  for (const label of ["1 milestone", "The board's columns", "The description"]) await tick(label);
  await press("Start project");
  expect(fx.posts.map((p) => p[1])).toEqual(["/workspaces/Eng/projects", "/projects/new-projects-1/tasks", "/projects/new-projects-1/tasks"]);
  expect(fx.posts[0]?.[2]).toEqual({ name: "Autumn launch", slug: "autumn-launch" });
  expect(fx.posts[1]?.[2]).not.toHaveProperty("milestoneId");
});

it("is offered only to someone who may create a project somewhere", async () => {
  const offered = async () => { act(() => render(null, root)); await show(); const more = button("More for Spring launch"); if (!more) return false; await press("More for Spring launch"); return !!button("Start another like this…"); };
  expect(await offered()).toBe(true);
  fx.spaces = [space("Eng", "member"), space("Ops", "viewer")];
  expect(await offered()).toBe(false);
  fx.role = "owner";
  expect(await offered()).toBe(true);
  fx.role = "guest"; fx.spaces = [space("Eng", "admin")];
  expect(await offered()).toBe(false);
});

it("says who will see it when it goes to another workspace, as long as something comes along", async () => {
  fx.spaces = [space("Ops", "admin", "Operations"), space("Eng", "admin", "Engineering"), space("HR", "member")];
  await open();
  expect([...(field<HTMLSelectElement>("Workspace")?.options ?? [])].map((o) => o.textContent)).toEqual(["Engineering", "Operations"]);
  expect(said()).not.toContain("Everyone in");
  await type("Workspace", "Ops", "change");
  expect(said()).toContain("Everyone in Operations can see what you bring along.");
  for (const label of ["1 milestone", "2 tasks", "The board's columns", "The description"]) await tick(label);
  expect(said()).not.toContain("Everyone in");
  await press("Start project");
  expect(fx.posts.map((p) => p[1])).toEqual(["/workspaces/Ops/projects"]);
});

it("stops half way, says what is there, and Go on makes only the rest", async () => {
  fx.on = (path, body) => (path.endsWith("/tasks") && body.title === "Print" ? new PortalError("invalid_input", "Priority is required.", 400) : null);
  await open();
  await press("Start project");
  expect(alert()).toBe("Stopped before it was finished. Priority is required. Made so far: the project, 1 milestone and 1 of 2 tasks.");
  expect(field<HTMLInputElement>("Name")?.disabled).toBe(true);
  expect(button("Close")).toBeDefined();
  fx.on = null;
  await press("Go on");
  expect(dialog()).toBeNull();
  expect([sent("/workspaces/Eng/projects").length, sent("/projects/new-projects-1/milestones").length]).toEqual([1, 1]);
  expect(sent("/projects/new-projects-1/tasks").map((t) => t.title)).toEqual(["Book the hall", "Print", "Print"]);
});

it("looks before it makes a thing again when an answer was lost", async () => {
  fx.on = () => "lost";
  await open();
  await press("Start project");
  expect(dialog()).toBeNull();
  expect(fx.posts.filter((p) => p[0] === "POST").map((p) => p[2].title ?? p[2].name)).toEqual(["Autumn launch", "Beta", "Book the hall", "Print"]);
});

it("makes one from two quick presses, shows how far it is, and does not close meanwhile", async () => {
  let go: () => void = () => {};
  const wait = new Promise<void>((r) => { go = r; }), answer = fx.request.getMockImplementation();
  fx.request.mockImplementation(async (...a: [string, string, string, Record<string, unknown>]) => { if (a[1] === "POST" && a[3]?.title === "Print") await wait; return answer?.(...a); });
  await open();
  await press("Start project", 2);
  expect(said()).toContain("Making… 2 of 3");
  expect(button("Cancel")?.disabled).toBe(true);
  await act(async () => { field("Name")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); [...document.querySelectorAll<HTMLButtonElement>('.mini-dialog [aria-label="Close"]')].at(-1)?.click(); });
  expect(dialog()).not.toBeNull();
  go();
  await settle();
  expect(dialog()).toBeNull();
  expect(sent("/workspaces/Eng/projects")).toHaveLength(1);
});

it("does not start without a name or with one that is taken, and keeps the form open to change", async () => {
  await open("");
  await press("Start project");
  expect(alert()).toBe("Give it a name.");
  await type("Name", "spring launch");
  await press("Start project");
  expect(alert()).toContain("Not started. There is already a project with this name");
  expect(field<HTMLInputElement>("Name")?.disabled).toBe(false);
  expect(fx.posts).toEqual([]);
});

it("does not start on a failed read, and offers to try again", async () => {
  fx.boardFails = true;
  await open();
  expect(said()).toContain("The board did not load.");
  expect(button("Start project")?.disabled).toBe(true);
  fx.boardFails = false;
  await press("Try again");
  expect(said()).toContain("2 tasks");
  expect(button("Start project")?.disabled).toBe(false);
});

it("draws and sends a teammate's text as text, and leaves a password behind", async () => {
  fx.board = { board: { columns: [{ name: "<b>x</b>" }, null], sources: { columns: "project" } }, tasks: tasksOf({ title: "<img src=x>", notes: "password: hunter22", labels: [{}, "ok"] }, { title: 7 }, { title: "api_key=abc" }) };
  fx.milestones = [{ id: "m1", title: { a: 1 }, dueDate: 5 }];
  await open();
  expect(dialog()?.querySelector("img, b")).toBeNull();
  expect(said()).not.toContain("The board's columns");
  expect(said()).toContain("1 task and 1 note are left behind because they look like they hold a password.");
  await press("Start project");
  expect(JSON.stringify(fx.posts)).not.toMatch(/hunter22|api_key/);
  expect(sent("/projects/new-projects-1/tasks")[0]).toEqual({ title: "<img src=x>", labels: ["ok"] });
});
