// @vitest-environment happy-dom
// See how a file got here (Labs, `labsHistory`) through the app, over a real repository: off, on, and what happens when the switch,
// the folder or the workspace changes while git is still answering.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { App } from "../src/App";
import { toHostPath } from "../src/paths";
import { historyGit, refusal } from "./historyGit";

const mocks = vi.hoisted(() => ({ toast: vi.fn(), openView: vi.fn(), settings: {} as Record<string, unknown>, heard: new Map<string, Set<(v: unknown) => void>>(), kept: new Map<string, unknown>(), context: { workspace: "ws-one" }, watched: new Map<string, () => void>(), params: undefined as unknown, git: {} as Record<string, unknown>, dir: "" }));
let g: ReturnType<typeof historyGit>;
const disk = (p: string) => join(mocks.dir, p.replace(/^\$\{workspace\}\/?/, ""));
const gone = () => refusal("not_found", "That file does not exist.");
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  get git() { return mocks.git; },
  fs: {
    stat: async (p: string) => { if (!existsSync(disk(p))) throw gone(); const s = statSync(disk(p)); return { exists: true, kind: s.isDirectory() ? "dir" : "file", size: s.size, mtime: s.mtimeMs }; },
    read: async (p: string) => { if (!existsSync(disk(p))) throw gone(); return readFileSync(disk(p), "utf8"); },
    list: async (p: string) => readdirSync(disk(p), { withFileTypes: true }).map((e) => ({ name: e.name, kind: e.isDirectory() ? "dir" : "file", size: 1, mtime: 1 })),
    write: async (p: string, text: string) => { writeFileSync(disk(p), text); },
    watch: async (p: string, fn: () => void) => { mocks.watched.set(p, fn); return () => { mocks.watched.delete(p); }; },
  },
  cap: async () => ({}), context: mocks.context, handle: () => () => {}, get view() { return { params: mocks.params }; }, ui: { setTitle: () => {}, toast: mocks.toast, toastError: mocks.toast, openView: mocks.openView }, intents: { send: async () => ({}) },
  get settings() { return mocks.settings; },
  on: (name: string, fn: (v: unknown) => void) => { const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
  kv: { get: async (k: string) => mocks.kept.get(k), set: async (k: string, v: unknown) => { mocks.kept.set(k, v); }, delete: async (k: string) => { mocks.kept.delete(k); }, list: async () => [] },
} }));

const DOT_GIT = toHostPath(".git");
vi.setConfig({ testTimeout: 30_000 }); // every answer here starts a real git

let root: HTMLDivElement;
const say = async (name: string, v: unknown) => { await act(async () => { for (const fn of [...(mocks.heard.get(name) ?? [])]) fn(v); }); };
const until = (fn: () => void) => vi.waitFor(async () => { await act(async () => { await new Promise((ok) => setTimeout(ok, 5)); }); fn(); }, { timeout: 8_000, interval: 20 });
const editor = () => EditorView.findFromDOM(root.querySelector<HTMLElement>(".cm-host .cm-editor") as HTMLElement) as EditorView;
const mount = async (path?: string) => {
  mocks.params = path ? { path } : undefined;
  await act(async () => { render(<App />, root); });
  if (!path) return;
  await until(() => expect(root.querySelector(".cm-host .cm-content")).not.toBeNull());
  await act(async () => { await new Promise((ok) => setTimeout(ok, 80)); }); // the Editor puts the caret where it was last
};
const key = async (letter: string) => { await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, altKey: true, shiftKey: true, code: `Key${letter}`, key: letter })); }); };
/** The played browser tells of a selection in the middle of a change, so the code only says that it has the keyboard. */
const caret = async (line: number) => { await act(async () => { const v = editor(); v.contentDOM.blur(); Object.defineProperties(v, { hasFocus: { get: () => true, configurable: true }, focus: { value: () => {}, configurable: true } }); for (let i = 0; i < 3; i++) { v.dispatch({ selection: { anchor: v.state.doc.line(line).from } }); await new Promise((ok) => setTimeout(ok, 30)); } }); }; // it also reads its own caret back once
const words = () => root.querySelector(".cm-who-words")?.textContent ?? null;
const card = () => document.querySelector<HTMLElement>(".hi-card"), view = () => root.querySelector<HTMLElement>(".ed-hist"), rows = () => [...root.querySelectorAll(".hi-layer:not([hidden]) .hi-row-t")].map((r) => r.textContent);
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>(".hi-card button, .ed-hist button, .ed-history")].find((b) => b.textContent === label);
const press = async (b: HTMLElement | undefined | null) => { expect(b).toBeTruthy(); await act(async () => { b?.click(); }); };
const held = () => { let go = () => {}; g.held.until = new Promise((ok) => { go = ok; }); return () => { g.held.until = undefined; go(); }; };

beforeEach(() => {
  g = historyGit(); g.init(); mocks.dir = g.dir; mocks.git = g.git;
  g.put("a.txt", "one\ntwo\nthree\n"); g.commit("Start");
  g.put("a.txt", "one\nTWO\nthree\n"); g.commit("Louder\n\nNobody heard it.", { who: "Tomas Lind" });
  mocks.settings = { labsHistory: true }; mocks.context.workspace = "ws-one"; mocks.params = undefined;
  for (const m of [mocks.heard, mocks.kept, mocks.watched]) m.clear();
  mocks.toast.mockClear(); mocks.openView.mockClear();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); g.end(); vi.unstubAllGlobals(); });

it("off: git is not asked, nothing is watched or shown, and the keys do nothing", async () => {
  mocks.settings = {};
  await mount("a.txt"); await caret(2); await key("H"); await key("L");
  await act(async () => { await new Promise((ok) => setTimeout(ok, 600)); });
  expect([g.asked, words(), card(), view(), button("History"), mocks.watched.has(DOT_GIT)]).toEqual([[], null, null, null, undefined, false]);
});

it("the words are asked for once per file, follow the caret, and can be put away for good while the card stays", async () => {
  await mount("a.txt"); await caret(2);
  await until(() => expect(words()).toMatch(/^Tomas Lind, .*: Louder$/));
  await caret(3); expect(words()).toBeNull();
  await until(() => expect(words()).toMatch(/^Priya Narayanan, .*: Start$/));
  expect(g.asked.filter((o) => o === "blame").length).toBe(1);
  await key("L");
  await until(() => expect(card()?.textContent).toContain("The file began with this commit."));
  await act(async () => { card()?.querySelector<HTMLInputElement>('input[type="checkbox"]')?.click(); });
  expect([words(), mocks.kept.get("history.words")]).toEqual([null, false]);
  await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  await caret(2); await act(async () => { await new Promise((ok) => setTimeout(ok, 600)); });
  expect(words()).toBeNull();
  await key("L");
  await until(() => expect(card()?.textContent).toContain("Nobody heard it."));
});

const more = async () => { await until(() => expect(root.querySelector('[aria-label="More"]')).toBeTruthy()); await act(async () => { root.querySelector<HTMLElement>('[aria-label="More"]')?.click(); }); };
const row = (label: string) => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((b) => b.textContent?.startsWith(label));
it("with changes since the last commit also on, there is one history: Earlier versions in More opens it, and opening a file leaves it", async () => {
  mocks.git = { ...g.git, status: async () => ({ repo: g.dir, branch: "main", head: g.run(["rev-parse", "HEAD"]).trim(), upstream: null, ahead: 0, behind: 0, files: [], clean: true }) };
  mocks.settings = { labsHistory: true, labsGitChanges: true };
  g.put("b.txt", "other\n"); g.commit("Another file");
  await mount("a.txt"); await caret(2);
  await more();
  await until(() => expect(row("Earlier versions")).toBeTruthy());
  await press(row("Earlier versions"));
  await until(() => expect(rows()).toEqual(["Louder", "Start"]));
  expect(root.querySelector(".gitc")).toBeNull();
  expect(document.querySelectorAll(".hi-row").length).toBe(2);
  await press(root.querySelector<HTMLElement>('.trow[title="b.txt"]'));
  await until(() => expect(view()).toBeNull());
});

it("a line that is not committed: what it was, and the change before it", async () => {
  await mount("a.txt");
  await act(async () => { const v = editor(); v.contentDOM.blur(); v.dispatch({ changes: { from: v.state.doc.line(2).from, to: v.state.doc.line(2).to, insert: "TWO!" } }); });
  await caret(2); await key("L");
  await until(() => expect(card()?.querySelector("pre")?.textContent).toBe("TWO"));
  expect(card()?.querySelector("h2")?.textContent).toBe("Not committed yet");
  await press(button("The change before this one"));
  await until(() => expect([card()?.querySelector("h2")?.textContent, card()?.querySelector("pre")?.textContent]).toEqual(["Louder", "two"]));
});

it("a file git does not know yet, and a folder without a commit, are said plainly", async () => {
  g.put("new.txt", "hello\n");
  await mount("new.txt"); await key("H");
  await until(() => expect(view()?.textContent).toContain("not in a commit under this name yet"));
  await key("H"); expect(view()).toBeNull();
  await caret(1); await key("L");
  await until(() => expect(card()?.textContent).toContain("not in a commit under this name yet"));
});

it("a commit made elsewhere shows in the list by itself, and the choice stays on its commit", async () => {
  await mount("a.txt"); await key("H");
  await until(() => expect(rows()).toEqual(["Louder", "Start"]));
  await act(async () => { root.querySelectorAll<HTMLElement>(".hi-row")[1]?.click(); });
  g.put("a.txt", "one\nTWO\nthree\nfour\n"); g.commit("One more");
  await until(() => expect(mocks.watched.has(DOT_GIT)).toBe(true));
  await act(async () => { mocks.watched.get(DOT_GIT)?.(); });
  await until(() => expect(rows()).toContain("One more"));
  expect(root.querySelector('.hi-row[aria-selected="true"] .hi-row-t')?.textContent).toBe("Start");
});

it("switched off in the middle of it: all of it goes, and an answer on its way lands nowhere", async () => {
  await mount("a.txt"); await caret(2); await until(() => expect(words()).not.toBeNull());
  const go = held();
  await key("H"); await until(() => expect(view()).not.toBeNull());
  mocks.settings = {}; await say("settings", {});
  expect([view(), words(), button("History")]).toEqual([null, null, undefined]);
  go(); await act(async () => { await new Promise((ok) => setTimeout(ok, 300)); });
  expect([view(), card(), words()]).toEqual([null, null, null]);
});

it("another workspace while git still answers: nothing of the one that was left shows or is put in a file", async () => {
  await mount("a.txt"); await key("H");
  await until(() => expect(rows()).toEqual(["Louder", "Start"]));
  await act(async () => { root.querySelectorAll<HTMLElement>(".hi-row")[1]?.click(); });
  await until(() => expect(button("Bring this version back")).toBeTruthy());
  const go = held();
  await press(button("Bring this version back"));
  mocks.context.workspace = "ws-two"; await say("context", { workspace: "ws-two" });
  expect(view()).toBeNull();
  go(); await act(async () => { await new Promise((ok) => setTimeout(ok, 300)); });
  expect([view(), card(), mocks.toast.mock.calls.length, g.text("a.txt")]).toEqual([null, null, 0, "one\nTWO\nthree\n"]);
});

it("the folder taken back: the page says so with the way to the Library, and the words stop", async () => {
  await mount("a.txt"); await caret(2); await until(() => expect(words()).not.toBeNull());
  await key("H"); await until(() => expect(rows().length).toBe(2));
  await say("access", { lost: ["host.fs"], back: [] });
  await until(() => expect(view()?.textContent).toContain("Not allowed now"));
  await press(button("Open in Library"));
  expect(mocks.openView).toHaveBeenCalled();
  expect(button("History")).toBeUndefined();
});

it("git not allowed: nothing in the way, and the page leads to the Library", async () => {
  g.refused.error = refusal("capability_not_granted", "no");
  await mount("a.txt"); await caret(2); await key("H");
  await until(() => expect(view()?.textContent).toContain("not allowed to use git"));
  await press(button("Open in Library"));
  expect([mocks.openView.mock.calls.length, words()]).toEqual([1, null]);
});

const labels = () => [...root.querySelectorAll(".hi-layer:not([hidden]) .hi-file")].map((r) => r.getAttribute("aria-label"));
const typeIn = async (el: HTMLInputElement | null | undefined, text: string) => { expect(el).toBeTruthy(); await act(async () => { if (el) { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); } }); };
const enter = async (el: Element | null | undefined) => { await act(async () => { el?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }); };
const changed = () => [...root.querySelectorAll(".hi-layer:not([hidden]) .diff .dr:is(.add, .del) .tx")].map((r) => r.textContent);

it("compare: typed into Quick open, a branch with the files as they are; then another end picked, and all of it", async () => {
  g.run(["checkout", "-qb", "fix/menu"]); g.put("a.txt", "one\nTWO\nthree\nfour\n"); g.commit("Four");
  g.run(["checkout", "-q", "main"]); g.put("main.txt", "m\n"); g.commit("Main moves on");
  g.run(["checkout", "-q", "fix/menu"]); g.put("new.txt", "n\n");
  await mount("a.txt");
  await until(() => expect(root.querySelector(".ed-history")).toBeTruthy());
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "p", code: "KeyP", ctrlKey: true, bubbles: true, cancelable: true })); });
  await until(() => expect(root.querySelector(".qo input")).toBeTruthy());
  const field = root.querySelector<HTMLInputElement>(".qo input");
  await typeIn(field, "compare main");
  await until(() => expect(root.querySelector(".qo .said")?.textContent).toBe("Compare main with your files now"));
  await enter(field);
  await until(() => expect(labels()).toEqual(["a.txt, changed, 1 line added, 0 removed", "new.txt, new, 1 line added, 0 removed"]));
  await until(() => expect(changed()).toEqual(["four"]));
  // What only main has is left out until it is asked for.
  await act(async () => { view()?.querySelector<HTMLInputElement>('.hi-ends input[type="checkbox"]')?.click(); });
  await until(() => expect(labels()).toContain("main.txt, deleted, 0 lines added, 1 removed"));
  // The other end: a commit, found by its words.
  await press(root.querySelector<HTMLElement>('.hi-end-b[aria-label^="To:"]'));
  const search = () => document.querySelector<HTMLInputElement>(".hi-points input");
  await until(() => expect([...document.querySelectorAll(".hi-point .n")].map((n) => n.textContent)).toEqual(["Your files now", "Last commit", "fix/menu", "main", "Four", "Louder", "Start"]));
  await typeIn(search(), "loud");
  await until(() => expect([...document.querySelectorAll(".hi-point .n")].map((n) => n.textContent)).toEqual(["Louder"]));
  await enter(search());
  expect(document.querySelector(".hi-points")).toBeNull();
  await until(() => expect(labels()).toEqual(["main.txt, deleted, 0 lines added, 1 removed"]));
  // From where they parted there is nothing in it that main does not have; the other way round there is.
  await act(async () => { view()?.querySelector<HTMLInputElement>('.hi-ends input[type="checkbox"]')?.click(); });
  await until(() => expect(view()?.textContent).toContain("main is further on"));
  await press(button("See what main has more"));
  await until(() => expect(labels()).toEqual(["main.txt, new, 1 line added, 0 removed"]));
  await press(view()?.querySelector<HTMLElement>('[aria-label="Close history"]'));
  expect(view()).toBeNull();
}, 120_000);

it("compare: a commit's page leads to it and back, and a file with edits says they are not in it", async () => {
  await mount("a.txt");
  await act(async () => { const v = editor(); v.contentDOM.blur(); v.dispatch({ changes: { from: 0, insert: "zero\n" } }); });
  g.put("a.txt", "one\nTWO\n");
  await key("H");
  await until(() => expect(button("All commits")).toBeTruthy());
  await press(button("All commits"));
  await until(() => expect(rows()).toEqual(["Louder", "Start"]));
  await enter(root.querySelector(".hi-layer:not([hidden]) .hi-list"));
  await until(() => expect(button("Compare with now")).toBeTruthy());
  await press([...root.querySelectorAll<HTMLButtonElement>(".hi-layer:not([hidden]) button")].find((b) => b.textContent === "Compare with now"));
  await until(() => expect(labels()).toEqual(["a.txt, changed, 0 lines added, 1 removed"]));
  expect(root.querySelector(".hi-note")?.textContent).toContain("edits that are not saved");
  await press(root.querySelector<HTMLElement>('.hi-layer:not([hidden]) [aria-label="Back"]'));
  await until(() => expect(root.querySelector(".hi-layer:not([hidden]) .hi-commit h3")?.textContent).toBe("Louder"));
});

it("a commit handed over by another app: its page shows with the switch off too, and nothing else of this stays", async () => {
  mocks.settings = {};
  const sha = g.run(["rev-parse", "HEAD"]).trim();
  await mount("a.txt");
  await say("intent", { intent: "show.changes", data: { commit: sha.slice(0, 7), folder: "/elsewhere/x" } });
  await until(() => expect(mocks.toast).toHaveBeenCalledWith("That commit is not in this workspace's folder"));
  await say("intent", { intent: "show.changes", data: { commit: sha.slice(0, 7) } });
  await until(() => expect(root.querySelector(".hi-commit h3")?.textContent).toBe("Louder"));
  expect(root.querySelector(".ed-history")).toBeNull();
  await caret(2); await act(async () => { await new Promise((ok) => setTimeout(ok, 600)); });
  expect(words()).toBeNull();
  await press(view()?.querySelector<HTMLElement>('[aria-label="Close history"]'));
  expect(view()).toBeNull();
  await key("H");
  expect([view(), card(), mocks.watched.has(DOT_GIT)]).toEqual([null, null, false]);
});
