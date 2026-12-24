// @vitest-environment happy-dom
// A file closed by mistake comes back: its place in the row, its line, and the edits given up with "Don't save".
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";

const mocks = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn() }));
const listeners = vi.hoisted(() => new Map<string, (data: unknown) => void>());
const ctx = vi.hoisted(() => ({ workspace: "ws-a" }));
const toast = vi.hoisted(() => vi.fn());
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  settings: {}, fs: mocks, cap: vi.fn(), context: ctx, view: { params: {} }, handle: () => () => {},
  ui: { setTitle: () => {}, toast, toastError: () => {} },
  on: (event: string, cb: (data: unknown) => void) => { listeners.set(event, cb); return () => { listeners.delete(event); }; },
} }));

// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

let root: HTMLDivElement;
let disk: Record<string, string>;
const leaf = (p: string) => p.split("/").pop() ?? "";
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const press = async (el: HTMLElement | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { el?.click(); }); await flush(); };
const click = (selector: string) => press(root.querySelector<HTMLElement>(selector));
const tabs = () => [...root.querySelectorAll<HTMLElement>(".tab:not([data-exit])")].map((t) => t.getAttribute("title"));
const front = () => root.querySelector('.tab[data-on="true"]')?.getAttribute("title");
const view = (): EditorView => {
  const dom = root.querySelector<HTMLElement>(".cm-editor"), v = dom && EditorView.findFromDOM(dom);
  if (!v) throw new Error("the editor is not on screen");
  return v;
};
const text = () => view().state.doc.toString();
const type = async (words: string) => { await act(async () => { const v = view(); v.dispatch({ changes: { from: v.state.doc.length, insert: words }, selection: { anchor: v.state.doc.length } }); }); await flush(); };
const open = async (...names: string[]) => { for (const name of names) { await click(`.trow[title="${name}"]`); await vi.waitFor(() => expect(front()).toBe(name)); } };
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name);
const dontSave = async (name: string) => { await click(`button[aria-label="Close ${name}"]`); await press(button("Don't save")); };
const keys = async () => { const e = new KeyboardEvent("keydown", { key: "T", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }); await act(async () => { window.dispatchEvent(e); }); await flush(); return e.defaultPrevented; };
const bringBack = async () => { await act(async () => { listeners.get("command")?.({ name: "toast.action", args: { action: "Bring back" } }); }); await flush(); };
const row = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.querySelector(".t")?.textContent?.startsWith(`${name} `));

beforeEach(async () => {
  localStorage.clear(); listeners.clear(); vi.clearAllMocks(); ctx.workspace = "ws-a";
  disk = { "a.txt": "a\n", "b.txt": "one\ntwo\nthree\n", "c.txt": "c\n" };
  mocks.list.mockImplementation(async () => Object.keys(disk).map((name) => ({ name, kind: "file" })));
  mocks.stat.mockImplementation(async (p: string) => {
    const f = disk[leaf(p)];
    if (f === undefined) throw Object.assign(new Error("b.txt is not there any more"), { code: "not_found" });
    return { kind: "file", size: f.length, mtime: 1 };
  });
  mocks.read.mockImplementation(async (p: string) => disk[leaf(p)] ?? "");
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); }); await flush();
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("reopens the last closed file from More, in its place and at its line", async () => {
  await open("a.txt", "b.txt", "c.txt");
  await click('.phead button[aria-label="More"]');
  expect(row("Reopen")).toBeUndefined(); // nothing was closed yet
  await click('.phead button[aria-label="More"]');
  await act(async () => { listeners.get("command")?.({ name: "view.params", args: { params: { path: "b.txt", line: 2 } } }); }); await flush();
  await click('button[aria-label="Close b.txt"]');
  expect(tabs()).toEqual(["a.txt", "c.txt"]);
  await click('.phead button[aria-label="More"]');
  expect(row("Reopen")?.textContent).toContain("Reopen b.txt");
  await press(row("Reopen"));
  expect(tabs()).toEqual(["a.txt", "b.txt", "c.txt"]);
  expect(front()).toBe("b.txt");
  const v = view();
  expect(v.state.doc.lineAt(v.state.selection.main.head).number).toBe(2);
});

it("goes back through closed files with the keyboard, and leaves the keys alone when there is none", async () => {
  await open("a.txt", "b.txt");
  expect(await keys()).toBe(false);
  await click('button[aria-label="Close b.txt"]'); await click('button[aria-label="Close a.txt"]');
  expect(tabs()).toEqual([]);
  expect(await keys()).toBe(true);
  expect(tabs()).toEqual(["a.txt"]);
  await keys();
  expect(tabs()).toEqual(["a.txt", "b.txt"]);
  expect(await keys()).toBe(false);
});

it("brings back edits closed without saving, not saved yet, and one Undo takes them out", async () => {
  await open("a.txt", "b.txt");
  await type("four");
  await dontSave("b.txt");
  expect(toast).toHaveBeenLastCalledWith("Closed b.txt without saving", "Bring back");
  expect(tabs()).toEqual(["a.txt"]);
  await bringBack();
  expect(front()).toBe("b.txt");
  expect(text()).toBe("one\ntwo\nthree\nfour");
  expect(root.querySelector(".status")?.textContent).toContain("Unsaved");
  expect(root.textContent).not.toContain("changed on disk");
  expect(mocks.write).not.toHaveBeenCalled();
  const { undo } = await import("@codemirror/commands");
  await act(async () => { undo(view()); }); await flush();
  expect(text()).toBe(disk["b.txt"]);
  // The same button pressed twice puts nothing in twice.
  await bringBack();
  expect(toast).toHaveBeenLastCalledWith("That file was already reopened");
  expect(tabs()).toEqual(["a.txt", "b.txt"]);
});

it("offers both versions when the file changed on disk since", async () => {
  await open("b.txt");
  await type("four");
  await dontSave("b.txt");
  disk["b.txt"] = "one\nTWO\n";
  await bringBack();
  expect(text()).toBe("one\ntwo\nthree\nfour");
  expect(root.textContent).toContain("b.txt changed on disk while you have unsaved edits.");
  expect(button("Compare versions")).toBeTruthy();
});

it("keeps the edits as a draft when the file is gone or was edited again", async () => {
  await open("b.txt");
  await type("four");
  await dontSave("b.txt");
  await open("b.txt");
  await type("other");
  await bringBack();
  expect(tabs()).toEqual(["b.txt", "b.txt"]);
  expect(text()).toBe("one\ntwo\nthree\nfour");
  expect(toast).toHaveBeenLastCalledWith("b.txt has other edits now, so the earlier ones are back as a draft");

  await dontSave("b.txt"); // the first tab, the file's own
  delete disk["b.txt"];
  await bringBack();
  expect(text()).toBe("one\ntwo\nthree\nother");
  expect(toast).toHaveBeenLastCalledWith("b.txt could not be opened, so your edits are back as a draft");
});

it("another workspace starts with nothing to reopen", async () => {
  await open("b.txt");
  await type("private");
  await dontSave("b.txt");
  ctx.workspace = "ws-b";
  await act(async () => { listeners.get("context")?.({ workspace: "ws-b" }); }); await flush();
  await bringBack();
  expect(await keys()).toBe(false);
  expect(tabs()).toEqual([]);
});
