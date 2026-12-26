// @vitest-environment happy-dom
// Several edited files saved in one press, and what is said about one that needs an answer of its own first.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { savedWords, toSave, type SaveTab } from "../src/saveAll";

const f = vi.hoisted(() => ({ disk: new Map<string, string>(), refuse: "", toast: vi.fn<(m: string) => void>() }));
const nameOf = (p: string) => p.split("/").at(-1) ?? "";
vi.mock("@mini/sdk", () => ({ mini: {
  fs: {
    list: async () => [...f.disk.keys()].map((name) => ({ name, kind: "file" })),
    stat: async (p: string) => ({ kind: "file", size: 1, mtime: 1, exists: f.disk.has(nameOf(p)) }),
    read: async (p: string) => f.disk.get(nameOf(p)) ?? Promise.reject(new Error("not there")),
    write: async (p: string, text: string) => { if (nameOf(p) === f.refuse) throw new Error("No permission"); f.disk.set(nameOf(p), text); },
  },
  cap: async () => ({}), kv: { get: async () => undefined, set: async () => {}, delete: async () => {} }, context: { workspace: "ws-all" },
  on: () => () => {}, handle: () => () => {}, view: {}, ui: { setTitle: () => {}, toast: f.toast },
} }));

// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

const { App } = await import("../src/App");
let root: HTMLDivElement;
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const find = (words: string) => [...document.querySelectorAll<HTMLElement>('button, [role="menuitem"], [role="treeitem"]')].find((e) => e.getAttribute("aria-label") === words || e.textContent?.trim().startsWith(words));
const press = async (words: string) => { const e = find(words); if (!e) throw new Error(`no "${words}"`); await act(async () => { e.click(); }); await flush(); };
const edit = async (name: string) => {
  await press(name);
  await vi.waitFor(() => expect(root.querySelector(".cm-content")?.textContent).toBe(f.disk.get(name)));
  const view = EditorView.findFromDOM(root.querySelector<HTMLElement>(".cm-editor") as HTMLElement) as EditorView;
  await act(async () => { view.dispatch({ changes: { from: 0, insert: "new " } }); });
  await flush();
};
const more = async () => { await press("More"); };

beforeEach(async () => {
  localStorage.clear();
  f.disk = new Map([["a.txt", "a"], ["b.txt", "b"], ["c.txt", "c"]]); f.refuse = "";
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); }); await flush();
});
afterEach(() => { act(() => render(null, root)); root.remove(); f.toast.mockClear(); });

it("saves every edited file, and is offered only while more than one waits", async () => {
  await edit("a.txt");
  await more();
  expect(find("Save all files")).toBeUndefined();
  await press("More");
  await edit("b.txt"); await edit("c.txt");
  await more();
  expect(find("Save all files")?.textContent).toContain("3 have unsaved edits");
  await press("Save all files");
  await vi.waitFor(() => expect(f.toast).toHaveBeenLastCalledWith("Saved 3 files"));
  expect([...f.disk.values()]).toEqual(["new a", "new b", "new c"]);
  await more();
  expect(find("Save all files")).toBeUndefined();
});

it("goes on past a file it cannot save, and that one stays unsaved", async () => {
  await edit("a.txt"); await edit("b.txt"); await edit("c.txt");
  f.refuse = "b.txt";
  await more(); await press("Save all files");
  await vi.waitFor(() => expect(f.toast).toHaveBeenLastCalledWith("Saved 2 of 3 files"));
  expect([...f.disk.values()]).toEqual(["new a", "b", "new c"]);
  expect(root.textContent).toContain("Could not save b.txt");
});

it("leaves a file that needs an answer first, and names it", () => {
  const tab = (name: string, more: Partial<SaveTab> = {}): SaveTab => ({ path: `/w/${name}`, name, kind: "text", dirty: true, ...more });
  const tabs = [tab("a.txt"), tab("b.txt", { external: true }), tab("c.txt", { dirty: false }), tab("d.png", { kind: "binary" })];
  expect(toSave(tabs)).toEqual(["/w/a.txt"]);
  expect(savedWords(2, tabs, 0)).toBe("Saved 2 files. b.txt changed on disk, so choose which version to keep.");
  expect(savedWords(1, [tab("Untitled", { draft: true })], 0)).toBe("Saved 1 file. Untitled needs a name first.");
  expect(savedWords(1, [tab("gone.txt", { missing: true })], 0)).toBe("Saved 1 file. gone.txt was moved or deleted, so put it back or save a copy.");
  expect(savedWords(1, [...tabs, tab("Untitled", { draft: true })], 1)).toBe("Saved 1 of 2 files. 2 more need an answer from you first.");
  expect(savedWords(2, [], 0)).toBe("Saved 2 files");
});
