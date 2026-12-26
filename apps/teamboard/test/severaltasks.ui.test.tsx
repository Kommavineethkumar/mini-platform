// @vitest-environment happy-dom
// Change several tasks (Labs) on the real shared board: off it leaves no trace; on, cards are selected by box, Shift, X or
// "Select tasks", changed one after another through the board's saves, named when they are not, and put back.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { moment } from "./freshAsks";
import type { Ctx, Task } from "../src/core";
import { personalKey } from "../src/personal";

type Body = Record<string, unknown> & { base?: Task; column?: string };
const h = vi.hoisted(() => ({ request: vi.fn(), toast: vi.fn(), toastError: vi.fn(), settings: {} as Record<string, unknown>, on: new Map<string, Set<(v: unknown) => void>>(), kv: new Map<string, unknown>(), set: vi.fn(), openView: vi.fn(), actions: [] as { id: string }[] }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" },
  get settings() { return h.settings; },
  kv: { get: async (k: string) => structuredClone(h.kv.get(k)), set: h.set, delete: async () => {} }, call: async () => ({}), ui: { toast: h.toast, toastError: h.toastError, openView: h.openView }, cap: async () => ({ actions: h.actions }),
  on: (type: string, fn: (v: unknown) => void) => { const s = h.on.get(type) ?? new Set(); s.add(fn); h.on.set(type, s); return () => { s.delete(fn); }; },
  onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: h.request }, request: async () => ({ comments: [] }),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: vi.fn(async () => {}), onSidebarActivate: () => () => {} }));

import { Board } from "../src/Board";

const task = (id: string, o: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, order: 0, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "u1", name: "Teammate" }, via: null, createdAt: 1, updatedAt: 10, commentCount: 0, ...o,
});
const people = [{ id: "zoe", name: "Zoe", email: "z@x.test", role: "member" }, { id: "ana", name: "Ana", email: "a@x.test", role: "member" }];
let tasks: Task[] = [];
let write = true, review = false, readable = true;
let hold: (() => Promise<void>) | null = null;
let refuse: ((id: string) => unknown) | null = null;
/** The change is made, and its answer is lost. */
let lose: ((id: string) => unknown) | null = null;
const saves: [id: string, body: Body][] = [];
let boardReads = 0;
const root = document.createElement("div");
document.body.append(root);

beforeEach(() => {
  h.settings = { labsSeveralTasks: true }; h.kv.clear(); write = true; review = false; readable = true; hold = null; refuse = null; lose = null; saves.length = 0; boardReads = 0; h.set.mockImplementation(async (k: string, v: unknown) => { if (k.startsWith("teamboard.offline.")) throw new Error("no room"); h.kv.set(k, structuredClone(v)); });
  tasks = [task("a"), task("b", { order: 1 }), task("c", { order: 2 }), task("d", { column: "doing" }), task("e", { column: "review" })];
  h.request.mockImplementation(async (_a: string, method: string, path: string, body?: Body) => {
    if (method === "GET" && path.endsWith("/board")) {
      boardReads++;
      if (!readable) throw Object.assign(new Error("down"), { code: "network_error" });
      return {
        board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", workspace: { id: "ws_1", name: "Team" }, project: { id: "prj_1", name: "Launch" }, onboarded: true, fields: [],
          columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "review", name: "Review" }, { id: "done", name: "Done" }],
          ...(review ? { reviewWorkflow: { reviewColumn: "review", doneColumn: "done", reviewerId: "ana", revision: "r1" } } : {}) },
        tasks: structuredClone(tasks), people, can: { write, columns: true },
      };
    }
    if (method === "GET" && path.includes("/milestones")) return { milestones: [] };
    if (method === "GET" && path.replace(/^\//, "") === "me") return { user: { id: "ana", name: "Ana" } };
    const id = /tasks\/([^/]+)/.exec(path)?.[1] ?? "";
    const t = tasks.find((x) => x.id === id);
    if (!body || !t) return {};
    saves.push([id, structuredClone(body)]);
    await hold?.();
    const no = refuse?.(id);
    if (no) throw no;
    const was = body.base as Record<string, unknown> | undefined;
    for (const k of ["column", "due", "assignee"] as const) if (was && k in body && was[k] !== t[k]) throw Object.assign(new Error("Someone else changed this."), { code: "conflict", detail: { reason: "field_conflict", field: k, current: t[k] } });
    const answer = lose?.(id);
    if (typeof body.column === "string") {
      const col = tasks.filter((x) => x.column === body.column && x.id !== id).sort((x, y) => x.order - y.order);
      col.splice(typeof body.index === "number" ? body.index : col.length, 0, t);
      t.column = body.column ?? t.column;
      col.forEach((x, i) => { x.order = i; });
    } else {
      if ("due" in body) t.due = body.due as string | null;
      if ("assignee" in body) Object.assign(t, { assignee: body.assignee, assigneeLabel: people.find((p) => `user:${p.id}` === body.assignee)?.name ?? null });
    }
    t.updatedAt++;
    if (answer) throw answer;
    return { task: structuredClone(t) };
  });
});
afterEach(async () => { await act(() => render(null, root)); for (const m of [h.request, h.toast, h.toastError, h.set]) m.mockReset(); h.on.clear(); });

const settle = async () => { for (let i = 0; i < 14; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const SHARED = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" };
const mount = async (ctx: Ctx = SHARED) => {
  await act(async () => render(<Board ctx={ctx} />, root));
  await vi.waitFor(() => expect(root.querySelector("[data-task]")).toBeTruthy()); await settle();
};
const press = async (el: Element | null | undefined, o: MouseEventInit = {}) => { if (!(el instanceof HTMLElement)) throw new Error("nothing to press"); await act(async () => { el.focus(); el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...o })); }); await settle(); };
const key = async (k: string, el: Element | null = document.activeElement) => { await act(async () => { (el ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
const card = (id: string) => root.querySelector<HTMLElement>(`[data-task="${id}"]`);
const box = (id: string) => root.querySelector<HTMLElement>(`[role="checkbox"][aria-label="Select Task ${id}"]`);
const byText = (text: string, inside: ParentNode = document) => [...inside.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const item = (text: string) => [...document.querySelectorAll('[role="menuitem"]')].find((b) => b.querySelector(".t")?.firstChild?.textContent === text);
const bar = () => root.querySelector<HTMLElement>(".sel-bar");
const words = () => [...(bar()?.querySelectorAll(".sel-words") ?? [])].map((x) => x.textContent);
const notes = () => [...(bar()?.querySelectorAll(".sel-notes li") ?? [])].map((x) => x.textContent);
const picked = () => [...root.querySelectorAll('[role="checkbox"][aria-checked="true"]')].map((x) => x.getAttribute("aria-label")?.slice(-1)).join("");
const column = (name: string) => [...([...root.querySelectorAll(".col")].find((c) => c.querySelector(".name")?.textContent === name)?.querySelectorAll<HTMLElement>("[data-task]") ?? [])].map((x) => x.dataset.task).join("");
const moveTo = async (name: string) => { await press(byText("Move to…")); await press(item(name)); };
const setSettings = async (s: Record<string, unknown>) => { h.settings = s; await act(async () => { for (const fn of h.on.get("settings") ?? []) fn(s); }); await settle(); };

it("leaves no trace when it is off, or for someone who can only view the board", async () => {
  h.settings = {};
  await mount();
  expect(root.querySelector('.pick, .sel-bar, .can-pick, [data-picked], [data-picking]')).toBeNull();
  await act(async () => card("a")?.focus()); await key("x");
  await press(card("a"), { shiftKey: true });
  await vi.waitFor(() => expect(root.querySelector(".mini-sheet")).toBeTruthy()); expect(bar()).toBeNull(); // Shift and a click opens the task, as before
  await act(() => render(null, root));
  h.settings = { labsSeveralTasks: true }; write = false;
  await mount(); await press(root.querySelector('button[aria-label="More"]'));
  expect([root.querySelector(".pick"), byText("Select tasks")]).toEqual([null, undefined]);
});

it("moves the selected tasks one after another in the board's order, says so, and puts them back where they were", async () => {
  await mount();
  const reads = boardReads;
  await press(box("c")); await press(card("a"), { shiftKey: true });
  expect([picked(), words()]).toEqual(["abc", ["3 selected"]]);
  await press(box("b"));
  expect(picked()).toBe("ac");
  await moveTo("Doing");
  expect(saves).toMatchObject([["a", { column: "doing", base: { column: "todo" } }], ["c", { column: "doing", base: { column: "todo" } }]]);
  expect(boardReads).toBe(reads + 1); // read once, before the first of them
  expect([column("To do"), column("Doing"), words()]).toEqual(["b", "dac", ["2 tasks moved to Doing.", "2 selected"]]);
  expect(bar()?.contains(document.activeElement)).toBe(true);
  expect(root.querySelector('.tb-sr[aria-live="polite"]')?.textContent).toContain("2 tasks moved to Doing.");
  await press(byText("Undo", root));
  expect(saves.slice(2)).toMatchObject([["c", { column: "todo", index: 1, base: { column: "doing" } }], ["a", { column: "todo", index: 0, base: { column: "doing" } }]]);
  expect([column("To do"), column("Doing"), words()[0], byText("Undo", root)]).toEqual(["abc", "d", "2 tasks put back.", undefined]);
  await press(root.querySelector('button[aria-label="Dismiss"]')); await press(byText("Clear"));
  expect([bar(), document.activeElement === card("b")]).toEqual([null, true]);
});

it("skips and names what waits, what needs a review and what someone changed, and never forces", async () => {
  review = true;
  Object.assign(tasks[0] ?? {}, { blockedBy: [{ id: "x", title: "Sign" }] });
  await mount();
  for (const id of ["a", "b", "c", "d"]) await press(box(id));
  Object.assign(tasks[1] ?? {}, { column: "review", updatedAt: 50 }); // a teammate, since the last refresh
  refuse = (id) => (id === "c" ? Object.assign(new Error("no"), { code: "conflict", detail: { reason: "blocked_by_dependencies", blockers: [{ id: "y", title: "Pay" }] } }) : null);
  await moveTo("Doing");
  expect(saves).toMatchObject([["c", { column: "doing", workflowRevision: "r1" }]]);
  expect(words()[0]).toBe("Nothing was changed. 1 already was. 3 were not.");
  expect(notes()).toEqual(["“Task a” waits for “Sign”.", "“Task b” was changed a moment ago, so it was left as it is.", "“Task c” waits for “Pay”."]);
  // A long list of these scrolls in its box: the keyboard can reach it.
  expect(bar()?.querySelector<HTMLElement>('.sel-notes[aria-label="Not changed"]')?.tabIndex).toBe(0);
  expect([document.querySelector('[role="dialog"]'), h.toastError.mock.calls.length]).toEqual([null, 0]);
  await key("Escape", document.body);
  expect([picked(), words().length]).toEqual(["", 1]);
  await press(box("e")); await press(box("d")); await moveTo("Done");
  expect(notes()).toEqual(["“Task d” needs a review first. Move it to Review.", "“Task e” needs its own review. Move its card to mark it done."]);
  expect(saves).toHaveLength(1);
});

it("hands them to someone and sets a date with what each had, and undo leaves alone what changed since", async () => {
  await mount();
  await press(box("a")); await press(box("b"));
  await press(byText("Hand to…"));
  expect([...document.querySelectorAll('[role="menuitem"]')].map((x) => x.querySelector(".t")?.textContent)).toEqual(["Ana (you)", "Zoe", "Nobody"]);
  await press(item("Zoe"));
  expect(saves[0]).toMatchObject(["a", { assignee: "user:zoe", base: { id: "a", assignee: null } }]);
  expect(words()[0]).toBe("2 tasks are with Zoe now.");
  Object.assign(tasks[1] ?? {}, { title: "Task b2", updatedAt: 70 });
  await key("z", document.body);
  expect(saves[2]).toMatchObject(["a", { assignee: null, base: { assignee: "user:zoe" } }]);
  expect([saves.length, words()[0], notes()]).toEqual([3, "1 task put back. 1 was not.", ["“Task b2” has changed since, so it was left as it is."]]);
  await press(byText("Due date…"));
  const day = document.querySelector<HTMLInputElement>('[role="dialog"] input[type="date"]');
  expect(byText("Remove the date")).toBeUndefined();
  await act(async () => { if (day) { day.value = "2031-03-01"; day.dispatchEvent(new Event("input", { bubbles: true })); } });
  await act(async () => { day?.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await settle();
  expect(saves.slice(3).map(([id, b]) => [id, b.due])).toEqual([["a", "2031-03-01"], ["b", "2031-03-01"]]);
  expect(words()[0]).toBe("2 tasks are due Mar 1 now.");
});

it("shows how far it is, stops when asked, and stops by itself when the board cannot be reached", async () => {
  await mount();
  for (const id of ["a", "b", "c"]) await press(box(id));
  let go = () => {};
  hold = () => new Promise<void>((r) => { go = r; });
  await moveTo("Doing");
  expect([words(), saves.length]).toEqual([["Moving 1 of 3"], 1]);
  await press(box("d"));
  expect(picked()).toBe("abc"); // the selection holds still meanwhile
  await press(byText("Stop"));
  await act(async () => { go(); }); await settle();
  expect([words()[0], saves.length]).toEqual(["1 task moved to Doing. 2 were not tried, because you stopped.", 1]);
  hold = null;
  refuse = () => Object.assign(new Error("x"), { code: "network_error" });
  await moveTo("Review");
  expect(saves).toHaveLength(2);
  expect([words()[0], notes()]).toEqual(["Nothing was changed. 1 was not. 2 were not tried.", ["“Task b”: The portal could not be reached. Check your connection and try again."]]);
  refuse = null; readable = false;
  await moveTo("Review");
  expect([words()[0], saves.length]).toEqual(["The board could not be read just now, so nothing was changed. Try again.", 2]);
});

it("never moves a task that a teammate moved while the others were being saved", async () => {
  await mount();
  for (const id of ["a", "b", "c"]) await press(box(id));
  hold = async () => { hold = null; Object.assign(tasks[1] ?? {}, { column: "review", updatedAt: 60 }); };
  await moveTo("Doing");
  expect(tasks.map((t) => t.column)).toEqual(["doing", "review", "doing", "doing", "review"]);
  expect([words()[0], notes()]).toEqual(["2 tasks moved to Doing. 1 was not.", ["“Task b” was changed a moment ago, so it was left as it is."]]);
  hold = async () => { hold = null; Object.assign(tasks[0] ?? {}, { column: "done", updatedAt: 90 }); };
  await press(byText("Undo", root));
  expect([tasks.map((t) => t.column), words()[0]]).toEqual([["done", "review", "todo", "doing", "review"], "1 task put back. 1 was not."]);
});

const gone = () => Object.assign(new Error("x"), { code: "upstream_error" });
it("counts a change whose answer was lost, goes on, and puts it back too", async () => {
  await mount();
  for (const id of ["a", "b", "c"]) await press(box(id));
  lose = (id) => { if (id !== "b") return null; lose = null; return gone(); };
  await moveTo("Doing");
  expect([words()[0], notes(), column("Doing")]).toEqual(["3 tasks moved to Doing.", [], "dabc"]);
  lose = (id) => { if (id !== "b") return null; lose = null; return gone(); };
  await press(byText("Undo", root));
  expect([words()[0], column("To do"), byText("Undo", root)]).toEqual(["3 tasks put back.", "abc", undefined]);
});

it("says a change may have been made while the board cannot be read, and Undo settles it later", async () => {
  await mount();
  for (const id of ["a", "b", "c"]) await press(box(id));
  lose = (id) => { if (id !== "b") return null; readable = false; return gone(); };
  await moveTo("Doing");
  expect([words()[0], notes()]).toEqual(["1 task moved to Doing. 1 may have changed. 1 was not tried.", ["“Task b”: The portal could not be reached. Check your connection and try again. It may have been changed all the same."]]);
  await press(byText("Undo", root));
  expect(words()[0]).toBe("The board could not be read just now, so nothing was put back. Try again.");
  readable = true; lose = (id) => { if (id !== "b") return null; readable = false; return gone(); };
  await press(byText("Undo", root)); // b goes back, and that answer is lost as well
  expect([words()[0], tasks.map((t) => t.column).slice(0, 3)]).toEqual(["1 may be back. 1 was not tried.", ["doing", "todo", "todo"]]);
  readable = true; lose = null;
  await press(byText("Undo", root));
  expect([words()[0], column("To do"), byText("Undo", root)]).toEqual(["1 task put back.", "abc", undefined]);
});

it("works from the keyboard and by touch, in the table too, and Escape clears", async () => {
  await mount();
  await act(async () => card("a")?.focus()); await key("x"); await key("j"); await key("j"); await key("X");
  expect(picked()).toBe("abc");
  await key("Escape");
  expect([picked(), bar(), document.activeElement === card("c")]).toEqual(["", null, true]);
  await press(root.querySelector('button[aria-label="More"]')); await press(byText("Select tasks"));
  expect(words()).toEqual(["Press a task to select it"]);
  await press(card("d"));
  expect([picked(), card("d")?.getAttribute("aria-pressed"), root.querySelector(".mini-sheet")]).toEqual(["d", "true", null]);
  await key("v", document.body); // table
  await vi.waitFor(() => expect(root.querySelector(".tv")).toBeTruthy()); await settle();
  expect(picked()).toBe("d");
  await press(card("e")); expect(words()).toEqual(["2 selected"]);
  await key("v", document.body); // the timeline has no boxes, so nothing is selected there
  await vi.waitFor(() => expect(root.querySelector(".tv")).toBeNull()); await settle();
  expect(byText("Move to…")).toBeUndefined();
});

it("counts only what is in sight, and goes at once when it is turned off, also in the middle of a run", async () => {
  await mount(); await press(box("a")); await press(box("b"));
  const search = root.querySelector<HTMLInputElement>('input[aria-label="Search tasks"]');
  await act(async () => { if (search) { search.value = "Task b"; search.dispatchEvent(new Event("input", { bubbles: true })); } }); await settle();
  expect(words()).toEqual(["1 selected"]);
  await act(async () => { if (search) { search.value = ""; search.dispatchEvent(new Event("input", { bubbles: true })); } }); await settle();
  let go = () => {};
  hold = () => new Promise<void>((r) => { go = r; });
  await moveTo("Doing"); await setSettings({});
  expect(root.querySelector(".pick, .sel-bar, .can-pick, [data-picked]")).toBeNull();
  await act(async () => { go(); }); await settle();
  expect([saves.length, column("Doing")]).toEqual([1, "da"]);
  await setSettings({ labsSeveralTasks: true });
  expect([picked(), bar()]).toEqual(["", null]);
  expect(h.set.mock.calls.filter(([k]) => /several|select/i.test(String(k)))).toEqual([]);
});

it("moves and dates tasks on the personal board, where there is nobody to hand them to", async () => {
  const WS = "local:w", own = (id: string, o: Partial<Task> = {}) => task(id, { boardId: personalKey(WS), workspaceId: WS, projectId: null, createdBy: { id: "me", name: "You" }, ...o });
  h.kv.set(personalKey(WS), { v: 1, seq: 9, createdAt: 1, tasks: [own("a"), own("b", { order: 1 }), own("c", { column: "doing" })], comments: [], deps: [{ taskId: "b", dependsOn: "c" }] });
  await mount({ workspace: WS });
  await press(box("a")); await press(box("b"));
  expect(byText("Hand to…")).toBeUndefined();
  await moveTo("Doing");
  expect([column("To do"), column("Doing"), words()[0], notes()]).toEqual(["b", "ca", "1 task moved to Doing. 1 was not.", ["“Task b” waits for “Task c”."]]);
  await press(byText("Undo", root));
  expect([column("To do"), column("Doing"), words()[0]]).toEqual(["ab", "c", "1 task put back."]);
});

it("keeps a title or notes a teammate wrote between selecting and saving", async () => {
  await mount(); await press(box("a")); await press(box("b"));
  Object.assign(tasks[0] ?? {}, { title: "Task a, renamed", notes: "Theirs", updatedAt: 40 });
  await moveTo("Doing");
  expect(tasks[0]).toMatchObject({ title: "Task a, renamed", notes: "Theirs", column: "doing" });
  expect(saves.flatMap(([, b]) => Object.keys(b).filter((k) => k === "title" || k === "notes"))).toEqual([]);
  expect(card("a")?.textContent).toContain("Task a, renamed");
});

it("runs once when Enter or a click comes twice, and while the first run goes on", async () => {
  await mount(); await press(box("a")); await press(box("b"));
  let go = () => {};
  hold = () => new Promise<void>((r) => { go = r; });
  await press(byText("Move to…"));
  const doing = item("Doing") as HTMLElement;
  await act(async () => { doing.click(); doing.click(); }); await settle();
  expect(saves).toHaveLength(1);
  hold = null; await act(async () => { go(); }); await settle();
  expect([saves.map(([id]) => id), words()[0]]).toEqual([["a", "b"], "2 tasks moved to Doing."]);
  const undo = byText("Undo", root);
  await act(async () => { undo?.click(); undo?.click(); }); await settle();
  expect([saves.length, column("To do"), words()[0]]).toEqual([4, "abc", "2 tasks put back."]);
});

it("finishes only the task under way when the board is closed in the middle, and starts afresh when it opens again", async () => {
  await mount(); for (const id of ["a", "b", "c"]) await press(box(id));
  let go = () => {};
  hold = () => new Promise<void>((r) => { go = r; });
  await moveTo("Doing");
  await act(() => render(null, root));
  hold = null; await act(async () => { go(); }); await settle();
  await mount();
  expect([saves.length, column("To do"), column("Doing"), picked(), bar()]).toEqual([1, "bc", "da", "", null]);
});

it("on the personal board, never moves back what an agent or another window moved meanwhile", async () => {
  const WS = "local:w", key1 = personalKey(WS), own = (id: string, o: Partial<Task> = {}) => task(id, { boardId: key1, workspaceId: WS, projectId: null, createdBy: { id: "me", name: "You" }, ...o });
  const move = (id: string, to: string) => { const s = h.kv.get(key1) as { tasks: Task[] }; h.kv.set(key1, { ...s, tasks: s.tasks.map((t) => (t.id === id ? { ...t, column: to, updatedAt: 99 } : t)) }); };
  h.kv.set(key1, { v: 1, seq: 9, createdAt: 1, tasks: [own("a"), own("b", { order: 1 }), own("c", { order: 2 })], comments: [], deps: [] });
  await mount({ workspace: WS });
  for (const id of ["a", "b", "c"]) await press(box(id));
  // It is moved while the first of them is being saved: after the board was read for this run.
  h.set.mockImplementation(async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); if (k === key1) { h.set.mockImplementation(async (k2: string, v2: unknown) => { h.kv.set(k2, structuredClone(v2)); }); move("b", "done"); } });
  await moveTo("Doing");
  expect([(h.kv.get(key1) as { tasks: Task[] }).tasks.map((t) => `${t.id}:${t.column}`).sort(), words()[0], notes()]).toEqual([["a:doing", "b:done", "c:doing"], "2 tasks moved to Doing. 1 was not.", ["“Task b” was changed a moment ago, so it was left as it is."]]);
  h.set.mockImplementation(async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); if (k === key1) { h.set.mockImplementation(async (k2: string, v2: unknown) => { h.kv.set(k2, structuredClone(v2)); }); move("a", "review"); } });
  await press(byText("Undo", root));
  expect([(h.kv.get(key1) as { tasks: Task[] }).tasks.map((t) => `${t.id}:${t.column}`).sort(), words()[0]]).toEqual([["a:review", "b:done", "c:todo"], "1 task put back. 1 was not."]);
});

it("hands the selected tasks to Recipes by id and title, while Recipes is here", async () => {
  await mount(); await press(box("a"));
  expect(byText("Run a recipe…")).toBeUndefined();
  await act(() => render(null, root)); h.actions = [{ id: "recipes.run.v1" }]; moment();
  try {
    await mount(); await press(box("a")); await press(box("c"));
    await vi.waitFor(() => expect(byText("Run a recipe…")).toBeTruthy());
    await press(byText("Run a recipe…"));
    expect(h.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.recipes", view: "main", params: { forThings: { things: [{ kind: "task", id: "a", title: "Task a" }, { kind: "task", id: "c", title: "Task c" }] } } });
    expect(words()).toEqual(["2 selected"]);
  } finally { h.actions = []; }
});
