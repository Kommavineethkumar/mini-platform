// @vitest-environment happy-dom
// Work periods and estimates on the real board with real rooms: a team's, seen by two people, and a person's own, kept on this device.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { dayString, type Ctx, type Task } from "../src/core";
import { personalKey } from "../src/personal";
import { device, mineScope, teamNet, teamScope } from "./team";

const h = vi.hoisted(() => ({ request: vi.fn(), collab: undefined as unknown, toast: vi.fn(), toastError: vi.fn(), command: new Set<(c: unknown) => void>(), kv: new Map<string, unknown>(), context: {} as Record<string, string> }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, get context() { return h.context; }, settings: {}, get collab() { return h.collab; },
  kv: { get: async (k: string) => structuredClone(h.kv.get(k)), set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); }, delete: async (k: string) => { h.kv.delete(k); } }, call: async () => ({}), ui: { toast: h.toast, toastError: h.toastError, openView() {}, setTitle() {} },
  on: (name: string, cb: (c: unknown) => void) => { if (name === "command") h.command.add(cb); return () => { h.command.delete(cb); }; },
  onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: h.request }, request: async () => ({}),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: vi.fn(async () => {}), onSidebarActivate: () => () => {} }));

import { Board } from "../src/Board";

const ANA = { id: "ana", name: "Ana" }, ASHA = { id: "asha", name: "Asha" }, ROOM = "board.plan";
const SHARED = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }, OWN = { workspace: "local" };
const root = document.body.appendChild(document.createElement("div"));
let net = teamNet(), canWrite = true;
const task = (id: string, o: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, order: 1, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "u1", name: "Teammate" }, via: null, createdAt: 1, updatedAt: 10, commentCount: 0, ...o,
});
beforeEach(() => {
  net = teamNet(); canWrite = true; h.kv.clear(); h.command.clear(); h.context = SHARED; h.collab = device(net, teamScope(ANA));
  h.request.mockImplementation(async (_a: string, method: string, path: string) => {
    if (method === "GET" && path.endsWith("/board")) return {
      board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", workspace: { id: "ws_1", name: "Team" }, project: { id: "prj_1", name: "Launch" }, onboarded: true, fields: [{ id: "pts", name: "Points", type: "number" }], columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }] },
      tasks: [task("a", { fields: { pts: 3 } }), task("b", { order: 2, fields: { pts: 5 } }), task("c", { order: 3, column: "done", fields: { pts: 1 } })], people: [ANA, ASHA].map((p) => ({ ...p, email: `${p.id}@x.test`, role: "member" })), can: { write: canWrite, columns: false },
    };
    if (method === "GET" && path.replace(/^\//, "") === "me") return { user: ANA };
    return path.includes("/milestones") ? { milestones: [] } : path.endsWith("/comments") ? { comments: [] } : {};
  });
});
const gone = () => act(() => render(null, root));
afterEach(async () => { await gone(); for (const m of [h.request, h.toast, h.toastError]) m.mockReset(); });

const settle = async () => { for (let i = 0; i < 14; i++) await act(async () => { await new Promise((r) => setTimeout(r, 1)); }); };
const mount = async () => { await act(async () => render(<Board ctx={h.context as unknown as Ctx} />, root)); await vi.waitFor(() => expect(root.querySelector("[data-task]")).toBeTruthy()); await settle(); };
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not on the page"); return v; };
const card = (id: string) => must(root.querySelector<HTMLElement>(`[data-task="${id}"]`));
const openTask = async (id: string) => { await press(card(id)); await vi.waitFor(() => expect(document.querySelector(".sheet-sub")).toBeTruthy()); await settle(); };
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
const press = async (el: Element | null | undefined) => { const e = must(el) as HTMLElement; await act(async () => { e.focus(); }); await act(async () => { e.click(); }); await settle(); };
const item = (text: string) => [...document.querySelectorAll('[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]')].find((r) => r.textContent?.startsWith(text));
const open = async () => { await press(document.querySelector('button[aria-label="More"], button[title="More"]')); if (!item("Work periods")) await press(item("Set up this board")); await press(item("Work periods")); };
const dialog = (name: string) => document.querySelector(`[role="dialog"][aria-label="${name}"]`) ?? [...document.querySelectorAll('[role="dialog"]')].find((d) => d.textContent?.startsWith(name));
const box = (title: string) => must([...document.querySelectorAll("label")].find((l) => l.textContent?.startsWith(title))?.querySelector("input"));
type Stored = Record<string, { name: string; tasks: Record<string, number>; done?: { to: string; moved: string[]; finished: { tasks: number; sum: number }; left: { tasks: number; sum: number } } }>;
const stored = () => Object.fromEntries(Object.entries(net.stored(ROOM) as Stored).filter(([k]) => k.startsWith("period.")).map(([, v]) => [v.name, v]));
const first = async () => { await open(); await vi.waitFor(() => expect(button("New period")).toBeTruthy()); await press(button("New period")); await press(button("Choose its tasks")); };

it("makes a period, takes tasks, finishes into the next one, and takes that back", async () => {
  await mount();
  await first();
  await press(box("Task a")); await press(box("Task b")); await press(button("Add 2 tasks"));
  expect(Object.keys(must(stored()["Period 1"]).tasks).sort()).toEqual(["a", "b"]);
  expect(document.querySelector(".pd-chart")).toBeTruthy();
  await press(button("Finish…") ?? button("Finish..."));
  expect(dialog("Finish Period 1")?.textContent).toContain("What happens to the 2 open tasks?");
  await press(button("Finish period"));
  const { "Period 1": one, "Period 2": two } = stored();
  expect(one?.done).toMatchObject({ moved: expect.arrayContaining(["a", "b"]), left: { tasks: 2 }, finished: { tasks: 0 } });
  expect(Object.keys(must(two).tasks).sort()).toEqual(["a", "b"]);
  expect(document.body.textContent).toContain("2 tasks went on to Period 2.");
  await press(button("Open again"));
  expect([stored()["Period 1"]?.done, Object.keys(stored()["Period 2"]?.tasks ?? {})]).toEqual([undefined, []]);
});

it("shows totals for everyone once estimates are chosen, and puts an open task in a period", async () => {
  const asha = await device(net, teamScope(ASHA)).room(ROOM);
  const today = dayString(new Date()), far = dayString(new Date(Date.now() + 9 * 86_400_000));
  await mount();
  expect(root.querySelector(".col-sum")).toBeNull();
  await act(async () => {
    await asha.update("estimate", { t: "estimate", v: 1, field: "pts", unit: "points", by: ASHA, at: 1 });
    await asha.update("period.abc123", { t: "period", v: 1, name: "Beta week", goal: "", start: today, end: far, tasks: {}, by: ASHA, at: 1 });
  });
  await settle();
  expect([...root.querySelectorAll(".col-sum")].map((s) => s.textContent)).toEqual(["8 points", "1 point"]);
  await openTask("a"); await press(button("Work period")); await press(item("Beta week"));
  expect(Object.keys(stored()["Beta week"]?.tasks ?? {})).toEqual(["a"]);
  await press(button("Close")); await press(button("Filters"));
  await press([...document.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Beta week")));
  expect([...root.querySelectorAll("[data-task]")].map((t) => t.getAttribute("data-task"))).toEqual(["a"]);
});

it("only shows the plan to somebody who may only look", async () => {
  const asha = await device(net, teamScope(ASHA)).room(ROOM), today = dayString(new Date());
  await asha.update("period.abc123", { t: "period", v: 1, name: "Beta week", goal: "Ship it", start: today, end: today, tasks: { a: 1 }, by: ASHA, at: 1 });
  canWrite = false; h.collab = device(net, { ...teamScope(ANA), can: { write: false } } as never);
  await mount(); await open();
  expect(dialog("Work periods")?.textContent).toContain("Ship it");
  expect([button("New period"), button("Finish…"), button("Add tasks")]).toEqual([undefined, undefined, undefined]);
});

it("keeps a person's own periods on their board, with nothing on estimates", async () => {
  h.context = OWN; h.collab = device(net, mineScope());
  h.kv.set(personalKey(OWN.workspace), { v: 1, seq: 9, createdAt: 1, comments: [], tasks: [task("a", { workspaceId: "local", projectId: null })] });
  await mount(); await first();
  await press(box("Task a")); await press(button("Add 1 task"));
  expect(dialog("Work periods")?.textContent).not.toContain("Estimates");
  await gone(); await mount(); await open();
  expect(dialog("Work periods")?.textContent).toContain("Period 1");
});

it("tells what a search among many tasks finds, while the keyboard stays in the field", async () => {
  const answer = must(h.request.getMockImplementation());
  h.request.mockImplementation(async (a: string, method: string, path: string) => {
    const got = await answer(a, method, path);
    return method === "GET" && path.endsWith("/board") ? { ...got, tasks: [...got.tasks, ...["d", "e", "f", "g", "h"].map((id, i) => task(id, { order: 4 + i }))] } : got;
  });
  await mount(); await first();
  const field = must(document.querySelector<HTMLInputElement>(".pd-find input")), told = () => [...document.querySelectorAll('.pd [role="status"]')].map((e) => e.textContent).filter(Boolean);
  const type = async (v: string) => { await act(async () => { field.value = v; field.dispatchEvent(new Event("input", { bubbles: true })); }); };
  expect(told()).toEqual([]);
  await type("task e"); expect(told()).toEqual(["1 task found"]);
  await type("boats"); expect(told()).toEqual(["No open task has these words."]);
});
