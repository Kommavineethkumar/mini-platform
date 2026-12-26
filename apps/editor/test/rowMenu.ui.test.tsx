// @vitest-environment happy-dom
// From a row's or a tab's own menu: to Trash and back, a new file in that folder, the other tabs closed. And Changes: back to the saved file.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { indexFiles } from "../src/files";
import { WORKSPACE } from "../src/paths";

const mocks = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn() }));
const call = vi.hoisted(() => vi.fn());
const listeners = vi.hoisted(() => new Map<string, (data: unknown) => void>());
const toast = vi.hoisted(() => vi.fn());
const langs = vi.hoisted(() => vi.fn(async (_lang: unknown) => null));
const kvHost = vi.hoisted(() => {
  const data = new Map<string, unknown>();
  return { data, get: vi.fn(async (k: string) => data.get(k)), set: vi.fn(async (k: string, v: unknown) => { data.set(k, structuredClone(v)); }), delete: vi.fn(async (k: string) => { data.delete(k); }) };
});
vi.mock("../src/lang", () => ({ loadLang: langs }));
vi.mock("@mini/sdk", () => ({ mini: {
  settings: {}, fs: mocks, kv: kvHost, cap: vi.fn(), call, context: { workspace: "ws-a" }, view: { params: {} }, handle: () => () => {},
  ui: { setTitle: () => {}, toast, toastError: () => {} },
  on: (event: string, cb: (data: unknown) => void) => { listeners.set(event, cb); return () => { listeners.delete(event); }; },
} }));

// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

let root: HTMLDivElement;
let disk: Record<string, string>;
const rel = (p: string) => p.replace(WORKSPACE, "").replace(/^\//, "");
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
const open = async (path: string) => { await click(`.trow[data-path="${path}"]`); await vi.waitFor(() => expect(front()).toBe(path), { timeout: 8000 }); };
const dialog = () => document.querySelector<HTMLElement>('[aria-modal="true"]');
const button = (name: string) => [...root.querySelectorAll<HTMLElement>("button")].find((x) => x.textContent === name);
const rows = () => [...root.querySelectorAll<HTMLElement>(".trow")].map((r) => r.dataset.path);
const type = async (insert: string) => { await act(async () => { view().dispatch({ changes: { from: view().state.doc.length, insert } }); }); await flush(); };
/** Open the menu of a row or a tab and press a line of it. */
const menu = async (selector: string, words: string) => {
  await act(async () => { root.querySelector(selector)?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); }); await flush();
  await press([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent?.startsWith(words)));
};
const answer = async (action: string) => { await act(async () => { listeners.get("command")?.({ name: "toast.action", args: { action } }); }); await flush(); };

beforeEach(async () => {
  localStorage.clear(); listeners.clear(); vi.clearAllMocks(); kvHost.data.clear();
  disk = { ".mini-trash/x/old.txt": "gone", "a.txt": "a\n", "docs/b.md": "# B\n", "docs/c.md": "# C\n" };
  mocks.list.mockImplementation(async (p: string) => {
    const dir = rel(p), at = dir ? `${dir}/` : "";
    const names = new Set(Object.keys(disk).filter((f) => f.startsWith(at)).map((f) => f.slice(at.length).split("/")[0] ?? ""));
    return [...names].map((n) => ({ name: n, kind: disk[at + n] === undefined ? "dir" : "file", size: disk[at + n]?.length ?? 0 }));
  });
  mocks.stat.mockImplementation(async (p: string) => {
    const f = disk[rel(p)];
    if (f === undefined) throw Object.assign(new Error("not found"), { code: "not_found" });
    return { kind: "file", size: f.length, mtime: 1 };
  });
  mocks.read.mockImplementation(async (p: string) => disk[rel(p)] ?? "");
  mocks.write.mockImplementation(async (p: string, text: string) => { disk[rel(p)] = text; });
  // What the Files app does (apps/files/src/worker.ts).
  let bin: Record<string, string> = {};
  call.mockImplementation(async (id: string, input: { path: string }) => {
    if (id === "files.trash.v1") {
      bin = Object.fromEntries(Object.entries(disk).filter(([f]) => f === input.path || f.startsWith(`${input.path}/`)));
      for (const f of Object.keys(bin)) delete disk[f];
      return { item: { id: "t1", from: input.path } };
    }
    if (id === "files.trash.restore.v1") { Object.assign(disk, bin); return { path: Object.keys(bin)[0]?.startsWith("docs/") ? "docs" : Object.keys(bin)[0] }; }
    throw new Error(`Unexpected ${id}`);
  });
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); }); await flush();
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("never lists what is in Trash as a file of the folder", async () => {
  expect(rows()).toEqual(["docs", "a.txt"]);
  expect((await indexFiles(() => true)).files).toEqual(["a.txt", "docs/b.md", "docs/c.md"]);
});

it("moves a file to Trash from its row, closes it, and Put back opens it where it was", async () => {
  await open("a.txt");
  await click('.trow[data-path="docs"]');
  await open("docs/b.md");
  await menu('.trow[data-path="a.txt"]', "Move to Trash");
  expect(call).toHaveBeenLastCalledWith("files.trash.v1", { path: "a.txt" });
  expect(rows()).toEqual(["docs", "docs/b.md", "docs/c.md"]);
  expect([tabs(), front()]).toEqual([["docs/b.md"], "docs/b.md"]);
  expect(toast).toHaveBeenLastCalledWith("Moved a.txt to Trash", "Put back");

  await answer("Put back");
  expect(call).toHaveBeenLastCalledWith("files.trash.restore.v1", { id: "t1" });
  expect(disk["a.txt"]).toBe("a\n");
  expect(tabs()).toEqual(["a.txt", "docs/b.md"]);
  await answer("Put back"); // once only
  expect(call).toHaveBeenCalledTimes(2);
});

it("takes a folder with the files open in it, and refuses while one has edits not saved", async () => {
  await click('.trow[data-path="docs"]');
  await open("docs/b.md");
  await type("more");
  await menu('.trow[data-path="docs"]', "Move to Trash");
  expect(call).not.toHaveBeenCalled();
  expect(toast).toHaveBeenLastCalledWith("b.md has edits you haven’t saved. Save or close it first.", undefined);
  expect(view().state.doc.toString()).toBe("# B\nmore");
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true })); }); await flush();
  await menu('.trow[data-path="docs"]', "Move to Trash");
  expect([rows(), tabs()]).toEqual([["a.txt"], []]);
  await answer("Put back");
  expect([front(), view().state.doc.toString()]).toEqual(["docs/b.md", "# B\nmore"]);
});

it("says why when Files cannot, and leaves the file open", async () => {
  await open("a.txt");
  call.mockRejectedValueOnce(new Error("Files is off."));
  await menu('.trow[data-path="a.txt"]', "Move to Trash");
  expect(root.textContent).toContain("Could not move a.txt to Trash: Files is off.");
  expect(tabs()).toEqual(["a.txt"]);
});

it("starts a new file in the folder it was asked for", async () => {
  await menu('.trow[data-path="docs"]', "New file here");
  expect(dialog()?.textContent).toContain("in docs/");
});

it("closes the other tabs, but none with edits not saved", async () => {
  await open("a.txt"); await type("more");
  await click('.trow[data-path="docs"]');
  await open("docs/b.md"); await open("docs/c.md");
  await menu('.tab[data-tab="docs/c.md"]', "Close others");
  expect([tabs(), front()]).toEqual([["a.txt", "docs/c.md"], "docs/c.md"]);
  expect(toast).toHaveBeenLastCalledWith("a.txt has unsaved edits, so it stays open");
});

it("goes back to the saved file from Changes, and the edits can come back", async () => {
  await open("a.txt");
  await press(button("Changes"));
  expect(button("Go back to saved")).toBeUndefined();
  await press(button("Edit"));
  await type("more"); await type(" and more");
  await press(button("Changes"));
  await press(button("Go back to saved"));
  expect(view().state.doc.toString()).toBe("a\n");
  expect(root.textContent).toContain("No unsaved changes");
  expect(root.querySelector(".status")?.textContent).toContain("Saved");
  expect(toast).toHaveBeenLastCalledWith("a.txt is back as you last saved it", "Bring edits back");
  await answer("Bring edits back");
  expect(view().state.doc.toString()).toBe("a\nmore and more");
  expect(mocks.write).not.toHaveBeenCalled();
});

it("does not put earlier edits over newer ones", async () => {
  await open("a.txt"); await type("one");
  await press(button("Changes"));
  await press(button("Go back to saved"));
  await type("two");
  await answer("Bring edits back");
  expect(view().state.doc.toString()).toBe("a\ntwo");
  expect(toast).toHaveBeenLastCalledWith("a.txt has newer edits, so the earlier ones were not put back");
});

it("looks for text in one folder from the folder's menu, and there again for the next result", async () => {
  await menu('.trow[data-path="docs"]', "Find in this folder");
  await vi.waitFor(() => expect(root.querySelector(".fif-in")?.textContent).toContain("In docs"));
  const input = root.querySelector<HTMLInputElement>(".fif input");
  await act(async () => { if (input) { input.value = "# B"; input.dispatchEvent(new Event("input", { bubbles: true })); } });
  await vi.waitFor(() => expect(root.querySelector('.fif')?.textContent).toContain("1 matching line"), { timeout: 3000 });
  await click('.fif [role="option"]');
  await vi.waitFor(() => expect(front()).toBe("docs/b.md"));
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "F", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true })); }); await flush();
  expect(root.querySelector(".fif-in")?.textContent).toContain("In docs");
  await press(button("Look everywhere"));
  expect(root.querySelector(".fif-in")).toBeNull();
});
