// @vitest-environment happy-dom
// "Write it up…" on a project's Home, over a pretend portal: what is read when, what is sent, and what is said about it.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MiniApiError } from "@mini/sdk";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import { ToastHost } from "./kitx";
import { clearPortalGetCache, setAccount } from "./portal";
import type { ProjectRow } from "./projects";
import type { OrgTask } from "./types";

const w = vi.hoisted(() => ({ request: vi.fn(), send: vi.fn(), instance: "v1" }));
vi.mock("./host", async (orig) => ({ ...(await orig<typeof import("./host")>()), appsAt: async () => [], mini: { get view() { return { id: "main", instance: w.instance }; }, portal: { request: w.request }, intents: { send: w.send }, ui: {} } }));
vi.mock("./session", () => ({ useLive: () => {}, useSession: () => ({
  account: "acct", people: [], isAdmin: false, isOperator: false, role: "member", me: { user: { id: "acct/me", name: "Asha" } }, go: () => {}, nameOf: (id: string) => id,
  org: { id: "org_1", name: "Acme", role: "member", workspaces: [{ id: "ws1", name: "Design", role: "member", projects: [{ id: "p1", name: "Spring launch", role: "" }] }] },
}) }));
vi.mock("./sections/DocumentReviews", () => ({ DocumentReviews: () => null }));
const { ProjectHome } = await import("./sections/ProjectHome");
const { forgetTeamItems } = await import("./sections/TeamItems");

const TODAY = "2026-12-24", root = document.createElement("div");
let milestones: () => Promise<unknown>, rooms: () => Promise<unknown>;
const row = (o: Partial<ProjectRow> = {}) => ({ key: "p1", kind: "project", projectId: "p1", workspaceId: "ws1", name: "Spring launch", status: "active", targetDate: null, manages: false, ...o }) as ProjectRow;
const late = { id: "t1", title: "<img src=x> Pay", projectId: "p1", workspaceId: "ws1", due: "2026-12-20", done: false, assignee: "user:me", assigneeLabel: "Asha", blocked: false, approvalStatus: null } as unknown as OrgTask;
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const buttons = () => [...document.querySelectorAll<HTMLButtonElement>("button")];
const find = (name: string) => buttons().find((b) => (b.querySelector(".t")?.firstChild?.textContent ?? b.textContent)?.trim() === name);
const press = async (name: string, times = 1) => { const b = find(name); if (!b) throw new Error(`no ${name}: ${document.body.textContent}`); await act(async () => { for (let i = 0; i < times; i++) b.click(); }); await settle(); };
const choose = async (name: string) => { await press("Write it up…"); await press(name); };
const reads = (part: string) => w.request.mock.calls.filter((c) => String(c[2]).includes(part)).length;
const sent = () => w.send.mock.calls[0]?.[0];
const show = async (o?: Partial<ProjectRow>, tasks: OrgTask[] | undefined = [late]) => { await act(async () => { render(<><ProjectHome row={row(o)} tasks={tasks} today={TODAY} onTab={() => {}} /><ToastHost /></>, root); }); await settle(); };

beforeEach(() => {
  document.body.append(root); setAccount("acct"); clearPortalGetCache(); forgetTeamItems(); w.instance = "v1";
  milestones = async () => ({ milestones: [{ id: "m1", title: "Beta", status: "open", dueDate: "2026-12-30" }] });
  rooms = async () => ({ head: 1, entries: { [discussionEntryId("dev.mini.notes", "brief")]: { seq: 1, value: { v: 1, app: "dev.mini.notes", key: "brief", title: "Brief", conversation: "c1", count: 2, lastSeq: 2, lastAt: Date.now() - 1000, lastBy: "sara", lastByName: "Sara", with: { to: "me", toName: "Asha", by: "sara", byName: "Sara", at: Date.now() - 1000 } } } } });
  w.request.mockReset().mockImplementation(async (_a: string, _m: string, path: string) => {
    if (path.includes("/milestones")) return milestones();
    if (path.endsWith("/core/items")) return rooms();
    if (path.includes("/collab/")) return { head: 1, entries: {} };
    return {};
  });
  w.send.mockReset().mockResolvedValue({ ok: true, status: "delivered", handler: "dev.mini.notes/action:create" });
});
afterEach(async () => {
  for (const b of buttons().filter((x) => x.textContent === "Dismiss")) await act(async () => { b.click(); });
  render(null, root); root.remove(); setAccount("");
});

it("saves an agenda to Notes from what the page has read, and asks for nothing twice", async () => {
  await show();
  const before = w.request.mock.calls.length;
  expect(reads("/projects/p1/milestones")).toBe(1);
  await press("Write it up…");
  expect(find("Write it up…")?.getAttribute("aria-expanded")).toBe("true");
  expect(w.request.mock.calls).toHaveLength(before);
  await press("Agenda in Notes", 3);
  expect(w.request.mock.calls).toHaveLength(before);
  expect(w.send).toHaveBeenCalledTimes(1);
  expect(sent()).toMatchObject({ intent: "create.note", data: { title: expect.stringMatching(/^Spring launch, /), back: { view: "main", params: { section: "projects", project: "p1" } } } });
  const text = sent().data.text;
  expect(text).toMatch(/^## Late\n\n- ‹img src=x› Pay \(Asha\), was due .*\n\n## Next dates\n\n- Milestone Beta, due .*\n\n## Waiting on an answer\n\n- Brief, with Asha, from Sara\n\n## Decisions\n\n- $/);
  expect(root.textContent).toContain("Saved to Notes.");
  expect(find("Agenda in Notes")).toBeUndefined();
});

it("opens a question in the Agent, and says that nothing is asked yet", async () => {
  w.send.mockResolvedValue({ ok: true, status: "opened", handler: "dev.mini.agent/view:main" });
  await show();
  await choose("Catch me up with the Agent");
  expect(sent()).toMatchObject({ intent: "ask.agent", data: { prompt: expect.stringContaining("Catch me up on Spring launch"), attachments: [{ kind: "text", text: expect.stringContaining("Pay (you), was due") }] } });
  expect(sent().data).not.toHaveProperty("send");
  expect(root.textContent).toContain("Opened in the Agent. Nothing is asked until you send it.");
});

it("names what could not be read, but takes a portal without milestones as having none", async () => {
  milestones = async () => { throw new Error("offline"); };
  rooms = async () => { throw new Error("offline"); };
  await act(async () => { render(h(ProjectHome, { row: row(), tasks: undefined, today: TODAY, onTab: () => {} }), root); });
  await settle();
  await choose("Agenda in Notes");
  expect(sent().data.text).toMatch(/^Tasks could not be read\. Milestone dates could not be read\. Discussions could not be read\.\n\n## Decisions/);
  w.send.mockClear();
  milestones = async () => { throw Object.assign(new MiniApiError("not_found", "no route"), { status: 404 }); };
  await choose("Agenda in Notes");
  expect(sent().data.text).not.toContain("Milestone");
});

it("says nothing when no app was chosen or none takes it, and says it plainly when it is not known", async () => {
  await show();
  for (const status of ["cancelled", "none"]) {
    w.send.mockResolvedValueOnce({ ok: false, status, handler: null });
    await choose("Agenda in Notes");
    expect(root.textContent).not.toMatch(/nothing was sent|Install Notes/);
  }
  w.send.mockRejectedValueOnce(new Error("bridge timeout"));
  await choose("Agenda in Notes");
  expect(root.textContent).toContain("Mini could not confirm that the note was saved.");
  expect(root.textContent).not.toContain("bridge timeout");
});

it("sends nothing from a pane of another workspace, nothing that looks like a password, and nothing once it is closed", async () => {
  w.instance = "v1~other";
  await show();
  const read = reads("/milestones");
  await choose("Agenda in Notes");
  expect(root.textContent).toContain("open its workspace first");
  expect(reads("/milestones")).toBe(read);
  w.instance = "v1";
  await show(undefined, [{ ...late, title: "password: hunter2" }]);
  await choose("Catch me up with the Agent");
  expect(root.textContent).toContain("looks like it holds a password or a key");
  let answer: (v: unknown) => void = () => {};
  milestones = () => new Promise((r) => { answer = r; });
  clearPortalGetCache();
  await show();
  await choose("Agenda in Notes");
  render(null, root);
  answer({ milestones: [] });
  await settle();
  expect(w.send).not.toHaveBeenCalled();
});

it("is not offered on a project that is finished", async () => {
  await show({ status: "completed" });
  expect(root.textContent).toContain("Next up");
  expect(find("Write it up…")).toBeUndefined();
});
