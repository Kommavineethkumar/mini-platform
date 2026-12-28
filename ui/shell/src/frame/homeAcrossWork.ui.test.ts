// @vitest-environment happy-dom
// "Your work across workspaces" on the home page (labs.acrossDay), the list: what waits on the person, their tasks and their own apps' dates
// from every workspace, each with its workspace and opened there; said once on the page; and nothing asked or drawn when it must not be.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InvokeRequest } from "@mini/types";
import { api } from "../api/client";
import { EVERY_MS, readAcross, resetAcrossForTests } from "../state/acrossDayStore";
import { presenting } from "../state/audience";
import { shellIo } from "../state/fifteenStore";
import { labAcrossDay } from "../state/labSignals";
import { emptyLayout } from "../state/layout";
import { layoutMode } from "../state/layoutModeModel";
import { isOtherItem, parseOther } from "../state/otherWorkspaceModel";
import { resetOtherWorkspaceForTests } from "../state/otherWorkspace";
import { now } from "../state/sidebar";
import type { SbEntry } from "../state/sidebarModel";
import { apps, contexts, layout, paletteOpen, pendingRequests, recents, toasts, winW } from "../state/store";
import { must } from "../testSupport";
import { HOME_ACROSS_PALETTE_COMMANDS, showWorkEverywhere } from "./homeAcrossCommands";
import { Panes } from "./Panes";

const sb = vi.hoisted(() => ({ entries: null as unknown as { value: SbEntry[] } }));
vi.mock("../state/sidebar", async (orig) => {
  const { signal } = await import("@preact/signals");
  sb.entries = signal<SbEntry[]>([]);
  return { ...(await orig<Record<string, unknown>>()), entries: sb.entries, wireSidebar: () => undefined };
});
vi.mock("./layer/FrameLayer", () => ({ FrameSlot: () => null, FrameLayer: () => null }));

const NOW = new Date(2026, 11, 9, 11, 20).getTime(), DAY = "2026-12-09";
const BOARD = "dev.mini.teamboard", TASKS = "teamboard.tasks.list.v1", VISITS = "com.acme.visits", DATES = "visits.dates.list.v1";
const app = (id: string, name: string, action: string) => ({ id, enabled: true, scope: { kind: "user" }, manifest: { id, name, category: "productivity", capabilities: [], actions: [{ id: action, title: name, sideEffect: "none", handler: "worker" }], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const all = () => [app(BOARD, "Board", TASKS), app(VISITS, "Visits", DATES)];
const tree = () => ({ active: { workspace: "local:me" }, local: [{ id: "local:me", name: "Personal" }], accounts: [{ id: "acc", user: { id: "me", name: "Ana" }, orgs: [{ id: "org", name: "Acme", role: "member", workspaces: [{ id: "acc/ws", name: "Design", role: "member", projects: [{ id: "acc/p1", name: "Launch", role: "member" }] }] }] }] }) as never;
const DESIGN = { account: "acc", org: "org", workspace: "acc/ws" };
const task = (id: string, more: object = {}) => ({ id, title: id, due: DAY, done: false, updatedAt: 1, scope: { workspace: { id: "ws" }, project: null }, ...more });
const given = (id: string, more: object = {}) => ({ id: `n-${id}`, kind: "task_assigned", assignee: "user:me", taskId: id, title: id, sender: "Ben", body: "", createdAt: NOW - 60_000, readAt: null, workspaceId: "ws", projectId: null, ...more });
const visit = (id: string, more: object = {}) => ({ id, title: id, day: DAY, open: { view: "main", params: { visit: id } }, ...more });

let tasks: object[] | "fails", notes: object[] | "fails", own: object[], dates: Record<string, object[]>, asked: string[], calls: InvokeRequest[], root: HTMLElement, refuses: boolean;
const wait = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); });
const show = async () => { act(() => render(h(Panes, {}), root)); await wait(); };
const section = () => root.querySelector<HTMLElement>('[data-home="across"]');
const rows = () => [...root.querySelectorAll<HTMLButtonElement>(".ha-work .home-row")];
const words = () => rows().map((r) => [r.querySelector(".home-row-title")?.textContent, r.querySelector(".ha-in")?.textContent].join(" | "));
const press = async (title: string) => { act(() => { must(rows().find((r) => r.querySelector(".home-row-title")?.textContent?.endsWith(title))).click(); }); await wait(); };
const other = () => { const i = layout.value.items.find(isOtherItem); return i && parseOther(i.params); };
const again = async () => { vi.setSystemTime(Date.now() + EVERY_MS); await act(async () => { await readAcross(EVERY_MS); }); };

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  now.value = NOW; winW.value = 1600; layoutMode.value = "shell"; layout.value = emptyLayout(); toasts.value = []; sb.entries.value = [];
  apps.value = all(); pendingRequests.value = []; recents.value = []; contexts.value = tree(); labAcrossDay.value = true;
  resetAcrossForTests(); resetOtherWorkspaceForTests();
  tasks = [task("Send the plan")]; notes = [given("Check the draft")]; own = []; dates = {}; asked = []; calls = []; refuses = false;
  vi.spyOn(api, "shellApps").mockImplementation(async () => all());
  vi.spyOn(api, "portal").mockImplementation(async (_account, method, path) => {
    asked.push(`${method} ${path}`);
    if (method === "POST") { if (refuses) throw new Error("no"); return {} as never; }
    const got = path.includes("/tasks") ? tasks : notes;
    if (got === "fails") throw new Error("no");
    return { tasks: got, notifications: got } as never;
  });
  vi.spyOn(api, "invoke").mockImplementation(async (r) => {
    calls.push(r);
    return { status: "ok", invocation: "i", output: r.action === DATES ? { dates: dates[r.context?.workspace ?? ""] ?? [] } : { board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: own } };
  });
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); labAcrossDay.value = false; presenting.value = false; apps.value = []; contexts.value = null; layout.value = emptyLayout(); toasts.value = [];
  vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
});

it("lists what is the person's in every workspace, and each row says where it is", async () => {
  tasks = [task("Send the plan"), task("Name it", { scope: { workspace: { id: "ws" }, project: { id: "p1" } }, due: "2026-12-10" })];
  own = [{ id: "own", title: "Buy paint", due: "2026-12-01", columnId: "todo" }, { id: "gone", title: "Old", due: DAY, columnId: "done" }];
  dates = { "local:me": [visit("Dentist visit")], "acc/ws": [visit("Site visit", { yours: true, time: "15:00" }), visit("Ben's visit")] };
  await show();
  expect(words()).toEqual(["Ben assigned you Check the draft | Design", "Buy paint | Personal", "Site visit | Design · Visits", "Send the plan | Design", "Dentist visit | Personal · Visits", "Name it | Launch in Design"]);
  expect(root.textContent).not.toContain("Ben's visit");
  expect(must(rows()[1]).querySelector(".ha-due")?.hasAttribute("data-late")).toBe(true);
  // Each place is asked in its own context, and a Portal only for what is the person's.
  expect(calls.map((c) => [c.action, c.context])).toEqual(expect.arrayContaining([[TASKS, { workspace: "local:me" }], [DATES, { workspace: "local:me" }], [DATES, DESIGN]]));
  expect(calls).toHaveLength(3);
  expect(asked.sort()).toEqual(["GET orgs/org/notifications?apps=1&news=1&away=1&keeping=1", "GET orgs/org/tasks?assignee=me"]);
});

it("tells an app that asks for it who is asking, and only in a team's workspace", async () => {
  const visits = app(VISITS, "Visits", DATES) as unknown as { manifest: { actions: object[] } }, [list] = visits.manifest.actions;
  const asks = { ...visits, manifest: { ...visits.manifest, actions: [{ ...list, input: { type: "object", properties: { from: {}, to: {}, shared: {}, me: {} } } }] } };
  vi.mocked(api.shellApps).mockImplementation(async () => [asks] as never); apps.value = [asks] as never;
  await show();
  const sent = Object.fromEntries(calls.filter((c) => c.action === DATES).map((c) => [c.context?.workspace, c.input]));
  expect(sent["acc/ws"]).toEqual({ from: DAY, to: "2026-12-16", shared: true, me: { id: "me", name: "Ana" } });
  expect(sent["local:me"]).toEqual({ from: DAY, to: "2026-12-16" });
});

it("the short list of apps does not say what an action takes: the app is told who asks, and asked again without when it refuses that", async () => {
  const told = { from: DAY, to: "2026-12-16", shared: true, me: { id: "me", name: "Ana" } };
  dates = { "acc/ws": [visit("Site visit", { yours: true })] };
  await show();
  expect(calls.filter((c) => c.action === DATES && c.context?.workspace === "acc/ws").map((c) => c.input)).toEqual([told]);
  expect(calls.filter((c) => c.action === DATES && c.context?.workspace === "local:me").map((c) => c.input)).toEqual([{ from: DAY, to: "2026-12-16" }]);
});

it("an app that refuses to be told who asks is still asked", async () => {
  const answer = must(vi.mocked(api.invoke).getMockImplementation());
  vi.mocked(api.invoke).mockImplementation(async (r) => { const out = await answer(r); if (r.input && "me" in (r.input as object)) throw new Error("not a field"); return out; });
  dates = { "acc/ws": [visit("Site visit", { yours: true })] };
  await show();
  expect(words()).toContain("Site visit | Design · Visits");
});

it("a row opens in its own workspace, a project's task on the board of its workspace", async () => {
  tasks = [task("Name it", { scope: { workspace: { id: "ws" }, project: { id: "p1" } } })]; notes = [];
  dates = { "acc/ws": [visit("Site visit", { yours: true })] }; own = [{ id: "own", title: "Buy paint", due: null, columnId: "todo" }];
  await show();
  await press("Name it");
  expect(other()).toEqual({ context: DESIGN, app: BOARD, view: "main", params: { task: "Name it", project: "p1" } });
  act(() => { layout.value = emptyLayout(); }); await wait();
  await press("Site visit");
  expect(other()).toEqual({ context: DESIGN, app: VISITS, view: "main", params: { visit: "Site visit" } });
  act(() => { layout.value = emptyLayout(); }); await wait();
  await press("Buy paint");
  expect(layout.value.items).toMatchObject([{ appId: BOARD, params: { task: "own" } }]);
  expect(contexts.value?.active.workspace).toBe("local:me");
});

it("opening what somebody asked marks it read there, and puts it back when that fails", async () => {
  tasks = [];
  notes = [given("Check the draft"), given("Sign it off")];
  await show();
  await press("Check the draft");
  expect(other()).toMatchObject({ context: DESIGN, app: BOARD, params: { task: "Check the draft" } });
  expect(asked.filter((a) => a.startsWith("POST"))).toEqual(["POST orgs/org/notifications/n-Check%20the%20draft/read"]);
  act(() => { layout.value = emptyLayout(); }); await wait();
  expect(words()).toEqual(["Ben assigned you Sign it off | Design"]);
  refuses = true;
  await press("Sign it off");
  act(() => { layout.value = emptyLayout(); }); await wait();
  expect(words()).toEqual(["Ben assigned you Sign it off | Design"]);
  expect(toasts.value.at(-1)?.text).toContain("Could not mark it read");
});

it("what could not be read keeps what it said, in words", async () => {
  await show();
  tasks = "fails"; notes = "fails";
  await again();
  expect(rows()).toHaveLength(2);
  expect(section()?.textContent).toContain("Tasks and requests in Acme couldn't be read just now.");
  tasks = []; notes = [given("Check the draft")];
  await again();
  expect(words()).toEqual(["Ben assigned you Check the draft | Design"]);
  expect(section()?.textContent).not.toContain("couldn't be read");
});

it("shows six and the rest behind a button, and says nothing twice on the page", async () => {
  tasks = Array.from({ length: 8 }, (_, i) => task(`Task ${i}`)); notes = [];
  sb.entries.value = [0, 7].map((i): SbEntry => ({ appId: BOARD, id: `Task ${i}`, kind: "item", title: `Task ${i}`, lastActiveAt: NOW - 60_000 }));
  await show();
  expect(rows()).toHaveLength(6);
  const pick = () => [...root.querySelectorAll('[data-home="recent"] .home-row-title')].map((e) => e.textContent);
  expect(pick()).toEqual(["Task 7"]);
  const more = must(section()?.querySelector<HTMLButtonElement>(".ha-more"));
  expect(more.textContent).toBe("Show 2 more");
  act(() => { more.click(); });
  expect(rows()).toHaveLength(8);
});

it("a workspace the person left goes with what it said", async () => {
  await show();
  expect(rows()).toHaveLength(2);
  act(() => { contexts.value = { ...(tree() as object), local: [{ id: "local:me", name: "Personal" }, { id: "local:side", name: "Side" }], accounts: [] } as never; });
  await wait();
  expect(section()).toBeNull();
  expect(root.textContent).not.toContain("Send the plan");
});

it("an organisation the person left or signed out of goes with what waited there, and is not asked again", async () => {
  type Tree = { accounts: { id: string; status?: string; orgs: { id: string; name: string; workspaces: { id: string; name: string; projects: object[] }[] }[] }[] };
  const first = (tree() as Tree).accounts[0], more = (id: string, name: string) => ({ ...must(first), id, orgs: [{ id: `org-${id}`, name, role: "member", workspaces: [{ id: `${id}/w`, name, role: "member", projects: [] }] }] });
  const with2 = (...accounts: object[]) => ({ ...(tree() as object), accounts: [first, ...accounts] }) as never;
  notes = [given("Check the draft", { workspaceId: null, taskId: null })]; tasks = [];
  contexts.value = with2(more("b", "Beta"), more("c", "Gamma"));
  await show();
  expect(rows()).toHaveLength(3);
  // Out of one, and signed out of the other, whose workspaces Mini still lists.
  act(() => { contexts.value = with2({ ...more("c", "Gamma"), status: "signed_out" }); });
  expect(rows()).toHaveLength(1);
  asked = [];
  await again();
  expect(rows()).toHaveLength(1);
  expect(asked.some((a) => /org-[bc]/.test(a))).toBe(false);
});

it("asks and draws nothing with the lab off or while presenting", async () => {
  labAcrossDay.value = false;
  await show();
  act(() => { labAcrossDay.value = true; presenting.value = true; });
  await wait();
  expect([section(), asked, calls]).toEqual([null, [], []]);
  act(() => { presenting.value = false; });
  await wait();
  expect(rows()).toHaveLength(2);
  act(() => { presenting.value = true; });
  expect(root.textContent).not.toContain("Send the plan");
});

it("the command bar goes to it, and turns it on with a way back", async () => {
  const command = must(HOME_ACROSS_PALETTE_COMMANDS[0]);
  expect(command.available()).toBe(true);
  const save = vi.spyOn(shellIo, "saveCore").mockResolvedValue();
  labAcrossDay.value = false; paletteOpen.value = true;
  await show();
  await act(async () => { await showWorkEverywhere(); });
  expect([paletteOpen.value, labAcrossDay.value]).toEqual([false, true]);
  expect(rows()).toHaveLength(2);
  const toast = must(toasts.value.at(-1));
  expect([toast.text, toast.action]).toEqual(["Home now shows your work in every workspace.", "Turn off"]);
  await act(async () => { toast.onAction?.(); await new Promise((r) => setTimeout(r, 0)); });
  expect(labAcrossDay.value).toBe(false);
  expect(save.mock.calls).toEqual([["labs.acrossDay", true], ["labs.acrossDay", false]]);
  act(() => { contexts.value = { ...(tree() as object), accounts: [] } as never; });
  expect(command.available()).toBe(false);
});

it("the command bar never says that nothing waits when a workspace did not answer", async () => {
  vi.spyOn(shellIo, "saveCore").mockResolvedValue();
  labAcrossDay.value = false; tasks = "fails"; notes = "fails";
  await show();
  await act(async () => { await showWorkEverywhere(); });
  expect(section()).toBeNull();
  expect(toasts.value.at(-1)?.text).toBe("Home now shows your work in every workspace. Tasks and requests in Acme couldn't be read just now.");
  tasks = []; notes = [];
  await act(async () => { await showWorkEverywhere(); });
  expect(toasts.value.at(-1)?.text).toBe("Nothing of yours waits in another workspace right now.");
  // A second read that starts meanwhile takes the first one's place, and the first waits for it.
  notes = [given("Check the draft")];
  await act(async () => { const first = readAcross(0); void readAcross(0); await first; });
  expect(words()).toEqual(["Ben assigned you Check the draft | Design"]);
});
