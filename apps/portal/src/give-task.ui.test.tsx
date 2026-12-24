// @vitest-environment happy-dom
// "Give a task…" on a teammate's sheet, over a pretend portal: one board and several, a project they are in alone, no board, a
// refusal, a lost answer, two quick presses, and who is not offered it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MeWorkspace, Person } from "./types";

const fx = vi.hoisted(() => ({
  tasks: [] as Record<string, unknown>[], members: {} as Record<string, unknown>, posts: [] as [string, unknown][], reads: [] as string[],
  post: null as null | (() => unknown), listFails: false, request: vi.fn(), openView: vi.fn(), role: "member", me: "me", workspaces: [] as unknown[], context: {} as Record<string, string>,
}));
vi.mock("./host", async (orig) => ({ ...(await orig<typeof import("./host")>()), mini: { portal: { request: fx.request }, ui: { openView: fx.openView }, get context() { return fx.context; } } }));
vi.mock("./session", async (orig) => ({ ...(await orig<typeof import("./session")>()), useSession: () => ({
  account: "acct", role: fx.role, isAdmin: false, isOperator: false, me: { user: { id: fx.me, name: "Asha" } }, nameOf: (id: string) => id, go: () => {},
  org: { id: "acct/org_1", name: "Acme", workspaces: fx.workspaces },
}) }));
const { PersonSheet } = await import("./sections/PersonSheet");
const { ToastHost } = await import("./kitx");
const { clearPortalGetCache, setAccount } = await import("./portal");
const { PortalError } = await import("./host");

const root = document.body.appendChild(document.createElement("div"));
const space = (id: string, ...projects: string[]) => ({ id: `acct/${id}`, name: id, role: "member", projects: projects.map((p) => ({ id: p, name: p, role: "" })) }) as unknown as MeWorkspace;
const team = (workspaceId: string, role = "member") => ({ workspaceId, name: workspaceId, role, lead: false });
const ben: Person = { userId: "ben", name: "Ben", email: "ben@acme.test", role: "member", teams: [team("Eng")] };
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const onClose = vi.fn();
const show = async (person = ben) => { await act(async () => { render(<><PersonSheet person={person} people={[person]} onOpen={() => {}} onClose={onClose} onSaved={async () => {}} /><ToastHost /></>, root); }); await settle(); };
const button = (name: string) => [...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name);
const press = async (name: string) => { const b = button(name); if (!b) throw new Error(`missing ${name} in ${document.body.textContent}`); await act(async () => { b.click(); }); await settle(); };
const dialog = () => document.querySelector<HTMLElement>('.mini-dialog');
const field = <T extends HTMLElement>(label: string) => { const l = [...(dialog()?.querySelectorAll("label") ?? [])].find((x) => x.textContent === label); return document.getElementById(l?.getAttribute("for") ?? "") as T | null; };
const type = async (label: string, value: string) => { const el = field<HTMLInputElement>(label); if (!el) throw new Error(`missing ${label}`); await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const pick = async (value: string) => { const el = field<HTMLSelectElement>("Where"); if (!el) throw new Error("no choice"); await act(async () => { el.value = value; el.dispatchEvent(new Event("change", { bubbles: true })); }); };
const alert = () => dialog()?.querySelector('[role="alert"]')?.textContent ?? "";
const open = async (title = "Book the hall") => { await show(); await press("Give a task…"); await type("Title", title); };

beforeEach(() => {
  setAccount("acct"); clearPortalGetCache();
  Object.assign(fx, { tasks: [], members: {}, posts: [], reads: [], post: null, listFails: false, role: "member", me: "me", workspaces: [space("Eng")], context: { workspace: "acct/Eng" } });
  fx.request.mockImplementation(async (_account: string, method: string, path: string, body: Record<string, unknown>) => {
    if (method === "POST") {
      fx.posts.push([path, body]);
      const [, kind, id] = path.split("/") as [string, string, string];
      const project = kind === "projects" ? id : null;
      const task = { id: `t${fx.posts.length}`, workspaceId: "Eng", projectId: project, assignedBy: "user:me", ...body, scope: { workspace: { id: "Eng", name: "Eng" }, project: project && { id, name: id } } };
      if (fx.post) return fx.post();
      fx.tasks.push(task);
      return { task };
    }
    fx.reads.push(path);
    const members = /^\/projects\/([^/]+)\/members$/.exec(path)?.[1];
    if (members) { const got = fx.members[members]; if (got instanceof Error) throw got; return { members: got ?? [] }; }
    if (fx.listFails) throw new PortalError("upstream_error", "offline", 503);
    return { tasks: [...fx.tasks] };
  });
});
afterEach(() => { act(() => render(null, root)); vi.clearAllMocks(); document.querySelectorAll(".mini-toast").forEach((e) => { e.remove(); }); });

it("gives a task on the one board both are on, shows it in the list, and opens it from the toast", async () => {
  await open();
  // One board is no choice: it is said, with who sees it.
  expect(field("Where")).toBeNull();
  expect(dialog()?.textContent).toContain("WhereEngEveryone on Eng can see it.");
  await type("Due (optional)", "2099-03-01");
  await press("Give task");
  expect(fx.posts).toEqual([["/workspaces/Eng/tasks", { title: "Book the hall", due: "2099-03-01", assignee: "user:ben" }]]);
  expect(dialog()).toBeNull();
  expect(document.body.textContent).toContain("Given to Ben");
  expect(document.querySelector('ul[aria-label="Open tasks you can both see"]')?.textContent).toContain("Book the hallEng · You gave this");
  await press("Open task");
  expect(fx.openView).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ params: expect.objectContaining({ workspace: "Eng", task: "t1" }) }));
  // The next one starts empty.
  await press("Give a task…");
  expect(field<HTMLInputElement>("Title")?.value).toBe("");
});

it("offers every board both are on, the one in front first, and asks only about projects elsewhere", async () => {
  fx.workspaces = [space("Eng", "Launch"), space("Ops", "Payroll", "Move", "Attic")];
  fx.context = { workspace: "acct/Eng", project: "Launch" };
  fx.members = { Move: [{ userId: "ben", role: "member" }], Attic: [{ userId: "ben", role: "viewer" }], Payroll: [{ userId: "cal", role: "member" }] };
  await show();
  expect(fx.reads.filter((p) => p.endsWith("/members"))).toEqual([]);
  await press("Give a task…");
  expect(fx.reads.filter((p) => p.endsWith("/members")).sort()).toEqual(["/projects/Attic/members", "/projects/Move/members", "/projects/Payroll/members"]);
  expect([...(field<HTMLSelectElement>("Where")?.options ?? [])].map((o) => o.textContent)).toEqual(["Eng › Launch", "Eng", "Ops › Move"]);
  expect(field<HTMLSelectElement>("Where")?.value).toBe("project:Launch");
  await type("Title", "Pack");
  await pick("project:Move");
  expect(dialog()?.textContent).toContain("Everyone on Ops › Move can see it.");
  await press("Give task");
  expect(fx.posts).toEqual([["/projects/Move/tasks", { title: "Pack", assignee: "user:ben" }]]);
});

it("says why when there is no board they both work on, and takes a failed read for no such answer", async () => {
  fx.workspaces = [space("Ops", "Move")];
  await show();
  await press("Give a task…");
  expect(dialog()?.textContent).toContain("There is no board yet where you and Ben both work.");
  expect(button("Give task")).toBeUndefined();
  act(() => render(null, root));
  clearPortalGetCache();
  fx.members = { Move: new PortalError("upstream_error", "offline", 503) };
  await show();
  await press("Give a task…");
  expect(dialog()?.textContent).toContain("Could not read who is in your projects");
  expect(dialog()?.textContent).not.toContain("There is no board");
});

it("offers what is known when one project could not be read, and says so", async () => {
  fx.workspaces = [space("Eng"), space("Ops", "Move")];
  fx.members = { Move: new PortalError("upstream_error", "offline", 503) };
  await show();
  await press("Give a task…");
  expect(dialog()?.textContent).toContain("Some of your projects could not be checked.");
  expect(button("Give task")?.disabled).toBe(false);
});

it("keeps what was typed when it is refused, and through closing the box", async () => {
  fx.post = () => { throw new PortalError("invalid_input", "Ben cannot work on this board: Ben is not a member of it.", 400); };
  await open();
  await press("Give task");
  expect(alert()).toBe("Not given. Ben cannot work on this board: Ben is not a member of it.");
  expect(field<HTMLInputElement>("Title")?.value).toBe("Book the hall");
  await press("Cancel");
  expect(dialog()).toBeNull();
  await press("Give a task…");
  expect(field<HTMLInputElement>("Title")?.value).toBe("Book the hall");
  await type("Title", " ");
  await press("Give task");
  expect(alert()).toBe("Give it a name.");
  expect(fx.posts).toHaveLength(1);
});

it("makes one task from two quick presses", async () => {
  await open();
  const b = button("Give task");
  await act(async () => { b?.click(); b?.click(); });
  await settle();
  expect(fx.posts).toHaveLength(1);
});

it("does not make a second task when the answer to the first was lost", async () => {
  const lost = () => { fx.tasks.push({ id: "t9", title: "Book the hall", workspaceId: "Eng", projectId: null, assignee: "user:ben", assignedBy: "user:me" }); throw new PortalError("upstream_error", "The portal did not answer.", 502); };
  // Found at once where the list can be read.
  fx.post = lost;
  await open();
  await press("Give task");
  expect(document.body.textContent).toContain("Given to Ben");
  expect(fx.posts).toHaveLength(1);
  act(() => render(null, root));
  // Else it says that it cannot tell, and the next press looks before it sends.
  fx.tasks = []; fx.posts = []; clearPortalGetCache();
  fx.post = () => { fx.listFails = true; return lost(); };
  await open();
  await press("Give task");
  expect(alert()).toContain("cannot tell yet whether the task was made");
  fx.listFails = false;
  await press("Give task");
  expect(fx.posts).toHaveLength(1);
  expect(dialog()).toBeNull();
});

it("tries again for real when the lost one never arrived", async () => {
  fx.post = () => { throw new PortalError("upstream_error", "The portal did not answer.", 502); };
  await open();
  await press("Give task");
  expect(alert()).toBe("Not given. The portal did not answer.");
  fx.post = null;
  await press("Give task");
  expect(fx.posts).toHaveLength(2);
  expect(dialog()).toBeNull();
});

it("closes the box alone on Escape", async () => {
  await open();
  await act(async () => { field("Title")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  await settle();
  expect(dialog()).toBeNull();
  expect(onClose).not.toHaveBeenCalled();
});

it("is not offered to a guest, to someone who only reads, for a guest, or on one's own sheet", async () => {
  await show();
  expect(button("Give a task…")).toBeDefined();
  for (const change of [() => { fx.role = "guest"; }, () => { fx.role = "member"; fx.workspaces = [{ ...space("Eng", "Launch"), role: "viewer" }]; }, () => { fx.workspaces = [space("Eng")]; fx.me = "ben"; }]) {
    act(() => render(null, root));
    change();
    await show();
    expect(button("Give a task…")).toBeUndefined();
  }
  act(() => render(null, root));
  fx.me = "me";
  await show({ ...ben, role: "guest" });
  expect(button("Give a task…")).toBeUndefined();
});
