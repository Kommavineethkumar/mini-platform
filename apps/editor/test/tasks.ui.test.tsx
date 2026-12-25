// @vitest-environment happy-dom
// The code of a task (Labs, `labsTask`) through the app, over a fake folder, a fake store and a Board that answers.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { kinMoves } from "../src/kinMoves";
import { CODING_KEYS } from "../src/keys/coding";
import { EDIT_KEYS } from "../src/keys/list";
import { readKept, tasksKey, type Kept } from "../src/tasks/model";
import { TASK_KEY } from "../src/tasks/useTask";

const mocks = vi.hoisted(() => ({
  write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn(), watch: vi.fn(), toast: vi.fn(), toastError: vi.fn(), openView: vi.fn(), cap: vi.fn(), call: vi.fn(), send: vi.fn(), get: vi.fn(),
  settings: {} as Record<string, unknown>, heard: new Map<string, Set<(v: unknown) => void>>(), context: { workspace: "ws-a" } as Record<string, string>, kept: new Map<string, unknown>(), view: {} as Record<string, unknown>,
}));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: mocks, context: mocks.context, handle: () => () => {}, view: mocks.view, ui: { setTitle: () => {}, toast: mocks.toast, toastError: mocks.toastError, openView: mocks.openView }, cap: mocks.cap, call: mocks.call, intents: { send: mocks.send },
  kv: { get: mocks.get, set: async (k: string, v: unknown) => { mocks.kept.set(k, JSON.parse(JSON.stringify(v))); }, delete: async (k: string) => { mocks.kept.delete(k); }, list: async () => [] },
  get settings() { return mocks.settings; },
  on: (name: string, fn: (v: unknown) => void) => { const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
} }));
// happy-dom reports a selection change in the middle of a CodeMirror update; browsers do it afterwards (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));
vi.setConfig({ testTimeout: 30_000 });

const PY = "import math\n\ndef price_of(item):\n    net = item.price\n    return net\n\ndef name_of(item):\n    first = item.name\n    return first\n";
const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
const task = (id: string, title: string, columnId: string) => ({ id, title, columnId, column: columns.find((c) => c.id === columnId)?.name, due: null });
let disk: Record<string, string>, root: HTMLDivElement, tasks: ReturnType<typeof task>[], offers: boolean, mtime: number;

const settle = async (ms = 0) => { await act(async () => { await new Promise((r) => { setTimeout(r, ms); }); }); };
const until = (fn: () => void) => vi.waitFor(async () => { await settle(); fn(); }, { timeout: 5_000 });
const say = async (name: string, v: unknown) => { await act(async () => { for (const fn of [...(mocks.heard.get(name) ?? [])]) fn(v); }); await settle(); };
const mount = async (settings: Record<string, unknown> = { labsTask: true }) => { mocks.settings = settings; root = document.createElement("div"); document.body.appendChild(root); await act(async () => { render(<App />, root); }); await settle(30); };
const unmount = async () => { act(() => render(null, root)); root.remove(); await settle(10); };
const open = async (name: string) => {
  const row = () => root.querySelector<HTMLElement>(`.trow[title="${name}"]`);
  await until(() => expect(row()).not.toBeNull());
  await act(async () => { row()?.click(); });
  await until(() => expect(front()).toBe(name));
  await settle(20);
};
const front = () => root.querySelector('.tabs .tab[data-on="true"]')?.getAttribute("title");
const editor = () => { const el = root.querySelector<HTMLElement>(".cm-editor"), v = el && EditorView.findFromDOM(el); if (!v) throw new Error("no editor"); return v; };
const type = async (from: string, to: string) => { const v = editor(), at = v.state.doc.toString().indexOf(from); if (at < 0) throw new Error(`no ${from}`); await act(async () => { v.dispatch({ changes: { from: at, to: at + from.length, insert: to }, userEvent: "input.type" }); }); };
const caret = async (line: number, to = line) => { await act(async () => { const { doc } = editor().state; editor().dispatch({ selection: { anchor: doc.line(line).from, head: to === line ? doc.line(line).from : doc.line(to).to } }); }); await settle(); };
const key = async (init: KeyboardEventInit, on: EventTarget = window) => { const e = new KeyboardEvent("keydown", { cancelable: true, bubbles: true, ...init }); await act(async () => { on.dispatchEvent(e); }); await settle(10); return e; };
const save = async () => { await key({ key: "s", ctrlKey: true }); await settle(60); };
const shortcut = () => key({ code: "KeyJ", key: "∆", shiftKey: true, altKey: true });
const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, " ").trim() ?? "";
const press = async (el: Element | null | undefined, what = "it") => { if (!el) throw new Error(`nothing to press for ${what}`); await act(async () => { (el as HTMLElement).click(); }); await settle(30); };
const button = (label: string, from: ParentNode = document) => [...from.querySelectorAll<HTMLElement>("button")].find((b) => (b.querySelector(".t")?.textContent ?? text(b)) === label || b.getAttribute("aria-label") === label);
const chip = () => root.querySelector<HTMLElement>(".ed-task"), panel = () => root.querySelector<HTMLElement>(".qo[role=dialog]"), card = () => document.querySelector<HTMLElement>(".tk-card");
const options = () => [...(panel()?.querySelectorAll('[role="option"]') ?? [])].map(text), chosen = () => text(panel()?.querySelector('[aria-selected="true"]'));
const more = async () => { await press(root.querySelector('[aria-label="More"]')); return [...document.querySelectorAll('[role="menuitem"] .t')].map((r) => r.textContent ?? ""); };
const kept = (): Kept => readKept(mocks.kept.get(tasksKey(mocks.context as never)));
const places = (id: string) => (kept().tasks.find((t) => t.id === id)?.places ?? []).map((p) => `${p.path} ${p.name ?? "-"} ${p.line}-${p.to}`).sort();
const lines = () => [...root.querySelectorAll<HTMLElement>(".cm-tasks .cm-task")];
const hand = (id = "tsk_price", title = "Fix price") => mocks.kept.set(tasksKey(mocks.context as never), { v: 1, now: { id, title }, tasks: [] });
const written = async (to = "item.price * 2") => { hand(); await mount(); await open("shop.py"); await type("item.price", to); await save(); await until(() => expect(places("tsk_price")).toHaveLength(1)); };

beforeEach(() => {
  localStorage.clear(); kinMoves.reset();
  disk = { "shop.py": PY, "other.py": "def other(x):\n    return x + one\n", ".env": "KEY=abc\n" }; mtime = 1;
  tasks = [task("tsk_names", "Tidy names", "todo"), task("tsk_price", "Fix price", "doing"), task("tsk_old", "Old one", "done")]; offers = true;
  mocks.heard.clear(); mocks.kept.clear(); mocks.context.workspace = "ws-a"; delete mocks.context.project; delete mocks.view.params;
  for (const f of [mocks.toast, mocks.toastError, mocks.openView, mocks.cap, mocks.call, mocks.send, mocks.get]) f.mockReset();
  const rel = (p: string) => p.replace(/^.*\//, ""), gone = () => Object.assign(new Error("not found"), { code: "not_found" });
  mocks.list.mockImplementation(async () => Object.keys(disk).map((name) => ({ name, kind: "file" })));
  mocks.stat.mockImplementation(async (p: string) => { if (!(rel(p) in disk)) throw gone(); return { kind: "file", size: 1, mtime }; });
  mocks.read.mockImplementation(async (p: string) => { const t = disk[rel(p)]; if (t === undefined) throw gone(); return t; });
  mocks.write.mockImplementation(async (p: string, t: string) => { disk[rel(p)] = t; mtime++; });
  mocks.get.mockImplementation(async (k: string) => mocks.kept.get(k) ?? null);
  mocks.cap.mockImplementation(async (cap: string, op: string) => (cap === "actions.invoke" && op === "list" ? { actions: offers ? [{ id: "teamboard.tasks.list.v1" }] : [] } : {}));
  mocks.call.mockImplementation(async (id: string) => { if (id !== "teamboard.tasks.list.v1") throw new Error("no such action"); return { board: { columns }, tasks }; });
});
afterEach(async () => { await unmount(); });

describe("off", () => {
  it("no trace, no key and no calls; and gone at once when it is switched off", async () => {
    hand();
    await mount({}); await open("shop.py"); await type("item.price", "1"); await save(); await caret(1, 2);
    expect(root.querySelector(".cm-tasks, .ed-task")).toBeNull();
    expect((await shortcut()).defaultPrevented).toBe(false);
    expect((await more()).join()).not.toMatch(/task/i);
    expect(text(root.querySelector(".sel-actions"))).not.toMatch(/task/i);
    expect(mocks.get.mock.calls.some(([k]) => String(k).startsWith("editor.tasks"))).toBe(false);
    expect(mocks.call).not.toHaveBeenCalled();
    expect(kept().tasks).toEqual([]);
    mocks.settings = { labsTask: true }; await say("settings", mocks.settings);
    await until(() => expect(text(chip())).toBe("Fix price"));
    expect(root.querySelector(".cm-tasks")).not.toBeNull();
    mocks.settings = {}; await say("settings", mocks.settings); await settle(20);
    expect(root.querySelector(".cm-tasks, .ed-task")).toBeNull();
  });
});

describe("choosing a task", () => {
  it("lists the open tasks, those under way first, and takes one in hand with the keyboard", async () => {
    await mount(); await open("shop.py");
    expect(chip()).toBeNull();
    expect(mocks.call).not.toHaveBeenCalled(); // nothing is asked of the Board before it is needed
    expect(await more()).toContain("Work on a task…");
    await press(button("Work on a task…"));
    await until(() => expect(options()).toEqual(["Fix priceDoing", "Tidy namesTo do"]));
    const field = panel()?.querySelector("input") as HTMLInputElement;
    expect(document.activeElement).toBe(field);
    await key({ key: "ArrowDown" }, field);
    expect(chosen()).toBe("Tidy namesTo do");
    expect(field.getAttribute("aria-activedescendant")).toBe(panel()?.querySelector('[aria-selected="true"]')?.id);
    await key({ key: "Enter" }, field);
    expect(panel()).toBeNull();
    expect(text(chip())).toBe("Tidy names");
    expect(chip()?.title).toBe("Tidy names");
    await until(() => expect(kept().now).toEqual({ id: "tsk_names", title: "Tidy names" }));
  });
  it("finds by typing, closes on Escape, and makes a new one through Mini's hand-off", async () => {
    await mount(); await open("shop.py");
    expect((await shortcut()).defaultPrevented).toBe(true);
    await until(() => expect(options()).toHaveLength(2));
    const field = () => panel()?.querySelector("input") as HTMLInputElement;
    const write = async (q: string) => { await act(async () => { field().value = q; field().dispatchEvent(new Event("input", { bubbles: true })); }); };
    await write("names"); expect(options()).toEqual(["Tidy namesTo do", "Make a new task: names"]);
    await write("Tidy  NAMES"); expect(options()).toEqual(["Tidy namesTo do"]);
    await key({ key: "Escape" }, field()); expect(panel()).toBeNull();
    await shortcut(); await until(() => expect(options()).toHaveLength(2));
    await write("Round it"); expect(options()).toEqual(["Make a new task: Round it"]);
    mocks.send.mockResolvedValueOnce({ ok: false, handler: null, status: "cancelled" });
    await key({ key: "Enter" }, field());
    expect(panel()).not.toBeNull(); expect(chip()).toBeNull();
    mocks.send.mockResolvedValueOnce({ ok: true, handler: "dev.mini.teamboard", status: "ok", output: { task: { id: "tsk_new", title: "Round it" } } });
    await key({ key: "Enter" }, field());
    expect(mocks.send).toHaveBeenLastCalledWith({ intent: "create.task", data: { title: "Round it" } });
    expect(text(chip())).toBe("Round it"); expect(panel()).toBeNull();
  });
  it("says in one sentence why there is nothing to pick, and what to do", async () => {
    offers = false;
    await mount(); await shortcut();
    await until(() => expect(text(panel())).toContain("Board is not here to ask for its tasks.Add it in the Library, or turn it on there, then try again."));
    expect(mocks.call).not.toHaveBeenCalled();
    offers = true; tasks = [];
    await press(button("Try again"));
    await until(() => expect(text(panel())).toContain("There are no open tasks on this board. Type a title to make one."));
    expect(panel()?.querySelector('[role="status"]')?.textContent).toContain("There are no open tasks"); // read out too
    mocks.call.mockRejectedValueOnce(new Error("offline"));
    await key({ key: "Escape" }, panel()?.querySelector("input") as Element); await shortcut();
    await until(() => expect(text(panel())).toContain("Board did not say which tasks there are."));
  });
  it("its key is in the list of keys, and nothing else there has it", () => {
    expect(CODING_KEYS.filter((r) => r.keys === TASK_KEY)).toHaveLength(1);
    for (const [, rows] of EDIT_KEYS) for (const r of rows) expect(`${r.keys} ${r.mac ?? ""}`.split(" ")).not.toContain(TASK_KEY);
  });
});

describe("it fills itself", () => {
  it("a save keeps the changed lines, draws their mark, and says how many in the chip's menu", async () => {
    await written();
    expect(places("tsk_price")).toEqual(["shop.py price_of 4-4"]);
    expect(JSON.stringify([...mocks.kept.entries()].filter(([k]) => k.startsWith("editor.tasks")))).not.toContain("item");
    await until(() => expect(lines()).toHaveLength(1));
    expect(lines()[0]?.title).toBe("“Fix price”, price_of\nPress to see the task.");
    expect(lines()[0]?.querySelector("i")?.dataset.peerHue).toMatch(/^[0-7]$/);
    expect(chip()?.querySelector(".tk-pulse")).not.toBeNull();
    await press(chip());
    expect(text(document.querySelector(".tk-head"))).toBe("Fix priceDoing. 1 place in 1 file");
    expect([...document.querySelectorAll('[role="menuitem"] .t')].map((x) => x.textContent)).toEqual(["Show its code", "Open on Board", "Change task…", "Stop working on it"]);
    await press(button("Open on Board"));
    expect(mocks.openView).toHaveBeenCalledWith({ app: "dev.mini.teamboard", view: "main", params: { task: "tsk_price" } });
    await press(chip()); await press(button("Stop working on it"));
    await until(() => expect(kept().now).toBeUndefined());
    expect(places("tsk_price")).toHaveLength(1);
  });
  it("the mark stays with its lines while the person types above them", async () => {
    await written();
    await type("import math", "import math\nimport os\nimport sys"); await settle(400);
    await caret(6);
    const at = () => editor().state.doc.lineAt(editor().posAtDOM(editor().contentDOM.querySelectorAll(".cm-line")[5] as Element)).text;
    expect(at()).toBe("    net = item.price * 2");
    await press(lines()[0]?.querySelector("i"));
    expect(text(card())).toContain("price_of, line 6");
  });
  it("not for a file that may hold secrets, nor for what came from the disk", async () => {
    hand(); await mount(); await open(".env"); await type("abc", "abcd"); await save();
    expect(disk[".env"]).toBe("KEY=abcd\n");
    await open("shop.py");
    disk["shop.py"] = PY.replace("first = item.name", "first = 'agent'"); mtime++;
    await say("visibility", true); await until(() => expect(editor().state.doc.toString()).toContain("agent"));
    await type("item.price", "7"); await save();
    await until(() => expect(places("tsk_price")).toEqual(["shop.py price_of 4-4"]));
  });
  it("nor for what Replace in every file put there", async () => {
    hand(); await mount(); await open("shop.py");
    await act(async () => { const v = editor(), at = v.state.doc.toString().indexOf("first = "); v.dispatch({ changes: { from: at, to: at + 5, insert: "whole" }, userEvent: "input.replace.all" }); });
    await type("item.price", "7"); await save();
    await until(() => expect(places("tsk_price")).toEqual(["shop.py price_of 4-4"]));
    await type("item.name", "item.title"); await save(); // on the replaced line, by the person
    await until(() => expect(places("tsk_price")).toEqual(["shop.py name_of 8-8", "shop.py price_of 4-4"]));
  });
  it("another pane's places stay, and a rename is followed", async () => {
    await written();
    const k = kept(), t = k.tasks[0];
    mocks.kept.set(tasksKey(mocks.context as never), { ...k, tasks: [{ ...t, places: [...(t?.places ?? []), { ...t?.places[0], id: "zz", path: "other.py" }] }] });
    await type("return net", "return net + 1"); await save();
    await until(() => expect(places("tsk_price")).toEqual(["other.py price_of 4-4", "shop.py price_of 4-5"]));
    await act(async () => { kinMoves.push({ workspace: "ws-a", from: "other.py", to: "more.py" }); }); await settle(700);
    await until(() => expect(places("tsk_price")[0]).toBe("more.py price_of 4-4"));
  });
  it("done on the Board: no mark, and the chip says so first", async () => {
    await written();
    tasks = tasks.map((t) => (t.id === "tsk_price" ? task(t.id, "Fix the price", "done") : t));
    await settle(1100); await say("visibility", true);
    await until(() => expect(text(chip())).toBe("Fix the price"));
    expect(lines()).toHaveLength(0);
    await press(chip());
    expect(text(document.querySelector(".tk-head"))).toContain("Done on the Board. 1 place in 1 file");
    expect(document.querySelector('[role="menuitem"] .t')?.textContent).toBe("Stop working on it");
  });
  it("another board has its own", async () => {
    await written();
    mocks.context.project = "p2"; await say("context", { ...mocks.context });
    await until(() => expect(chip()).toBeNull());
    delete mocks.context.project; await say("context", { ...mocks.context });
    await until(() => expect(text(chip())).toBe("Fix price"));
  });
});

describe("by hand", () => {
  it("adds the selected lines to the task in hand, once", async () => {
    hand(); await mount(); await open("shop.py"); await caret(7, 9);
    const add = () => button("Add to the task", root.querySelector(".sel-actions") as Element);
    await press(add());
    await until(() => expect(places("tsk_price")).toEqual(["shop.py name_of 7-9"]));
    expect(mocks.toast).toHaveBeenLastCalledWith("Added lines 7–9 to “Fix price”");
    await caret(8, 9); await press(add());
    expect(mocks.toast).toHaveBeenLastCalledWith("These lines are already in “Fix price”");
    expect(await more()).toContain("Add to the task");
  });
  it("without one in hand it asks which, and takes none in hand", async () => {
    await mount(); await open("shop.py"); await caret(7, 9);
    await press(button("Add to a task…", root.querySelector(".sel-actions") as Element));
    expect(panel()?.getAttribute("aria-label")).toBe("Add lines 7–9 to a task");
    await until(() => expect(options()).toHaveLength(2));
    await key({ key: "Enter" }, panel()?.querySelector("input") as Element);
    await until(() => expect(places("tsk_price")).toEqual(["shop.py name_of 7-9"]));
    expect(kept().now).toBeUndefined();
  });
});

describe("back to it", () => {
  const two = async () => {
    await written();
    await open("other.py"); await type("one", "two"); await save();
    await until(() => expect(places("tsk_price")).toHaveLength(2));
    await press(chip()); await press(button("Stop working on it")); await settle(700);
  };
  it("a line says which task it was for, and its card goes on to the next place", async () => {
    await two(); await caret(1);
    expect(chip()).toBeNull();
    await caret(2);
    expect(text(chip())).toBe("Fix price");
    expect(chip()?.classList.contains("from")).toBe(true);
    expect(chip()?.title).toBe("This line is from “Fix price”");
    await press(chip());
    expect(text(card())).toMatch(/^Fix priceDoingother, line 2Kept today .*, on this deviceTake this place offNext placeOpen on Board$/);
    await press(button("Next place", card() as Element));
    await until(() => expect(front()).toBe("shop.py"));
    await until(() => expect(editor().state.doc.lineAt(editor().state.selection.main.head).number).toBe(4));
    expect(root.querySelector(".cm-place-lit")).not.toBeNull();
  });
  it("a place is taken off, and put back", async () => {
    await written();
    await until(() => expect(lines()).toHaveLength(1));
    await press(lines()[0]?.querySelector("i"));
    await press(button("Take this place off", card() as Element));
    expect(card()).toBeNull(); expect(lines()).toHaveLength(0);
    expect(mocks.toast).toHaveBeenLastCalledWith("Taken off “Fix price”", "Put it back");
    await say("command", { name: "toast.action", args: { action: "Put it back" } });
    expect(lines()).toHaveLength(1);
    await until(() => expect(places("tsk_price")).toHaveLength(1));
  });
  it("Show its code lists every place as it reads now, and the keyboard goes there", async () => {
    await two();
    disk["shop.py"] = `# new\n${disk["shop.py"]}`;
    mocks.kept.set("x", 0);
    await unmount(); mocks.view.params = { taskCode: { id: "tsk_price", title: "Fix price", more: 1 } };
    await mount();
    await until(() => expect(options()).toEqual(["other, line 2return x + two", "price_of, line 5net = item.price * 2"]));
    expect(panel()?.getAttribute("aria-label")).toBe("The code of Fix price");
    expect(text(panel()?.querySelector(".fif-status"))).toBe("2 places in 2 files, on this device");
    expect(chip()).toBeNull(); // asking to see it does not take it in hand
    const list = panel()?.querySelector('[role="listbox"]') as HTMLElement;
    expect(document.activeElement).toBe(list);
    await key({ key: "ArrowDown" }, list); await key({ key: "Enter" }, list);
    await until(() => expect(front()).toBe("shop.py"));
    await until(() => expect(editor().state.doc.lineAt(editor().state.selection.main.head).number).toBe(5));
    expect(panel()).toBeNull();
  });
  it("says what changed since and what was deleted, and lets go of it", async () => {
    await two(); await unmount();
    delete disk["other.py"]; disk["shop.py"] = "def price_of(item):\n    pass\n\nx = 1\n";
    mocks.view.params = { taskCode: { id: "tsk_price", title: "Fix price" } };
    await mount();
    await until(() => expect(options()).toHaveLength(2));
    expect(options()[1]).toBe("price_of, line 4Changed since");
    expect(text(panel())).toContain("other.pyDeleted");
    const list = () => panel()?.querySelector('[role="listbox"]') as HTMLElement;
    await key({ key: "Enter" }, list()); expect(panel()).not.toBeNull(); // nowhere to go
    await press(button("Take this file off")); await until(() => expect(options()).toHaveLength(1));
    await key({ key: "Enter" }, list());
    await until(() => expect(front()).toBe("shop.py"));
    expect(mocks.toast).toHaveBeenLastCalledWith("Those lines changed since. This is price_of, where they were.");
    await until(() => expect(editor().state.doc.lineAt(editor().state.selection.main.head).number).toBe(1));
  });
  it("an empty list says what to do, and Work on this takes the task in hand", async () => {
    mocks.view.params = { taskCode: { id: "tsk_names", title: "Tidy names" } };
    await mount();
    await until(() => expect(text(panel())).toContain("No code is kept for this task on this device"));
    await press(button("Work on this"));
    expect(panel()).toBeNull(); expect(text(chip())).toBe("Tidy names");
  });
  it("a restart does not open the list again", async () => {
    mocks.view.instance = "i1"; mocks.view.params = { taskCode: { id: "tsk_names", title: "Tidy names" } };
    await mount(); await until(() => expect(panel()).not.toBeNull()); await settle(1000);
    await unmount(); await mount(); await settle(200);
    expect(panel()).toBeNull();
    delete mocks.view.instance;
  });
  it("with the storage taken back, all of it waits", async () => {
    await written();
    await say("access", { lost: ["storage.kv"], back: [] }); await settle(20);
    if (!root.querySelector("[data-access-taken]")) throw new Error("the word was not heard");
    expect(chip()).toBeNull(); expect(lines()).toHaveLength(0);
  });
});
