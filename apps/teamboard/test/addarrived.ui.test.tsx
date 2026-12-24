// @vitest-environment happy-dom
// "Add as a task": text another app sent opens the new-task form, filled in, over the board. Nothing is made before Add task;
// a personal task keeps a way back on this device and a team's never does; what cannot be added says why.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Ctx, Task } from "../src/core";
import { personalKey } from "../src/personal";

const h = vi.hoisted(() => ({
  request: vi.fn(), toast: vi.fn(), openView: vi.fn(), send: vi.fn(async (_r: unknown) => ({ ok: true })), settings: {} as Record<string, unknown>, on: new Map<string, Set<(v: unknown) => void>>(), kv: new Map<string, unknown>(),
  view: { id: "main", instance: "i1", params: undefined as unknown },
}));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: h.view, context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }, get settings() { return h.settings; },
  kv: { get: async (k: string) => structuredClone(h.kv.get(k)), set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); }, delete: async () => {} },
  call: async () => ({}), intents: { send: h.send }, ui: { toast: h.toast, toastError: h.toast, openView: h.openView },
  on: (type: string, fn: (v: unknown) => void) => { const s = h.on.get(type) ?? new Set(); s.add(fn); h.on.set(type, s); return () => { s.delete(fn); }; },
  onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: h.request }, request: async () => ({ comments: [] }),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: async () => {}, onSidebarActivate: () => () => {} }));

import { Board } from "../src/Board";

const WS = "local:w";
const TEAM: Ctx = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" } as Ctx;
const task = (id: string, o: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, order: 0, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "ana", name: "Ana" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...o,
});
let tasks: Task[] = [], write = true, reads = true, answers: ("refused" | "lost")[] = [];
const sent: Record<string, unknown>[] = [];
const root = document.createElement("div");
document.body.append(root);

// The parts the board loads when they are first shown.
beforeAll(async () => { await Promise.all([import("../src/AddArrived"), import("../src/TaskSheet"), import("../src/TasksFromList")]); });
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 2, 11, 10) }); // a Wednesday
  h.settings = {}; h.kv.clear(); h.kv.set(personalKey(WS), { v: 1, seq: 9, createdAt: 1, tasks: [], comments: [], deps: [] }); h.view.params = undefined; h.view.instance = "i1"; tasks = [task("one")]; write = true; reads = true; answers = []; sent.length = 0;
  h.request.mockImplementation(async (_a: string, method: string, path: string, body: Record<string, unknown>) => {
    if (method === "POST" && path.endsWith("/tasks")) {
      sent.push(body);
      const answer = answers.shift();
      if (answer === "refused") throw Object.assign(new Error("That title is not allowed."), { code: "invalid_input" });
      const made = task(`new${sent.length}`, { title: String(body.title), column: String(body.column), due: (body.due as string | undefined) ?? null, notes: String(body.notes ?? "") });
      tasks = [...tasks, made];
      if (answer === "lost") throw Object.assign(new Error("The portal did not answer."), { code: "timeout" });
      return { task: structuredClone(made) };
    }
    if (method === "GET" && path.endsWith("/board")) {
      if (!reads) throw Object.assign(new Error("The portal is out of reach."), { code: "network_error" });
      return { board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", workspace: { id: "ws_1", name: "Team" }, project: { id: "prj_1", name: "Launch" }, onboarded: true, fields: [],
        columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }] }, tasks: structuredClone(tasks), people: [{ id: "ana", name: "Ana" }], can: { write, columns: false } };
    }
    if (method === "GET" && path.includes("/milestones")) return { milestones: [] };
    if (method === "GET" && path.replace(/^\//, "") === "me") return { user: { id: "ana", name: "Ana" } };
    return {};
  });
});
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const byText = (text: string, inside: ParentNode = document) => [...inside.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
const press = async (el: HTMLElement | null | undefined) => { if (!el) throw new Error("nothing to press"); await act(async () => { el.focus(); el.click(); }); await settle(); };
const form = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Add as a task"]');
const field = <T extends HTMLElement = HTMLInputElement>(label: string): T => {
  const l = [...(form()?.querySelectorAll("label") ?? [])].find((x) => x.textContent === label);
  const el = l ? document.getElementById(l.htmlFor) : form()?.querySelector(`[aria-label="${label}"]`);
  if (!el) throw new Error(`no ${label}`);
  return el as T;
};
const type = async (el: HTMLInputElement | HTMLTextAreaElement, value: string) => { await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
afterEach(async () => { while (form()) await press(byText("Cancel", form() ?? document) ?? byText("Close", form() ?? document)); await act(() => render(null, root)); vi.clearAllMocks(); h.on.clear(); vi.useRealTimers(); });
const mount = async (ctx: Ctx = { workspace: WS } as Ctx) => { await act(async () => render(<Board key={ctx.workspace} ctx={ctx} />, root)); await settle(); };
const back = { view: "main", params: { noteId: "n1" } };
const NOTE = { title: "Launch plan", text: "Launch plan\nBook the room.\nCall Ana.", back };
const arrive = async (data: unknown, from: string | null = "dev.mini.notes", intent = "share.text") => { await act(async () => { for (const fn of h.on.get("intent") ?? []) fn({ intent, data, ...(from ? { from } : {}) }); }); await settle(); };
const bar = () => document.querySelector<HTMLElement>(".tb-undo");
const mine = () => (h.kv.get(personalKey(WS)) as { tasks: Task[] } | undefined)?.tasks ?? [];

it("shows the task before anything is made, says where it came from, and adds it on a personal board", async () => {
  await mount(); await arrive(NOTE);
  expect([field("Title").value, field<HTMLTextAreaElement>("Notes").value, byText("Add a date") !== undefined]).toEqual(["Launch plan", "Book the room.\nCall Ana.", true]);
  expect(document.activeElement).toBe(field("Title"));
  expect(form()?.textContent).toContain("This task stays on your personal board, on this device.");
  expect(byText("Make 2 tasks")).toBeUndefined();
  expect(mine()).toEqual([]);
  await press(byText("From Notes: Launch plan"));
  expect(h.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.notes", view: "main", params: { noteId: "n1" } });
  await type(field("Title"), "Plan the launch");
  await press(byText("Add task", form() ?? document));
  expect(form()).toBeNull();
  expect(mine().map((t) => [t.title, t.notes, t.column])).toEqual([["Plan the launch", "Book the room.\nCall Ana.", "todo"]]);
  expect(bar()?.querySelector(".tb-undo-msg")?.textContent).toBe("Added to To do · Plan the launch");
  expect((document.activeElement as HTMLElement | null)?.dataset.task).toBe(mine()[0]?.id);
});

it("takes a whole list back with one press, but not a task somebody has changed since", async () => {
  const list = { title: "Offsite", text: "- [ ] Book the train\n- [ ] Collect diets\n- [ ] Send the agenda", back };
  await mount(); await arrive(list); await press(byText("Add 3 tasks", document));
  expect(bar()?.textContent).toContain("3 tasks added to To do");
  expect((h.kv.get("teamboard.from") as unknown[]).length).toBe(3);
  // Its card says where it came from, with the sender's name for a screen reader.
  expect(root.querySelector(`[data-task="${mine()[0]?.id}"] .t-from`)?.textContent).toBe(". From Notes: Offsite");
  await press(bar()?.querySelector("button"));
  expect(mine()).toEqual([]);
  expect(h.kv.get("teamboard.from")).toEqual([]);
  expect(bar()).toBeNull();
  await arrive({ ...list, title: "Offsite again" }); await press(byText("Add 3 tasks", document));
  const kept = h.kv.get(personalKey(WS)) as { tasks: Task[] };
  await act(async () => { root.querySelector<HTMLElement>(`[data-task="${kept.tasks[1]?.id}"]`)?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, bubbles: true, cancelable: true })); });
  await settle();
  expect(mine().map((t) => t.column).sort()).toEqual(["doing", "todo", "todo"]);
});

it("keeps the way back beside a personal task on this device, not on it, until the task is gone", async () => {
  await mount(); await arrive(NOTE); await press(byText("Add task", form() ?? document));
  const made = mine()[0];
  expect(JSON.stringify(made)).not.toMatch(/noteId|dev\.mini\.notes/);
  // Another visit: read from this device again.
  await act(() => render(null, root)); await mount();
  await press(root.querySelector<HTMLElement>(`[data-task="${made?.id}"]`));
  await press(byText("From Notes: Launch plan"));
  expect(h.openView).toHaveBeenLastCalledWith({ app: "dev.mini.notes", view: "main", params: { noteId: "n1" } });
  await press([...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Delete"));
  await press([...document.querySelectorAll<HTMLButtonElement>("button")].filter((b) => /^Delete/.test(b.textContent?.trim() ?? "")).at(-1));
  expect(mine()).toEqual([]);
  expect(h.kv.get("teamboard.from")).toEqual([]);
});

it("says who can read a team's board, and stores no link to a private note there or here", async () => {
  await mount(TEAM); await arrive({ ...NOTE, text: "Send the slides, due Fri" });
  expect([field("Title").value, field("Due date").value]).toEqual(["Send the slides", "2026-03-13"]);
  expect(form()?.textContent).toContain("Everyone on Team · Launch can read this task.");
  // The note may be this person's alone, so it is not offered as a link the team would see.
  expect(byText("Add to a task", form() ?? document)).toBeUndefined();
  await act(async () => { const s = field<HTMLSelectElement>("Column"); s.value = "doing"; s.dispatchEvent(new Event("change", { bubbles: true })); });
  await press(byText("Add task", form() ?? document));
  expect(sent).toEqual([expect.objectContaining({ title: "Send the slides", column: "doing", due: "2026-03-13" })]);
  expect(JSON.stringify([sent, [...h.kv]])).not.toMatch(/n1|Launch plan|dev\.mini\.notes/);
  await press(root.querySelector<HTMLElement>('[data-task="new1"]'));
  expect(byText("From Notes: Launch plan")).toBeUndefined();
});

it("gives a cleared date its words back in the title, unless the title was changed", async () => {
  await mount(TEAM); await arrive({ text: "Send the slides, due Fri" });
  await press(form()?.querySelector<HTMLElement>('[aria-label="Clear the due date"]'));
  expect([field("Title").value, form()?.querySelector('input[type="date"]')]).toEqual(["Send the slides, due Fri", null]);
  await press(byText("Add a date"));
  expect(field("Due date").value).toBe("");
});

it("keeps the form when it is refused, and looks for a task that went unanswered before sending it again", async () => {
  answers = ["refused", "lost"];
  await mount(TEAM); await arrive(NOTE);
  await press(byText("Add task", form() ?? document));
  expect(form()?.querySelector('[role="alert"]')?.textContent).toContain("That title is not allowed.");
  await type(field("Title"), "Plan it");
  await press(byText("Try again", form() ?? document));
  expect(form()?.textContent).toContain("This task may not have been added.");
  await press(byText("Try again", form() ?? document));
  expect(sent.map((s) => s.title)).toEqual(["Launch plan", "Plan it"]); // found on the board, not sent a third time
  expect(form()).toBeNull();
  expect(tasks.filter((t) => t.title === "Plan it")).toHaveLength(1);
});

it("says plainly why it cannot be added, and keeps it for a board that can take it", async () => {
  write = false;
  await mount(TEAM); await arrive(NOTE);
  expect(form()?.textContent).toContain("You can view this board but not add tasks to it.");
  expect(form()?.querySelector("textarea")?.value).toBe("Launch plan\n\nBook the room.\nCall Ana.");
  expect(byText("Add task", form() ?? document)).toBeUndefined();
  await mount(); // switched to a personal workspace
  expect(field("Title").value).toBe("Launch plan");
  await press(byText("Cancel", form() ?? document));
  expect([mine(), sent]).toEqual([[], []]);
});

it("offers to try again when the board cannot be opened", async () => {
  reads = false;
  await mount(TEAM); await arrive(NOTE);
  expect(form()?.textContent).toContain("This board could not be opened, so the task was not added.");
  reads = true;
  await press(byText("Try again", form() ?? document));
  expect(field("Title").value).toBe("Launch plan");
});

const TODOS = { title: "Launch plan", text: "- a thought\n- [ ] Book the room\n- [x] Old\n- [ ] Call Ana, due Fri", back };
const list = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Add as tasks"]');

it("opens a list as the tasks in it, with no Labs switch on, and starts on the button that adds them", async () => {
  await mount(TEAM); await arrive(TODOS);
  expect(form()).toBeNull();
  expect([...(list()?.querySelectorAll<HTMLElement>(".lst-row") ?? [])].map((r) => [r.querySelector<HTMLInputElement>("input.inp")?.value, r.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked])).toEqual([["Book the room", true], ["Old", false], ["Call Ana", true]]);
  expect(list()?.textContent).toContain("From Notes: Launch plan");
  expect(list()?.textContent).toContain("2 tasks from the list.");
  expect(document.activeElement).toBe(byText("Add 2 tasks"));
  await press(byText("Add 2 tasks"));
  expect(list()).toBeNull();
  expect(sent.map((s) => [s.title, s.due])).toEqual([["Book the room", undefined], ["Call Ana", "2026-03-13"]]);
  expect(JSON.stringify([sent, [...h.kv]])).not.toMatch(/n1|Launch plan|dev\.mini\.notes/); // a team's board keeps no link to a private note
  expect((document.activeElement as HTMLElement | null)?.dataset.task).toBe("new1");
});

it("makes one task of a list instead, or a list of one task, and nothing before a button that adds", async () => {
  await mount(); await arrive(TODOS);
  await press(byText("Make one task"));
  expect([list(), field("Title").value]).toEqual([null, "Launch plan"]);
  await press(byText("Make 2 tasks"));
  expect(form()).toBeNull();
  await press(byText("Cancel", list() ?? document));
  expect([form(), list(), mine()]).toEqual([null, null, []]);
  // Points inside a longer text are offered, and not taken for the whole of it.
  await arrive({ text: "It went well.\n- the talk\n- the food\nAna will write to them." });
  expect([list(), byText("Make 2 tasks") !== undefined]).toEqual([null, true]);
});

it("keeps the way back beside every task of a list on a personal board, and puts it back with a deleted one", async () => {
  await mount(); await arrive(TODOS); await press(byText("Add 2 tasks"));
  expect((h.kv.get("teamboard.from") as [string, unknown][]).map(([id]) => id)).toEqual(mine().map((t) => t.id));
  const id = mine()[1]?.id;
  await press(root.querySelector<HTMLElement>(`[data-task="${id}"]`));
  await press(byText("Delete"));
  await press([...document.querySelectorAll<HTMLButtonElement>("button")].filter((b) => /^Delete/.test(b.textContent?.trim() ?? "")).at(-1));
  expect((h.kv.get("teamboard.from") as unknown[]).length).toBe(1);
  await press([...document.querySelectorAll<HTMLButtonElement>(".tb-undo button")].find((b) => /Undo/.test(b.textContent ?? "")));
  await press(root.querySelector<HTMLElement>(`[data-task="${id}"]`));
  expect(byText("From Notes: Launch plan")).toBeDefined();
});

it("shows a page before it becomes a task, under its site's name when it has no title", async () => {
  await mount(); await arrive({ url: "https://www.example.org/venues" }, "dev.mini.browser", "share.url");
  expect([field("Title").value, field<HTMLTextAreaElement>("Notes").value]).toEqual(["example.org", "https://www.example.org/venues"]);
  expect(form()?.textContent).toContain("From Browser");
  expect(mine()).toEqual([]);
  await press(byText("Add task", form() ?? document));
  expect(mine().map((t) => t.title)).toEqual(["example.org"]);
  await arrive({ url: "file:///etc/hosts", title: "Hosts" }, "dev.mini.browser", "share.url");
  expect(form()).toBeNull();
  expect(h.toast).toHaveBeenLastCalledWith("That is not a web page, so there is nothing to add as a task.");
});

it("puts what was sent on a task that is there instead, as a link, and leaves the words behind", async () => {
  await mount(); await arrive({ url: "https://www.example.org/venues?utm_source=x", title: "Venues", excerpt: "Long words" }, "dev.mini.browser", "share.url");
  // Nothing is there yet to put it on.
  expect(byText("Add to a task", form() ?? document)).toBeUndefined();
  await press(byText("Add task", form() ?? document));
  await arrive({ url: "https://www.example.org/venues?utm_source=x", title: "Venues", excerpt: "Long words" }, "dev.mini.browser", "share.url");
  await press(byText("Add to a task", form() ?? document));
  await vi.waitFor(async () => { await settle(); expect(document.querySelector('[role="dialog"][aria-label="Add to a task"]')?.textContent).toContain("Venues"); });
  expect(form()).toBeNull();
  await press(byText("Cancel"));
  expect(mine()).toHaveLength(1);
});

it("says nothing of an app when the words are the person's own, sent from the launcher", async () => {
  await mount(); await arrive({ text: "Call Ana" }, null);
  expect(field("Title").value).toBe("Call Ana");
  expect(form()?.textContent).not.toMatch(/From/);
  await press(byText("Add task", form() ?? document));
  expect(h.kv.get("teamboard.from")).toBeUndefined();
});

it("keeps every one of several sent right after another, in the order they were sent", async () => {
  await mount(); await arrive({ text: "First" }); await arrive({ text: "Second" }); await arrive({ text: "Third" }); await arrive({ text: "Third" });
  expect(form()?.textContent).toContain("2 more are waiting after this one.");
  for (const title of ["First", "Second", "Third"]) { expect(field("Title").value).toBe(title); await press(byText("Add task", form() ?? document)); }
  expect(form()).toBeNull();
  expect(mine().map((t) => t.title).sort()).toEqual(["First", "Second", "Third"]);
});

it("puts something sent later first until something is typed, then lets it wait its turn, and never drops what was there", async () => {
  const at = vi.spyOn(Date, "now");
  let clock = Date.parse("2026-12-24T10:00:00Z");
  at.mockImplementation(() => clock);
  await mount(); await arrive({ text: "First" }); clock += 60_000; await arrive({ text: "Second" });
  expect(field("Title").value).toBe("Second");
  expect(form()?.textContent).toContain("1 more is waiting after this one.");
  await type(field("Title"), "Second, changed");
  clock += 60_000; await arrive({ text: "Third" });
  expect(field("Title").value).toBe("Second, changed");
  expect(form()?.textContent).toContain("2 more are waiting after this one.");
  await act(async () => { field<HTMLTextAreaElement>("Notes").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true })); }); await settle(); // adds it from any field
  expect(mine().map((t) => t.title)).toEqual(["Second, changed"]);
  expect(field("Title").value).toBe("First");
  await press(byText("Cancel", form() ?? document));
  expect(field("Title").value).toBe("Third");
  await press(byText("Cancel", form() ?? document));
  at.mockRestore();
});

it("keeps the order when more came while the view was opening with the first", async () => {
  const one = { intent: "share.text", data: { text: "First" }, from: "dev.mini.notes" };
  h.view.params = one; await mount();
  await act(async () => { for (const d of [one, { ...one, data: { text: "Second" } }]) for (const fn of h.on.get("intent") ?? []) fn(d); }); await settle();
  expect(field("Title").value).toBe("First");
  expect(form()?.textContent).toContain("1 more is waiting after this one.");
});

it("does not offer a finished hand-off again when the view is restored with it, but takes the same text sent anew", async () => {
  const opened = async () => { const p = { intent: "share.text", data: { text: "Call Ana" }, from: "dev.mini.notes" }; h.view.params = p; await mount(); await act(async () => { for (const fn of h.on.get("intent") ?? []) fn(p); }); await settle(); };
  await opened();
  expect(field("Title").value).toBe("Call Ana");
  await press(byText("Cancel", form() ?? document));
  await act(() => render(null, root)); await opened();
  expect(form()).toBeNull();
  await arrive({ text: "Call Ana" });
  expect(form()).not.toBeNull();
  await press(byText("Cancel", form() ?? document));
  await act(() => render(null, root)); h.view.instance = "i2"; await opened(); // a view of its own
  expect(form()).not.toBeNull();
});

it("sends a task on, and starts a focus block from it, from the task's More menu", async () => {
  tasks = [task("one", { due: "2026-03-13", notes: "Page 3", assigneeLabel: "Zoe" }), task("two", { column: "done" })];
  await mount(TEAM);
  await press(root.querySelector<HTMLElement>('[data-task="one"]'));
  const more = () => press(document.querySelector<HTMLElement>('[aria-label="More task actions"]'));
  await more(); await press(byText("Send to…"));
  expect(h.send).toHaveBeenLastCalledWith({ intent: "share.text", choose: true, data: { title: "Task one", text: "Task in To do · Due Fri, Mar 13 · Launch\n\nPage 3", back: { view: "main", params: { task: "one" } } } });
  await more(); await press(byText("Start a focus block"));
  expect(h.send).toHaveBeenLastCalledWith({ intent: "focus.start", data: { title: "Task one", back: { view: "main", params: { task: "one" } } } });
  await press(byText("Close"));
  await press(root.querySelector<HTMLElement>('[data-task="two"]')); await more();
  expect([byText("Send to…") !== undefined, byText("Start a focus block")]).toEqual([true, undefined]);
});
