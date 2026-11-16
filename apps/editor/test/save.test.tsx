// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";

const mocks = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn() }));
vi.mock("@mini/sdk", () => ({ mini: { fs: mocks, context: { workspace: "ws-save" }, on: () => () => {}, handle: () => () => {}, view: {}, ui: { setTitle: () => {}, toast: () => {} } } }));

let root: HTMLDivElement;
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const click = async (selector: string) => { const el = root.querySelector<HTMLElement>(selector); expect(el).toBeTruthy(); await act(async () => { el!.click(); }); await flush(); };

beforeEach(async () => {
  mocks.list.mockResolvedValue([{ name: "a.txt", kind: "file" }, { name: "b.txt", kind: "file" }]);
  mocks.stat.mockResolvedValue({ kind: "file", size: 1, mtime: 1 });
  mocks.read.mockResolvedValue("a");
  mocks.write.mockReset();
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); }); await flush();
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("keeps a dirty tab open when save fails, and after edits during save", async () => {
  await click('.trow[title="a.txt"]');
  const view = EditorView.findFromDOM(root.querySelector('.cm-editor')!)!;
  act(() => { view.dispatch({ changes: { from: 1, insert: "x" } }); }); await flush();
  await click('[aria-label="Close a.txt"]');
  mocks.write.mockRejectedValueOnce(new Error("disk full"));
  const save = () => [...document.querySelectorAll('button')].find((b) => b.textContent === "Save")!;
  await act(async () => { save().click(); }); await flush();
  expect(root.querySelector('[role="tab"]')).toBeTruthy();
  expect(root.textContent).toContain("disk full");
  await click('[aria-label="Close a.txt"]');
  let finish!: () => void;
  mocks.write.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
  await act(async () => { save().click(); }); await flush();
  act(() => { view.dispatch({ changes: { from: 2, insert: "y" } }); });
  await act(async () => { finish(); }); await flush();
  expect(root.querySelector('[role="tab"]')).toBeTruthy();
  expect(root.textContent).toContain("Unsaved");
});
