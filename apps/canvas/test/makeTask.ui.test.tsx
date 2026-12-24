// @vitest-environment happy-dom
// A task from a sticky on a team board, and where it stands (MakeTask.tsx, TaskMark.tsx): the whole Canvas for two people over one
// room, with the Board app played by a few lines. Also the marks of what was added to a task that was there already (linkedTasks.ts). Making one once under a race is in boardTasks.test.ts and two-people.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { CollabRole } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, visible: true, active: new Set<(on: boolean) => void>(), openView: vi.fn(), toast: vi.fn(), cap: vi.fn(), call: vi.fn() }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = () => () => {};
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "ws_1", account: "acc_1", org: "org_1" }; }, settings: {},
      view: { params: {} }, on: () => () => {}, handle, duplicate: real.makeDuplicate(handle),
      ui: { setTitle: () => {}, toast: mocks.toast, openView: mocks.openView }, activeInterval: () => () => {},
      get visible() { return mocks.visible; }, onActive: (cb: (on: boolean) => void) => { mocks.active.add(cb); cb(mocks.visible); return () => { mocks.active.delete(cb); }; },
      cap: mocks.cap, call: mocks.call,
    },
  };
});
import { App } from "../src/App";
import { TASKS_ROOM } from "../src/boardTasks";
import { readLinked, useLinkedTasks } from "../src/linkedTasks";
import type { ShapeId } from "../src/model";
import { menuRows, rowLabel } from "./fixtures/boardMenus";
import { fakeCollab, relay, teamScope } from "./teamNet";

for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? () => ({ width: 7 }) : () => {}), set: () => true })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
globalThis.ResizeObserver = class { constructor(private cb: () => void) {} observe() { this.cb(); } disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

interface Task { id: string; title: string; notes?: string; columnId: string; assignee: string | null; due?: string }
interface Linked { back: { go?: string; board?: string }; task: { id: string; title: string; column: string; done: boolean; assignee?: string } }
let linked: Linked[] | null, tasks: Task[], installed: boolean, fail: Record<string, Error>, net: ReturnType<typeof relay>;
const PEOPLE = [{ id: "usr_asha", name: "Asha" }, { id: "usr_ben", name: "Ben", email: "ben@a.co" }];
const LINKED = "teamboard.work.linked.v1", LIST = "teamboard.tasks.list.v1", CREATE = "teamboard.task.create.v1", WHO = "teamboard.project.people.v1";
const reads = () => mocks.call.mock.calls.filter(([a]) => a === LIST).length;
const CONTEXT = { account: "acc_1", org: "org_1", workspace: "ws_1" };

const tick = async (ms = 40) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
/** Waits until this holds: the rooms open and the Board answers in their own time. */
const eventually = async (check: () => void) => {
  for (let i = 0; ; i++) {
    try { check(); return; } catch (e) { if (i > 60) throw e; }
    await tick(25);
  }
};
const sticky = (x: number, text: string) => ({ kind: "sticky", parent: { id: "root", pos: "V" }, x, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", text });
const opened: { close(): void }[] = [];
async function person(id: string, name: string, role: CollabRole = "member") {
  const el = document.createElement("div");
  document.body.append(el);
  mocks.collab = fakeCollab(teamScope(role, { id, name }), net).collab;
  await act(async () => { render(<App />, el); });
  // Until the links' room is open, or there is none to open.
  await tick(150);
  const canvas = () => el.querySelector("canvas") as HTMLCanvasElement;
  const me = {
    el, close() { render(null, el); el.remove(); },
    marks: () => [...el.querySelectorAll<HTMLButtonElement>(".task-mark")],
    words: () => me.marks().map((m) => m.textContent),
    /** The view starts at world (-40, -40). */
    async menu(wx: number, wy: number) {
      await act(async () => { canvas().dispatchEvent(new MouseEvent("contextmenu", { clientX: wx + 40, clientY: wy + 40, bubbles: true, cancelable: true })); });
      await tick();
      return menuRows("Selected shapes").map(rowLabel);
    },
    async pick(label: string) {
      const row = menuRows("Selected shapes").find((b) => rowLabel(b) === label);
      if (!row) throw new Error(`no "${label}" row`);
      await act(async () => { row.click(); });
      await tick();
    },
  };
  opened.push(me);
  return me;
}
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const button = (name: string) => [...(dialog()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === name) as HTMLButtonElement;
const press = async (name: string) => { await act(async () => { button(name).click(); }); await tick(); };
const fill = async (field: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, value: string) => {
  await act(async () => { field.value = value; field.dispatchEvent(new Event(field.tagName === "SELECT" ? "change" : "input", { bubbles: true })); });
};
const titleBox = () => dialog()?.querySelector('input:not([type="date"])') as HTMLInputElement;
const link = (shape: string, over: object = {}) => ({ kind: "task", shape, title: "Fix login", name: "Ben", state: "made", task: "tsk_1", ...over });
const keepLink = (shape: string, over: object = {}, by = "usr_ben") => net.room(TASKS_ROOM).entries.set(`canvas:${shape}`, { value: link(shape, over), seq: 1, by });

beforeEach(() => {
  net = relay(); tasks = []; linked = null; installed = true; fail = {};
  net.entries.set("s:1", { value: sticky(0, "Fix login\nOnly on Safari"), seq: 1, by: "usr_asha" });
  net.entries.set("s:2", { value: sticky(200, ""), seq: 2, by: "usr_asha" });
  mocks.visible = true; mocks.active.clear();
  mocks.openView.mockReset(); mocks.toast.mockReset();
  mocks.cap.mockReset().mockImplementation(async () => ({ actions: installed ? [{ id: LIST }, { id: CREATE }, { id: WHO }, ...(linked ? [{ id: LINKED }] : [])] : [] }));
  mocks.call.mockReset().mockImplementation(async (action: string, input: { title: string; assignee?: string; notes?: string; due?: string }) => {
    const e = fail[action];
    if (e) throw e;
    if (action === LINKED) return { links: linked, total: linked?.length };
    if (action === WHO) return { people: PEOPLE };
    if (action === CREATE) {
      const t: Task = { id: `tsk_${tasks.length + 1}`, columnId: "todo", ...input, assignee: PEOPLE.find((p) => `user:${p.id}` === input.assignee)?.name ?? null };
      tasks.push(t);
      return { task: t };
    }
    return { board: { columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }] }, tasks };
  });
});
afterEach(() => { for (const p of opened.splice(0)) p.close(); });

it("makes a task from a sticky with the person who has it named first, and shows everyone where it stands", async () => {
  const asha = await person("usr_asha", "Asha");
  const rows = await asha.menu(50, 50);
  expect(rows).toContain("Make a task");
  expect(rows.length).toBeLessThanOrEqual(10);
  await asha.pick("Make a task");
  expect(titleBox().value).toBe("Fix login");
  expect(dialog()?.querySelector("textarea")?.value).toBe("Only on Safari");
  expect(dialog()?.textContent).toContain("Everyone in Design can see it on the Board.");
  expect(dialog()?.textContent).not.toContain("will be told");
  const who = dialog()?.querySelector("select") as HTMLSelectElement;
  expect([...who.options].map((o) => o.label || o.textContent)).toEqual(["Nobody yet", "Asha (you)", "Ben"]);
  await fill(who, "usr_ben");
  expect(dialog()?.textContent).toContain("Ben will be told it is theirs.");
  await fill(dialog()?.querySelector('input[type="date"]') as HTMLInputElement, "2027-01-08");
  expect(tasks).toEqual([]);
  // A second press while the first is on its way makes nothing more.
  await act(async () => { button("Create task").click(); button("Create task")?.click(); });
  await tick(80);
  expect(dialog()).toBeNull();
  expect(tasks).toHaveLength(1);
  expect(mocks.call).toHaveBeenCalledWith(CREATE, { title: "Fix login", notes: "Only on Safari", assignee: "user:usr_ben", due: "2027-01-08", work: { from: "canvas", title: "From the canvas Design", back: { go: "s:1" } } }, expect.objectContaining({ context: CONTEXT }));
  await eventually(() => expect(asha.words()).toEqual(["Ben · To do"]));
  // The sticky itself did not change, so a copy of it is no second sight of the task.
  expect(net.entries.get("s:1")?.value).toEqual(sticky(0, "Fix login\nOnly on Safari"));

  (tasks[0] as Task).columnId = "done";
  const vic = await person("usr_vic", "Vic", "viewer");
  await eventually(() => expect(vic.words()).toEqual(["Done"]));
  expect(vic.marks()[0]?.getAttribute("aria-label")).toBe("Task: Fix login. Done. Open it on the Board");
  expect(vic.marks()[0]?.hasAttribute("data-done")).toBe(true);
  await act(async () => { vic.marks()[0]?.click(); });
  expect(mocks.openView).toHaveBeenCalledWith({ app: "dev.mini.teamboard", view: "main", params: { task: "tsk_1" } });
  // Someone who may only look can open it, and is never offered to make one.
  expect(await vic.menu(50, 50)).toContain("Open its task");
}, 20_000);

it("offers a viewer no task to make, nor anyone one from an empty shape or without the Board app", async () => {
  const vic = await person("usr_vic", "Vic", "viewer");
  // Linking the board to a task writes nothing here, so that stays: the Board says who may.
  expect((await vic.menu(50, 50)).filter((r) => /task/i.test(r))).toEqual(["Add to a task…"]);
  vic.close(); opened.pop();
  const asha = await person("usr_asha", "Asha");
  expect(await asha.menu(250, 50)).not.toContain("Make a task");
  asha.close(); opened.pop();
  installed = false;
  keepLink("s:1");
  const ben = await person("usr_ben", "Ben");
  expect(await ben.menu(50, 50)).not.toContain("Make a task");
  expect(ben.marks()).toEqual([]);
  expect(mocks.call).not.toHaveBeenCalled();
}, 20_000);

it("keeps what was typed when the Board refuses, and makes nothing of it", async () => {
  const asha = await person("usr_asha", "Asha");
  await asha.menu(50, 50);
  await asha.pick("Make a task");
  await fill(titleBox(), "Fix login on Safari");
  fail[CREATE] = Object.assign(new Error("You can view this board but not change it."), { code: "forbidden" });
  await press("Create task");
  expect(dialog()?.textContent).toContain("No task was made. You can view this board but not change it.");
  expect(titleBox().value).toBe("Fix login on Safari");
  expect(asha.marks()).toEqual([]);
  expect(net.room(TASKS_ROOM).entries.get("canvas:s:1")?.tomb).toBe(true);
  fail = {};
  await press("Create task");
  expect(dialog()).toBeNull();
  expect(tasks.map((t) => t.title)).toEqual(["Fix login on Safari"]);
}, 20_000);

it("still makes the task when the people cannot be listed", async () => {
  fail[WHO] = new Error("no");
  const asha = await person("usr_asha", "Asha");
  await asha.menu(50, 50);
  await asha.pick("Make a task");
  expect(dialog()?.textContent).toContain("The people here could not be read.");
  await press("Create task");
  await eventually(() => expect(asha.words()).toEqual(["To do"]));
}, 20_000);

it("shows the task a teammate made from the same sticky while the dialog is open, instead of making another", async () => {
  const asha = await person("usr_asha", "Asha"), ben = fakeCollab(teamScope("member", { id: "usr_ben", name: "Ben" }), net).collab;
  await asha.menu(50, 50);
  await asha.pick("Make a task");
  tasks.push({ id: "tsk_1", title: "Fix login", columnId: "doing", assignee: "Ben" });
  const room = await ben.room(TASKS_ROOM);
  await act(async () => { await room.update("canvas:s:1", link("s:1")); });
  await eventually(() => expect(dialog()?.textContent).toContain("Ben already made a task from this sticky note."));
  expect(button("Create task")).toBeUndefined();
  await press("Open its task");
  expect(mocks.openView).toHaveBeenCalledWith(expect.objectContaining({ params: { task: "tsk_1" } }));
  expect(dialog()).toBeNull();
  room.close();
}, 20_000);

it("says only Task when where it stands cannot be read, and shows no mark for one that was deleted", async () => {
  keepLink("s:1");
  fail[LIST] = Object.assign(new Error("no"), { code: "forbidden" });
  const asha = await person("usr_asha", "Asha");
  await eventually(() => expect(asha.words()).toEqual(["Task"]));
  expect(asha.marks()[0]?.getAttribute("aria-label")).toBe("Task: Fix login. Open it on the Board");
  asha.close(); opened.pop();
  fail = {};
  const ben = await person("usr_ben", "Ben");
  await eventually(() => expect(reads()).toBe(2));
  await tick();
  expect(ben.marks()).toEqual([]);
  expect(await ben.menu(50, 50)).toContain("Make a task");
}, 20_000);

it("reads the Board again when the person comes back, once, and not while nobody can see it", async () => {
  keepLink("s:1");
  tasks.push({ id: "tsk_1", title: "Fix login", columnId: "todo", assignee: "Ben" });
  const asha = await person("usr_asha", "Asha");
  await eventually(() => expect(asha.words()).toEqual(["Ben · To do"]));
  expect(reads()).toBe(1);
  const later = Date.now() + 5000, clock = vi.spyOn(Date, "now").mockReturnValue(later);
  try {
    (tasks[0] as Task).columnId = "doing";
    mocks.visible = false;
    await act(async () => { for (const cb of mocks.active) cb(false); window.dispatchEvent(new Event("focus")); });
    await tick();
    expect(reads()).toBe(1);
    mocks.visible = true;
    await act(async () => { for (const cb of mocks.active) cb(true); window.dispatchEvent(new Event("focus")); });
    await tick();
    expect(reads()).toBe(2);
    await eventually(() => expect(asha.words()).toEqual(["Ben · Doing"]));
    // A read that fails after that says nothing new, so what was read stays.
    fail[LIST] = Object.assign(new Error("offline"), { code: "network_error" });
    clock.mockReturnValue(later + 5000);
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await tick();
    expect(reads()).toBe(3);
    await eventually(() => expect(asha.words()).toEqual(["Ben · Doing"]));
  } finally { clock.mockRestore(); }
}, 20_000);

it("puts only the marks near the view in the page", async () => {
  for (let i = 3; i < 400; i++) {
    const id = `s:${i}` as ShapeId;
    net.entries.set(id, { value: sticky(i * 200, `Task ${i}`), seq: i, by: "usr_asha" });
    keepLink(id, { task: `tsk_${i}`, title: `Task ${i}` });
    tasks.push({ id: `tsk_${i}`, title: `Task ${i}`, columnId: "todo", assignee: null });
  }
  const asha = await person("usr_asha", "Asha");
  await eventually(() => expect(asha.marks().length).toBeGreaterThan(0));
  expect(reads()).toBe(1);
  expect(asha.marks().length).toBeLessThan(20);
  // The ones that were there when the board opened do not move.
  expect(asha.el.querySelector(".task-mark[data-arriving]")).toBeNull();
}, 20_000);

const onTask = (go: string | undefined, id: string, over: Partial<Linked["task"]> = {}): Linked => ({ back: go ? { go } : {}, task: { id, title: `Task ${id}`, column: "Doing", done: false, assignee: "Ben", ...over } });
const linkedReads = () => mocks.call.mock.calls.filter(([a]) => a === LINKED).length;

it("marks what was added to a task for everyone on the board, one who may only look too, and opens the task", async () => {
  linked = [onTask("s:2", "tsk_7"), onTask(undefined, "tsk_8"), onTask("s:77", "tsk_9")];
  const asha = await person("usr_asha", "Asha"), vic = await person("usr_vic", "Vic", "viewer");
  // The link to the whole board and the one to a shape that is gone are on no shape.
  for (const who of [asha, vic]) await eventually(() => expect(who.words()).toEqual(["Ben · Doing"]));
  expect(vic.el.querySelector(".task-pins .pin-at")?.getAttribute("data-shape")).toBe("s:2");
  expect(mocks.call).toHaveBeenCalledWith(LINKED, { from: "canvas" }, expect.objectContaining({ context: CONTEXT }));
  expect(vic.marks()[0]?.getAttribute("aria-label")).toBe("Task: Task tsk_7. Ben has it, in Doing. Open it on the Board");
  await act(async () => { vic.marks()[0]?.click(); });
  expect(mocks.openView).toHaveBeenCalledWith({ app: "dev.mini.teamboard", view: "main", params: { task: "tsk_7" } });
}, 20_000);

it("says how many tasks a shape is on and lists them, and a task that was also made from it once", async () => {
  keepLink("s:1");
  tasks.push({ id: "tsk_1", title: "Fix login", columnId: "todo", assignee: null });
  linked = [onTask("s:1", "tsk_1")];
  const asha = await person("usr_asha", "Asha");
  await eventually(() => expect(asha.words()).toEqual(["To do"]));
  asha.close(); opened.pop();
  linked = [onTask("s:1", "tsk_1"), onTask("s:1", "tsk_7", { title: "Tell support" })];
  const ben = await person("usr_ben", "Ben");
  await eventually(() => expect(ben.words()).toEqual(["2 tasks"]));
  const mark = ben.marks()[0] as HTMLButtonElement;
  expect([mark.getAttribute("aria-label"), mark.getAttribute("aria-expanded")]).toEqual(["2 tasks. Show them", "false"]);
  await act(async () => { mark.click(); });
  await tick();
  const rows = [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')];
  expect(rows.map((r) => r.textContent)).toEqual(["Fix login, To do", "Tell support, Ben · Doing"]);
  expect(mark.getAttribute("aria-expanded")).toBe("true");
  expect(mocks.openView).not.toHaveBeenCalled();
  await act(async () => { rows[1]?.click(); });
  expect(mocks.openView).toHaveBeenCalledWith(expect.objectContaining({ params: { task: "tsk_7" } }));
  expect(document.querySelector('[role="menu"]')).toBeNull();
}, 20_000);

it("shows the mark when the person comes back from adding the shape to a task", async () => {
  linked = [];
  const asha = await person("usr_asha", "Asha");
  await eventually(() => expect(linkedReads()).toBe(1));
  expect(asha.marks()).toEqual([]);
  linked = [onTask("s:2", "tsk_7")];
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 5000);
  try {
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await eventually(() => expect(asha.words()).toEqual(["Ben · Doing"]));
  } finally { clock.mockRestore(); }
}, 20_000);

it("asks an older Board nothing, and is as it was when the Board refuses or answers something else", async () => {
  const asha = await person("usr_asha", "Asha");
  expect([linkedReads(), asha.marks().length]).toEqual([0, 0]);
  asha.close(); opened.pop();
  keepLink("s:1");
  tasks.push({ id: "tsk_1", title: "Fix login", columnId: "todo", assignee: "Ben" });
  linked = [onTask("s:2", "tsk_7")];
  fail[LINKED] = Object.assign(new Error("no"), { code: "forbidden" });
  const ben = await person("usr_ben", "Ben");
  await eventually(() => expect(ben.words()).toEqual(["Ben · To do"]));
  expect(linkedReads()).toBe(1);
  expect(readLinked({ tasks: [] })).toBeNull();
  expect(readLinked({ links: [null, { back: { go: "../x" }, task: { id: "a" } }, { back: { go: "s:1" } }, { back: { go: "s:1,s:2" }, task: { id: "a", title: "A" } }, { back: { go: "s:1" }, task: { id: "a", title: "A" } }] }))
    .toEqual(new Map(["s:1", "s:2"].map((id) => [id, [{ id: "a", title: "A", column: "", done: false }]])));
}, 20_000);

it("asks about another of the team's boards by its name", async () => {
  linked = [];
  const TEAM = "canvas.team.abcdef", el = document.createElement("div");
  const Probe = () => { useLinkedTasks(CONTEXT, TEAM); return null; };
  await act(async () => { render(<Probe />, el); });
  await eventually(() => expect(mocks.call).toHaveBeenCalledWith(LINKED, { from: "canvas", board: TEAM }, expect.objectContaining({ context: CONTEXT })));
  render(null, el);
}, 20_000);
