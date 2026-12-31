// @vitest-environment happy-dom
// To-dos in your code (Labs, `labsCodeTodos`) through the app, over a real git folder (gitHost.ts) and a Board that answers: the marks in
// the text, the list, making tasks, a comment that goes and a task that is done first.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { CODING_KEYS } from "../src/keys/coding";
import { EDIT_KEYS } from "../src/keys/list";
import { readKept, tasksKey } from "../src/tasks/model";
import { LINKS } from "../src/todos/model";
import { TODOS_KEY } from "../src/todos/useTodos";
import { gitHost } from "./gitHost";

const mocks = vi.hoisted(() => ({
  host: null as unknown as ReturnType<typeof import("./gitHost").gitHost>, toast: vi.fn(), toastError: vi.fn(), openView: vi.fn(), call: vi.fn(), cap: vi.fn(), move: vi.fn(), send: vi.fn(),
  settings: {} as Record<string, unknown>, heard: new Map<string, Set<(v: unknown) => void>>(), kept: new Map<string, unknown>(), context: { workspace: "local:ws" } as Record<string, string>,
}));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  get fs() { return mocks.host.fs; }, get git() { return mocks.host.git; },
  context: mocks.context, handle: () => () => {}, view: {}, intents: { send: mocks.send }, cap: mocks.cap, call: mocks.call, invokeOrWait: mocks.move,
  ui: { setTitle: () => {}, toast: mocks.toast, toastError: mocks.toastError, openView: mocks.openView },
  kv: { get: async (k: string) => mocks.kept.get(k), set: async (k: string, v: unknown) => { mocks.kept.set(k, JSON.parse(JSON.stringify(v))); }, delete: async (k: string) => { mocks.kept.delete(k); }, list: async () => [] },
  get settings() { return mocks.settings; },
  on: (name: string, fn: (v: unknown) => void) => { const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
} }));
// happy-dom reports a selection change in the middle of a CodeMirror update; browsers do it afterwards (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));
vi.setConfig({ testTimeout: 40_000 });

const SLOTS = 'const s = "TODO: no";\n// TODO: long boats need two berths\nconst gap = 20;\nf(); // FIXME(tom) round it\n';
const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
interface T { id: string; title: string; columnId: string; assignee?: string }
let root: HTMLDivElement, tasks: T[], offers: string[], board: Record<string, unknown>;
const h = () => mocks.host;
const settle = async (ms = 0) => { await act(async () => { await new Promise((r) => { setTimeout(r, ms); }); }); };
const until = (fn: () => void) => vi.waitFor(async () => { await settle(10); fn(); }, { timeout: 8_000 });
const say = async (name: string, v: unknown) => { await act(async () => { for (const fn of [...(mocks.heard.get(name) ?? [])]) fn(v); }); await settle(); };
const mount = async (settings: Record<string, unknown> = { labsCodeTodos: true }) => { mocks.settings = settings; root = document.createElement("div"); document.body.append(root); await act(async () => { render(<App />, root); }); await settle(30); };
const front = () => root.querySelector('.tabs .tab[data-on="true"]')?.getAttribute("title");
const open = async (name: string) => {
  const row = () => root.querySelector<HTMLElement>(`.trow[title="${name}"]`);
  await until(() => expect(row()).not.toBeNull());
  await act(async () => { row()?.click(); });
  await until(() => expect(front()).toBe(name));
};
const editor = () => { const el = root.querySelector<HTMLElement>(".cm-editor"), v = el && EditorView.findFromDOM(el); if (!v) throw new Error("no editor"); return v; };
const code = () => editor().state.doc.toString();
const caret = async (line: number) => { await act(async () => { editor().dispatch({ selection: { anchor: editor().state.doc.line(line).from } }); editor().coordsAtPos = () => ({ left: 100, right: 101, top: 200, bottom: 220 }); }); await settle(); };
const type = async (from: string, to: string) => { const v = editor(), at = v.state.doc.toString().indexOf(from); if (at < 0) throw new Error(`no ${from}`); await act(async () => { v.dispatch({ changes: { from: at, to: at + from.length, insert: to }, userEvent: "input.type" }); }); };
const key = async (init: KeyboardEventInit, on: EventTarget = window) => { const e = new KeyboardEvent("keydown", { cancelable: true, bubbles: true, ...init }); await act(async () => { on.dispatchEvent(e); }); await settle(10); return e; };
const save = async () => { await key({ key: "s", ctrlKey: true }); await settle(60); };
const chord = () => key({ code: "KeyD", key: "Î", shiftKey: true, altKey: true });
const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, " ").trim() ?? "";
const press = async (el: Element | null | undefined, what = "it") => { if (!el) throw new Error(`nothing to press for ${what}`); await act(async () => { (el as HTMLElement).click(); }); await settle(30); };
const button = (label: string, from: ParentNode = document) => [...from.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find((b) => (b.querySelector(".t")?.textContent ?? text(b)).startsWith(label) || b.getAttribute("aria-label") === label);
const tints = () => [...root.querySelectorAll(".cm-todo")].map(text), marks = () => [...root.querySelectorAll<HTMLElement>(".cm-todo-task")], makes = () => [...root.querySelectorAll<HTMLElement>(".cm-todo-make")];
const panel = () => root.querySelector<HTMLElement>(".td"), rows = () => [...(panel()?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])], field = () => panel()?.querySelector("input") as HTMLInputElement;
const said = () => rows().map((r) => r.getAttribute("aria-label")), status = () => text(panel()?.querySelector(".fif-status")), chosen = () => rows().findIndex((r) => r.getAttribute("aria-selected") === "true");
const gone = () => root.querySelector<HTMLElement>(".td-gone");
const held = () => LINKS.read(mocks.kept.get(LINKS.key(mocks.context as never))).held.map((x) => `${x.task.id} ${x.path}:${x.line} ${x.words}`);
const list = async () => { await chord(); await until(() => expect(status()).toMatch(/^\d/)); };
/** The task of the first comment, made from the text. */
const made = async (settings?: Record<string, unknown>) => { await mount(settings); await open("slots.ts"); await until(() => expect(makes()).toHaveLength(2)); await caret(2); await press(makes()[0]); await until(() => expect(marks().map(text)).toEqual(["To do"])); await until(() => expect(held()).toHaveLength(1)); };

beforeEach(() => {
  localStorage.clear(); mocks.heard.clear(); mocks.kept.clear(); for (const k of ["account", "project"]) delete mocks.context[k]; mocks.context.workspace = "local:ws";
  for (const f of [mocks.toast, mocks.toastError, mocks.openView, mocks.call, mocks.cap, mocks.move, mocks.send]) f.mockReset();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }); vi.stubGlobal("IntersectionObserver", undefined);
  tasks = []; board = {}; offers = ["teamboard.tasks.list.v1", "teamboard.task.update.v1"];
  mocks.cap.mockImplementation(async (c: string, op: string) => (c === "actions.invoke" && op === "list" ? { actions: offers.map((id) => ({ id })) } : {}));
  mocks.call.mockImplementation(async (id: string) => { if (id !== "teamboard.tasks.list.v1") throw new Error("no such action"); return { board: { columns, ...board }, tasks: structuredClone(tasks) }; });
  mocks.send.mockImplementation(async ({ data }: { data: { title: string } }) => { const t = { id: `tsk_${tasks.length + 1}`, title: data.title, columnId: "todo" }; tasks.push(t); return { ok: true, status: "delivered", output: { task: t } }; });
  mocks.move.mockImplementation(async (_id: string, { id, column }: { id: string; column: string }) => { tasks = tasks.map((t) => (t.id === id ? { ...t, columnId: column } : t)); return { status: "ok", output: {} }; });
  mocks.host = gitHost();
  h().run("init", "-q", "-b", "main"); h().run("config", "user.name", "Asha"); h().run("config", "user.email", "asha@x");
  h().put("old.py", "# TODO: the oldest\nx = 1\n"); h().commitBy("Asha", "asha@x", "One", 24 * 300);
  h().put("slots.ts", SLOTS); h().commitBy("Asha", "asha@x", "Two", 24 * 21);
  h().put("new.ts", "// HACK here\n"); h().put(".env", "# TODO: rotate the key\n");
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); await settle(10); mocks.host.end(); vi.unstubAllGlobals(); });

describe("off", () => {
  it("no mark, no key, no row and nothing asked; and gone at once when it is switched off", async () => {
    await mount({}); await open("slots.ts"); await settle(400);
    expect(tints()).toEqual([]);
    expect((await chord()).defaultPrevented).toBe(false);
    await press(root.querySelector('[aria-label="More"]')); expect(button("To-dos in the code")).toBeUndefined(); await key({ key: "Escape" }, document.activeElement ?? window);
    expect(mocks.call).not.toHaveBeenCalled();
    mocks.settings = { labsCodeTodos: true }; await say("settings", mocks.settings); await until(() => expect(tints()).toEqual(["TODO", "FIXME"]));
    expect(mocks.call).not.toHaveBeenCalled(); // nothing is held yet, so the Board is not asked
    mocks.settings = {}; await say("settings", mocks.settings); await settle(20);
    expect(root.querySelector(".cm-todo, .cm-todo-make")).toBeNull();
  });
  it("its key is in no other row, and is listed", () => {
    expect(EDIT_KEYS.flatMap(([, r]) => r).flatMap((r) => `${r.keys} ${r.mac ?? ""}`.split(" "))).not.toContain(TODOS_KEY);
    expect(CODING_KEYS.filter((r) => r.keys === TODOS_KEY)).toHaveLength(1);
  });
});

describe("in the text", () => {
  it("one press makes a task, with where it is from; the line says where it stands and who has it, and its card opens it", async () => {
    await made();
    expect(mocks.send.mock.calls).toEqual([[{ intent: "create.task", data: { title: "Long boats need two berths", notes: "From slots.ts, line 2" } }]]);
    expect(code()).toBe(SLOTS); // the comment is not changed
    expect(held()).toEqual(["tsk_1 slots.ts:2 long boats need two berths"]);
    // Kept with the task as "Work on a task" keeps lines, though that switch is off.
    expect(readKept(mocks.kept.get(tasksKey(mocks.context as never))).tasks.map((t) => [t.id, t.places.map((p) => [p.path, p.line, p.to])])).toEqual([["tsk_1", [["slots.ts", 2, 2]]]]);
    tasks[0] = { ...(tasks[0] as T), columnId: "doing", assignee: "Mara", title: "Berths for long boats" };
    await settle(1000); await say("visibility", true);
    await until(() => expect(marks().map(text)).toEqual(["Doing, Mara"]));
    expect(marks()[0]?.getAttribute("aria-label")).toBe("On your board: Berths for long boats. Doing, Mara");
    await press(marks()[0]);
    const card = document.querySelector(".tk-card") as HTMLElement;
    expect(text(card)).toContain("Berths for long boatsDoing, Mara"); expect(button("Take the comment out", card)).toBeUndefined();
    await press(button("Open on Board", card));
    expect(mocks.openView).toHaveBeenCalledWith({ app: "dev.mini.teamboard", view: "main", params: { task: "tsk_1" } });
  });
  it("keeps its task while lines above change and the comment is reworded, before and after a save", async () => {
    await made();
    await type("const s", "a();\nb();\nconst s"); await type("long boats need two", "long boats may need two or three"); await settle(400);
    expect(marks()).toHaveLength(1);
    await save(); await until(() => expect(held()).toEqual(["tsk_1 slots.ts:4 long boats may need two or three berths"]));
    expect(gone()).toBeNull();
  });
  it("from the keyboard it is in More, and says so when it goes to a shared board", async () => {
    mocks.context.account = "acme"; mocks.context.workspace = "ws_team";
    await mount(); await open("slots.ts"); await until(() => expect(makes()).toHaveLength(2)); await caret(4);
    expect(makes()[0]?.title).toContain("seen by its people");
    await press(root.querySelector('[aria-label="More"]'));
    const row = button("Make a task of this to-do"); expect(text(row)).toContain("seen by its people");
    await press(row); await until(() => expect(tasks.map((t) => t.title)).toEqual(["Round it"]));
  });
  it("with no Board, or a task that is not made, says why and holds nothing", async () => {
    mocks.send.mockResolvedValue({ ok: false, status: "none" });
    await mount(); await open("slots.ts"); await until(() => expect(makes()).toHaveLength(2)); await press(makes()[0]);
    expect(mocks.toastError).toHaveBeenCalledWith("No app here can take a task. Board can, once it is installed.");
    mocks.send.mockResolvedValue({ ok: false, status: "cancelled" }); await press(makes()[0]);
    expect(mocks.toastError).toHaveBeenCalledTimes(1); expect(held()).toEqual([]); expect(marks()).toEqual([]);
  });
});

describe("the list", () => {
  it("lists every one by file, says when each was written, finds by typing, and Enter goes there", async () => {
    await mount(); await open("slots.ts"); await list();
    expect(status()).toBe("4 to-dos in 3 files");
    expect(document.activeElement).toBe(field());
    await until(() => expect(said()).toEqual(["here, new.ts, line 1, not committed yet", "the oldest, old.py, line 1, 9 months ago", "long boats need two berths, slots.ts, line 2, 3 weeks ago", "round it, slots.ts, line 4, 3 weeks ago"]));
    expect(h().asked.filter((a) => a.startsWith("blame"))).toHaveLength(3); // once for each file
    await press(button("Oldest first")); await until(() => expect(said()[0]).toMatch(/^the oldest/));
    expect(said().at(-1)).toMatch(/^here/);
    await act(async () => { field().value = "slots"; field().dispatchEvent(new Event("input", { bubbles: true })); });
    expect(rows()).toHaveLength(2);
    const told = () => [...(panel()?.querySelectorAll('.sr-only[role="status"]') ?? [])].map(text).filter(Boolean);
    expect(told()).toEqual(["2 found"]);
    await act(async () => { field().value = "boatyard"; field().dispatchEvent(new Event("input", { bubbles: true })); });
    expect([rows().length, told()]).toEqual([0, ["No to-do matches “boatyard”."]]);
    await act(async () => { field().value = "slots"; field().dispatchEvent(new Event("input", { bubbles: true })); });
    await key({ key: "ArrowDown" }, field()); expect(chosen()).toBe(1);
    expect(field().getAttribute("aria-activedescendant")).toBe(rows()[1]?.id);
    await key({ key: "Enter" }, field());
    expect(panel()).toBeNull(); await until(() => expect(editor().state.doc.lineAt(editor().state.selection.main.head).number).toBe(4));
  });
  it("ticks rows and makes a task of each, stopping at one that is not made; Escape closes", async () => {
    await mount(); await open("old.py"); await list();
    await key({ key: "Enter", ctrlKey: true }, field()); await key({ key: "ArrowDown" }, field()); await key({ key: "ArrowDown" }, field()); await key({ key: "Enter", ctrlKey: true }, field());
    expect(rows().map((r) => r.getAttribute("aria-checked"))).toEqual(["true", "false", "true", "false"]); expect(status()).toContain("2 ticked");
    await press(button("Make 2 tasks")); await until(() => expect(status()).toBe("4 to-dos in 3 files, 2 on your board"));
    expect(tasks.map((t) => t.title)).toEqual(["Here", "Long boats need two berths"]);
    await until(() => expect(said()[2]).toContain("on your board: To do")); expect(rows()[2]?.getAttribute("aria-checked")).toBeNull();
    const send = mocks.send.getMockImplementation() as (x: unknown) => Promise<unknown>; let n = 0;
    mocks.send.mockImplementation(async (x) => (++n > 1 ? { ok: false, status: "cancelled" } : send(x)));
    await press(rows()[1]?.querySelector(".td-tick")); await press(rows()[3]?.querySelector(".td-tick")); await press(button("Make 2 tasks"));
    await until(() => expect(mocks.toast).toHaveBeenCalledWith("1 of 2 tasks was made.")); expect(tasks).toHaveLength(3);
    await key({ key: "Escape" }, field()); expect(panel()).toBeNull();
  });
  it("without git there is no order by age, and a folder with none says so", async () => {
    h().git.blame = async () => { throw Object.assign(new Error("no"), { code: "not_a_repository" }); };
    await mount(); await open("slots.ts"); await list(); await until(() => expect(button("Oldest first")).toBeUndefined());
    await key({ key: "Escape" }, field());
    for (const f of ["old.py", "new.ts"]) h().put(f, "a\n");
    await type("TODO: long", "long"); await type("FIXME", "by"); await chord();
    await until(() => expect(text(panel())).toContain("No to-dos in the code"));
  });
});

describe("when one of the two goes first", () => {
  it("asks once whether the task is done, moves it on the press only, and back with Undo", async () => {
    await made();
    await type("// TODO: long boats need two berths\n", ""); await save();
    await until(() => expect(text(gone())).toContain("The to-do for “Long boats need two berths” is gone. Mark it done?"));
    expect(mocks.move).not.toHaveBeenCalled();
    await press(button("Mark done")); await until(() => expect(text(gone())).toContain("Moved to Done on Board."));
    expect(tasks[0]?.columnId).toBe("done");
    await press(button("Undo", gone() as HTMLElement)); await until(() => expect(text(gone())).toContain("Back in To do on Board."));
    expect(tasks[0]?.columnId).toBe("todo");
    await press(button("Close", gone() as HTMLElement)); expect(gone()).toBeNull();
    // Put back, it is held again; taken out again, nothing is asked a second time.
    await type("const gap", "// TODO: long boats need two berths\nconst gap"); await save(); await until(() => expect(marks()).toHaveLength(1));
    await type("// TODO: long boats need two berths\n", ""); await save(); await settle(300); expect(gone()).toBeNull();
  });
  it("on a board that finishes its tasks itself, it opens the task there", async () => {
    board = { finishOnBoard: true };
    await made();
    await type("// TODO: long boats need two berths\n", ""); await save();
    await until(() => expect(text(gone())).toContain("The to-do for “Long boats need two berths” is gone. If it is done, mark it on the board."));
    expect(button("Mark done", gone() as HTMLElement)).toBeUndefined();
    await press(button("Open on Board", gone() as HTMLElement));
    expect(mocks.openView).toHaveBeenCalledWith({ app: "dev.mini.teamboard", view: "main", params: { task: "tsk_1" } });
    expect(mocks.move).not.toHaveBeenCalled(); expect(gone()).toBeNull();
  });
  it("says nothing for a file that changed on disk, or a comment that went to another open file", async () => {
    await made();
    await open("new.ts"); await type("// HACK here", "// HACK here\n\n// TODO: long boats need two berths"); await open("slots.ts");
    await type("// TODO: long boats need two berths\n", ""); await save(); await until(() => expect(held()).toEqual(["tsk_1 new.ts:3 long boats need two berths"]));
    expect(gone()).toBeNull();
    await open("new.ts"); await save(); await settle(1100);
    h().put("new.ts", "a();\n"); await say("visibility", true); await until(() => expect(code()).toBe("a();\n")); await type("a();", "b();"); await save(); await settle(300);
    expect(gone()).toBeNull();
  });
  it("a task that is done first: the line says so, and the comment is taken out as one step", async () => {
    await made();
    tasks = tasks.map((t) => ({ ...t, columnId: "done" })); await settle(1000); await say("visibility", true);
    await until(() => expect(marks().map(text)).toEqual(["Done on the Board"]));
    await press(marks()[0]); await press(button("Take the comment out", document.querySelector(".tk-card") as HTMLElement));
    expect(code()).toBe(SLOTS.replace("// TODO: long boats need two berths\n", ""));
    await key({ key: "z", ctrlKey: true, code: "KeyZ" }, editor().contentDOM); expect(code()).toBe(SLOTS);
    // The same from the list, with another file in front.
    await open("old.py"); await list(); await key({ key: "ArrowDown" }, field()); await key({ key: "ArrowDown" }, field());
    await until(() => expect(button("Take the comment out", panel() as HTMLElement)).toBeDefined());
    await press(button("Take the comment out", panel() as HTMLElement)); await until(() => expect(front()).toBe("slots.ts"));
    await until(() => expect(code()).not.toContain("long boats")); await save(); await settle(300);
    expect(gone()).toBeNull(); // it is done already
  });
});
