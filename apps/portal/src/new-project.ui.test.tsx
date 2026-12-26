// @vitest-environment happy-dom
// "New project" on the Projects page, over a pretend portal: who is offered it, from nothing or like a project there is, the workspace
// it starts in, one pick after another, a failed read, a page with no project yet, and a teammate's odd names.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const fx = vi.hoisted(() => ({
  posts: [] as [string, string, Record<string, unknown>][], fails: new Set<string>(), wait: {} as Record<string, Promise<void>>, details: {} as Record<string, Record<string, unknown>[]>,
  request: vi.fn(), role: "member", spaces: [] as unknown[], go: vi.fn(), reloadMe: vi.fn(async () => {}),
}));
vi.mock("./host", async (orig) => ({
  ...(await orig<typeof import("./host")>()), appsAt: async () => [],
  mini: { context: {}, portal: { request: fx.request }, ui: {}, onActive: () => () => {}, kv: { get: async () => undefined, set: async () => {}, delete: async () => {}, list: async () => [], getPrefix: async () => [] } },
}));
vi.mock("./session", async (orig) => ({ ...(await orig<typeof import("./session")>()), useLive: () => {}, useSession: () => ({
  account: "acct", role: fx.role, isAdmin: fx.role === "owner", people: [], badges: {}, nav: { section: "projects", params: {} }, me: { user: { id: "me", name: "Asha" }, orgs: [] },
  nameOf: (id: string) => id, go: fx.go, reloadMe: fx.reloadMe, org: { id: "acct/org_1", name: "Acme", role: fx.role, workspaces: fx.spaces },
}) }));
const { Projects } = await import("./sections/Projects");
const { ToastHost } = await import("./kitx");
const { clearPortalGetCache, setAccount } = await import("./portal");
const { PortalError } = await import("./host");

const root = document.body.appendChild(document.createElement("div"));
const space = (id: string, role: string, projects: [string, string][] = [], name = id) => ({ id: `acct/${id}`, name, role, projects: projects.map(([p, n]) => ({ id: `acct/${p}`, name: n, role: "" })) });
const settle = async () => { for (let i = 0; i < 12; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const show = async () => { act(() => render(null, root)); await act(async () => { render(<><Projects /><ToastHost /></>, root); }); await settle(); };
const buttons = (label: string) => [...document.querySelectorAll("button")].filter((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === label);
const press = async (label: string) => { const b = buttons(label).at(-1); if (!b) throw new Error(`missing ${label} in ${document.body.textContent}`); await act(async () => { b.click(); }); await settle(); };
const dialog = () => document.querySelector<HTMLElement>(".mini-dialog");
const said = () => dialog()?.textContent ?? "";
const field = <T extends HTMLElement>(label: string) => { const l = [...(dialog()?.querySelectorAll("label") ?? [])].find((x) => x.textContent === label); return document.getElementById(l?.getAttribute("for") ?? "") as T | null; };
const set = async (label: string, value: string, kind = "input") => { const el = field<HTMLInputElement>(label); if (!el) throw new Error(`missing ${label}`); await act(async () => { el.value = value; el.dispatchEvent(new Event(kind, { bubbles: true })); }); };
const from = async (id: string) => { await set("Start from", id, "change"); await settle(); };
const choices = (label: string) => [...(field<HTMLSelectElement>(label)?.options ?? [])].map((o) => o.textContent);
const sent = (path: string) => fx.posts.filter((p) => p[1] === path).map((p) => p[2]);

beforeEach(() => {
  setAccount("acct"); clearPortalGetCache(); localStorage.clear();
  Object.assign(fx, { posts: [], fails: new Set(), wait: {}, role: "member",
    spaces: [space("Ops", "admin", [["p2", "Office move"]], "Operations"), space("Eng", "admin", [["p1", "Spring launch"], ["p3", "Beta"]], "Engineering"), space("HR", "member", [["p4", "Hiring"]])],
    details: { Eng: [{ id: "p1", slug: "spring-launch", name: "Spring launch", targetDate: "2027-03-01", description: "Ship it." }, { id: "p3", slug: "beta", name: "Beta", status: "completed" }] } });
  fx.request.mockImplementation(async (_account: string, method: string, full: string, body: Record<string, unknown>) => {
    const path = full.split("?")[0] ?? "";
    if (method !== "GET") {
      fx.posts.push([method, path, body]);
      const kind = path.split("/").at(-1) as string;
      return { [kind.slice(0, -1)]: { id: `new-${kind}-${fx.posts.length}`, ...body } };
    }
    await fx.wait[path];
    if (fx.fails.has(path)) throw new PortalError("upstream_error", "That did not load.", 503);
    const ws = /^\/workspaces\/(\w+)\/projects$/.exec(path)?.[1];
    if (ws) return { projects: fx.details[ws] ?? [] };
    if (path.endsWith("/summary")) throw new PortalError("not_found", "no route", 404);
    if (path === "/projects/p1/milestones") return { milestones: [{ id: "m1", title: "Launch day", dueDate: "2027-02-20" }] };
    if (path === "/projects/p1/board") return { board: {}, tasks: [{ id: "t1", title: "Book the hall", labels: [] }] };
    if (path === "/projects/p2/board") return { board: {}, tasks: [{ id: "t2", title: "Pack" }, { id: "t3", title: "Move" }] };
    return {};
  });
});
afterEach(async () => {
  for (const b of buttons("Dismiss")) await act(async () => { b.click(); });
  act(() => render(null, root)); vi.clearAllMocks();
});

it("starts an empty project right there, with nothing to bring along", async () => {
  await show();
  await press("New project");
  expect(dialog()?.getAttribute("aria-label") ?? said()).toContain("New project");
  expect(fx.go).not.toHaveBeenCalled();
  expect(choices("Workspace")).toEqual(["Operations", "Engineering"]);
  // Every project they can read, the finished one last.
  expect(choices("Start from")).toEqual(["Nothing", "Hiring", "Office move", "Spring launch", "Beta"]);
  expect(said()).not.toMatch(/Bring along|stay behind|what you bring/);
  // Its workspace's people see a project from the start, added to it or not.
  expect(said()).toContain("Everyone in Operations can open it.");
  await set("Name", "Autumn launch");
  await set("Target date (optional)", "2027-09-01");
  await press("Start project");
  expect(fx.posts).toEqual([["POST", "/workspaces/Ops/projects", { name: "Autumn launch", slug: "autumn-launch", targetDate: "2027-09-01" }]]);
  expect(dialog()).toBeNull();
  expect(fx.reloadMe).toHaveBeenCalled();
  expect(root.textContent).toContain("Started Autumn launch");
  await press("Open");
  expect(fx.go).toHaveBeenCalledWith("projects", { project: "new-projects-1" });
});

it("starts like a picked one, in that one's workspace until they choose another", async () => {
  await show();
  await press("New project");
  await from("p1");
  expect(field<HTMLSelectElement>("Workspace")?.value).toBe("Eng");
  for (const words of ["Bring along", "1 milestone", "1 task", "The description", "People, comments and shared items stay behind."]) expect(said()).toContain(words);
  expect(said()).not.toContain("Everyone in");
  await set("Workspace", "Ops", "change");
  expect(said()).toContain("Everyone in Operations can see what you bring along.");
  await set("Workspace", "Eng", "change");
  await set("Name", "Autumn launch");
  await set("Target date (optional)", "2027-03-11");
  expect(said()).toContain("Milestones and due dates move 10 days later.");
  await press("Start project");
  expect(sent("/workspaces/Eng/projects")).toEqual([{ name: "Autumn launch", slug: "autumn-launch", description: "Ship it.", targetDate: "2027-03-11" }]);
  expect(fx.posts.slice(1).map((p) => p[2].title)).toEqual(["Launch day", "Book the hall"]);
  expect(fx.posts[1]?.[2]).toHaveProperty("dueDate", "2027-03-02");
});

it("never brings the project picked before along, nor anything once Nothing is picked again", async () => {
  let go: () => void = () => {};
  await show();
  await press("New project");
  await set("Name", "Autumn launch");
  await from("p1");
  fx.wait["/projects/p2/board"] = new Promise<void>((r) => { go = r; });
  await from("p2");
  expect(said()).not.toContain("1 task");
  expect(buttons("Start project")[0]?.disabled).toBe(true);
  go();
  await settle();
  expect(said()).toContain("2 tasks");
  await from("");
  expect(said()).not.toContain("Bring along");
  await press("Start project");
  expect(fx.posts).toHaveLength(1);
  expect(fx.posts[0]?.[2]).toEqual({ name: "Autumn launch", slug: "autumn-launch" });
});

it("does not start like one it could not read, its date and description included, and offers to try again", async () => {
  fx.fails.add("/workspaces/Eng/projects");
  await show();
  await press("New project");
  await from("p1");
  expect(said()).toContain("That did not load.");
  expect(buttons("Start project")[0]?.disabled).toBe(true);
  fx.fails.clear();
  await act(async () => { [...(dialog()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Try again")?.click(); });
  await settle();
  expect(said()).toContain("The description");
  expect(buttons("Start project")[0]?.disabled).toBe(false);
});

it("is offered only to someone who may create a project somewhere, and one workspace is no choice", async () => {
  const offered = async () => { await show(); return buttons("New project").length; };
  expect(await offered()).toBe(1);
  fx.spaces = [space("Eng", "member", [["p1", "Spring launch"]])];
  expect(await offered()).toBe(0);
  fx.role = "guest"; fx.spaces = [space("Eng", "admin", [["p1", "Spring launch"]])];
  expect(await offered()).toBe(0);
  fx.role = "owner"; fx.spaces = [space("Eng", "", [["p1", "Spring launch"]], "Engineering")];
  expect(await offered()).toBe(1);
  await press("New project");
  expect(field("Workspace")).toBeNull();
  expect(said()).toContain("WorkspaceEngineering");
});

it("offers it once on a page with no project yet, and a workspace first where there is none", async () => {
  fx.spaces = [space("Eng", "admin")];
  await show();
  expect(buttons("New project")).toHaveLength(1);
  // Nothing to count or to search yet, so neither is there.
  expect(root.textContent).not.toContain("Open tasks");
  expect(root.querySelector('[placeholder="Search projects"]')).toBeNull();
  await press("New project");
  // Nothing to start from is no choice either.
  expect(field("Start from")).toBeNull();
  fx.spaces = [space("Eng", "member")];
  await show();
  expect(buttons("New project")).toHaveLength(0);
  expect(root.textContent).toContain("A workspace admin can start one, and it shows up here.");
  fx.role = "owner"; fx.spaces = [];
  await show();
  expect(buttons("New project")).toHaveLength(0);
  await press("Make a workspace");
  expect(fx.go).toHaveBeenCalledWith("adminws");
});

it("draws a teammate's names as text, and tells two of the same name apart", async () => {
  fx.spaces = [space("Ops", "admin", [["p2", "Launch"]], "Operations"), space("Eng", "admin", [["p1", "launch"], ["p5", "<img src=x>\nnow"]], "Engineering")];
  await show();
  await press("New project");
  expect(choices("Start from")).toEqual(["Nothing", "<img src=x> now", "launch (Engineering)", "Launch (Operations)"]);
  expect(dialog()?.querySelector("img")).toBeNull();
});

it("asks before Escape drops a name that was typed", async () => {
  await show();
  expect(root.querySelector('[placeholder="Search projects"]')).not.toBeNull();
  const pressEscape = async () => { await act(async () => { (field("Name") ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); await settle(); };
  await press("New project");
  await pressEscape();
  expect(dialog()).toBeNull();
  await press("New project");
  await set("Name", "Autumn launch");
  await pressEscape();
  expect(document.body.textContent).toContain("Leave without saving?");
  await press("Keep editing");
  expect(field<HTMLInputElement>("Name")?.value).toBe("Autumn launch");
  await press("Cancel");
  expect(dialog()).toBeNull();
});
