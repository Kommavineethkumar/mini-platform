// @vitest-environment happy-dom
// My tasks everywhere (Labs) as a person meets it: two personal workspaces on this device and two organisations on two accounts,
// one of which does not answer.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Task } from "../src/core";
import { digestKey } from "../src/everywhere";
import { personalKey } from "../src/personal";
import type { PersonalState } from "../src/personal";

const h = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>, audience: {} as Record<string, unknown>, context: {} as Record<string, string>, view: "mine",
  kv: new Map<string, unknown>(), person: new Map<string, unknown>(), contexts: undefined as unknown, on: new Map<string, Set<(v: unknown) => void>>(),
  personOps: [] as string[], request: vi.fn(), openView: vi.fn(), toast: vi.fn(), toastError: vi.fn(),
}));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  get view() { return { id: h.view, params: undefined }; }, get context() { return h.context; }, get settings() { return h.settings; }, get audience() { return h.audience; },
  kv: {
    get: async (k: string, ws: string) => structuredClone(h.kv.get(`${ws}|${k}`)), set: async (k: string, v: unknown, ws: string) => { h.kv.set(`${ws}|${k}`, structuredClone(v)); }, delete: async () => {},
  },
  cap: async (cap: string, op: string, a: { key: string; value?: unknown; prefix?: string }) => {
    if (cap !== "storage.person") throw new Error("compareExchange is not supported");
    h.personOps.push(op);
    if (op === "contexts") { if (h.contexts instanceof Error) throw h.contexts; return h.contexts; }
    if (op === "get") return { value: structuredClone(h.person.get(a.key)) };
    if (op === "set") { h.person.set(a.key, structuredClone(a.value)); return {}; }
    if (op === "delete") { h.person.delete(a.key); return {}; }
    return { keys: [...h.person.keys()].filter((k) => k.startsWith(a.prefix ?? "")) };
  },
  ui: { toast: h.toast, toastError: h.toastError, openView: h.openView, setTitle: () => {} },
  portal: { request: h.request }, activeInterval: () => () => {}, onActive: () => () => {}, call: async () => ({}), invoke: async () => ({}),
  on: (type: string, fn: (v: unknown) => void) => { const s = h.on.get(type) ?? new Set(); s.add(fn); h.on.set(type, s); return () => { s.delete(fn); }; },
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ publishSidebar: async () => {}, syncSidebar: async () => {}, onSidebarActivate: () => () => {}, onOpenRow: () => () => {} }));

import { App } from "../src/App";

const TODAY = "2026-12-24", HOME = "local:home", SIDE = "local:side";
const ACME = { account: "a1", org: "o1", workspace: "a1/w1" };
const org = (account: string, id: string, name: string, ws: string, wsName: string) => ({ id: `${account}/${ws}`, name: wsName, kind: "org", account, org: { id, name }, projects: [] });
const CONTEXTS = { active: {}, workspaces: [{ id: HOME, name: "Home", kind: "local", projects: [] }, { id: SIDE, name: "Studio", kind: "local", projects: [] }, org("a1", "o1", "Acme", "w1", "Design"), org("a2", "o2", "Beta", "w1", "Office")] };
const orgTask = (id: string, title: string, due: string | null, o: Record<string, unknown> = {}) => ({ id, title, due, updatedAt: 1, createdAt: 1, assignee: "user:u1", assigneeLabel: "Me", labels: [], column: "todo", columnName: "To do", done: false, workspaceId: "w1", projectId: null, scope: { workspace: { id: "w1", name: "Design" }, project: null }, ...o });
const card = (id: string, title: string, o: Partial<Task> = {}): Task => ({ id, title, order: 0, boardId: "b", workspaceId: HOME, projectId: null, column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {}, createdBy: { id: "me", name: "You" }, via: null, createdAt: 1, updatedAt: 2, commentCount: 0, ...o });
const board = (tasks: Task[]): PersonalState => ({ v: 1, seq: 9, createdAt: 1, tasks, comments: [] });

let acme: unknown[], beta: unknown[] | Error;
const root = document.createElement("div");
document.body.append(root);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 24, 10) });
  h.settings = { labsEverywhere: true }; h.audience = {}; h.view = "mine"; h.kv.clear(); h.person.clear(); h.personOps = []; h.contexts = CONTEXTS;
  acme = [orgTask("a_1", "Ship the release", TODAY)];
  beta = new Error("The portal is not answering.");
  h.kv.set(`${HOME}|${personalKey(HOME)}`, board([card("h_1", "Water the plants", { due: "2026-12-20" }), card("h_2", "Old", { column: "done" })]));
  h.person.set(digestKey(SIDE), { v: 1, at: 1, total: 1, tasks: [{ id: "s_1", title: "Frame the print", column: "Doing", due: null, updatedAt: 1 }] });
  h.request.mockImplementation(async (account: string, _m: string, route: string) => {
    if (route === "me") return { user: { id: "u1", name: "Me", email: "" } };
    if (route.startsWith("orgs/o1/tasks") && account === "a1") return { tasks: route.includes("assignee=me") ? acme : [] };
    if (route.startsWith("orgs/o2/tasks") && account === "a2") { if (beta instanceof Error) throw beta; return { tasks: beta }; }
    if (route.endsWith("board?assignee=me")) return { can: { write: true }, board: {}, tasks: [] };
    throw new Error(`unexpected ${account} ${route}`);
  });
});
afterEach(async () => { await act(() => render(null, root)); for (const m of [h.request, h.openView, h.toast, h.toastError]) m.mockReset(); h.on.clear(); vi.useRealTimers(); });

const settle = async (ms = 0) => { for (let i = 0; i < 12; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); };
const mount = async (ctx: Record<string, string>) => { h.context = ctx; await act(() => render(<App />, root)); await vi.waitFor(() => expect(root.querySelector(".panel-head, .mini-empty")).toBeTruthy()); await settle(); };
const tell = async (type: string, v: unknown) => { await act(() => { for (const fn of [...h.on.get(type) ?? []]) fn(v); }); await settle(); };
const button = (name: string | RegExp) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => { const n = b.getAttribute("aria-label") ?? b.textContent ?? ""; return typeof name === "string" ? n === name : name.test(n); });
const press = async (b: HTMLElement | undefined) => { if (!b) throw new Error("nothing to press"); await act(() => { b.focus(); b.click(); }); await settle(); };
const rows = () => [...root.querySelectorAll(".mine-title")].map((x) => x.textContent);
const metas = () => [...root.querySelectorAll(".mine-meta")].map((x) => x.textContent);
const box = (title: string) => [...root.querySelectorAll<HTMLInputElement>(".mine-row input")].find((i) => i.closest("label")?.textContent === `Finish ${title}`);
const text = () => root.textContent ?? "";

it("is not there with the lab off: no choice, no other place read, nothing written", async () => {
  h.settings = {};
  await mount(ACME);
  expect(rows()).toEqual(["Ship the release"]);
  expect(button("Everywhere")).toBeUndefined();
  expect(h.personOps).toEqual([]);
  await act(() => render(null, root));
  await mount({ workspace: HOME });
  expect(rows()).toEqual(["Water the plants"]);
  expect(box("Water the plants")).toBeTruthy();
  expect(root.querySelector('input[aria-label="Add a task"]')).toBeTruthy();
  for (const name of ["Here", "Everywhere", "Refresh my tasks"]) expect(button(name)).toBeUndefined();
  expect(new Set(h.personOps)).toEqual(new Set(["list", "delete"])); // the digest left while it was on is taken away
});

it("starts an organisation's panel with Here, and puts every place in one list on Everywhere, by day", async () => {
  await mount(ACME);
  expect(rows()).toEqual(["Ship the release"]);
  expect(h.request.mock.calls.some(([account]) => account === "a2")).toBe(false);
  await press(button("Everywhere"));
  // Home has left no digest: it cannot be read from here, and is named.
  expect(rows()).toEqual(["Ship the release", "Frame the print"]);
  expect(metas()).toEqual(["Design · To do · Due today", "Studio · Doing"]);
  expect(text()).toContain("Not here yet: Home. Open the board there once");
  expect(h.kv.get(`${ACME.workspace}|teamboard.mytasks.where`)).toBe("everywhere");
  // Nothing an organisation answered is stored, and nothing is written for the person from its workspace.
  expect(h.personOps).not.toContain("set");
  expect(JSON.stringify([...h.kv, ...h.person])).not.toContain("Ship the release");
});

it("says which organisation could not be read, shows the rest meanwhile, and reads only that one again", async () => {
  await mount(ACME);
  await press(button("Everywhere"));
  expect(root.querySelector(".every-failed")?.textContent).toContain("Could not read Beta. The portal is not answering.");
  beta = [orgTask("b_1", "Answer the audit", "2026-12-26", { scope: { workspace: { id: "w1", name: "Office" }, project: { id: "p1", name: "Audit" } } })];
  h.request.mockClear();
  await press(button("Try again to read Beta"));
  expect(h.request.mock.calls.map(([account]) => account)).toEqual(["a2"]);
  expect(root.querySelector(".every-failed")).toBeNull();
  expect(rows()).toEqual(["Ship the release", "Answer the audit", "Frame the print"]);
  expect(root.contains(document.activeElement)).toBe(true);
  // Read once, failing later: what was read stays and says so. Shut out: it goes.
  beta = new Error("The portal is not answering.");
  await press(button("Refresh my tasks"));
  expect(rows()).toContain("Answer the audit");
  expect(text()).toContain("as they were last read");
  beta = Object.assign(new Error("Not yours."), { code: "forbidden" });
  await press(button("Refresh my tasks"));
  expect(rows()).not.toContain("Answer the audit");
});

it("does not wait for a slow organisation", async () => {
  await mount(ACME);
  const usual = h.request.getMockImplementation() ?? (() => undefined);
  h.request.mockImplementation((account: string, ...rest: unknown[]) => (account === "a2" ? new Promise(() => {}) : usual(account, ...rest)));
  await press(button("Everywhere"));
  expect(rows()).toEqual(["Ship the release", "Frame the print"]);
  expect(text()).toContain("Reading Beta…");
});

it("opens a task on its own board, with a context only when that is another one", async () => {
  beta = [orgTask("b_1", "Answer the audit", null, { scope: { workspace: { id: "w1", name: "Office" }, project: { id: "p1", name: "Audit" } } })];
  await mount(ACME);
  await press(button("Everywhere"));
  expect(text()).toContain("this window moves with it");
  for (const name of [/^Ship the release/, /^Answer the audit/, /^Frame the print/]) await press(button(name));
  expect(h.openView.mock.calls.map(([o]) => o)).toEqual([
    { view: "main", params: { task: "a_1" } },
    { view: "main", params: { task: "b_1" }, context: { account: "a2", org: "o2", workspace: "a2/w1", project: "p1" } },
    { view: "main", params: { task: "s_1" }, context: { workspace: SIDE } },
  ]);
});

it("offers a chip for each place from three on, and one place at a time", async () => {
  beta = [orgTask("b_1", "Answer the audit", null, { scope: { workspace: { id: "w1", name: "Office" }, project: null } })];
  await mount(ACME);
  await press(button("Everywhere"));
  const chips = () => [...root.querySelectorAll<HTMLButtonElement>(".every-chips button")];
  expect(chips().map((c) => c.textContent)).toEqual(["Studio1", "Design1", "Office1"]);
  await press(chips()[2]);
  expect(rows()).toEqual(["Answer the audit"]);
  await press(chips()[2]);
  expect(rows()).toHaveLength(3);
  // A filtered place that empties takes its filter with it.
  await press(chips()[2]);
  beta = [];
  await press(button("Refresh my tasks"));
  expect(chips()).toEqual([]);
  expect(rows()).toEqual(["Ship the release", "Frame the print"]);
});

it("folds a long group and gives the keyboard to the first row it opens", async () => {
  acme = Array.from({ length: 12 }, (_, n) => orgTask(`a_${n}`, `Task ${n}`, TODAY, { updatedAt: 100 - n }));
  await mount(ACME);
  await press(button("Everywhere"));
  expect(rows().filter((r) => r?.startsWith("Task"))).toHaveLength(8);
  await press(button("Show 4 more under Today"));
  expect(rows().filter((r) => r?.startsWith("Task"))).toHaveLength(12);
  expect(document.activeElement?.textContent).toContain("Task 8");
});

it("keeps other workspaces off the screen while presenting or locked", async () => {
  await mount(ACME);
  await press(button("Everywhere"));
  h.audience = { presenting: true };
  await tell("audience", h.audience);
  expect(rows()).toEqual(["Ship the release"]);
  expect(button("Everywhere")).toBeUndefined();
  expect(text()).toContain("Only this workspace shows");
  h.audience = {};
  await tell("audience", h.audience);
  expect(rows()).toContain("Frame the print");
});

it("goes at once when the lab is turned off, with every digest", async () => {
  await mount(ACME);
  await press(button("Everywhere"));
  h.settings = {};
  await tell("settings", h.settings);
  expect(rows()).toEqual(["Ship the release"]);
  expect(h.person.size).toBe(0);
});

it("walks the tasks of every place with the arrow keys, Home and End", async () => {
  await mount(ACME);
  await press(button("Everywhere"));
  const key = async (k: string) => { await act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
  const at = () => document.activeElement?.querySelector(".mine-title")?.textContent;
  root.querySelector<HTMLButtonElement>("button.mine")?.focus();
  const seen = [at()];
  for (const k of ["ArrowDown", "ArrowDown", "Home", "End"]) { await key(k); seen.push(at()); }
  expect(seen).toEqual(["Ship the release", "Frame the print", "Frame the print", "Ship the release", "Frame the print"]);
});

it("offers the choice in a personal workspace: Here is the board's own list, and its digest is left for the others", async () => {
  await mount({ workspace: HOME });
  expect(rows()).toEqual(["Water the plants", "Ship the release", "Frame the print"]);
  expect(button("Everywhere")?.getAttribute("aria-checked")).toBe("true");
  expect(root.querySelector(".tb-head-count")?.textContent).toBe("3 open");
  await settle(450);
  expect(h.person.get(digestKey(HOME))).toMatchObject({ total: 1, tasks: [{ id: "h_1", title: "Water the plants" }] });
  await press(button("Here"));
  expect(rows()).toEqual(["Water the plants"]);
  await press(box("Water the plants"));
  expect(rows()).toEqual([]);
  expect(button("Undo")).toBeTruthy();
  await press(button("Everywhere"));
  expect(rows()).toEqual(["Ship the release", "Frame the print"]);
  await settle(450);
  expect(h.person.get(digestKey(HOME))).toMatchObject({ total: 0, tasks: [] });
});

it("adds to the board in front and says which, and the digest follows", async () => {
  await mount({ workspace: HOME });
  const input = root.querySelector<HTMLInputElement>('input[aria-label="Add a task in Home"]');
  if (!input) throw new Error("no field");
  await act(() => { input.value = "Buy soil"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  await settle(450);
  expect([...root.querySelectorAll("[role=status]")].map((s) => s.textContent)).toContain("Buy soil was added in Home.");
  expect(rows()).toContain("Buy soil");
  expect(JSON.stringify(h.person.get(digestKey(HOME)))).toContain("Buy soil");
  expect(JSON.stringify(h.person.get(digestKey(SIDE)))).not.toContain("Buy soil");
});

it("counts nothing of a board nobody has used yet, and makes none by looking from elsewhere", async () => {
  h.kv.clear();
  await mount(ACME);
  await press(button("Everywhere"));
  expect([...h.kv.keys()].filter((k) => k.includes(personalKey(HOME)))).toEqual([]);
  await act(() => render(null, root));
  await mount({ workspace: HOME });
  expect(rows()).toEqual(["Ship the release", "Frame the print"]);
  await settle(450);
  expect(h.person.get(digestKey(HOME))).toMatchObject({ total: 0, tasks: [] });
});

it("says the board in front could not be read, keeps the rest, and reads it again", async () => {
  const saved = h.kv.get(`${HOME}|${personalKey(HOME)}`), get = h.kv.get.bind(h.kv);
  const refused = vi.spyOn(h.kv, "get").mockImplementation((k) => { if (k === `${HOME}|${personalKey(HOME)}`) throw new Error("Mini is locked."); return get(k); });
  try {
    await mount({ workspace: HOME });
    expect(root.querySelector(".every-failed")?.textContent).toContain("Could not read Home.");
    expect(rows()).toEqual(["Ship the release", "Frame the print"]);
  } finally { refused.mockRestore(); }
  expect(saved).toBeTruthy();
  await press(button("Try again to read Home"));
  expect(rows()).toContain("Water the plants");
});

it("still lists the board in front, and says why, when the workspaces cannot be listed", async () => {
  h.contexts = Object.assign(new Error("no"), { code: "capability_not_granted" });
  await mount({ workspace: HOME });
  expect(rows()).toEqual(["Water the plants"]);
  expect(text()).toContain("Board is not allowed to see your other workspaces yet.");
  expect(button("Everywhere")).toBeUndefined();
});

it("shows no choice of one, and says so when nothing is open", async () => {
  h.contexts = { workspaces: [CONTEXTS.workspaces[0]] };
  h.kv.set(`${HOME}|${personalKey(HOME)}`, board([]));
  await mount({ workspace: HOME });
  expect(button("Everywhere")).toBeUndefined();
  expect(text()).toContain("Nothing open");
});

it("says once that it is offline when no organisation can be read", async () => {
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  try {
    h.request.mockRejectedValue(new Error("offline"));
    await mount({ workspace: HOME });
    expect(root.querySelectorAll(".every-failed")).toHaveLength(1);
    expect(text()).toContain("You are offline, so Acme and Beta could not be read.");
    expect(rows()).toEqual(["Water the plants", "Frame the print"]);
  } finally { online.mockRestore(); }
});
