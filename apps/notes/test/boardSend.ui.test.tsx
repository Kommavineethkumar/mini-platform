// @vitest-environment happy-dom
// "Add to-dos to Board" in the Notes view: offered only with Board and open to-dos, checked, added once, shown as on Board the
// next time, and ticked in the note when finished there; then the sheet for a team's board, its fields and a view-only note.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

type Opts = { context: { workspace: string }; onPending?: (id: string) => void; onAllowed?: () => void };
const m = vi.hoisted(() => ({
  ctx: { workspace: "local:ws_1" } as Record<string, unknown>,
  look: false, actions: ["teamboard.task.create.v1"] as string[], cbs: {} as Record<string, Set<(v: unknown) => void>>,
  view: { params: { noteId: "n_1" } as Record<string, unknown>, slot: "pane" },
  kv: new Map<string, unknown>(), tasks: [] as { id: string; title: string; columnId: string; column: string; assignee?: string }[],
  create: vi.fn(), openView: vi.fn(), calls: [] as { action: string; opts: Opts }[],
  api: { list: vi.fn(), get: vi.fn(), update: vi.fn(), create: vi.fn(), search: vi.fn(async () => []), remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => []), revisions: vi.fn(async () => []), restoreRevision: vi.fn() },
}));
vi.mock("../src/api", () => ({ api: m.api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    collab: { teamScope: () => ({ capabilities: { canWrite: !m.look } }) }, get context() { return m.ctx; }, settings: {}, view: m.view,
    on: (name: string, cb: (v: unknown) => void) => { m.cbs[name] ??= new Set(); const set = m.cbs[name]; set.add(cb); return () => set.delete(cb); },
    handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: vi.fn(), toastError: vi.fn(), openView: m.openView },
    cap: async () => ({ actions: m.actions.map((id) => ({ id })) }),
    invokeOrWait: async (action: string, input: unknown, opts: Opts) => {
      m.calls.push({ action, opts });
      const ok = (output: unknown) => ({ status: "ok", output, invocation: "i" });
      if (action === "teamboard.tasks.list.v1") return ok({ board: { workspace: "Studio", project: null, columns: [{ id: "todo" }, { id: "done" }] }, tasks: structuredClone(m.tasks) });
      if (action === "teamboard.project.people.v1") return ok({ people: [{ id: "me", name: "You" }] });
      if (action === "teamboard.fields.list.v1") return ok({ columns: [], fields: [] });
      return m.create(input, opts);
    },
    kv: {
      get: async (k: string) => structuredClone(m.kv.get(k)), set: async (k: string, v: unknown) => { m.kv.set(k, v); }, delete: async (k: string) => { m.kv.delete(k); },
      getMany: async () => ({}), list: async () => [], getPrefix: async () => [],
      compareExchange: async (k: string, was: unknown, next: unknown) => { if (JSON.stringify(m.kv.get(k)) !== JSON.stringify(was)) return false; m.kv.set(k, structuredClone(next)); return true; },
    },
  },
}));
import { App } from "../src/App";
import { BoardSheet, type BoardSheetProps } from "../src/board/BoardSheet";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const NOTE = "# Design review\n\n- [ ] Maya: send the guest list by 12 January 2030\n- [ ] Book the room\n- [x] Order lunch\n";
let stored = NOTE;
const note = () => ({ id: "n_1", text: stored, title: "Design review", pinned: false, createdAt: 1, updatedAt: 5 });
const tick = async (n = 25) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const press = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await tick(); };
const start = async (text = NOTE) => { stored = text; await act(async () => { render(<App />, host); }); await tick(); };
const menuRow = (name: string) => [...document.querySelectorAll('[role="menuitem"]')].find((b) => b.textContent === name);
const more = () => press(host.querySelector('.editor .bar [aria-label="More"]'));
const sheet = () => document.querySelector<HTMLElement>('.mini-sheet[aria-label="Add to-dos to Board"]');
const button = (name: string) => [...(sheet()?.querySelectorAll("button") ?? [])].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name);
const titles = () => [...(sheet()?.querySelectorAll<HTMLInputElement>('input[aria-label="Task title"]') ?? [])].map((i) => i.value);
const open = async () => { await more(); await press(menuRow("Add to-dos to Board…")); };
const type = async (el: HTMLInputElement | undefined, v: string) => { if (!el) throw new Error("no field"); el.value = v; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); await tick(); };

beforeEach(() => {
  vi.clearAllMocks(); m.look = false; m.view.params = { noteId: "n_1" }; m.ctx = { workspace: "local:ws_1" }; m.actions = ["teamboard.task.create.v1"]; m.kv.clear(); m.tasks = []; m.calls = [];
  m.api.list.mockImplementation(async () => [note()]); m.api.get.mockImplementation(async () => note());
  m.api.update.mockImplementation(async (_id: string, patch: { text: string }) => { stored = patch.text; return note(); });
  m.create.mockImplementation(async (input: { title: string }) => { const id = `tsk_${m.tasks.length + 1}`; m.tasks.push({ id, title: input.title, columnId: "todo", column: "To do" }); return { status: "ok", output: { task: { id } }, invocation: "i" }; });
});
afterEach(() => { render(null, host); });

describe("the way in", () => {
  it("is not there for somebody who may only look at the team's Board", async () => {
    m.look = true;
    await start(); await more();
    expect(menuRow("Add to-dos to Board…")).toBeUndefined();
  });

  it("is in More only with Board and an open to-do, in place of Open Board, within the menu's budget", async () => {
    await start(); await more();
    expect(menuRow("Add to-dos to Board…")).toBeTruthy();
    expect(menuRow("Open Board")).toBeUndefined();
    expect(document.querySelectorAll('[role="menuitem"]').length).toBeLessThanOrEqual(10);
    await more();
    m.actions = [];
    await act(async () => { for (const cb of m.cbs["apps.changed"] ?? []) cb({}); }); await tick();
    await more();
    expect(menuRow("Add to-dos to Board…")).toBeUndefined();
    // The note itself can still go on a task, so the row that only opens the board is not needed either.
    expect(menuRow("Add to a task…")).toBeTruthy();
    expect(menuRow("Open Board")).toBeUndefined();
  });
  it("is not there for a note with nothing open", async () => {
    await start("# Done\n- [x] Order lunch"); await more();
    expect(menuRow("Add to-dos to Board…")).toBeUndefined();
  });
});

describe("opened from another app for its to-dos", () => {
  const ask = async (params: Record<string, unknown>) => { await act(async () => { for (const cb of m.cbs.command ?? []) cb({ name: "view.params", args: params }); }); await tick(); };
  it("opens the note with the sheet up, once, and adds nothing by itself", async () => {
    await start(); expect(sheet()).toBeNull();
    await ask({ noteId: "n_1", board: true, at: Date.now() });
    expect(titles()).toHaveLength(2);
    expect(m.create).not.toHaveBeenCalled();
    await press(button("Close") ?? sheet()?.querySelector('[aria-label="Close"]'));
    expect(sheet()).toBeNull();
    await act(async () => { for (const cb of m.cbs["apps.changed"] ?? []) cb({}); }); await tick();
    expect(sheet()).toBeNull();
  });
  it("does the same from the list, and for another note than the one that is open", async () => {
    const list = [note(), { ...note(), id: "n_2", title: "Lunch", text: "# Lunch\n\n- [ ] Book a table\n" }];
    m.view.params = {}; m.api.list.mockImplementation(async () => list);
    await start(); expect(host.querySelector(".editor textarea")).toBeNull();
    await ask({ noteId: "n_1", board: true, at: Date.now() });
    expect(titles()).toHaveLength(2);
    await ask({ noteId: "n_2", board: true, at: Date.now() });
    expect(titles()).toEqual(["Book a table"]);
  });
  it("shows just the note without Board, with nothing open, or when a window comes back with an old ask", async () => {
    m.actions = [];
    await start(); await ask({ noteId: "n_1", board: true, at: Date.now() });
    expect(sheet()).toBeNull();
    expect(host.querySelector(".editor")).toBeTruthy();
    render(null, host); m.actions = ["teamboard.task.create.v1"];
    await start(); await ask({ noteId: "n_1", board: true, at: Date.now() - 3 * 60_000 });
    expect(sheet()).toBeNull();
    await ask({ noteId: "n_1", board: true });
    expect(sheet()).toBeNull();
    render(null, host);
    await start("# Done\n- [x] Order lunch"); await ask({ noteId: "n_1", board: true, at: Date.now() });
    expect(sheet()).toBeNull();
  });
});

describe("a personal workspace", () => {
  it("adds the ticked lines once, as they were changed, and shows them as on Board the next time", async () => {
    await start(); await open();
    expect(sheet()?.textContent).toContain("Tasks go to your own board on this device. Only you see them.");
    expect(sheet()?.textContent).toContain("Names stay in the titles");
    expect(titles()).toEqual(["Maya: send the guest list", "Book the room"]);
    await type(sheet()?.querySelectorAll<HTMLInputElement>('input[aria-label="Task title"]')[1], "Book the big room");
    await press(button("Add 2 tasks"));
    expect(m.create.mock.calls.map((c) => c[0])).toEqual([
      { title: "Maya: send the guest list", due: "2030-01-12", notes: "From Design review" }, { title: "Book the big room", notes: "From Design review" }]);
    expect(m.calls.every((c) => c.opts.context.workspace === "local:ws_1")).toBe(true);
    expect(sheet()?.querySelector(".nb-said")?.textContent).toBe("2 tasks added to Board.");
    expect(m.api.update).not.toHaveBeenCalled();
    await press(button("Close") ?? null);
    expect(sheet()).toBeNull();
    await open();
    expect(titles()).toEqual([]);
    expect(sheet()?.querySelector('[aria-label="On Board already"]')?.textContent).toContain("Book the big room");
    await press(button("Open “Book the big room” on Board"));
    expect(m.openView).toHaveBeenCalledWith({ app: "dev.mini.teamboard", view: "main", params: { task: "tsk_2" } });
  });
  it("is offered beside the count of open to-dos, until each of them is on Board, and gives the keyboard back", async () => {
    const bar = () => [...host.querySelectorAll<HTMLButtonElement>(".collaboration button")], add = () => bar().find((b) => b.textContent === "Add to Board…");
    await start();
    expect(bar().map((b) => b.textContent).slice(0, 2)).toEqual(["Give to the Agent", "Add to Board…"]);
    await press(add());
    expect(titles()).toHaveLength(2);
    await press(sheet()?.querySelector('[aria-label="Close"]'));
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    expect(document.activeElement).toBe(add());
    // Without Board there is no way in, and a title can still be copied.
    render(null, host); m.actions = [];
    await start();
    expect(add()).toBeUndefined();
  });

  it("a double press adds once; an unticked line stays out", async () => {
    await start(); await open();
    await press([...(sheet()?.querySelectorAll('input[type="checkbox"]') ?? [])][0]);
    const go = button("Add 1 task");
    await act(async () => { go?.click(); go?.click(); }); await tick();
    expect(m.create).toHaveBeenCalledTimes(1);
    expect(m.create.mock.calls[0]?.[0]).toMatchObject({ title: "Book the room" });
  });
  // The button under the pointer is another one by the second press of a double press: Stop while it adds, then Close, or Try again.
  const footer = () => [...(sheet()?.querySelectorAll<HTMLElement>(".df button") ?? [])].at(-1);
  const pressAgain = (detail: number) => act(async () => { footer()?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail })); });
  it("a double press on Add adds them all: the second lands on Stop, with the mouse or with Enter", async () => {
    for (const detail of [2, 0]) {
      m.tasks = []; m.kv.clear(); m.create.mockClear();
      const lets: (() => void)[] = [];
      m.create.mockImplementation((input: { title: string }) => new Promise((done) => { lets.push(() => { m.tasks.push({ id: `tsk_${m.tasks.length + 1}`, title: input.title, columnId: "todo", column: "To do" }); done({ status: "ok", output: { task: { id: `tsk_${m.tasks.length}` } }, invocation: "i" }); }); }));
      await start(); await open(); await press(button("Add 2 tasks"));
      expect(footer()?.textContent).toBe("Stop");
      await pressAgain(detail); await tick();
      lets.shift()?.(); await tick(); lets.shift()?.(); await tick();
      expect(sheet()?.querySelector(".nb-said")?.textContent).toBe("2 tasks added to Board.");
      expect(m.tasks.map((t) => t.title)).toEqual(["Maya: send the guest list", "Book the room"]);
      render(null, host);
    }
  });
  it("Stop pressed a moment later stops the rest", async () => {
    let done = (_: unknown) => {};
    m.create.mockImplementation(() => new Promise((ok) => { done = ok; }));
    await start(); await open(); await press(button("Add 2 tasks"));
    await act(async () => { await new Promise((r) => setTimeout(r, 550)); });
    await pressAgain(1); done({ status: "ok", output: { task: { id: "tsk_1" } }, invocation: "i" }); await tick();
    expect(m.create).toHaveBeenCalledTimes(1);
    expect(sheet()?.querySelector(".nb-said")?.textContent).toBe("Stopped. 1 task added to Board.");
  });
  it("a double click that is over before its second click neither closes the sheet nor tries again", async () => {
    m.create.mockResolvedValueOnce({ status: "denied", error: { code: "denied_by_rule", message: "A rule blocks it." }, invocation: "i" });
    await start(); await open(); await press(button("Add 2 tasks")); await pressAgain(2); await tick();
    expect(m.create).toHaveBeenCalledTimes(2);
    await pressAgain(1); await tick(); await pressAgain(2); await tick();
    expect(sheet()?.querySelector(".nb-said")?.textContent).toBe("1 task added to Board.");
    await press(button("Close") ?? null);
    expect(sheet()).toBeNull();
  });
  it("says why a line was not added and tries only that one again", async () => {
    m.create.mockResolvedValueOnce({ status: "denied", error: { code: "denied_by_rule", message: "A rule blocks it." }, invocation: "i" });
    await start(); await open(); await press(button("Add 2 tasks"));
    expect(sheet()?.querySelector('[role="alert"]')?.textContent).toBe("Not added. One of your rules does not let Notes do this on Board.");
    expect(sheet()?.querySelector(".nb-said")?.textContent).toBe("1 task added to Board, 1 not added.");
    await press(button("Try again, 1 task"));
    expect(m.create).toHaveBeenCalledTimes(3);
    expect(m.tasks.map((t) => t.title)).toEqual(["Book the room", "Maya: send the guest list"]);
  });
  it("says when it waits for the person's OK in Requests", async () => {
    let allow = () => {};
    m.create.mockImplementationOnce((_i: unknown, o: Opts) => new Promise((done) => { o.onPending?.("req_1"); allow = () => { o.onAllowed?.(); done({ status: "ok", output: { task: { id: "tsk_5" } }, invocation: "i" }); }; }));
    await start("# A\n- [ ] Book the room"); await open(); await press(button("Add 1 task"));
    expect(sheet()?.querySelector(".nb-said")?.textContent).toBe("Waiting for your OK in Requests.");
    allow(); await tick();
    expect(sheet()?.querySelector(".nb-said")?.textContent).toBe("1 task added to Board.");
  });
  it("ticks what is finished on Board in the note, through the note's own save, and can put it back", async () => {
    await start(); await open(); await press(button("Add 2 tasks")); await press(button("Close") ?? null);
    for (const t of m.tasks) t.columnId = "done";
    await open(); await press(button("Tick 2 finished in this note"));
    expect(stored).toBe(NOTE.replaceAll("- [ ]", "- [x]"));
    expect(host.querySelector<HTMLTextAreaElement>("textarea.body")?.value).toBe(stored);
    expect(sheet()?.textContent).toContain("Ticked 2 in this note.");
    await press(button("Undo"));
    expect(stored).toBe(NOTE);
  });
  it("a workspace change closes the sheet and stops the rest", async () => {
    m.create.mockImplementationOnce(async () => { m.ctx = { workspace: "local:ws_2" }; return { status: "ok", output: { task: { id: "tsk_1" } }, invocation: "i" }; });
    await start(); await open(); await press(button("Add 2 tasks"));
    expect(m.create).toHaveBeenCalledTimes(1);
  });
  it("a board that cannot be read says so, and Try again reads it", async () => {
    m.tasks = null as never;
    await start(); await open();
    expect(sheet()?.textContent).toContain("Board could not be read.");
    expect([...(sheet()?.querySelectorAll("button") ?? [])].some((b) => b.textContent?.startsWith("Add"))).toBe(false);
    m.tasks = [];
    await press(button("Try again"));
    expect(titles()).toHaveLength(2);
  });
});

describe("a note's decisions", () => {
  const BOTH = "# Design review\n\n- [ ] Book the room\n\n## Decisions\n\n- Open on Saturdays\n- No loud music\n";
  const ONLY = "# Design review\n\n## Decisions\n\n- Open on Saturdays\n";
  const named = (name: string) => document.querySelector<HTMLElement>(`.mini-sheet[aria-label="${name}"]`);
  const inside = (name: string, label: string) => [...(named(name)?.querySelectorAll("button") ?? [])].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === label);
  const boxes = (name: string) => [...(named(name)?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') ?? [])];
  it("are a second group, not ticked, and a ticked one becomes a decision on Board, once", async () => {
    // The meeting this note is of says the day, whenever the note was made.
    const met = new Date(2026, 11, 3, 10).getTime(), day = new Date(met).toLocaleDateString(undefined, { day: "numeric", month: "short", ...(new Date().getFullYear() === 2026 ? {} : { year: "numeric" }) });
    m.kv.set("meeting.notes", { meetings: [{ key: "me:ev1", start: met, at: 1, noteId: "n_1" }] });
    await start(BOTH); await more(); await press(menuRow("Add to Board…"));
    const name = "Add to Board";
    expect(boxes(name).map((b) => b.checked)).toEqual([true, false, false]);
    expect(named(name)?.textContent).toContain(`DecisionsTick the ones to keep on Board. Each is marked as a decision there, with “Decided on ${day} in Design review” in its notes.`);
    expect(inside(name, "Add 1 task")).toBeTruthy();
    await press(boxes(name)[1]);
    await press(inside(name, "Add 2 tasks"));
    expect(m.create.mock.calls.map((c) => c[0])).toEqual([{ title: "Book the room", notes: "From Design review" }, { title: "Open on Saturdays", notes: `Decided on ${day} in Design review`, labels: ["Decision"] }]);
    await press(inside(name, "Close")); await more(); await press(menuRow("Add to Board…"));
    const there = named(name)?.querySelector('[aria-label="On Board already"]');
    expect(there?.textContent).toContain("Open on Saturdays");
    expect(there?.textContent).toContain("Decision · To do");
    // The one left out is offered again, still not ticked.
    expect(boxes(name).map((b) => b.checked)).toEqual([false]);
  });
  it("are enough for the sheet, also when Schedule's card after a meeting opens it", async () => {
    await start(ONLY);
    await act(async () => { for (const cb of m.cbs.command ?? []) cb({ name: "view.params", args: { noteId: "n_1", board: true, at: Date.now() } }); }); await tick();
    const name = "Add decisions to Board";
    expect(boxes(name).map((b) => b.checked)).toEqual([false]);
    expect(m.create).not.toHaveBeenCalled();
    await press(inside(name, "Close"));
    await more(); expect(menuRow("Add decisions to Board…")).toBeTruthy();
  });
  it("one that is done on Board is not offered to be ticked in the note, which has no box for it", async () => {
    m.tasks = [{ id: "tsk_1", title: "Open on Saturdays", columnId: "done", column: "Done" }];
    m.kv.set("board:n_1", { v: 1, lines: [{ key: "k", board: "local:ws_1/", words: "Open on Saturdays", title: "Open on Saturdays", id: "tsk_1", at: 1, decision: true }] });
    await start(ONLY); await more(); await press(menuRow("Add decisions to Board…"));
    expect(named("Add decisions to Board")?.textContent).toContain("Decision · Finished");
    expect([...(named("Add decisions to Board")?.querySelectorAll("button") ?? [])].some((b) => b.textContent?.startsWith("Tick"))).toBe(false);
  });
});

describe("a team's board", () => {
  const people = [{ id: "u1", name: "Maya Lindqvist" }, { id: "u2", name: "Theo Marsh" }, { id: "u4", name: "Inés Ortega" }];
  const mount = async (over: Partial<BoardSheetProps> = {}, fields: unknown[] = []) => {
    const add = vi.fn((_i: unknown) => ({ status: "ok", output: { task: { id: "tsk_1" } }, invocation: "i" }));
    const kv = new Map<string, unknown>();
    const props: BoardSheetProps = {
      noteId: "n_1", text: "# Design review\n- [ ] Maya: send the guest list\n- [ ] Priya: print badges", at: { workspace: "ws_t", account: "a", org: "o", project: "p" } as never, personal: false, me: "u4", readOnly: false,
      here: () => true, save: async () => true, tick: vi.fn(async () => null), openBoard: vi.fn(), onVisible: () => () => {}, onClose: vi.fn(),
      deps: {
        call: async (action, input) => (action === "teamboard.task.create.v1" ? add(input) : { status: "ok", invocation: "i", output: action.includes("people") ? { people } : action.includes("fields") ? { fields }
          : { board: { workspace: "Studio", project: "Spring launch", columns: [{ id: "a" }, { id: "z" }] }, tasks: [{ id: "tsk_9", title: "Old", columnId: "z", column: "Done" }] } }) as never,
        kv: { get: async (k) => kv.get(k), swap: async (k, _w, n) => { kv.set(k, n); return true; }, set: async () => {} },
      }, ...over,
    };
    await act(async () => { render(<BoardSheet {...props} />, host); }); await tick();
    return { add, kv, props };
  };
  const selects = () => [...(sheet()?.querySelectorAll("select") ?? [])];
  const choose = async (el: HTMLSelectElement | undefined, v: string) => { if (!el) throw new Error("no select"); el.value = v; await act(async () => { el.dispatchEvent(new Event("change", { bubbles: true })); }); await tick(); };

  it("says who sees them, fills in the person it knows, and takes the name off when one is chosen", async () => {
    const { add } = await mount();
    expect(sheet()?.textContent).toContain("Tasks go to Spring launch. Everyone there sees them. Each task says which note it is from. Board tells the people you give one to.");
    expect(selects().map((s) => s.value)).toEqual(["u1", ""]);
    expect(sheet()?.textContent).toContain("Nobody here is called “Priya”, so the name stays in the title.");
    await choose(selects()[1], "u2");
    expect(titles()).toEqual(["Send the guest list", "Print badges"]);
    expect(sheet()?.textContent).not.toContain("Priya");
    await press(button("Add 2 tasks"));
    expect(add.mock.calls.map((c) => c[0])).toEqual([{ title: "Send the guest list", assignee: "user:u1", notes: "From Design review" }, { title: "Print badges", assignee: "user:u2", notes: "From Design review" }]);
  });
  it("says what the others see of a decision: the day, never which note it is from", async () => {
    const at = new Date("2026-12-03T10:00:00").getTime();
    const { add } = await mount({ text: "# Design review\n- [ ] Print badges\n\n## Decisions\n- Open on Saturdays", createdAt: at, updatedAt: at });
    const box = document.querySelector<HTMLElement>('.mini-sheet[aria-label="Add to Board"]'), day = new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", ...(new Date().getFullYear() === 2026 ? {} : { year: "numeric" }) });
    expect(box?.textContent).toContain("Everyone there sees them. Each to-do says which note it is from.");
    expect(box?.textContent).toContain(`with “Decided on ${day}” in its notes.`);
    await press(box?.querySelectorAll('input[type="checkbox"]')[1]);
    await press([...(box?.querySelectorAll("button") ?? [])].find((x) => x.textContent === "Add 2 tasks"));
    expect(add.mock.calls[1]?.[0]).toEqual({ title: "Open on Saturdays", labels: ["Decision"], notes: `Decided on ${day}` });
  });
  it("asks once for a field the board needs, and stops at one only Board can fill in", async () => {
    const { add } = await mount({}, [{ id: "pr", name: "Priority", type: "select", required: true, options: [{ id: "hi", label: "High" }] }]);
    expect(button("Add 2 tasks")?.disabled).toBe(true);
    expect(sheet()?.querySelector(".nb-said")?.textContent).toBe("Fill in Priority first.");
    await choose(selects()[0], "hi");
    await press(button("Add 2 tasks"));
    expect(add.mock.calls[0]?.[0]).toMatchObject({ fields: { pr: "hi" } });
    render(null, host);
    await mount({}, [{ id: "h", name: "Helper", type: "agent", required: true }]);
    expect(sheet()?.textContent).toContain("This board asks for Helper on every new task, which can only be filled in on Board.");
    expect(button("Add 2 tasks")?.disabled).toBe(true);
  });
  it("a view-only note: finished ones are shown and cannot be ticked", async () => {
    const line = "Send it", key = "board:n_1";
    const kv = { v: 1, lines: [{ key: "k", board: "ws_t/p", words: line, title: line, id: "tsk_9", at: 1 }] };
    const { props } = await mount();
    render(null, host);
    await mount({ readOnly: true, text: `# N\n- [ ] ${line}`, deps: { ...props.deps, kv: { ...props.deps.kv, get: async (k) => (k === key ? kv : undefined) } } });
    expect(sheet()?.textContent).toContain("Finished");
    expect(sheet()?.textContent).toContain("You can view this note but not change it");
    expect([...(sheet()?.querySelectorAll("button") ?? [])].some((b) => b.textContent?.startsWith("Tick"))).toBe(false);
  });
});
