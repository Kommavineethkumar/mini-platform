// @vitest-environment happy-dom
// Bold, Italic and Link in the bar that comes up for a selection, in Markdown files only, and their keys.
import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";

const mocks = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn() }));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  settings: {}, fs: mocks, cap: vi.fn(), context: { workspace: "ws-a" }, view: { params: {} }, handle: () => () => {},
  ui: { setTitle: () => {}, toast: () => {}, toastError: () => {} }, on: () => () => {},
} }));

// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

let root: HTMLDivElement;
const disk: Record<string, string> = { "note.md": "the plan today\n", "code.ts": "const plan = 1\n" };
const leaf = (p: string) => p.split("/").pop() ?? "";
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const open = async (name: string) => { await act(async () => { root.querySelector<HTMLElement>(`.trow[title="${name}"]`)?.click(); }); await vi.waitFor(() => { expect(text()).toBe(disk[name]); }); await flush(); };
const view = (): EditorView => {
  const dom = root.querySelector<HTMLElement>(".cm-editor"), v = dom && EditorView.findFromDOM(dom);
  if (!v) throw new Error("the editor is not on screen");
  return v;
};
const text = () => view().state.doc.toString();
const select = async (from: number, to: number) => { await act(async () => { view().dispatch({ selection: { anchor: from, head: to } }); }); await flush(); };
const button = (name: string) => root.querySelector<HTMLButtonElement>(`.sel-actions button[aria-label="${name}"]`);
const press = async (name: string) => { expect(button(name)).toBeTruthy(); await act(async () => { button(name)?.click(); }); await flush(); };
const key = async (k: string) => { const e = new KeyboardEvent("keydown", { key: k, ctrlKey: true, bubbles: true, cancelable: true }); await act(async () => { view().contentDOM.dispatchEvent(e); }); return e.defaultPrevented; };

beforeEach(async () => {
  localStorage.clear();
  mocks.list.mockImplementation(async () => Object.keys(disk).map((name) => ({ name, kind: "file" })));
  mocks.stat.mockImplementation(async (p: string) => ({ kind: "file", size: disk[leaf(p)]?.length ?? 0, mtime: 1 }));
  mocks.read.mockImplementation(async (p: string) => disk[leaf(p)] ?? "");
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); }); await flush();
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("marks the selected words of a Markdown file, keeps them selected, and one Undo takes it back", async () => {
  await open("note.md");
  expect(button("Bold")).toBeNull(); // nothing is selected
  await select(4, 8);
  await press("Bold");
  expect(text()).toBe("the **plan** today\n");
  await press("Italic");
  expect(text()).toBe("the ***plan*** today\n");
  await press("Bold");
  expect(text()).toBe("the *plan* today\n");
  await act(async () => { undo(view()); });
  expect(text()).toBe("the ***plan*** today\n");
  await act(async () => { undo(view()); undo(view()); });
  expect(text()).toBe(disk["note.md"]);
});

it("makes a link and waits for its address", async () => {
  await open("note.md");
  await select(4, 8);
  await press("Link");
  expect(text()).toBe("the [plan]() today\n");
  expect(view().state.selection.main.head).toBe("the [plan](".length);
});

it("answers the keys in Markdown and leaves code alone", async () => {
  await open("note.md");
  await select(4, 8);
  expect(await key("b")).toBe(true);
  expect(text()).toBe("the **plan** today\n");
  await open("code.ts");
  await select(6, 10);
  expect(button("Bold")).toBeNull();
  expect(root.querySelector(".sel-actions")?.textContent).toContain("Explain");
  await key("b");
  expect(text()).toBe(disk["code.ts"]);
});
