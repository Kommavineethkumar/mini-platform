// @vitest-environment happy-dom
// Renaming from the Editor: the open tab, its edits not saved and its Undo go with the file, and a refused name changes nothing.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { fileDraftKey } from "../src/hostDrafts";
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
const open = async (path: string) => { await click(`.trow[data-path="${path}"]`); await vi.waitFor(() => expect(front()).toBe(path)); };
const dialog = () => document.querySelector<HTMLElement>('[aria-modal="true"]');
const field = () => dialog()?.querySelector("input") ?? null;
const inDialog = (name: string) => [...dialog()?.querySelectorAll("button") ?? []].find((b) => b.textContent === name);
const name = async (value: string) => {
  await act(async () => { const f = field(); if (f) { f.value = value; f.dispatchEvent(new Event("input", { bubbles: true })); } });
  await press(inDialog("Rename"));
};
const key = async (target: EventTarget | null | undefined, k: string, init: KeyboardEventInit = {}) => { await act(async () => { target?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init })); }); await flush(); };
const undo = async () => { await act(async () => { listeners.get("command")?.({ name: "toast.action", args: { action: "Undo" } }); }); await flush(); };

beforeEach(async () => {
  localStorage.clear(); listeners.clear(); vi.clearAllMocks(); kvHost.data.clear();
  disk = { "a.txt": "a\n", "docs/b.md": "# B\n", "docs/c.md": "# C\n" };
  mocks.list.mockImplementation(async (p: string) => {
    const dir = rel(p), at = dir ? `${dir}/` : "";
    const names = new Set(Object.keys(disk).filter((f) => f.startsWith(at)).map((f) => f.slice(at.length).split("/")[0] ?? ""));
    return [...names].map((n) => ({ name: n, kind: disk[at + n] === undefined ? "dir" : "file" }));
  });
  mocks.stat.mockImplementation(async (p: string) => {
    const f = disk[rel(p)];
    if (f === undefined) throw Object.assign(new Error("not found"), { code: "not_found" });
    return { kind: "file", size: f.length, mtime: 1 };
  });
  mocks.read.mockImplementation(async (p: string) => disk[rel(p)] ?? "");
  mocks.write.mockImplementation(async (p: string, text: string) => { disk[rel(p)] = text; });
  // What the Files app does (apps/files/src/worker.ts `files.rename.v1`).
  call.mockImplementation(async (id: string, input: { path: string; name: string; to: string; makeFolder?: boolean }) => {
    expect(["files.rename.v1", "files.move.v1"]).toContain(id);
    const move = id === "files.move.v1", name = input.path.split("/").at(-1) ?? "";
    if (move && input.to && !input.makeFolder && !Object.keys(disk).some((f) => f.startsWith(`${input.to}/`))) throw new Error(`There is no folder ${input.to}.`);
    const to = move ? [input.to, name].filter(Boolean).join("/") : [...input.path.split("/").slice(0, -1), input.name].join("/");
    if (Object.keys(disk).some((f) => f === to || f.startsWith(`${to}/`))) throw new Error(`"${input.name}" already exists in this folder.`);
    for (const [f, text] of Object.entries(disk)) if (f === input.path || f.startsWith(`${input.path}/`)) { delete disk[f]; disk[to + f.slice(input.path.length)] = text; }
    return { path: to, from: input.path };
  });
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); }); await flush();
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("renames the open file from More, and its edits, Undo and Save go with it", async () => {
  await open("a.txt");
  await act(async () => { view().dispatch({ changes: { from: 2, insert: "more" }, selection: { anchor: 6 } }); }); await flush();
  await click('.phead button[aria-label="More"]');
  await press([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent?.startsWith("Rename file")));
  const f = field();
  expect([f?.value, f?.selectionStart, f?.selectionEnd]).toEqual(["a.txt", 0, 1]);
  await name("plan.md");
  expect(dialog()).toBeNull();
  expect(tabs()).toEqual(["plan.md"]);
  expect(front()).toBe("plan.md");
  expect(view().state.doc.toString()).toBe("a\nmore");
  expect(view().state.selection.main.head).toBe(6);
  expect(root.querySelector(".status")?.textContent).toContain("Markdown");
  expect(langs).toHaveBeenLastCalledWith("markdown");
  expect(toast).toHaveBeenLastCalledWith("Renamed to plan.md", "Undo");
  // The copy kept of the edits is under the new name only.
  await vi.waitFor(() => expect(kvHost.data.get(fileDraftKey("plan.md"))).toMatchObject({ text: "a\nmore" }));
  expect(kvHost.data.has(fileDraftKey("a.txt"))).toBe(false);
  await key(window, "s", { ctrlKey: true });
  expect(disk).toEqual({ "plan.md": "a\nmore", "docs/b.md": "# B\n", "docs/c.md": "# C\n" });

  await undo();
  expect(tabs()).toEqual(["a.txt"]);
  expect(disk["a.txt"]).toBe("a\nmore");
  expect(toast).toHaveBeenLastCalledWith("Renamed back to a.txt");
  await undo(); // once only
  expect(tabs()).toEqual(["a.txt"]);
});

it("keeps the dialog and says why for a slash, a name in use and an answer that is not this rename", async () => {
  await click('.trow[data-path="docs"]');
  await open("docs/b.md");
  await key(view().contentDOM, "F2");
  expect(dialog()?.textContent).toContain("Rename b.md");
  await name("x/y.md");
  expect(dialog()?.textContent).toContain("A name cannot contain /");
  expect(call).not.toHaveBeenCalled();
  await name("c.md");
  expect(dialog()?.textContent).toContain('Could not rename b.md: "c.md" already exists in this folder.');
  call.mockRejectedValueOnce(Object.assign(new Error("No installed app provides files.rename.v1 here."), { code: "not_found" }));
  await name("d.md");
  expect(dialog()?.textContent).toContain("Renaming needs the Files app, and it isn't in Mini here.");
  call.mockResolvedValueOnce({ path: "other.md", from: "docs/b.md" });
  await name("d.md");
  expect(dialog()?.textContent).toContain("could not be confirmed");
  await press(inDialog("Cancel"));
  expect(dialog()).toBeNull();
  expect(tabs()).toEqual(["docs/b.md"]);
  expect(Object.keys(disk)).toEqual(["a.txt", "docs/b.md", "docs/c.md"]);
});

it("F2 on a folder in the list renames it, and the open files in it and the open folder follow", async () => {
  await click('.trow[data-path="docs"]');
  await open("docs/b.md");
  const row = root.querySelector<HTMLElement>('.trow[data-path="docs"]');
  row?.focus();
  await key(row, "F2");
  expect([field()?.selectionStart, field()?.selectionEnd]).toEqual([0, 4]);
  await name("notes");
  expect(tabs()).toEqual(["notes/b.md"]);
  await vi.waitFor(() => expect(root.querySelector('.trow[data-path="notes/c.md"]')).toBeTruthy());
  expect(root.querySelector('.trow[data-path="docs"]')).toBeNull();
  expect(root.querySelector('.trow[data-path="notes"]')?.getAttribute("aria-expanded")).toBe("true");
  expect(document.activeElement).toBe(root.querySelector('.trow[data-path="notes"]'));
});

it("Rename in a folder's own menu gives the keyboard to its new row", async () => {
  const row = root.querySelector<HTMLElement>('.trow[data-path="docs"]');
  row?.focus();
  await act(async () => { row?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
  await press([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent?.startsWith("Rename")));
  await name("notes");
  await vi.waitFor(() => expect(root.querySelector('.trow[data-path="notes"]')).toBeTruthy());
  await vi.waitFor(() => expect(document.activeElement).toBe(root.querySelector('.trow[data-path="notes"]')));
});

it("Move to folder takes a file and its unsaved edits to another folder, or a new one, and Undo brings it back", async () => {
  await open("a.txt");
  await act(async () => { view().dispatch({ changes: { from: 2, insert: "more" } }); }); await flush();
  const type = async (value: string) => { await act(async () => { const f = field(); if (f) { f.value = value; f.dispatchEvent(new Event("input", { bubbles: true })); } }); };
  const move = async (path: string) => {
    await act(async () => { root.querySelector(`.trow[data-path="${path}"]`)?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
    await press([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent === "Move to folder"));
  };
  const offered = () => [...dialog()?.querySelectorAll('[aria-label="Folders"] button') ?? []].map((b) => b.textContent);
  await move("a.txt");
  expect(offered()).toEqual(["docs"]);
  await type("do");
  await key(field(), "Enter"); // half a name: the folder that fits, and nothing is made
  expect([field()?.value, call.mock.calls.length]).toEqual(["docs", 0]);
  await press(inDialog("Move"));
  expect(call).toHaveBeenLastCalledWith("files.move.v1", { path: "a.txt", to: "docs" });
  expect([dialog(), tabs(), view().state.doc.toString()]).toEqual([null, ["docs/a.txt"], "a\nmore"]);
  expect(toast).toHaveBeenLastCalledWith("Moved to docs", "Undo");
  await undo();
  expect([tabs(), Object.keys(disk).sort()]).toEqual([["a.txt"], ["a.txt", "docs/b.md", "docs/c.md"]]);

  disk["docs/a.txt"] = "other";
  await move("a.txt");
  await type("docs");
  await press(inDialog("Move"));
  expect(dialog()?.textContent).toContain("There is already a.txt in docs.");
  await type("old/2026");
  await press(inDialog("Make the folder and move"));
  expect(tabs()).toEqual(["old/2026/a.txt"]);
  expect(disk["old/2026/a.txt"]).toBe("a\n");
});

it("holds a save while the rename is under way, so no second file is made under the old name", async () => {
  await open("a.txt");
  await act(async () => { view().dispatch({ changes: { from: 0, insert: "x" } }); }); await flush();
  let finish = (_out: unknown) => {};
  call.mockImplementationOnce(() => new Promise((done) => { finish = done; }));
  await key(view().contentDOM, "F2");
  await name("b.txt");
  await key(window, "s", { ctrlKey: true });
  expect(mocks.write).not.toHaveBeenCalled();
  expect(toast).toHaveBeenLastCalledWith("Wait for the rename to finish, then save");
  disk["b.txt"] = disk["a.txt"] ?? ""; delete disk["a.txt"];
  await act(async () => { finish({ path: "b.txt", from: "a.txt" }); }); await flush();
  await key(window, "s", { ctrlKey: true });
  expect(disk["b.txt"]).toBe("xa\n");
  expect(disk["a.txt"]).toBeUndefined();
});
