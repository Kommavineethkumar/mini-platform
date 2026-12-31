// @vitest-environment happy-dom
// Changes since your last commit (Labs, `labsGitChanges`) through the app, over a real git folder (gitHost.ts).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { gitHost, refusal } from "./gitHost";

const mocks = vi.hoisted(() => ({
  host: null as unknown as ReturnType<typeof import("./gitHost").gitHost>,
  toast: vi.fn(), toastError: vi.fn(), send: vi.fn(), openView: vi.fn(), watched: [] as ((c: unknown[]) => void)[],
  settings: {} as Record<string, unknown>, heard: new Map<string, Set<(v: unknown) => void>>(),
}));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  get fs() { return { ...mocks.host.fs, watch: async (_p: string, fn: (c: unknown[]) => void) => { mocks.watched.push(fn); return () => {}; } }; },
  get git() { return mocks.host.git; },
  context: { workspace: "ws-git" }, handle: () => () => {}, view: {}, intents: { send: mocks.send },
  ui: { setTitle: () => {}, toast: mocks.toast, toastError: mocks.toastError, openView: mocks.openView },
  get settings() { return mocks.settings; },
  on: (name: string, fn: (v: unknown) => void) => { const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
} }));

// Every answer is a real git command, on a machine that may be busy.
vi.setConfig({ testTimeout: 40_000 });
const soon = (fn: () => unknown) => vi.waitFor(fn, { timeout: 8_000 });

const TEXT = Array.from({ length: 30 }, (_, i) => `line ${i + 1}\n`).join("");
let root: HTMLDivElement;
const say = async (name: string, v: unknown) => { await act(async () => { for (const fn of [...(mocks.heard.get(name) ?? [])]) fn(v); }); };
const on = { labsGitChanges: true };
const flip = async (settings: Record<string, unknown>) => { mocks.settings = settings; await say("settings", settings); };
const mount = async (settings: Record<string, unknown> = on) => { mocks.settings = settings; root = document.createElement("div"); document.body.appendChild(root); await act(async () => { render(<App />, root); }); };
const front = () => root.querySelector('.tabs .tab[data-on="true"]')?.getAttribute("title") ?? null;
const inFront = async (name: string) => {
  await soon(() => expect(front()).toBe(name));
  // happy-dom reports a selection change in the middle of a CodeMirror update, which a focused editor refuses.
  await act(async () => { await new Promise((r) => { requestAnimationFrame(r); }); });
  root.querySelector<HTMLElement>(".cm-content")?.blur();
};
const open = async (name: string) => {
  const row = () => root.querySelector<HTMLElement>(`.trow[title="${name}"]`);
  await soon(() => expect(row()).not.toBeNull());
  await act(async () => { row()?.click(); });
  await inFront(name);
};
const editor = () => { const el = root.querySelector<HTMLElement>(".cm-editor"); const v = el && EditorView.findFromDOM(el); if (!v) throw new Error("no editor is mounted"); return v; };
const caretLine = () => { const s = editor().state; return s.doc.lineAt(s.selection.main.head).number; };
const put = async (from: string, to: string) => { const v = editor(), at = v.state.doc.toString().indexOf(from); await act(async () => { v.dispatch({ changes: { from: at, to: at + from.length, insert: to } }); }); };
const counts = async (want: string | null) => { await soon(() => expect(root.querySelector(".ed-changes-count")?.textContent ?? null).toBe(want)); };
const press = async (el: Element | null | undefined) => { if (!el) throw new Error("nothing to press"); await act(async () => { (el as HTMLElement).click(); }); };
const key = async (init: KeyboardEventInit, on: EventTarget = window) => { const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }); await act(async () => { on.dispatchEvent(e); }); return e; };
const chord = () => key({ key: "G", code: "KeyG", altKey: true, shiftKey: true });
const panel = () => root.querySelector<HTMLElement>(".gitc");
const rows = () => [...(panel()?.querySelectorAll('[role="option"]') ?? [])].map((r) => r.getAttribute("aria-label"));
const list = () => panel()?.querySelector<HTMLElement>('[role="listbox"]') ?? null;
const named = (label: string, within: ParentNode = document) => [...within.querySelectorAll("button, [role=menuitem], [role=radio], [role=tab]")].find((b) => b.textContent?.trim().startsWith(label) || b.getAttribute("aria-label") === label);
const more = async () => { await press(root.querySelector('[aria-label="More"]')); const all = [...document.querySelectorAll('[role^="menuitem"]')].map((r) => r.textContent ?? ""); return all; };
const back = async () => { await act(async () => { window.dispatchEvent(new Event("focus")); }); };

beforeEach(() => {
  localStorage.clear(); mocks.heard.clear(); mocks.watched.length = 0;
  for (const f of [mocks.toast, mocks.toastError, mocks.send, mocks.openView]) f.mockReset();
  mocks.send.mockResolvedValue({ ok: true });
  const h = gitHost(); mocks.host = h;
  h.run("init", "-q", "-b", "main");
  h.put("a.txt", TEXT); h.put("b.txt", TEXT); h.put("gone.txt", "was here\nonce\n"); h.put(".env", "KEY=1\n"); h.put("same.txt", "x\n"); h.put(".gitignore", "ignored.txt\n"); h.put("ignored.txt", "mine\n");
  h.commit();
});
afterEach(() => { act(() => render(null, root)); root.remove(); mocks.host.end(); });
const change = () => {
  const h = mocks.host;
  h.put("a.txt", TEXT.replace("line 12\n", "line twelve\n").replace("line 25\n", ""));
  h.put("b.txt", `${TEXT}line 31\n`); h.put("new one.txt", "hello\nthere\n"); h.put(".env", "KEY=2\n"); h.remove("gone.txt");
};

it("off: git is never asked, the menu and Diff are as before, and the shortcut is left alone", async () => {
  change();
  await mount({}); await open("a.txt"); await back();
  const e = await chord();
  expect(e.defaultPrevented).toBe(false);
  expect((await more()).some((r) => /commit/i.test(r))).toBe(false);
  await press(named("Changes"));
  expect(named("Last commit")).toBeUndefined();
  expect(mocks.host.asked).toEqual([]);
  expect(root.querySelector(".cm-changes")).toBeNull();
});

it("lists what changed in words with counts and the branch, moves by keys, and opens a file at its first change", async () => {
  change();
  await mount(); await open("b.txt");
  expect((await more()).some((r) => r.startsWith("Changed files"))).toBe(true);
  await press(named("Changed files"));
  await soon(() => expect(rows()).toEqual([
    ".env, Changed, 1 added, 1 removed", "a.txt, Changed, 1 added, 2 removed", "b.txt, Changed, the file you are in, 1 added, 0 removed",
    "gone.txt, Deleted, 0 added, 2 removed", "new one.txt, New, 2 added, 0 removed",
  ]));
  expect(panel()?.querySelector("h2")?.textContent).toBe("Changed since your last commit");
  expect(panel()?.querySelector(".gitc-branch")?.textContent).toBe("main");
  expect(panel()?.querySelector(".fif-status")?.textContent).toBe("5 files +5 −5");
  expect(document.activeElement).toBe(list());
  expect(list()?.querySelector('[aria-selected="true"]')?.getAttribute("title")).toBe("b.txt");
  await key({ key: "ArrowUp" }, list() as HTMLElement);
  await key({ key: "Enter" }, list() as HTMLElement);
  expect(panel()).toBeNull();
  await inFront("a.txt");
  await soon(() => expect(caretLine()).toBe(12));
});

it("shows what was in a deleted file, and goes back to the list", async () => {
  change();
  await mount(); await chord();
  await soon(() => expect(rows()).toHaveLength(5));
  await press(panel()?.querySelector('[title="gone.txt"]'));
  await soon(() => expect([...(panel()?.querySelectorAll(".dr .tx") ?? [])].map((r) => r.textContent)).toEqual(["was here", "once"]));
  expect(panel()?.getAttribute("aria-label")).toBe("What was in gone.txt");
  await key({ key: "Escape" }, panel() as HTMLElement);
  expect(rows()).toHaveLength(5);
  await key({ key: "Escape" }, list() as HTMLElement);
  expect(panel()).toBeNull();
  expect(front()).toBeNull();
});

it("marks the lines since the last commit, also after the file was closed, puts one back as one Undo step, and goes on to the next file", async () => {
  change();
  await mount(); await open("a.txt");
  await counts("2 changes");
  await press(root.querySelector('[aria-label="Close a.txt"]'));
  await open("a.txt");
  await counts("2 changes");
  await put("line 3\n", "line three\n");
  await counts("3 changes");
  const step = () => key({ key: "F5", altKey: true });
  const card = () => document.querySelector<HTMLElement>(".ed-was");
  await act(async () => { editor().dispatch({ selection: { anchor: 0 } }); });
  for (const [title, was] of [["Line 3 changed", "line 3"], ["Line 12 changed", "line 12"], ["1 line removed after line 24", "line 25"]] as const) {
    if (card()) expect(named("Go on to", card() as HTMLElement)).toBeUndefined();
    await step();
    await soon(() => expect(card()?.querySelector("h2")?.textContent).toBe(title));
    expect(card()?.querySelector("pre")?.textContent).toBe(was);
  }
  root.querySelector<HTMLElement>(".cm-content")?.blur();
  await press(named("Put it back", card() as HTMLElement));
  expect(editor().state.doc.toString()).toContain("line 24\nline 25\nline 26\n");
  await counts("2 changes");
  editor().contentDOM.blur();
  await act(async () => { undo(editor()); });
  await counts("3 changes");
  expect(mocks.host.run("status", "--porcelain")).toContain(" M a.txt");
  await act(async () => { editor().dispatch({ selection: { anchor: editor().state.doc.line(20).from } }); });
  await step();
  await soon(() => expect(named("Go on to b.txt", card() as HTMLElement)).toBeTruthy());
  await press(named("Go on to b.txt", card() as HTMLElement));
  await inFront("b.txt");
  await soon(() => expect(caretLine()).toBe(31));
  await counts("1 change");
  expect((await more()).some((r) => r.startsWith("Start again"))).toBe(false);
});

it("follows a save, a commit and a write from elsewhere, and says when nothing changed or the file is not in the commit", async () => {
  await mount(); await open("a.txt");
  await soon(() => expect(root.querySelector(".cm-changes")).not.toBeNull());
  await key({ key: "F5", altKey: true });
  expect(mocks.toast).toHaveBeenLastCalledWith("Nothing has changed here since your last commit");
  await put("line 2\n", "line two\n");
  await counts("1 change");
  await press(root.querySelector(".phead .btn.primary"));
  await soon(() => expect(mocks.host.text("a.txt")).toContain("line two"));
  await counts("1 change");
  await chord();
  await soon(() => expect(rows()).toEqual(["a.txt, Changed, the file you are in, 1 added, 1 removed"]));
  // The Agent, or a formatter, writes: the folder watch hears it.
  mocks.host.put("a.txt", mocks.host.text("a.txt").replace("line 9\n", ""));
  await act(async () => { for (const fn of mocks.watched) fn([{ kind: "modified" }]); });
  await soon(() => expect(rows()).toEqual(["a.txt, Changed, the file you are in, 1 added, 2 removed"]));
  await counts("2 changes");
  mocks.host.commit();
  await back();
  await soon(() => expect(panel()?.textContent).toContain("Nothing has changed since your last commit"));
  await counts(null);
  await key({ key: "Escape" }, panel() as HTMLElement);
  await open("ignored.txt");
  await put("mine", "yours");
  await soon(async () => { await key({ key: "F5", altKey: true }); expect(mocks.toast).toHaveBeenLastCalledWith("This file is not in your last commit, so it has no lines to compare with"); });
  await counts(null);
});

it("compares with the last commit under Diff, and says that unsaved edits are not in it", async () => {
  change();
  await mount(); await open("a.txt");
  await soon(() => expect(root.querySelector(".cm-changes")).not.toBeNull());
  await press(named("Changes"));
  await press(named("Last commit"));
  await soon(() => expect([...root.querySelectorAll(".dr:is(.add, .del) .tx")].map((r) => r.textContent)).toEqual(["line 12", "line twelve", "line 25"]));
  expect(root.querySelector(".pane-bar .what")?.textContent).toBe("Last commit → saved file");
  await soon(() => expect(root.querySelector(".pane-bar .num")?.textContent).toBe("+1 −2"));
  await press(named("Edit"));
  await put("line 1\n", "line one\n");
  await press(named("Changes"));
  await soon(() => expect(root.querySelector(".pane-bar .what")?.textContent).toBe("Last commit → saved file, without your unsaved edits"));
  await soon(() => expect(root.querySelector(".pane-bar .num")?.textContent).toBe("+1 −2"));
  await open("same.txt");
  await soon(() => expect(root.querySelector(".ed-pane")?.textContent).toContain("No changes since your last commit"));
});

it("can be narrowed down by typing once the list is long, with the arrows and Enter from the field", async () => {
  for (let i = 1; i <= 24; i++) mocks.host.put(`notes/day ${i}.txt`, "x\n");
  await mount(); await chord();
  const field = () => panel()?.querySelector<HTMLInputElement>('input[aria-label="Find a changed file"]') ?? null;
  await soon(() => expect(field()).not.toBeNull());
  expect(document.activeElement).toBe(field());
  expect(rows()).toHaveLength(24);
  await act(async () => { const el = field(); if (el) { el.value = "DAY 2"; el.dispatchEvent(new Event("input", { bubbles: true })); } });
  expect(rows().map((r) => r?.split(",")[0])).toEqual(["notes/day 2.txt", "notes/day 20.txt", "notes/day 21.txt", "notes/day 22.txt", "notes/day 23.txt", "notes/day 24.txt"]);
  await key({ key: "ArrowDown" }, field() as HTMLElement);
  await key({ key: "Enter" }, field() as HTMLElement);
  await inFront("notes/day 20.txt");
});

it("hands the changes to the Agent on a press, without the file that may hold keys, and never asks git for it", async () => {
  change();
  await mount(); await chord();
  await soon(() => expect(rows()).toHaveLength(5));
  expect(mocks.send).not.toHaveBeenCalled();
  await press(named("Review with the Agent"));
  await soon(() => expect(mocks.send).toHaveBeenCalledTimes(1));
  const sent = mocks.send.mock.calls[0]?.[0] as { intent: string; data: { prompt: string; attachments: { text: string }[] } };
  expect(sent.intent).toBe("ask.agent");
  expect(sent.data.prompt).toBe("Review these changes before I commit. 1 changed file is not attached, because it may hold passwords or keys.");
  for (const part of ["+line twelve", "+line 31", "-once", "+++ b/new one.txt"]) expect(sent.data.attachments[0]?.text).toContain(part);
  expect(sent.data.attachments[0]?.text).not.toContain("KEY=");
  expect(mocks.host.asked.filter((a) => a.startsWith("diff ") && a !== "diff stat")).toEqual(["diff a.txt b.txt gone.txt new one.txt"]);
  expect(panel()).toBeNull();
});

it.each([
  ["no repository", refusal("not_found", "that folder is not inside a git repository", { reason: "not_a_repository" }), /not kept in git/, false],
  ["a repository that begins above the folder", refusal("forbidden", "that repository reaches outside the folders this app may use"), /begins above it/, false],
  ["no git", refusal("not_found", "git is not installed on this computer"), /Git is not installed/, false],
  ["access not given", refusal("capability_not_granted", "Editor has not been allowed to use host.git."), /is not allowed to see/, true],
])("%s: the Editor works as before, and one sentence says why where the person asks", async (_name, error, words, row) => {
  change();
  mocks.host.refused.error = error;
  await mount(); await open("a.txt"); await put("line 1\n", "line one\n");
  expect(root.querySelector(".cm-changes")).toBeNull();
  expect((await key({ key: "F5", altKey: true })).defaultPrevented).toBe(false);
  expect((await more()).some((r) => r.startsWith("Changed files"))).toBe(row);
  await press(root.querySelector('[aria-label="More"]'));
  await press(named("Changes"));
  expect(named("Last commit")).toBeUndefined();
  await chord();
  await soon(() => expect(panel()?.textContent).toMatch(words));
  expect(named("Review with the Agent")).toBeUndefined();
  expect(root.querySelector('[role="alert"]')).toBeNull();
  await key({ key: "Escape" }, panel() as HTMLElement);
  await press(named("Save"));
  await soon(() => expect(mocks.host.text("a.txt")).toContain("line one"));
  // It is given, or the folder is put in git: the next return to the window finds it.
  mocks.host.refused.error = undefined;
  await back();
  await press(named("Edit"));
  await counts("3 changes");
});

it("says so in a folder where nothing was committed yet", async () => {
  mocks.host.end();
  const h = gitHost(); mocks.host = h; h.run("init", "-q"); h.put("a.txt", "x\n");
  await mount(); await chord();
  await soon(() => expect(panel()?.textContent).toContain("Nothing has been committed in this folder yet"));
});

it("flipped while open: the marks go, or count from when the file was opened again if that switch is on", async () => {
  change();
  await mount({ ...on, labsChanges: true }); await open("a.txt"); await put("line 1\n", "line one\n");
  await counts("3 changes");
  await flip({ labsChanges: true });
  await counts("1 change");
  await flip({ ...on, labsChanges: true });
  await counts("3 changes");
  // A new file has no last commit to count from.
  await open("new one.txt"); await put("hello", "HELLO");
  await counts("1 change");
  await open("a.txt");
  await flip({});
  await counts(null);
  expect(root.querySelector(".cm-changes")).toBeNull();
  expect(editor().state.doc.toString()).toContain("line one\n");
});

it("tells what a search in a long list finds, while the keyboard stays in the field", async () => {
  for (let i = 0; i < 24; i++) mocks.host.put(`src/f${i}.ts`, "x\n");
  await mount(); await open("b.txt"); await chord();
  await soon(() => expect(panel()?.querySelector("input")).toBeTruthy());
  const field = panel()?.querySelector("input") as HTMLInputElement, told = () => [...(panel()?.querySelectorAll('.sr-only[role="status"]') ?? [])].map((e) => e.textContent).filter(Boolean);
  const type = (v: string) => act(async () => { field.value = v; field.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(told()).toEqual([]);
  await type("f23"); expect(told()).toEqual(["1 file found"]);
  await type("zzz"); expect(told()).toEqual(["No changed file matches “zzz”."]);
});
