// @vitest-environment happy-dom
// "Write up these projects…" on the Projects page: where it is, what it reads (nothing more), what it sends and what it says.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ToastHost } from "./kitx";

const w = vi.hoisted(() => ({ send: vi.fn(), instance: "v1", isAdmin: false, tasks: vi.fn(), projects: vi.fn(), summaries: vi.fn() }));
vi.mock("./host", async (orig) => ({ ...(await orig<typeof import("./host")>()), mini: { context: {}, get view() { return { id: "main", instance: w.instance }; }, portal: { request: async () => ({}) }, intents: { send: w.send }, ui: {} } }));
vi.mock("./portal", async (orig) => ({ ...(await orig<typeof import("./portal")>()), getAccount: () => "acct", orgTasks: w.tasks, projects: w.projects, projectSummaries: w.summaries }));
vi.mock("./session", () => ({ useSession: () => ({
  account: "acct", people: [], isAdmin: w.isAdmin, role: "member", nav: { section: "projects", params: {} }, me: { user: { id: "u1", name: "Uma", email: "u@x.test" } },
  org: { id: "org_1", name: "Acme", role: "member", workspaces: [
    { id: "ws_1", name: "Design", role: "member", projects: [{ id: "p1", name: "Website", role: "" }, { id: "p2", name: "Spring launch", role: "" }, { id: "p3", name: "Old site", role: "" }] },
    { id: "ws_2", name: "Finance", role: "member", projects: [{ id: "p4", name: "Payroll", role: "" }] },
  ] },
  badges: {}, go: () => {}, reloadMe: async () => {},
}) }));
const { Projects } = await import("./sections/Projects");

const root = document.createElement("div");
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const buttons = () => [...document.querySelectorAll<HTMLButtonElement>("button")];
const find = (name: string) => buttons().find((b) => b.getAttribute("aria-label") === name || (b.querySelector(".t")?.firstChild?.textContent ?? b.textContent)?.trim() === name);
const press = async (name: string, times = 1) => { const b = find(name); if (!b) throw new Error(`no ${name}: ${document.body.textContent}`); await act(async () => { for (let i = 0; i < times; i++) b.click(); }); await settle(); };
const open = async () => { await act(async () => { render(<><Projects /><ToastHost /></>, root); }); await settle(); };
const offer = async () => { await press("More actions"); await press("Write up these projects…"); };
const sent = () => w.send.mock.calls.at(-1)?.[0];

beforeEach(() => {
  document.body.append(root); w.instance = "v1"; w.isAdmin = false;
  w.tasks.mockReset().mockResolvedValue([{ id: "t1", workspaceId: "ws_1", projectId: "p2", title: "Pay", due: "2020-01-01" }]);
  w.projects.mockReset().mockImplementation(async (ws: string) => (ws === "ws_1" ? [{ id: "p3", slug: "p3", name: "Old site", status: "archived" }] : []));
  w.summaries.mockReset().mockResolvedValue(null);
  w.send.mockReset().mockResolvedValue({ ok: true, status: "delivered", handler: "dev.mini.notes/action:create" });
});
afterEach(async () => {
  for (const b of buttons().filter((x) => x.textContent === "Dismiss")) await act(async () => { b.click(); });
  render(null, root); root.remove();
});

it("saves how every project shown stands to Notes, with one press and without reading anything again", async () => {
  await open();
  await offer();
  expect(document.querySelector('[role="menu"]')?.getAttribute("aria-label")).toBe("Write up 3 projects");
  expect(document.querySelector('[role="menu"]')?.textContent).toContain("How things stand in 3 projects");
  const reads = [w.tasks, w.projects, w.summaries].map((f) => f.mock.calls.length);
  await press("Status note in Notes", 3);
  expect(w.send).toHaveBeenCalledTimes(1);
  expect(sent()).toMatchObject({ intent: "create.note", data: { title: expect.stringMatching(/^Projects, /) } });
  expect(sent().data.text).toMatch(/^3 projects\. 1 finished or archived project left out\.\n\n## Needs attention\n\n- \*\*Spring launch\*\* \(Design\): off track, 1 task overdue\n {2}- 0 of 1 done\n\n## Everything else\n\n- \*\*Website\*\* \(Design\)/);
  expect(sent().data.text).toContain("- **Payroll** (Finance)");
  expect([w.tasks, w.projects, w.summaries].map((f) => f.mock.calls.length)).toEqual(reads);
  expect(root.textContent).toContain("Saved to Notes.");
  expect(document.querySelector('[role="menu"]')).toBeNull();
});

it("writes up only what the filters show, and opens a question that is not sent", async () => {
  w.send.mockResolvedValue({ ok: true, status: "opened", handler: "dev.mini.agent/view:main" });
  await open();
  await act(async () => { buttons().find((b) => b.textContent?.startsWith("Needs attention"))?.click(); });
  await press("More actions");
  await press("Write up this project…");
  await press("Ask the Agent for a summary");
  expect(sent()).toMatchObject({ intent: "ask.agent", data: { attachments: [{ kind: "text", text: expect.stringMatching(/^1 project that needs attention\./) }] } });
  expect(sent().data.attachments[0].text).not.toContain("Payroll");
  expect(sent().data).not.toHaveProperty("send");
  expect(root.textContent).toContain("Nothing is asked until you send it.");
});

it("says in the note what the page could not read", async () => {
  w.tasks.mockRejectedValue(new Error("offline"));
  w.projects.mockRejectedValue(new Error("offline"));
  w.summaries.mockRejectedValue(new Error("offline"));
  await open();
  await offer();
  await press("Status note in Notes");
  expect(sent().data.text).toMatch(/^4 projects\.\n\nTasks could not be read, so some counts and dates are missing\. Some project details could not be read, so target dates and health may be missing\. Some check-ins and milestone dates could not be read\.\n\n- \*\*/);
  expect(sent().data.text).not.toContain("on track");
});

it("is offered once the page has read what it can, beside what an admin has there", async () => {
  let answer: (v: unknown) => void = () => {};
  w.summaries.mockImplementation(() => new Promise((r) => { answer = r; }));
  await open();
  expect(find("More actions")).toBeUndefined();
  w.isAdmin = true;
  w.summaries.mockResolvedValue(null);
  await act(async () => { answer(null); });
  render(null, root);
  await open();
  find("More actions")?.focus();
  await press("More actions");
  expect([...document.querySelectorAll('[role="menuitem"]')].map((b) => b.textContent)).toEqual(["Write up these projects…", "Import project…"]);
  // The keyboard goes into the second menu, and back to the button they both came from.
  await press("Write up these projects…");
  expect(document.activeElement?.textContent).toContain("Status note in Notes");
  await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  await settle();
  expect(document.querySelector('[role="menu"]')).toBeNull();
  expect(document.activeElement?.getAttribute("aria-label")).toBe("More actions");
});

it("hands on nothing from a pane of another workspace, and nothing that looks like a password", async () => {
  w.instance = "v1~other";
  await open();
  await offer();
  await press("Status note in Notes");
  expect(root.textContent).toContain("open its workspace first");
  w.instance = "v1";
  w.projects.mockImplementation(async () => []);
  w.summaries.mockResolvedValue([{ project: { id: "p1", name: "Website" }, tasks: { total: 1, open: 1, done: 0, overdue: 0, blocked: 0 }, milestones: { open: 0, closed: 0, nextDue: null }, latestUpdate: { id: "u", health: "on_track", body: "password: hunter2", createdAt: 1 } }]);
  render(null, root);
  await open();
  await offer();
  await press("Ask the Agent for a summary");
  expect(root.textContent).toContain("looks like it holds a password or a key");
  expect(w.send).not.toHaveBeenCalled();
});
