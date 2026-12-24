// @vitest-environment happy-dom
// "Sort this out…" in the Notes view, against a small Board and Schedule: offered with the lab on, made in one press, taken back
// with one Undo, and what could not be made says why and stays.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const m = vi.hoisted(() => ({
  settings: { labsSortOut: true } as Record<string, unknown>, ctx: { workspace: "local:ws_1" } as Record<string, unknown>,
  cbs: {} as Record<string, Set<(v: unknown) => void>>, kv: new Map<string, unknown>(), here: [] as string[],
  tasks: [] as { id: string; title: string; columnId: string; due?: string; updatedAt: number }[], events: [] as { id: string; title: string; date: string; time: string; minutes: number; seq: number }[],
  needs: [] as unknown[], fail: "" as string, toast: vi.fn(), toastError: vi.fn(), openView: vi.fn(),
  api: { list: vi.fn(), get: vi.fn(), update: vi.fn(), create: vi.fn(), search: vi.fn(async () => []), remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => []), revisions: vi.fn(async () => []), restoreRevision: vi.fn() },
}));
vi.mock("../src/api", () => ({ api: m.api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  get context() { return m.ctx; }, get settings() { return m.settings; }, view: { params: { noteId: "n_1" }, slot: "pane" },
  on: (name: string, cb: (v: unknown) => void) => { m.cbs[name] ??= new Set(); const set = m.cbs[name]; set.add(cb); return () => set.delete(cb); },
  handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: m.toast, toastError: m.toastError, openView: m.openView },
  cap: async () => ({ actions: m.here.map((id) => ({ id })) }), call: async () => ({ tasks: [], total: 0, done: 0 }),
  invokeOrWait: async (action: string, i: Record<string, string>) => {
    const ok = (output: unknown) => ({ status: "ok", output, invocation: "i" });
    switch (action) {
      case "teamboard.tasks.list.v1": return ok({ board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: m.tasks.map((t) => ({ ...t, column: "To do" })) });
      case "teamboard.project.people.v1": return ok({ people: [{ id: "me", name: "You" }] });
      case "teamboard.fields.list.v1": return ok({ fields: m.needs });
      case "teamboard.task.create.v1": { const t = { id: `tsk_${m.tasks.length + 1}`, title: i.title ?? "", columnId: "todo", updatedAt: 1, ...(i.due ? { due: i.due } : {}) }; m.tasks.push(t); return ok({ task: { id: t.id } }); }
      case "teamboard.task.delete.v1": m.tasks = m.tasks.filter((t) => t.id !== i.id); return ok({ deleted: true });
      case "schedule.about.list.v1": return ok({ events: m.events.map((e) => ({ task: "n_1", eventId: e.id, start: `${e.date}T${e.time}`, end: "" })) });
      case "schedule.event.create.v1": {
        if (m.fail) return ok({ created: false, message: m.fail });
        const e = { id: `e_${m.events.length + 1}`, title: i.title ?? "", date: i.date ?? "", time: i.time ?? "", minutes: Number(i.minutes), seq: 3 }; m.events.push(e); return ok({ created: true, id: e.id, version: 3 });
      }
      case "schedule.event.undo.v1": { const had = m.events.length; m.events = m.events.filter((e) => e.id !== i.id || e.seq !== Number(i.version)); return ok({ removed: m.events.length < had }); }
    }
    throw new Error(action);
  },
  kv: {
    get: async (k: string) => structuredClone(m.kv.get(k)), set: async (k: string, v: unknown) => { m.kv.set(k, v); }, delete: async (k: string) => { m.kv.delete(k); },
    getMany: async () => ({}), list: async () => [], getPrefix: async () => [],
    compareExchange: async (k: string, was: unknown, next: unknown) => { if (JSON.stringify(m.kv.get(k)) !== JSON.stringify(was)) return false; m.kv.set(k, structuredClone(next)); return true; },
  },
} }));
import { App } from "../src/App";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div"); document.body.append(host);
const NOTE = "# Launch meeting\n\n## Decisions\n- One stage, not two\n\n## Actions\n- Book the photographer\n- [ ] Order the chairs by 12 January 2030\n- Site visit 14 January 2030 3pm\n";
const note = () => ({ id: "n_1", text: NOTE, title: "Launch meeting", pinned: false, createdAt: Date.now(), updatedAt: 5 });
const settle = async (n = 60) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const press = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await settle(); };
const sheet = () => document.querySelector<HTMLElement>('.mini-sheet[aria-label="Sort this out"]');
const button = (words: string) => [...(sheet()?.querySelectorAll("button") ?? [])].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === words);
const row = (name: string) => [...document.querySelectorAll('[role="menuitem"]')].find((b) => b.textContent?.startsWith(name));
/** What each line becomes, those that stay after the rest. */
const kinds = () => [...[...(sheet()?.querySelectorAll<HTMLSelectElement>('select[aria-label^="What"]') ?? [])].map((s) => s.value), ...[...(sheet()?.querySelectorAll(".so-stay") ?? [])].map(() => "stay")];
const more = () => press(host.querySelector('.editor .bar [aria-label="More"]'));
const start = async () => { await act(async () => { render(<App />, host); }); await settle(); await more(); };
const undo = async () => { await act(async () => { for (const cb of m.cbs.command ?? []) cb({ name: "toast.action", args: { action: "Undo" } }); }); await settle(); };

beforeEach(() => {
  vi.clearAllMocks(); m.kv.clear(); m.tasks = []; m.events = []; m.needs = []; m.fail = ""; m.settings = { labsSortOut: true }; m.ctx = { workspace: "local:ws_1" };
  m.here = ["teamboard.task.create.v1", "schedule.event.create.v1"];
  m.api.list.mockImplementation(async () => [note()]); m.api.get.mockImplementation(async () => note());
});
afterEach(() => { render(null, host); });

it("is offered with the lab on in place of the to-dos row, and not without it", async () => {
  await start();
  expect(row("Sort this out…")).toBeTruthy(); expect(row("Add to-dos to Board…")).toBeUndefined();
  render(null, host); m.settings = {};
  await start();
  expect(row("Sort this out…")).toBeUndefined(); expect(row("Add to-dos to Board…")).toBeTruthy();
});

it("makes the tasks and the event in one press, says so once, and one Undo takes all of it back", async () => {
  await start(); await press(row("Sort this out…"));
  expect(kinds()).toEqual(["task", "task", "event", "stay"]);
  await press(button("Make 2 tasks and 1 event"));
  expect(m.tasks.map((t) => [t.title, t.due])).toEqual([["Book the photographer", undefined], ["Order the chairs", "2030-01-12"]]);
  expect(m.events).toMatchObject([{ title: "Site visit", date: "2030-01-14", time: "15:00", minutes: 60 }]);
  expect(sheet()).toBeNull();
  expect(m.toast).toHaveBeenLastCalledWith("2 tasks and 1 event made from “Launch meeting”", "Undo");
  expect(m.api.update).not.toHaveBeenCalled();
  // Opened again, nothing is offered a second time.
  await more(); await press(row("Sort this out…"));
  expect(kinds()).toEqual(["stay"]);
  expect(sheet()?.textContent).toContain("There already");
  await press(button("Close"));
  await undo();
  expect([m.tasks, m.events]).toEqual([[], []]);
  expect(m.toast).toHaveBeenLastCalledWith("2 tasks and 1 event taken back.");
  await more(); await press(row("Sort this out…"));
  expect(kinds()).toEqual(["task", "task", "event", "stay"]);
});

it("Undo leaves what was changed since, and says so", async () => {
  await start(); await press(row("Sort this out…")); await press(button("Make 2 tasks and 1 event"));
  const [first] = m.tasks; if (first) first.updatedAt = 9;
  await undo();
  expect(m.tasks.map((t) => t.title)).toEqual(["Book the photographer"]);
  expect(m.toast.mock.lastCall?.[0]).toContain("1 task and 1 event taken back. 1 changed since");
});

it("what a line becomes can be changed, and one that could not be made says why and is tried again alone", async () => {
  m.fail = "Pick a day within the next year.";
  await start(); await press(row("Sort this out…"));
  const [photo] = sheet()?.querySelectorAll<HTMLSelectElement>('select[aria-label^="What"]') ?? [];
  if (!photo) throw new Error("no row");
  photo.value = "stay"; await act(async () => { photo.dispatchEvent(new Event("change", { bubbles: true })); }); await settle();
  await press(button("Make 1 task and 1 event"));
  expect(sheet()?.textContent).toContain("Not made. Pick a day within the next year.");
  expect(sheet()?.textContent).toContain("1 task made. 1 not made.");
  expect(m.tasks).toHaveLength(1);
  m.fail = "";
  await press(button("Make 1 event"));
  expect([m.tasks.length, m.events.length, sheet()]).toEqual([1, 1, null]);
  expect(m.toast).toHaveBeenLastCalledWith("1 task and 1 event made from “Launch meeting”", "Undo");
});

it("asks for a time before it makes an event of a line without one", async () => {
  await start(); await press(row("Sort this out…"));
  await press(button("Make “One stage, not two” an event"));
  await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
  expect(document.activeElement).toBe(sheet()?.querySelector('select[aria-label="What “One stage, not two” becomes"]'));
  await press(button("Make 2 tasks and 2 events"));
  expect(sheet()?.textContent).toContain("Choose a time.");
  expect([m.tasks, m.events]).toEqual([[], []]);
});

it("a board that asks for more on every task leaves tasks to the sheet that can ask, and works with Schedule alone", async () => {
  m.needs = [{ id: "f1", name: "Priority", type: "select", required: true, options: [] }];
  await start(); await press(row("Sort this out…"));
  expect(sheet()?.textContent).toContain("This board asks for Priority on every new task");
  expect(button("Make 1 event")).toBeTruthy();
  await press(sheet()?.querySelector(".nb-link"));
  expect(document.querySelector('.mini-sheet[aria-label="Add to-dos to Board"]')).toBeTruthy();
});
