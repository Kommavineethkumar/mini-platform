// @vitest-environment happy-dom
// "More" beside "Give a task…" on a teammate's sheet, over a pretend portal: when it is there, what is read when, what is sent.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import { ToastHost } from "./kitx";
import { clearPortalGetCache, setAccount } from "./portal";
import type { Person } from "./types";

const w = vi.hoisted(() => ({ request: vi.fn(), send: vi.fn(), instance: "v1", role: "member" }));
vi.mock("./host", async (orig) => ({ ...(await orig<typeof import("./host")>()), appsAt: async () => [], mini: { get view() { return { id: "main", instance: w.instance }; }, portal: { request: w.request }, intents: { send: w.send }, ui: {} } }));
vi.mock("./session", () => ({ useLive: () => {}, useSession: () => ({
  account: "acct", people: [], isAdmin: false, isOperator: false, role: w.role, me: { user: { id: "maya", name: "Maya" } }, go: () => {}, nameOf: (id: string) => id,
  org: { id: "org_1", name: "Acme", role: "member", workspaces: [{ id: "ws2", name: "Sales", role: "viewer", projects: [] }, { id: "ws1", name: "Design", role: "viewer", projects: [{ id: "p1", name: "Launch", role: "" }] }] },
}) }));
const { PersonSheet } = await import("./sections/PersonSheet");
const { forgetTeamItems } = await import("./sections/TeamItems");

const root = document.createElement("div");
const ben: Person = { userId: "ben", name: "Ben", email: "ben@acme.test", role: "member", teams: [{ workspaceId: "ws1", name: "Design", role: "member", lead: false }] };
const pay = { id: "t1", title: "<img src=x> Pay", workspaceId: "ws1", projectId: "p1", due: "2020-01-01", assignee: "user:ben", scope: { project: { id: "p1", name: "Launch" } } };
const brief = { v: 1, app: "dev.mini.notes", key: "brief", title: "Brief", conversation: "c1", count: 2, lastSeq: 2, lastAt: Date.now() - 1000, lastBy: "ben", lastByName: "Ben", with: { to: "maya", toName: "Not Maya", by: "ben", byName: "Ben", at: Date.now() - 1000 } };
let tasks: () => Promise<unknown>, rooms: (path: string) => Promise<unknown>;
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const buttons = () => [...document.querySelectorAll<HTMLButtonElement>("button")];
const find = (name: string) => buttons().find((b) => (b.getAttribute("aria-label") ?? b.querySelector(".t")?.firstChild?.textContent ?? b.textContent)?.trim() === name);
const press = async (name: string, times = 1) => { const b = find(name); if (!b) throw new Error(`no ${name}: ${document.body.textContent}`); await act(async () => { for (let i = 0; i < times; i++) b.click(); }); await settle(); };
const choose = async (name: string) => { await press("More for Ben"); await press(name); };
const menu = () => [...document.querySelectorAll('[role="menuitem"]')].map((e) => e.textContent);
const roomReads = () => w.request.mock.calls.map((c) => String(c[2])).filter((p) => p.endsWith("/core/items"));
const sent = () => w.send.mock.calls.at(-1)?.[0];
const show = async (person = ben) => { await act(async () => { render(<><PersonSheet person={person} people={[person]} onOpen={() => {}} onClose={() => {}} onSaved={async () => {}} /><ToastHost /></>, root); }); await settle(); };
const AGENDA = "Agenda in Notes", TALK = "Plan a talk in Schedule";

beforeEach(() => {
  document.body.append(root); setAccount("acct"); clearPortalGetCache(); forgetTeamItems(); w.instance = "v1"; w.role = "member";
  tasks = async () => ({ tasks: [pay] });
  rooms = async (path) => (path.includes("ws1") ? { head: 1, entries: { [discussionEntryId("dev.mini.notes", "brief")]: { seq: 1, value: brief } } } : { head: 0, entries: {} });
  w.request.mockReset().mockImplementation(async (_a: string, _m: string, path: string) => (path.endsWith("/core/items") ? rooms(path) : path.includes("/collab/") ? { head: 1, entries: {} } : path.includes("/tasks") ? tasks() : {}));
  w.send.mockReset().mockResolvedValue({ ok: true, status: "delivered", handler: "dev.mini.notes/action:create" });
});
afterEach(async () => {
  for (const b of buttons().filter((x) => x.textContent === "Dismiss")) await act(async () => { b.click(); });
  render(null, root); root.remove(); setAccount("");
});

it("saves an agenda to Notes once, and reads what teams discuss only then, the teammate's own places first", async () => {
  await show();
  await press("More for Ben");
  expect(find("More for Ben")?.getAttribute("aria-expanded")).toBe("true");
  expect(menu()).toEqual([`${AGENDA}, Only you see this note`, `${TALK}, You choose the time there`]);
  expect(roomReads()).toEqual([]);
  await press(AGENDA, 3);
  expect(menu()).toEqual([]);
  expect(roomReads().map((p) => /ws\d|p1/.exec(p)?.[0])).toEqual(["ws1", "p1", "ws2"]);
  expect(w.send).toHaveBeenCalledTimes(1);
  expect(sent()).toMatchObject({ intent: "create.note", data: { title: expect.stringMatching(/^Ben and Maya, /), back: { view: "main", params: { section: "people", person: "ben" } } } });
  expect(sent().data.text).toMatch(/^## Ben has\n\n- ‹img src=x› Pay, was due .*2020.*, Launch\n\n## With you two\n\n- Brief, with you, from Ben\n\n## Decisions\n\n- $/);
  expect(document.body.textContent).toContain("Saved to Notes.");
});

it("opens a new event in Schedule with no day and nothing of the tasks, and reads nothing for it", async () => {
  await show();
  await choose(AGENDA);
  const before = w.request.mock.calls.length;
  w.send.mockResolvedValue({ ok: true, status: "opened", handler: "dev.mini.schedule/view:main" });
  await choose(TALK);
  expect(w.request.mock.calls).toHaveLength(before);
  expect(sent()).toEqual({ intent: "create.event", data: { title: "Maya and Ben", back: { view: "main", params: { section: "people", person: "ben" } } } });
  expect(document.body.textContent).toContain("Nothing is saved until you create the event.");
});

it("offers no agenda with nothing on it, but does once something handed over is known", async () => {
  tasks = async () => ({ tasks: [] });
  await show();
  await press("More for Ben");
  expect(menu()).toEqual([`${TALK}, You choose the time there`]);
  await press("More for Ben");
  // What an agenda read before is known to the next one.
  render(null, root); clearPortalGetCache();
  tasks = async () => ({ tasks: [pay] });
  await show();
  await choose(AGENDA);
  render(null, root); clearPortalGetCache();
  tasks = async () => ({ tasks: [] });
  await show();
  await press("More for Ben");
  expect(menu()).toHaveLength(2);
});

it("waits for the tasks, and names what could not be read", async () => {
  let fail: () => void = () => {};
  tasks = () => new Promise((_, no) => { fail = () => no(new Error("offline")); });
  await show();
  expect(find("More for Ben")).toBeUndefined();
  fail();
  await settle();
  await press("More for Ben");
  expect(find(AGENDA)).toBeUndefined();
  await press("More for Ben");
  tasks = async () => ({ tasks: [pay] });
  rooms = async () => { throw new Error("offline"); };
  await press("Try again");
  await choose(AGENDA);
  expect(sent().data.text).toMatch(/^Discussions could not be read\.\n\n## Ben has/);
});

it("sends nothing from a pane of another workspace, nothing that looks like a password, and nothing once the sheet is closed", async () => {
  w.instance = "v1~other";
  await show();
  await choose(AGENDA);
  expect(document.body.textContent).toContain("open its workspace first");
  expect(roomReads()).toEqual([]);
  w.instance = "v1";
  let answer: () => void = () => {};
  rooms = () => new Promise((r) => { answer = () => r({ head: 0, entries: {} }); });
  await choose(AGENDA);
  render(null, root);
  answer();
  await settle();
  expect(w.send).not.toHaveBeenCalled();
  forgetTeamItems(); clearPortalGetCache();
  rooms = async () => ({ head: 0, entries: {} });
  tasks = async () => ({ tasks: [{ ...pay, title: "password: hunter2" }] });
  await show();
  await choose(AGENDA);
  expect(document.body.textContent).toContain("looks like it holds a password or a key");
  expect(w.send).not.toHaveBeenCalled();
});

it("is not on your own sheet, nor for a guest", async () => {
  await show({ ...ben, userId: "maya" });
  expect(find("More for Ben")).toBeUndefined();
  w.role = "guest";
  await show();
  expect(find("More for Ben")).toBeUndefined();
});
