// @vitest-environment happy-dom
// "Add to Schedule" on a milestone and on a project's target date, and the way back to the milestone from the event.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ToastHost } from "./kitx";
import { setAccount } from "./portal";
import type { ProjectRow } from "./projects";

const w = vi.hoisted(() => ({ milestones: vi.fn(), send: vi.fn(), instance: "v1", params: {} as Record<string, string> }));
vi.mock("./host", async (orig) => ({ ...(await orig<typeof import("./host")>()), mini: { get view() { return { id: "main", instance: w.instance }; }, portal: { request: async () => ({}) }, intents: { send: w.send }, ui: {} } }));
vi.mock("./portal", async (orig) => ({ ...(await orig<typeof import("./portal")>()), milestones: w.milestones }));
vi.mock("./sections/ProjectHome", () => ({ ProjectHome: () => <p>Project home</p>, LinkedWork: () => null }));
vi.mock("./sections/SinceLooked", () => ({ SinceLooked: () => null, milestoneByMe: () => {} }));
vi.mock("./sections/Memberships", () => ({ MembershipEditor: () => null }));
vi.mock("./session", () => ({ useLive: () => {}, useSession: () => ({
  account: "acct", people: [], isAdmin: false, role: "member", nav: { section: "projects", params: w.params }, me: { user: { id: "me", name: "Asha" } },
  org: { id: "org_1", name: "Acme", role: "member", workspaces: [] }, go: () => {}, nameOf: (id: string) => id,
}) }));
const { ProjectSheet } = await import("./sections/ProjectSheet");
const { rollupProjects } = await import("./projects");

const TODAY = "2026-12-24", root = document.createElement("div");
const stone = (title: string, o: object = {}) => ({ id: title.toLowerCase(), title, status: "open", dueDate: "2027-02-10", totalTasks: 0, doneTasks: 0, ...o });
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const buttons = () => [...document.querySelectorAll<HTMLButtonElement>("button")];
const find = (name: string) => buttons().find((b) => (b.getAttribute("aria-label") ?? b.querySelector(".t")?.textContent ?? b.textContent)?.trim() === name);
const press = async (name: string, times = 1) => { const b = find(name); if (!b) throw new Error(`no ${name}: ${document.body.textContent}`); await act(async () => { for (let i = 0; i < times; i++) b.click(); }); await settle(); };
const tab = () => document.querySelector('[aria-label="Project"] [aria-selected="true"]')?.textContent;
async function open(o: { manages?: boolean; tab?: string; milestone?: string; row?: Partial<ProjectRow> } = {}) {
  const row = { ...rollupProjects({ workspaces: [{ id: "ws_1", name: "Eng", role: "member", projects: [{ id: "p1", name: "Spring launch", role: o.manages ? "manager" : "member" }] }], tasks: [], meId: "me", today: TODAY }).find((r) => r.kind === "project"), ...o.row } as ProjectRow;
  expect(row.manages).toBe(!!o.manages);
  await act(async () => { render(<><ProjectSheet row={row} tasks={[]} today={TODAY} initialTab={o.tab} initialMilestone={o.milestone} onClose={() => {}} onChanged={async () => {}} /><ToastHost /></>, root); });
  await settle();
}
beforeEach(() => {
  document.body.append(root); setAccount("acct"); w.params = {}; w.instance = "v1";
  w.milestones.mockReset().mockResolvedValue([stone("Launch", { description: "Site is live." })]);
  w.send.mockReset().mockResolvedValue({ ok: true, status: "opened", handler: "dev.mini.schedule/view:main" });
});
afterEach(async () => {
  for (const b of buttons().filter((x) => x.textContent === "Dismiss")) await act(async () => { b.click(); });
  render(null, root); root.remove(); setAccount("");
});

it("gives a manager the action in the milestone's menu, and says that nothing is saved yet", async () => {
  await open({ manages: true, tab: "milestones" });
  expect(find("Add Launch to Schedule")).toBeUndefined();
  await press("More for Launch");
  await press("Add to Schedule");
  expect(w.send.mock.calls).toEqual([[{ intent: "create.event", data: {
    title: "Launch · Spring launch", notes: "Site is live.", start: "2027-02-10", back: { view: "main", params: { section: "projects", project: "p1", milestone: "launch" } },
  } }]]);
  expect(root.textContent).toContain("Opened in Schedule. Nothing is saved until you create the event.");
});

it("gives everyone else a labelled button, and sends once however often it is pressed", async () => {
  let answer: (v: unknown) => void = () => {};
  w.send.mockReturnValueOnce(new Promise((r) => { answer = r; }));
  await open({ tab: "milestones" });
  expect(find("More for Launch")).toBeUndefined();
  await press("Add Launch to Schedule", 3);
  expect(w.send).toHaveBeenCalledTimes(1);
  await act(async () => { answer({ ok: false, status: "cancelled", handler: null }); });
  await settle();
  expect(root.textContent).not.toContain("nothing was sent");
  await press("Add Launch to Schedule");
  expect(w.send).toHaveBeenCalledTimes(2);
});

it("offers nothing on a closed milestone, one without a date and one that has passed", async () => {
  const list = [stone("Closed", { status: "closed" }), stone("Undated", { dueDate: null }), stone("Past", { dueDate: "2026-12-23" }), stone("Odd", { dueDate: "<b>soon</b>" })];
  w.milestones.mockResolvedValue(list);
  await open({ tab: "milestones" });
  expect(root.textContent).toContain("Undated");
  expect(buttons().filter((b) => /Schedule/.test(b.getAttribute("aria-label") ?? ""))).toEqual([]);
  render(null, root);
  await open({ manages: true, tab: "milestones" });
  for (const m of list) {
    await press(`More for ${m.title}`);
    expect(find("Edit")).toBeTruthy();
    expect(find("Add to Schedule")).toBeUndefined();
    await press(`More for ${m.title}`);
  }
});

it("adds the target date from the Overview, and not once it has passed", async () => {
  await open({ tab: "overview", row: { targetDate: "2027-03-01" } });
  await press("Add to Schedule");
  expect(w.send.mock.calls[0]?.[0]).toMatchObject({ intent: "create.event", data: { title: "Target date · Spring launch", start: "2027-03-01" } });
  render(null, root);
  await open({ tab: "overview", row: { targetDate: "2026-12-01" } });
  expect(root.textContent).toContain("Target date");
  expect(find("Add to Schedule")).toBeUndefined();
});

it("leaves it to Mini to say that no app takes it, and says in plain words when Schedule does not open", async () => {
  w.send.mockResolvedValueOnce({ ok: false, status: "none", handler: null }).mockRejectedValueOnce(new Error("bridge timeout"));
  await open({ tab: "milestones" });
  await press("Add Launch to Schedule");
  expect(root.textContent).not.toContain("Install Schedule");
  await press("Add Launch to Schedule");
  expect(root.textContent).toContain("Schedule could not be opened. Try again.");
  expect(root.textContent).not.toContain("bridge timeout");
});

it("sends nothing from a pane of another workspace, and nothing that looks like a password", async () => {
  w.instance = "v1~other";
  await open({ tab: "milestones" });
  await press("Add Launch to Schedule");
  expect(root.textContent).toContain("open its workspace first");
  render(null, root);
  w.instance = "v1";
  w.milestones.mockResolvedValue([stone("Launch", { description: "password: hunter2" })]);
  await open({ tab: "milestones" });
  await press("Add Launch to Schedule");
  expect(root.textContent).toContain("looks like it holds a password or a key");
  expect(w.send).not.toHaveBeenCalled();
});

it("draws a teammate's words as text, and offers nothing when the milestones cannot be read", async () => {
  w.milestones.mockResolvedValue([stone("<img src=x>")]);
  await open({ tab: "milestones" });
  expect(root.querySelector("img")).toBeNull();
  expect(find("Add <img src=x> to Schedule")).toBeTruthy();
  render(null, root);
  w.milestones.mockRejectedValue({ status: 503, message: "Not now" });
  await open({ tab: "milestones" });
  expect(buttons().filter((b) => /Schedule/.test(b.getAttribute("aria-label") ?? ""))).toEqual([]);
});

it("opens at the milestone a link names, first in the list, once for each time it is followed", async () => {
  w.milestones.mockResolvedValue([stone("Beta", { dueDate: "2027-01-05" }), stone("Launch")]);
  w.params = { project: "p1", milestone: "launch" };
  await open();
  expect(tab()).toMatch(/^Milestones/);
  expect([...root.querySelectorAll('[aria-label="Milestones for Spring launch"] > li b')].map((b) => b.textContent)).toEqual(["Launch", "Beta"]);
  expect(root.textContent).not.toContain("From roadmap");
  render(null, root);
  await open();
  expect(tab()).toBe("Home");
  render(null, root);
  w.params = { project: "p2", milestone: "launch" };
  await open();
  expect(tab()).toBe("Home");
  render(null, root);
  w.params = { project: "p1", milestone: "gone" };
  await open();
  expect(root.textContent).toContain("The milestone you opened isn't in this list.");
});

it("says the target date under the project's name on every page of it, and that it is active only by saying nothing", async () => {
  await open({ row: { targetDate: "2026-12-21", status: "active" } });
  const head = () => document.querySelector('[role="dialog"]')?.textContent ?? "";
  expect(head()).toMatch(/Eng · Target .*2026, 3 days ago · /);
  expect(head()).not.toContain("Active");
  // Its Home says the state itself, in "How it stands" (projectPage.test.ts).
  await open({ tab: "overview", row: { targetDate: "2026-12-21", status: "paused" } });
  expect(head()).toContain("Paused");
});
