// @vitest-environment happy-dom
// An edit made elsewhere reaches an open file without the person leaving and returning to the Editor.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { WORKSPACE } from "../src/paths";

const mocks = vi.hoisted(() => ({ write: vi.fn(), cap: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn(), watch: vi.fn() }));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: mocks, cap: mocks.cap, context: { workspace: "ws-a" }, view: {}, ui: { setTitle: () => {}, toast: () => {} }, handle: () => () => {},
  on: () => () => {},
} }));

let root: HTMLDivElement;
let disk: { text: string; mtime: number };
const watchers = new Map<string, { cb: (c: { name?: string; kind: string }[]) => void; off: ReturnType<typeof vi.fn> }>();
const flush = async (ms = 10) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const need = <T,>(value: T | null | undefined): T => { if (value == null) throw new Error("expected a value"); return value; };
const view = () => need(EditorView.findFromDOM(need(root.querySelector<HTMLElement>(".cm-editor"))));

beforeEach(async () => {
  localStorage.clear(); vi.clearAllMocks(); watchers.clear();
  disk = { text: "one", mtime: 1 };
  mocks.list.mockResolvedValue([{ name: "a.txt", kind: "file" }]);
  mocks.stat.mockImplementation(async () => ({ kind: "file", size: disk.text.length, mtime: disk.mtime }));
  mocks.read.mockImplementation(async () => disk.text);
  mocks.watch.mockImplementation(async (path: string, cb: never) => { const off = vi.fn(); watchers.set(path, { cb, off }); return off; });
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(root.querySelector('.trow[title="a.txt"]')).toBeTruthy());
  await act(async () => { need(root.querySelector<HTMLElement>('.trow[title="a.txt"]')).click(); });
  await vi.waitFor(() => expect(view().state.doc.toString()).toBe("one"));
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("watches the folder of an open file and reloads the file when something else changes it", async () => {
  await vi.waitFor(() => expect(watchers.has(WORKSPACE)).toBe(true));
  disk = { text: "two", mtime: 2 };
  need(watchers.get(WORKSPACE)).cb([{ name: "a.txt", kind: "modified" }]);
  await flush(450);
  expect(view().state.doc.toString()).toBe("two");
});

it("looks once for a burst of changes", async () => {
  await vi.waitFor(() => expect(watchers.size).toBe(1));
  mocks.stat.mockClear();
  const w = need(watchers.get(WORKSPACE));
  for (let i = 0; i < 5; i++) w.cb([{ name: "a.txt", kind: "modified" }]);
  await flush(450);
  expect(mocks.stat).toHaveBeenCalledTimes(1);
});

const closeTab = async () => {
  await vi.waitFor(() => expect(root.querySelector('.tab[title$="a.txt"]')).toBeTruthy());
  await act(async () => { root.querySelector<HTMLElement>('.tab[title$="a.txt"] [aria-label^="Close"], .tab[title$="a.txt"] .tab-x')?.click(); });
};

it("keeps watching the workspace root after its last open file closes, so new files still show in the tree", async () => {
  await vi.waitFor(() => expect(watchers.size).toBe(1));
  await closeTab();
  await flush(50);
  expect(need(watchers.get(WORKSPACE)).off).not.toHaveBeenCalled();
});

it("ends the watch on a folder once its last file is closed and it is collapsed", async () => {
  await act(async () => { render(null, root); });
  watchers.clear();
  mocks.list.mockImplementation(async (p: string) => (p.endsWith("src") ? [{ name: "a.txt", kind: "file" }] : [{ name: "src", kind: "dir" }]));
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(root.querySelector('.trow[title="src"]')).toBeTruthy());
  await act(async () => { need(root.querySelector<HTMLElement>('.trow[title="src"]')).click(); });
  await vi.waitFor(() => expect(root.querySelector('.trow[title="src/a.txt"]')).toBeTruthy());
  await act(async () => { need(root.querySelector<HTMLElement>('.trow[title="src/a.txt"]')).click(); });
  await vi.waitFor(() => expect(watchers.has(`${WORKSPACE}/src`)).toBe(true));
  await closeTab();
  await vi.waitFor(() => expect(root.querySelector('.tab[title$="a.txt"]')).toBeNull());
  expect(need(watchers.get(`${WORKSPACE}/src`)).off).not.toHaveBeenCalled(); // still expanded in the tree, so still followed
  await act(async () => { need(root.querySelector<HTMLElement>('.trow[title="src"]')).click(); });
  await vi.waitFor(() => expect(need(watchers.get(`${WORKSPACE}/src`)).off).toHaveBeenCalled());
  expect(need(watchers.get(WORKSPACE)).off).not.toHaveBeenCalled();
});

it("shows the last of two changes that came while the first was still being read", async () => {
  await vi.waitFor(() => expect(watchers.size).toBe(1));
  const w = need(watchers.get(WORKSPACE));
  let release = () => {};
  mocks.read.mockImplementationOnce(async () => disk.text); // what tells a change from the same text written again
  mocks.read.mockImplementationOnce(async () => { const { text } = disk; await new Promise<void>((r) => { release = r; }); return text; });
  disk = { text: "two", mtime: 2 };
  w.cb([{ name: "a.txt", kind: "modified" }]);
  await flush(450);
  disk = { text: "three", mtime: 3 };
  w.cb([{ name: "a.txt", kind: "modified" }]);
  await flush(450);
  release(); await flush(50);
  expect(view().state.doc.toString()).toBe("three");
});
