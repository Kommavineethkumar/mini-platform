// @vitest-environment happy-dom
// Who has room (Labs) on the real board: off it leaves no trace; on, More opens the people by name with their numbers, a
// number shows its tasks, and an unassigned task is handed over through the board's save, taken back, and refused in words.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Task } from "../src/core";

const h = vi.hoisted(() => ({ request: vi.fn(), toast: vi.fn(), toastError: vi.fn(), openView: vi.fn(), settings: {} as Record<string, unknown>, params: {} as object, schedule: null as object | null, call: vi.fn(), on: new Map<string, Set<(v: unknown) => void>>(), sidebar: vi.fn(async () => {}) }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main", get params() { return h.params; } }, context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" },
  get settings() { return h.settings; },
  kv: { get: async () => undefined, set: async () => {} }, ui: { toast: h.toast, toastError: h.toastError, openView: h.openView },
  on: (type: string, fn: (v: unknown) => void) => { const s = h.on.get(type) ?? new Set(); s.add(fn); h.on.set(type, s); return () => { s.delete(fn); }; },
  onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: h.request }, request: async () => ({ comments: [] }),
  cap: async () => ({ actions: [{ id: "schedule.events.list.v1" }] }), call: h.call,
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: h.sidebar, onSidebarActivate: () => () => {} }));

import { Board } from "../src/Board";

const task = (id: string, who: string | null, o: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, order: 0, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "",
  assignee: who ? `user:${who}` as Task["assignee"] : null, assigneeLabel: who, due: null, labels: [], fields: {}, createdBy: { id: "u1", name: "Teammate" },
  via: null, createdAt: 1, updatedAt: 10, commentCount: 0, ...o,
});
const people = [{ id: "zoe", name: "Zoe", email: "z@x.test", role: "member" }, { id: "ana", name: "Ana", email: "a@x.test", role: "member" }];
let tasks: Task[] = [];
let write = true;
let others: (() => object[]) | null = null;
let patch: (id: string, body: { assignee: string | null; base: Task }) => Promise<unknown> = async () => ({});
const patches: { id: string; assignee: string | null; base: Task }[] = [];
const root = document.createElement("div");
document.body.append(root);

beforeEach(() => {
  h.params = {};
  h.schedule = null; h.call.mockReset(); h.call.mockImplementation(async () => { if (!h.schedule) throw new Error("refused"); return h.schedule; });
  h.settings = { labsWhoHasRoom: true }; write = true; others = null; patches.length = 0;
  tasks = [task("free", null), task("free2", null, { order: 1 }), task("z1", "zoe", { column: "doing", labels: ["blocked"], due: "2020-01-01" }), task("z2", "zoe")];
  patch = async (id, body) => {
    const t = tasks.find((x) => x.id === id);
    if (!t) throw new Error("gone");
    Object.assign(t, { assignee: body.assignee, assigneeLabel: people.find((p) => `user:${p.id}` === body.assignee)?.name ?? null, updatedAt: t.updatedAt + 1 });
    return { task: structuredClone(t) };
  };
  h.request.mockImplementation(async (_a: string, method: string, path: string, body?: { assignee: string | null; base: Task }) => {
    if (method === "GET" && path.endsWith("/board")) return {
      board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", workspace: { id: "ws_1", name: "Team" }, project: { id: "prj_1", name: "Launch" }, onboarded: true,
        columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }], fields: [] },
      tasks: structuredClone(tasks), people, can: { write, columns: true },
    };
    if (method === "GET" && /^\/?orgs\/org_1\/tasks/.test(path)) { if (!others) throw Object.assign(new Error("no"), { code: "forbidden" }); return { tasks: others() }; }
    if (method === "GET" && path.includes("/milestones")) return { milestones: [] };
    if (method === "GET" && path.replace(/^\//, "") === "me") return { user: { id: "ana", name: "Ana" } };
    if (method === "PATCH" && body) { const id = path.split("/").pop() ?? ""; patches.push({ id, ...body }); return patch(id, body); }
    return {};
  });
});
afterEach(async () => { await act(() => render(null, root)); h.request.mockReset(); h.toast.mockReset(); h.toastError.mockReset(); h.on.clear(); });

const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async (ctx: object = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }) => {
  await act(async () => render(<Board ctx={ctx as { workspace: string }} />, root));
  await vi.waitFor(() => expect(root.querySelector("[data-task], .tb-empty")).toBeTruthy()); await settle();
};
const press = async (el: Element | null | undefined) => { if (!(el instanceof HTMLElement)) throw new Error("nothing to press"); await act(async () => { el.focus(); el.click(); }); await settle(); };
const byText = (text: string, inside: ParentNode = document) => [...inside.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const view = () => root.querySelector<HTMLElement>('[role="dialog"][aria-label="Who has room"]');
const openView = async () => { await press(root.querySelector('button[aria-label="More"]')); await press(byText("Who has room")); await vi.waitFor(() => expect(view()).toBeTruthy()); await settle(); };
const rows = () => [...(view()?.querySelectorAll(".whr-row") ?? [])].map((r) => [r.querySelector(".whr-name")?.textContent, ...[...r.querySelectorAll(".whr-num, .whr-none")].map((x) => x.textContent)]);
const handTo = async (title: string, name: string) => {
  await press([...(view()?.querySelectorAll("button") ?? [])].find((b) => b.getAttribute("aria-label")?.startsWith(`Hand “${title}” to`)));
  await press([...document.querySelectorAll('[role="option"]')].find((o) => o.querySelector(".t")?.textContent === name));
};
const setSettings = async (s: Record<string, unknown>) => { h.settings = s; await act(async () => { for (const fn of h.on.get("settings") ?? []) fn(s); }); await settle(); };

it("leaves no trace when it is off or on a personal board, and goes at once when it is turned off", async () => {
  h.settings = {};
  await mount(); await press(root.querySelector('button[aria-label="More"]'));
  expect(byText("Who has room")).toBeUndefined();
  await press(byText("Refresh board"));
  await setSettings({ labsWhoHasRoom: true });
  await openView();
  await setSettings({ labsWhoHasRoom: false });
  expect(view()).toBeNull();
  await setSettings({ labsWhoHasRoom: true });
  expect(view()).toBeNull();
  await act(() => render(null, root));
  await mount({ workspace: "local:w" }); await press(root.querySelector('button[aria-label="More"]'));
  expect(byText("Who has room")).toBeUndefined();
});

it("lists everyone by name in words, and a number shows its tasks", async () => {
  await mount(); await openView();
  expect(rows()).toEqual([["Ana (you)", "Nothing open on this board"], ["Zoe", "2 open", "1 in progress", "1 overdue", "1 blocked"]]);
  expect(view()?.textContent).toContain("It does not know how big they are, or what anyone is doing elsewhere.");
  const blocked = view()?.querySelector('[aria-label="Zoe: 1 blocked"]');
  await press(blocked);
  expect(blocked?.getAttribute("aria-expanded")).toBe("true");
  const list = view()?.querySelector(".whr-tasks");
  expect([list?.id, list?.querySelectorAll("li").length]).toEqual([blocked?.getAttribute("aria-controls"), 1]);
  expect(list?.querySelector(".overdue")).toBeNull(); // a person's row carries no warning colour
  await press(list?.querySelector("button"));
  await vi.waitFor(() => expect(root.querySelector(".mini-sheet")).toBeTruthy());
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); await settle();
  expect(root.querySelector(".mini-sheet")).toBeNull();
  expect(view()).toBeTruthy();
  await press(blocked); expect(view()?.querySelector(".whr-tasks")).toBeNull();
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); await settle();
  expect(view()).toBeNull();
  expect(patches).toEqual([]);
});

it("hands an unassigned task to someone through the board's save, and takes it back", async () => {
  await mount(); await openView();
  await handTo("Task free", "Ana (you)");
  expect(patches).toHaveLength(1);
  expect(patches[0]).toMatchObject({ id: "free", assignee: "user:ana", base: { id: "free", assignee: null } });
  const status = view()?.querySelector(".whr-said");
  expect(status?.textContent).toContain("“Task free” is with Ana (you) now.");
  expect(status?.contains(document.activeElement)).toBe(true); // the row that was pressed is gone
  expect(rows()[0]).toEqual(["Ana (you)", "1 open"]);
  expect(root.querySelector('[data-task="free"]')?.textContent).toContain("Ana"); // the board underneath has it too
  await press(byText("Undo", view() ?? document));
  expect(patches[1]).toMatchObject({ id: "free", assignee: null, base: { assignee: "user:ana" } });
  expect(status?.textContent).toBe("“Task free” is unassigned again.");
  expect(view()?.querySelectorAll(".whr-free")).toHaveLength(2);
});

it("does not take back a task that has changed hands since", async () => {
  await mount(); await openView(); await handTo("Task free", "Ana (you)");
  const t = tasks.find((x) => x.id === "free");
  if (t) Object.assign(t, { assignee: "user:zoe", assigneeLabel: "Zoe", updatedAt: 99 });
  await act(async () => { vi.spyOn(Date, "now").mockReturnValue(Date.now() + 5_000); for (const fn of h.on.get("visibility") ?? []) fn(true); }); await settle();
  vi.restoreAllMocks();
  await press(byText("Undo", view() ?? document));
  expect(patches).toHaveLength(1);
  expect(view()?.querySelector(".whr-said")?.textContent).toBe("This task has changed hands since, so it was not taken back.");
});

it("hands on a task that has somebody, says how much each has and who is away when it is due, and gives it back to them", async () => {
  h.schedule = { events: [], away: [{ person: "Ana", from: day(1), to: day(3) }], truncated: false };
  const z = tasks.find((x) => x.id === "z2"); if (z) z.due = day(2);
  await mount(); await openView(); await vi.waitFor(() => expect(view()?.querySelector(".whr-away")).toBeTruthy());
  await press(view()?.querySelector('[aria-label="Zoe: 2 open"]'));
  await press([...(view()?.querySelectorAll("button") ?? [])].find((b) => b.getAttribute("aria-label")?.startsWith("Hand “Task z2” to")));
  const offered = [...document.querySelectorAll('[role="option"]')].map((o) => [o.querySelector(".t")?.textContent, o.querySelector(".mini-opt-sub")?.textContent]);
  expect(offered).toEqual([["Ana (you)", "Away when it is due · Nothing open here"]]); // whoever has it is not offered it
  await press(document.querySelector('[role="option"]'));
  expect(patches[0]).toMatchObject({ id: "z2", assignee: "user:ana", base: { assignee: "user:zoe" } });
  expect(rows()).toEqual([["Ana (you)", "1 open", "1 due in 7 days"], ["Zoe", "1 open", "1 in progress", "1 overdue", "1 blocked"]]);
  await press(byText("Undo", view() ?? document));
  expect(patches[1]).toMatchObject({ id: "z2", assignee: "user:zoe", base: { assignee: "user:ana" } });
  expect(view()?.querySelector(".whr-said")?.textContent).toBe("“Task z2” is with Zoe again.");
});

it("does not offer to give a task back to a bot, which would set it to work", async () => {
  tasks.push(task("b", null, { order: 5, assignee: "bot:me/helper" as Task["assignee"], assigneeLabel: "Helper" }));
  await mount(); await openView();
  await press(view()?.querySelector('[aria-label="Bots and agents"] .whr-num'));
  await handTo("Task b", "Zoe");
  expect(view()?.querySelector(".whr-said")?.textContent).toBe("“Task b” is with Zoe now.");
});

it("sends one save for a double press, and says why when a teammate was first", async () => {
  await mount(); await openView();
  let refuse: (e: Error) => void = () => {};
  patch = () => new Promise((_r, no) => { refuse = no; });
  await handTo("Task free", "Zoe");
  const field = [...(view()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.getAttribute("aria-label")?.startsWith("Hand “Task free” to"));
  expect(field?.disabled).toBe(true);
  const t = tasks.find((x) => x.id === "free");
  if (t) Object.assign(t, { assignee: "user:ana", assigneeLabel: "Ana", updatedAt: 50 });
  await act(async () => { refuse(Object.assign(new Error("A teammate changed assignee. Review the latest task before saving."), { code: "conflict" })); }); await settle();
  expect(patches).toHaveLength(1);
  expect(h.toastError).toHaveBeenCalledWith("A teammate changed assignee. Review the latest task before saving.");
  expect(view()?.querySelector<HTMLElement>(".whr-said")?.hidden).toBe(true);
  expect(rows()[0]).toEqual(["Ana (you)", "1 open"]); // the board was read again
});

it("offers no hand-over to a reader who cannot change the board", async () => {
  write = false;
  await mount(); await openView();
  expect(view()?.querySelector(".mini-listbox")).toBeNull();
  expect(view()?.textContent).toContain("You can view this board but not change it.");
});

// ---- day by day
const day = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const cells = (name: string) => [...(view()?.querySelectorAll<HTMLButtonElement>(`[aria-label="${name}, day by day"] .whr-day`) ?? [])];
const key = async (k: string, o: object = {}) => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); };

it("shows who is away and busy as they share it, without what it is about, and opens a day in words", async () => {
  h.schedule = { events: [{ title: "Salary talk", start: `${day(0)}T10:00`, end: `${day(0)}T11:30`, day: day(0), host: "Zoe", people: ["Ana"] }, { title: "Mine alone", busy: true, start: `${day(0)}T15:00`, end: `${day(0)}T16:00`, day: day(0) }],
    othersBusy: [{ person: "Zoe", start: `${day(0)}T11:00`, end: `${day(0)}T13:00` }], away: [{ person: "Ana", from: day(0), to: day(1), cover: "Zoe" }], truncated: false };
  tasks.push(task("today", "zoe", { due: day(0), order: 9 }));
  await mount(); expect(h.call).not.toHaveBeenCalled(); // nothing is asked until it is opened
  await openView(); await vi.waitFor(() => expect(view()?.querySelector(".whr-away")).toBeTruthy());
  expect(h.call).toHaveBeenCalledWith("schedule.events.list.v1", { from: day(0), to: day(13), limit: 100, ids: true });
  expect([...(view()?.querySelectorAll(".whr-away") ?? [])].map((x) => x.textContent)).toEqual([expect.stringMatching(/^Away through .+, Zoe covers$/)]);
  const [now] = cells("Zoe");
  expect(now?.getAttribute("aria-label")).toMatch(/, today: busy 3 hr, 1 task due$/);
  await press(now);
  const open = view()?.querySelector(".whr-open");
  expect([open?.id, now?.getAttribute("aria-expanded")]).toEqual([now?.getAttribute("aria-controls"), "true"]);
  expect(open?.textContent).toMatch(/Busy 3 hr: 10.+ to 1.+Task today/);
  expect(view()?.textContent).not.toMatch(/Salary|Mine alone/);
  await press(now); expect(view()?.querySelector(".whr-open")).toBeNull();
  expect(cells("Ana (you)")[0]?.textContent).toBe("Away"); // Only me time is not in the reader's own row, as nobody else is told of it
});

it("is one Tab stop, and the arrows go from day to day and from person to person", async () => {
  await mount(); await openView();
  const stops = () => [...(view()?.querySelectorAll<HTMLElement>(".whr-day") ?? [])].filter((c) => c.tabIndex === 0);
  const [ana, zoe] = [cells("Ana (you)"), cells("Zoe")];
  expect(stops()).toEqual([ana[0]]);
  await act(async () => { ana[0]?.focus(); }); await key("ArrowRight"); expect(document.activeElement).toBe(ana[1]); expect(stops()).toEqual([ana[1]]);
  await key("ArrowDown"); expect(document.activeElement).toBe(zoe[1]);
  await key("ArrowDown"); expect(document.activeElement).toBe(zoe[1]);
  await key("End"); expect(document.activeElement).toBe(zoe.at(-1));
  await key("ArrowRight"); expect(document.activeElement).toBe(zoe.at(-1));
  await key("Home", { ctrlKey: true }); expect(document.activeElement).toBe(ana[0]);
});

it("says that Schedule could not answer, and still shows the tasks due", async () => {
  await mount(); await openView();
  await vi.waitFor(() => expect(view()?.textContent).toContain("Schedule could not say who is away or busy."));
  expect(cells("Zoe")[0]?.getAttribute("aria-label")).toMatch(/: nothing due$/);
});

it("says when this team's Schedule was never opened here, opens it in one press, and asks again on coming back", async () => {
  h.schedule = { events: [], truncated: false, unopened: true };
  await mount(); await openView();
  await vi.waitFor(() => expect(view()?.textContent).toContain("To see who is away or busy too, open this team's Schedule once on this computer."));
  expect(view()?.textContent).not.toMatch(/nothing shared|beside what people share/);
  await press(byText("Open Schedule", view() ?? undefined));
  expect(h.openView).toHaveBeenCalledWith({ app: "dev.mini.schedule", view: "main" });
  h.schedule = { events: [], away: [{ person: "", id: "zoe", from: day(1), to: day(3) }], truncated: false };
  await act(async () => { await new Promise((r) => setTimeout(r, 520)); window.dispatchEvent(new Event("focus")); });
  await vi.waitFor(() => expect(view()?.querySelector(".whr-away")).toBeTruthy());
  expect(view()?.textContent).not.toContain("Open Schedule");
});

it("says which day an old answer is from, with the way to bring it up to date, and still shows it", async () => {
  h.schedule = { events: [], away: [{ person: "", id: "zoe", from: day(1), to: day(3) }], truncated: false, asOf: `${day(-3)}T17:05` };
  await mount(); await openView();
  await vi.waitFor(() => expect(view()?.textContent).toMatch(/What people share is from \w{3}, \w{3} \d+\. Open Schedule to bring it up to date\./));
  expect(view()?.querySelector(".whr-away")).toBeTruthy();
  await press(byText("Open Schedule", view() ?? undefined));
  expect(h.openView).toHaveBeenCalledWith({ app: "dev.mini.schedule", view: "main" });
});

it("counts what people have on the other boards the reader can open, on their days too, and opens one there", async () => {
  const far = (id: string, o: object = {}) => ({ ...task(id, "ana", { projectId: "prj_2", boardId: "b2", ...o }), columnName: "Doing", done: false, scope: { workspace: { id: "ws_1", name: "Team" }, project: { id: "prj_2", name: "Website" } } });
  others = () => [far("w1", { due: day(1) }), far("w2"), far("w3", { done: true })].map((t, i) => (i === 2 ? { ...t, done: true } : t));
  await mount(); expect(h.request.mock.calls.some((c) => /orgs\/org_1\/tasks/.test(String(c[2])))).toBe(false); // asked only while it is open
  await openView(); await vi.waitFor(() => expect(rows()[0]).toEqual(["Ana (you)", "Nothing open on this board", "2 on other boards"]));
  expect(view()?.textContent).toContain("This counts tasks on this board and on the others you can open.");
  expect(cells("Ana (you)").filter((c) => c.getAttribute("aria-label")?.includes("1 task due"))).toHaveLength(1);
  await press(view()?.querySelector('[aria-label="Ana (you): 2 on other boards"]'));
  const list = view()?.querySelector(".whr-tasks");
  expect([...(list?.querySelectorAll(".lab-card-m > span:first-child") ?? [])].map((x) => x.textContent)).toEqual(["Website · Doing", "Website · Doing"]);
  expect(list?.querySelector(".mini-listbox")).toBeNull(); // it is handed on where it lives
  await press(list?.querySelector("button"));
  expect(h.openView).toHaveBeenCalledWith(expect.objectContaining({ params: { task: "w1" }, context: expect.objectContaining({ project: "prj_2" }), beside: true }));
});

const asked = async (args: object) => { await act(async () => { for (const fn of h.on.get("command") ?? []) fn({ args }); }); await settle(); };
it("opens when it is asked for from outside, as the board opens and while it is open, and says why when it cannot", async () => {
  h.params = { show: "room" };
  await mount(); await vi.waitFor(() => expect(view()).toBeTruthy());
  await act(() => render(null, root)); h.params = {};
  await mount(); expect(view()).toBeNull();
  await asked({ show: "room" }); await vi.waitFor(() => expect(view()).toBeTruthy());
  await act(() => render(null, root)); h.settings = { labsWhoHasRoom: false };
  await mount(); await asked({ show: "room" });
  expect(view()).toBeNull();
  expect(root.textContent).toContain("Who has room is off");
  await press(byText("Open Labs"));
  expect(h.openView).toHaveBeenCalledWith({ app: "core", view: "settings", params: { section: "labs", row: "lab-whohasroom" } });
  await setSettings({ labsWhoHasRoom: true }); await vi.waitFor(() => expect(view()).toBeTruthy());
  expect(root.textContent).not.toContain("Who has room is off");
});
