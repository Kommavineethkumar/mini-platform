// @vitest-environment happy-dom
// Settle merge conflicts through the app, over a real git merge that failed (gitHost.ts).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { gitHost } from "./gitHost";

const mocks = vi.hoisted(() => ({
  host: null as unknown as ReturnType<typeof import("./gitHost").gitHost>,
  settings: {} as Record<string, unknown>, heard: new Map<string, Set<(v: unknown) => void>>(), wrote: [] as string[], staged: [] as string[],
}));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  get fs() { const h = mocks.host; return { ...h.fs, write: async (p: string, t: string) => { mocks.wrote.push(p); await h.fs.write(p, t); } }; },
  get git() { return { ...mocks.host.git, stage: async (o: { paths: string[] }) => { mocks.staged.push(...o.paths); mocks.host.run("add", "--", ...o.paths); } }; },
  context: { workspace: "ws-git" }, handle: () => () => {}, view: {}, intents: { send: async () => ({ ok: true }) },
  ui: { setTitle: () => {}, toast: () => {}, toastError: () => {}, openView: () => {} },
  get settings() { return mocks.settings; },
  on: (name: string, fn: (v: unknown) => void) => { const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
  kv: { get: async () => undefined, set: async () => {}, delete: async () => {}, list: async () => [] },
} }));
vi.setConfig({ testTimeout: 40_000 });
const soon = (fn: () => unknown) => vi.waitFor(fn, { timeout: 8_000 });

let root: HTMLDivElement;
const mount = async (settings: Record<string, unknown> = {}) => { mocks.settings = settings; root = document.createElement("div"); document.body.appendChild(root); await act(async () => { render(<App />, root); }); };
const inFront = async (name: string) => {
  await soon(() => expect(root.querySelector('.tabs .tab[data-on="true"]')?.getAttribute("title")).toBe(name));
  await act(async () => { await new Promise((r) => { requestAnimationFrame(r); }); });
};
const row = (name: string) => root.querySelector<HTMLElement>(`.trow[title="${name}"]`);
const open = async (name: string) => { await soon(() => expect(row(name)).not.toBeNull()); await act(async () => { row(name)?.click(); }); await inFront(name); };
const editor = () => { const el = root.querySelector<HTMLElement>(".cm-editor"), v = el && EditorView.findFromDOM(el); if (!v) throw new Error("no editor"); return v; };
const text = () => editor().state.doc.toString();
const bars = () => [...root.querySelectorAll(".cm-conflict-name")].map((e) => e.textContent);
const status = () => [...root.querySelectorAll(".ed-conflicts")].map((e) => e.textContent).join(" | ");
const button = (words: string) => [...root.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.trim() === words);
const press = async (words: string) => { const b = button(words); if (!b) throw new Error(`no ${words}`); await act(async () => { b.click(); }); };
const caret = () => { const s = editor().state; return s.doc.lineAt(s.selection.main.head).number; };

const LINES = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`);
const file = (change: Record<number, string>) => `${LINES.map((l, i) => change[i + 1] ?? l).join("\n")}\n`;
beforeEach(() => {
  localStorage.clear(); mocks.heard.clear(); mocks.wrote.length = 0; mocks.staged.length = 0;
  vi.spyOn(EditorView.prototype, "focus").mockImplementation(() => {});
  const h = gitHost(); mocks.host = h;
  h.run("init", "-q", "-b", "main");
  h.put("a.txt", file({})); h.put("b.txt", file({})); h.put("guide.md", "Title\n=======\n\n<<<<<<< a lone marker\n"); h.commit();
  h.run("checkout", "-qb", "feature-x"); h.put("a.txt", file({ 3: "three from x", 15: "fifteen from x" })); h.put("b.txt", file({ 3: "b from x" })); h.commit();
  h.run("checkout", "-q", "main"); h.put("a.txt", file({ 3: "three here", 15: "fifteen here" })); h.put("b.txt", file({ 3: "b here" })); h.commit();
  try { h.run("merge", "feature-x"); } catch { /* it stops at the conflicts */ }
});
afterEach(() => { act(() => render(null, root)); root.remove(); mocks.host.end(); vi.restoreAllMocks(); });

it("names both sides, keeps what is chosen as one Undo step each, and saves and stages nothing", async () => {
  await mount(); await open("a.txt");
  await soon(() => expect(status()).toBe("2 conflicts to settle"));
  expect(bars()).toEqual(["On this side", "Coming in (feature-x)", "End of conflict 1 of 2", "On this side", "Coming in (feature-x)", "End of conflict 2 of 2"]);
  expect(root.querySelector(".cm-content")?.textContent).not.toContain("<<<<<<<");
  const before = text();
  await press("Keep both");
  expect(text()).toContain("line 2\nthree here\nthree from x\nline 4\n");
  expect(status()).toBe("1 conflict to settle");
  await press("Keep incoming");
  expect(text()).toBe(file({ 3: "three here\nthree from x", 15: "fifteen from x" }));
  expect(status()).toBe("No conflicts left");
  await act(async () => { undo(editor()); });
  expect(status()).toBe("1 conflict to settle");
  await act(async () => { undo(editor()); });
  expect(text()).toBe(before);
  expect(status()).toBe("2 conflicts to settle");
  expect([mocks.wrote, mocks.staged]).toEqual([[], []]);
});

it("steps from one to the next, and shows git's own line again where the caret is on it", async () => {
  await mount(); await open("a.txt");
  await soon(() => expect(status()).toBe("2 conflicts to settle"));
  await press("2 conflicts to settle"); expect(caret()).toBe(4);
  const key = async (shiftKey: boolean) => { await act(async () => { editor().contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "F8", keyCode: 119, shiftKey, bubbles: true, cancelable: true })); }); };
  await key(false); expect(caret()).toBe(20);
  await key(false); expect(caret()).toBe(4);
  await key(true); expect(caret()).toBe(20);
  await act(async () => { const v = editor(); v.contentDOM.blur(); v.dispatch({ selection: { anchor: v.state.doc.line(3).from } }); });
  expect(root.querySelector(".cm-conflict-raw")?.textContent).toBe("<<<<<<< HEAD");
});

it("leaves a file with a heading underline and a lone marker alone, until a whole conflict comes in", async () => {
  await mount(); await open("guide.md");
  await act(async () => { await new Promise((r) => setTimeout(r, 500)); });
  expect([status(), bars()]).toEqual(["", []]);
  await act(async () => { const v = editor(); v.contentDOM.blur(); v.dispatch({ changes: { from: 0, insert: "<<<<<<< HEAD\none\n=======\ntwo\n>>>>>>> x\n" } }); });
  await soon(() => expect(status()).toBe("1 conflict to settle"));
});

it("with git read: the branch by name, 'conflict' in the file list, and the next file once this one is settled", async () => {
  await mount({ labsGitChanges: true }); await open("a.txt");
  await soon(() => expect(bars()[0]).toBe("On this side (main)"));
  expect(row("a.txt")?.textContent).toContain("conflict");
  expect(row("guide.md")?.textContent).not.toContain("conflict");
  await press("Keep this"); await press("Keep this");
  await soon(() => expect(status()).toBe("No conflicts left here | Go on to b.txt"));
  await press("Go on to b.txt"); await inFront("b.txt");
  await soon(() => expect(status()).toBe("1 conflict to settle"));
  await soon(() => expect(caret()).toBe(4));
  // a.txt is settled in the Editor, though git goes on listing it.
  await press("Keep this");
  await act(async () => { await new Promise((r) => setTimeout(r, 200)); });
  expect(status()).toBe("No conflicts left");
});

it("with Review and commit: says why there can be no commit, and goes there to mark the file as fixed", async () => {
  await mount({ labsCommit: true }); await open("b.txt");
  await soon(() => expect(status()).toBe("1 conflict to settle"));
  await soon(() => expect(row("b.txt")?.textContent).toContain("conflict"));
  await press("Keep incoming");
  await soon(() => expect(button("Go on to a.txt")).toBeTruthy());
  await press("Go on to a.txt"); await inFront("a.txt");
  await soon(() => expect(status()).toBe("2 conflicts to settle"));
  await press("Keep this"); await press("Keep this");
  await soon(() => expect(button("Mark as fixed…")).toBeTruthy());
  await press("Mark as fixed…");
  await soon(() => expect(root.querySelector(".ed-commit")?.textContent).toContain("2 files are in conflict. git takes no commit until they are settled"));
  expect(mocks.staged).toEqual([]);
});

it("in a narrow pane, Mark as fixed… goes to that file's change, where the button is, and back to the list once it is marked", async () => {
  const real = HTMLElement.prototype.getBoundingClientRect;
  const small = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) { return this.classList.contains("ed-commit") ? new DOMRect(0, 0, 420, 600) : real.call(this); });
  try {
    await mount({ labsCommit: true }); await open("b.txt");
    await soon(() => expect(status()).toBe("1 conflict to settle"));
    await soon(() => expect(row("b.txt")?.textContent).toContain("conflict"));
    await press("Keep incoming"); await press("Go on to a.txt"); await inFront("a.txt");
    await soon(() => expect(status()).toBe("2 conflicts to settle"));
    await press("Keep this"); await press("Keep this");
    await soon(() => expect(button("Mark as fixed…")).toBeTruthy());
    await press("Mark as fixed…");
    await soon(() => expect(button("Mark as fixed")).toBeTruthy());
    expect(root.querySelector(".gc-bar")?.textContent).toContain("a.txt");
    expect(root.querySelector(".gc-list")).toBeNull();
    await press("Mark as fixed");
    await soon(() => expect(root.querySelector(".gc-list")).not.toBeNull());
  } finally { small.mockRestore(); }
});
