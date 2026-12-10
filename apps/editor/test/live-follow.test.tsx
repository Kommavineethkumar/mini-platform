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

it("ends the watch when the last file of a folder closes", async () => {
  await vi.waitFor(() => expect(watchers.size).toBe(1));
  await act(async () => { root.querySelector<HTMLElement>('[role="tab"][title="a.txt"] [aria-label^="Close"], [role="tab"][title="a.txt"] .tab-x')?.click(); });
  await vi.waitFor(() => expect(need(watchers.get(WORKSPACE)).off).toHaveBeenCalled());
});
