// @vitest-environment happy-dom
// The story of a line (Labs, `labsLineStory`), and a commit that names its task (`labsTask` with `labsCommit`), through the app over a
// real git folder (gitHost.ts), with a Board, a Notes and a Schedule that answer.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { CODING_KEYS } from "../src/keys/coding";
import { EDIT_KEYS } from "../src/keys/list";
import { STORY_KEY } from "../src/linestory/useStory";
import { tasksKey } from "../src/tasks/model";
import { gitHost, refusal } from "./gitHost";

const mocks = vi.hoisted(() => ({
  host: null as unknown as ReturnType<typeof import("./gitHost").gitHost>, toast: vi.fn(), toastError: vi.fn(), openView: vi.fn(), call: vi.fn(), cap: vi.fn(), move: vi.fn(),
  settings: {} as Record<string, unknown>, heard: new Map<string, Set<(v: unknown) => void>>(), kept: new Map<string, unknown>(), context: { workspace: "ws" } as Record<string, string>, copied: [] as string[],
}));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/kit/src/copyText", async (original) => ({ ...(await original<object>()), copyText: async (t: string) => { mocks.copied.push(t); return true; } }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  get fs() { return mocks.host.fs; }, get git() { return { ...mocks.host.git, stage: async (o: { paths: string[] }) => { mocks.host.run("add", "--", ...o.paths); }, commit: async (o: { message: string }) => { mocks.host.run("commit", "-qam", o.message); return { short: "f00ba12" }; } }; },
  context: mocks.context, handle: () => () => {}, view: {}, intents: { send: vi.fn() }, cap: mocks.cap, call: mocks.call, invokeOrWait: mocks.move,
  ui: { setTitle: () => {}, toast: mocks.toast, toastError: mocks.toastError, openView: mocks.openView },
  kv: { get: async (k: string) => mocks.kept.get(k), set: async (k: string, v: unknown) => { mocks.kept.set(k, JSON.parse(JSON.stringify(v))); }, delete: async (k: string) => { mocks.kept.delete(k); }, list: async () => [] },
  get settings() { return mocks.settings; },
  on: (name: string, fn: (v: unknown) => void) => { const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
} }));
// happy-dom reports a selection change in the middle of a CodeMirror update; browsers do it afterwards (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));
vi.setConfig({ testTimeout: 40_000 });

const ASHA = ["Asha Rao", "asha@x"] as const, MAYA = ["Maya L", "maya@x"] as const;
const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
let root: HTMLDivElement, tasks: { id: string; title: string; columnId: string }[], board: Record<string, unknown>, notes: unknown, events: unknown, offers: string[];
const h = () => mocks.host;
const settle = async (ms = 0) => { await act(async () => { await new Promise((r) => { setTimeout(r, ms); }); }); };
const until = (fn: () => void) => vi.waitFor(async () => { await settle(10); fn(); }, { timeout: 8_000 });
const say = async (name: string, v: unknown) => { await act(async () => { for (const fn of [...(mocks.heard.get(name) ?? [])]) fn(v); }); await settle(); };
const mount = async (settings: Record<string, unknown> = { labsLineStory: true }) => { mocks.settings = settings; root = document.createElement("div"); document.body.append(root); await act(async () => { render(<App />, root); }); await settle(30); };
const front = () => root.querySelector('.tabs .tab[data-on="true"]')?.getAttribute("title");
const open = async (name: string) => {
  const row = () => root.querySelector<HTMLElement>(`.trow[title="${name}"]`);
  await until(() => expect(row()).not.toBeNull());
  await act(async () => { row()?.click(); });
  await until(() => expect(front()).toBe(name));
  await settle(20);
};
const editor = () => { const el = root.querySelector<HTMLElement>(".cm-editor"), v = el && EditorView.findFromDOM(el); if (!v) throw new Error("no editor"); return v; };
const caret = async (line: number) => { await act(async () => { const { doc } = editor().state; editor().dispatch({ selection: { anchor: doc.line(line).to } }); editor().coordsAtPos = () => ({ left: 100, right: 101, top: 200, bottom: 220 }); }); await settle(); };
const type = async (from: string, to: string) => { const v = editor(), at = v.state.doc.toString().indexOf(from); await act(async () => { v.dispatch({ changes: { from: at, to: at + from.length, insert: to }, userEvent: "input.type" }); }); };
const key = async (init: KeyboardEventInit, on: EventTarget = window) => { const e = new KeyboardEvent("keydown", { cancelable: true, bubbles: true, ...init }); await act(async () => { on.dispatchEvent(e); }); await settle(10); return e; };
const chord = () => key({ code: "KeyW", key: "„", shiftKey: true, altKey: true });
const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, " ").trim() ?? "";
const press = async (el: Element | null | undefined, what = "it") => { if (!el) throw new Error(`nothing to press for ${what}`); await act(async () => { (el as HTMLElement).click(); }); await settle(30); };
const card = () => document.querySelector<HTMLElement>(".ls"), title = () => text(card()?.querySelector("h2")), who = () => text(card()?.querySelector(".ls-who"));
const button = (label: string, from: ParentNode = document) => [...from.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find((b) => (b.querySelector(".t")?.textContent ?? text(b)).startsWith(label) || b.getAttribute("aria-label") === label);
const parts = () => [...(card()?.querySelectorAll(".ls-rows") ?? [])].map((s) => `${s.getAttribute("aria-label")}: ${[...s.querySelectorAll(".ls-row")].map(text).join(" | ")}`);
const quiet = () => until(() => { expect(title()).not.toBe("Looking…"); expect(card()?.querySelector(".ls-wait")).toBeNull(); });
const story = async (line: number) => { await caret(line); await chord(); await until(() => expect(card()).not.toBeNull()); await quiet(); };
const asked = (id: string) => mocks.call.mock.calls.filter(([a]) => a === id);
const local = (at: number) => { const d = new Date(at - new Date(at).getTimezoneOffset() * 60_000); return d.toISOString().slice(0, 16); };

beforeEach(() => {
  localStorage.clear(); mocks.heard.clear(); mocks.kept.clear(); mocks.copied.length = 0; for (const k of ["account", "project"]) delete mocks.context[k]; mocks.context.workspace = "ws";
  for (const f of [mocks.toast, mocks.toastError, mocks.openView, mocks.call, mocks.cap, mocks.move]) f.mockReset();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  offers = ["teamboard.tasks.list.v1", "teamboard.task.update.v1", "notes.about.v1", "schedule.events.list.v1"]; board = {};
  tasks = [{ id: "tsk_price", title: "Fix the price table", columnId: "doing" }, { id: "tsk_plan", title: "Print the plan", columnId: "todo" }];
  notes = { sections: [] }; events = { events: [] };
  mocks.cap.mockImplementation(async (c: string, op: string) => (c === "actions.invoke" && op === "list" ? { actions: offers.map((id) => ({ id })) } : {}));
  mocks.call.mockImplementation(async (id: string) => {
    const a = { "teamboard.tasks.list.v1": { board: { columns, ...board }, tasks }, "notes.about.v1": notes, "schedule.events.list.v1": events }[id];
    if (a instanceof Error) throw a;
    return a;
  });
  mocks.move.mockImplementation(async (_id: string, { id, column }: { id: string; column: string }) => { tasks = tasks.map((t) => (t.id === id ? { ...t, columnId: column } : t)); return { status: "ok", output: {} }; });
  mocks.host = gitHost();
  h().run("init", "-q", "-b", "main"); h().run("config", "user.name", ASHA[0]); h().run("config", "user.email", ASHA[1]);
  h().put("old.ts", "// Prices\nconst tax = 5;\nconst gap = minutes(10);\nexport { tax, gap };\n");
  h().commitBy(...MAYA, "Start with a gap", 24 * 40);
  h().put("old.ts", "// Prices\nconst tax = 5;\nconst gap = minutes(20);\nexport { tax, gap };\n");
  h().commitBy(...MAYA, "Leave more time\n\nBoats are slow.\nReally slow.\nEspecially\nin spring.\n\nTask: fix the PRICE table", 24 * 21);
  h().run("mv", "old.ts", "price.ts");
  h().commitBy(...MAYA, "Call it what it is", 24 * 14);
  h().put("price.ts", "// Prices\nconst tax = 7;\nconst gap = minutes(20);\nexport { tax, gap };\n");
  h().commitBy(...ASHA, "Raise the tax\n\nTask: Ask the council", 5);
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); await settle(10); mocks.host.end(); vi.unstubAllGlobals(); });

describe("the card", () => {
  it("off: no key, nothing in More, and nothing is asked; its key is in no other row and is listed once it is on", async () => {
    await mount({}); await open("price.ts"); await caret(3);
    expect((await chord()).defaultPrevented).toBe(false);
    await press(root.querySelector('[aria-label="More"]'));
    expect(button("Why is this line here?")).toBeUndefined();
    expect(h().asked.filter((a) => /blame|info/.test(a))).toEqual([]);
    expect(EDIT_KEYS.flatMap(([, r]) => r).flatMap((r) => `${r.keys} ${r.mac ?? ""}`.split(" "))).not.toContain(STORY_KEY);
    expect(CODING_KEYS.filter((r) => r.keys === STORY_KEY)).toHaveLength(1);
  });

  it("tells the commit, its task by title, and the rest of the message, for a file that was renamed since", async () => {
    await mount(); await open("price.ts"); await story(3);
    expect(title()).toBe("Leave more time");
    expect(who()).toBe("Maya L, 3 weeks ago, in old.ts");
    expect(card()?.querySelector(".ls-who")?.getAttribute("title")).toMatch(/\d{4}/);
    expect(card()?.querySelector(".ls-body p")?.textContent).toBe("Boats are slow.\nReally slow.\nEspecially\nin spring.");
    expect(parts()).toEqual(["Task: Fix the price tableDoing"]);
    const more = button("More", card() as HTMLElement);
    expect(more?.getAttribute("aria-expanded")).toBe("false");
    await press(more);
    expect(card()?.querySelector(".ls-body p")?.hasAttribute("data-all")).toBe(true);
    // Only this line was asked about, and nobody's schedule for a commit by somebody else.
    expect(h().asked.filter((a) => a.startsWith("blame"))).toEqual(["blame price.ts:3"]);
    expect(asked("schedule.events.list.v1")).toEqual([]);
    await press(button("Fix the price table", card() as HTMLElement));
    expect(mocks.openView).toHaveBeenCalledWith({ app: "dev.mini.teamboard", view: "main", params: { task: "tsk_price" } });
    expect(card()).toBeNull();
  });

  it("goes back a change at a time, to where the line began, and returns; the keyboard stays in the card", async () => {
    await mount(); await open("price.ts"); await story(3);
    expect(document.activeElement?.tagName).toBe("H2");
    const older = () => button("Before this change", card() as HTMLElement);
    await until(() => expect(older()?.getAttribute("aria-disabled")).toBeNull());
    older()?.focus();
    await press(older()); await until(() => expect(title()).toBe("Start with a gap")); await quiet();
    await until(() => expect(text(card())).toContain("This line began here"));
    expect(older()).toBeUndefined();
    expect(card()?.querySelector("h2")?.getAttribute("data-turned")).toBe("older");
    expect(document.activeElement).toBe(button("Back", card() as HTMLElement));
    expect(parts()).toEqual([]);
    await press(button("Back", card() as HTMLElement));
    expect([title(), !!button("Back", card() as HTMLElement), !!older()]).toEqual(["Leave more time", false, true]);
    expect(document.activeElement).toBe(older());
    await key({ key: "Escape" }, document.activeElement ?? document);
    await until(() => expect(card()).toBeNull());
  });

  it("your own commit: a task the Board does not have in plain words, the meeting before it, and a private one without its title", async () => {
    const end = Date.now() - 5.5 * 3_600_000;
    events = { events: [{ title: "Harbour review", start: local(end - 3_600_000), end: local(end) }, { title: "Doctor", private: true, start: local(end - 5_400_000), end: local(end - 3_600_000) }] };
    await mount(); await open("price.ts"); await story(2);
    expect([title(), who()]).toEqual(["Raise the tax", "Asha Rao, 5 hours ago"]);
    const [task, day] = parts();
    expect(task).toBe("Task: Ask the council");
    expect(button("Ask the council", card() as HTMLElement)).toBeUndefined();
    expect(day).toMatch(/^Before it, that day: After Harbour review, .* \| After a private event, /);
    expect(text(card())).not.toContain("Doctor");
    await press(button("Copy the story"));
    const copied = mocks.copied[0]?.split("\n") ?? [];
    expect(copied.slice(0, 2)).toEqual(["price.ts, line 2", "Raise the tax"]);
    expect(copied[2]).toMatch(/^Asha Rao, .* \([0-9a-f]{7,}\), for Ask the council$/);
    expect(copied).toHaveLength(3);
  });

  it("edits above the line that are not saved do not move the story to another line, and a new line is being written now", async () => {
    await mount(); await open("price.ts");
    await type("// Prices", "// Prices\n// in euros");
    await story(4);
    expect(title()).toBe("Leave more time");
    await key({ key: "Escape" }, document.activeElement ?? document); await until(() => expect(card()).toBeNull());
    await story(2);
    expect([title(), who()]).toEqual(["You are writing this now", "The file has edits that are not saved."]);
    expect([button("Before this change", card() as HTMLElement), button("Show the change", card() as HTMLElement)]).toEqual([undefined, undefined]);
    expect(h().asked.filter((a) => a.startsWith("blame"))).toEqual(["blame price.ts:4 typed", "blame price.ts:2 typed"]);
    expect(h().text("price.ts")).not.toContain("euros");
  });

  it("notes that keep the line, found where their code is now, three at most", async () => {
    const at = (line: number, to: number, code?: string) => [{ line, to, ...(code ? { text: code } : {}) }];
    notes = { sections: [{ notes: [
      { id: "n_moved", title: "Gaps", code: at(12, 12, "const gap = minutes(20);") }, { id: "n_other", title: "Tax", code: at(3, 3, "const tax = 7;") }, { id: "n_line", title: "To check", code: at(3, 3) },
      { id: "n_gone", title: "Gone", code: at(3, 3, "nothing like it at all") }, { id: "n_a", title: "A", code: at(1, 4) }, { id: "n_b", title: "B", code: at(2, 3) },
    ] }] };
    await mount(); await open("price.ts"); await story(3);
    expect(parts()).toContain("Notes: Gaps | To check | A");
    expect(asked("notes.about.v1")).toEqual([["notes.about.v1", { path: "price.ts", code: true }]]);
    await press(button("Gaps", card() as HTMLElement));
    expect(mocks.openView).toHaveBeenCalledWith({ app: "dev.mini.notes", view: "main", params: { noteId: "n_moved" } });
  });

  it("each row does without the others: apps that are not there, or fail, leave no row and no word", async () => {
    offers = [];
    await mount(); await open("price.ts"); await story(2);
    expect([title(), parts()]).toEqual(["Raise the tax", ["Task: Ask the council"]]);
    expect(mocks.call).not.toHaveBeenCalled();
    await key({ key: "Escape" }, document.activeElement ?? document); await until(() => expect(card()).toBeNull());
    offers = ["teamboard.tasks.list.v1", "notes.about.v1", "schedule.events.list.v1"];
    notes = events = refusal("internal", "no"); mocks.call.mockRejectedValue(refusal("internal", "no"));
    await story(3);
    expect([title(), parts()]).toEqual(["Leave more time", ["Task: fix the PRICE table"]]);
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  it("a file git does not know, and a folder without git: one sentence, and the notes all the same", async () => {
    notes = { sections: [{ notes: [{ id: "n1", title: "Kept", code: [{ line: 1, to: 1 }] }] }] };
    h().put("new.ts", "one\ntwo\n");
    await mount(); await open("new.ts"); await story(1);
    expect([title(), who(), parts()]).toEqual(["No history", "This file is not in git yet, so its lines have no history.", ["Notes: Kept"]]);
    expect(card()?.querySelector(".ls-foot")).toBeNull();
    await key({ key: "Escape" }, document.activeElement ?? document); await until(() => expect(card()).toBeNull());
    await story(3);
    expect(who()).toBe("This is the empty end of the file. Put the caret on another line.");
    await key({ key: "Escape" }, document.activeElement ?? document); await until(() => expect(card()).toBeNull());
    h().refused.error = refusal("not_found", "not inside a git repository", { reason: "not_a_repository" });
    await story(1);
    expect(who()).toBe("This folder is not kept in git, so its lines have no history.");
  });

  it("shows the change that commit made, at the line, and comes back to the card", async () => {
    await mount(); await open("price.ts"); await story(3);
    await press(button("Show the change"));
    const over = () => root.querySelector<HTMLElement>(".rv");
    await until(() => expect(over()?.querySelector(".dr.add .tx")).toBeTruthy());
    expect([...(over()?.querySelectorAll(".dr.add .tx, .dr.del .tx") ?? [])].map(text)).toEqual(["const gap = minutes(10);", "const gap = minutes(20);"]);
    expect(text(over()?.querySelector(".dr[data-at] .tx"))).toBe("const gap = minutes(20);");
    expect(card()).toBeNull();
    // The key does nothing while the text is covered.
    expect((await chord()).defaultPrevented).toBe(false);
    await key({ key: "Escape" }, over() ?? document);
    await until(() => expect(title()).toBe("Leave more time"));
  });

  it("from More; gone with another file in front, and with the switch", async () => {
    await mount(); await open("price.ts"); await caret(3);
    await press(root.querySelector('[aria-label="More"]')); expect(button("Why is this line here?")?.querySelector("svg")).toBeTruthy(); await press(button("Why is this line here?"));
    await until(() => expect(title()).toBe("Leave more time"));
    mocks.settings = {}; await say("settings", mocks.settings);
    expect(card()).toBeNull();
  });
});

describe("a commit that names its task", () => {
  const ON = { labsLineStory: true, labsTask: true, labsCommit: true };
  const hand = () => mocks.kept.set(tasksKey(mocks.context as never), { v: 1, now: { id: "tsk_price", title: "Fix the price table" }, tasks: [] });
  const line = () => root.querySelector<HTMLElement>(".tk-for"), offer = () => root.querySelector<HTMLElement>(".tk-after"), message = () => h().run("log", "-1", "--format=%B").trim();
  const change = async (settings: Record<string, unknown> = ON) => {
    h().put("price.ts", h().text("price.ts").replace("7", "8"));
    await mount(settings);
    await until(() => expect(text(root.querySelector(".ed-branch"))).toContain("1 changed"));
    await press(root.querySelector(".ed-branch"));
    await until(() => expect(text(root.querySelector(".gc-go .btn"))).toContain("Commit 1 file"));
  };
  const write = async (words: string) => { const box = root.querySelector<HTMLTextAreaElement>(".gc-msg"); await act(async () => { if (box) { box.value = words; box.dispatchEvent(new Event("input", { bubbles: true })); } }); };
  const commit = async (words = "Eight now") => { await write(words); await press(root.querySelector(".gc-go .btn")); await until(() => expect(text(root.querySelector(".gc-said"))).toContain("Committed 1 file")); };

  it("says which task, ends the message with it, offers to mark it done, and takes both back with Undo", async () => {
    hand(); await change();
    await until(() => expect(text(line())).toBe("For Fix the price table"));
    expect(line()?.title).toBe("The message ends with this line:\nTask: Fix the price table");
    await commit();
    expect(message()).toBe("Eight now\n\nTask: Fix the price table");
    await until(() => expect(text(offer())).toBe("For Fix the price tableMark the task done"));
    await press(button("Mark the task done", offer() as HTMLElement));
    await until(() => expect(text(offer())).toBe("Moved to Done on Board.Undo"));
    expect(mocks.move.mock.calls[0]?.slice(0, 2)).toEqual(["teamboard.task.update.v1", { id: "tsk_price", column: "done" }]);
    await until(() => expect(root.querySelector(".ed-task")).toBeNull());
    await press(button("Undo", offer() as HTMLElement));
    await until(() => expect(text(offer())).toBe("For Fix the price tableMark the task done"));
    expect(tasks[0]?.columnId).toBe("doing");
    await until(() => expect(text(root.querySelector(".ed-task"))).toBe("Fix the price table"));
  });

  it("left out, it is left out of that commit only, and nothing is offered", async () => {
    hand(); await change();
    await until(() => expect(line()).not.toBeNull());
    await press(button("Leave the task out", line() as HTMLElement));
    expect(text(line())).toContain("The task is left out of this commit");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Undo, and name the task");
    await commit();
    expect(message()).toBe("Eight now");
    await settle(50);
    expect(offer()).toBeNull();
    h().put("price.ts", h().text("price.ts").replace("8", "9"));
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await until(() => expect(text(line())).toBe("For Fix the price table"));
  });

  it("without a task in hand, or with the task lab off, the message is as it was typed", async () => {
    await change();
    expect(line()).toBeNull();
    await commit("Fix: it");
    expect(message()).toBe("Fix: it");
    expect(offer()).toBeNull();
  });

  it("no offer for a task that is done, on a board that can't be changed, or without the action", async () => {
    for (const set of [() => { tasks = [{ id: "tsk_price", title: "Fix the price table", columnId: "done" }]; }, () => { board = { readOnly: true }; }, () => { offers = ["teamboard.tasks.list.v1"]; }]) {
      const was = [tasks, board, offers] as const;
      set(); hand(); await change(); await until(() => expect(line()).not.toBeNull()); await commit(); await settle(80);
      expect(offer()).toBeNull();
      [tasks, board, offers] = [was[0], was[1], was[2]];
      await act(async () => { render(null, root); }); root.remove();
      h().put("price.ts", h().text("price.ts").replace("8", "7")); h().commit("back");
    }
  });

  it("a shared board says that others see it; one moved on since is left there", async () => {
    mocks.context.account = "acc"; mocks.context.workspace = "acc/ws";
    hand(); await change(); await until(() => expect(line()).not.toBeNull()); await commit();
    await until(() => expect(text(offer())).toContain("Others on this board will see the move."));
    await press(button("Mark the task done", offer() as HTMLElement));
    await until(() => expect(text(offer())).toContain("Moved to Done on Board, where others can see it."));
    tasks = [{ id: "tsk_price", title: "Fix the price table", columnId: "todo" }];
    await press(button("Undo", offer() as HTMLElement));
    await until(() => expect(text(offer())).toBe("The task was moved to To do since, so it was left there."));
    expect(mocks.move).toHaveBeenCalledTimes(1);
  });

  it("on a board that finishes its tasks itself, the task is opened there and never moved from here", async () => {
    board = { finishOnBoard: true };
    hand(); await change(); await until(() => expect(line()).not.toBeNull()); await commit();
    await until(() => expect(text(offer())).toBe("For Fix the price table. Mark it done on the board.Open on Board"));
    await press(button("Open on Board", offer() as HTMLElement));
    expect(mocks.openView).toHaveBeenCalledWith({ app: "dev.mini.teamboard", view: "main", params: { task: "tsk_price" } });
    expect(mocks.move).not.toHaveBeenCalled();
  });

  it("the task's list names its commits, looked at line by line, and opens one", async () => {
    hand(); h().put("price.ts", "x\n"); h().commitBy(...ASHA, "Only speaks of it\n\nSee Task: Fix the price table, and the others", 2);
    h().put("price.ts", "y\n"); h().commitBy(...ASHA, "Another\n\nTask: Fix the price table twice", 1);
    await mount(ON); await open("price.ts");
    await until(() => expect(root.querySelector(".ed-task")).not.toBeNull());
    await press(root.querySelector(".ed-task")); await press(button("Show its code"));
    const list = () => root.querySelector<HTMLElement>(".tk-list");
    await until(() => expect([...(list()?.querySelectorAll('[role="option"]') ?? [])].map((o) => o.getAttribute("aria-label"))).toEqual(["Commit, Leave more time, 3 weeks ago"]));
    expect(text(list()?.querySelector(".fif-status"))).toBe("1 commit, on this device");
    await key({ key: "Enter" }, list()?.querySelector('[role="listbox"]') as HTMLElement);
    await until(() => expect(title()).toBe("Leave more time")); await quiet();
    expect([list(), parts()]).toEqual([null, ["Task: Fix the price tableDoing"]]);
    expect(button("Before this change", card() as HTMLElement)).toBeUndefined();
  });
});
