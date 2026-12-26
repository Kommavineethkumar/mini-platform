// @vitest-environment happy-dom
// Colours in code, in the Editor: a swatch opens the picker, what is tried is in the text at once, and all of it is one Undo.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { redo, undo } from "@codemirror/commands";
import { EditorSelection } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { recentKey } from "../src/colours/project";
import { loadEditorCore } from "../src/editorCoreLazy";

const CSS = ":root { --paper: #fff; }\n.card {\n  color: #1E90FF;\n  background: var(--paper);\n}\n.b { fill: tomato }\n";
const mocks = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn() }));
const toast = vi.hoisted(() => vi.fn());
const kv = vi.hoisted(() => { const data = new Map<string, unknown>(); return { data, get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => { data.set(k, v); }, delete: async (k: string) => { data.delete(k); } }; });
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  settings: {}, fs: mocks, cap: vi.fn(), kv, context: { workspace: "ws-a" }, view: { params: {} }, handle: () => () => {},
  ui: { setTitle: () => {}, toast, toastError: () => {} }, on: () => () => {},
} }));
// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

let root: HTMLDivElement;
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const view = (): EditorView => { const dom = root.querySelector<HTMLElement>(".cm-editor"), v = dom && EditorView.findFromDOM(dom); if (!v) throw new Error("the editor is not on screen"); return v; };
const line = (n: number) => view().state.doc.line(n).text;
const picker = () => document.querySelector<HTMLElement>(".cp");
const key = async (el: Element | null | undefined, name: string, more: KeyboardEventInit = {}) => { await act(async () => { el?.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...more })); }); await flush(); };
const press = async (n: number) => { await act(async () => { root.querySelectorAll(".cm-colour")[n]?.dispatchEvent(new MouseEvent("mousedown", { button: 0, bubbles: true, cancelable: true })); }); await vi.waitFor(async () => { await flush(); expect(picker()).toBeTruthy(); }, 5_000); };

beforeEach(async () => {
  localStorage.clear(); kv.data.clear(); toast.mockClear();
  mocks.list.mockImplementation(async () => [{ name: "site.css", kind: "file" }]);
  mocks.stat.mockImplementation(async () => ({ kind: "file", size: CSS.length, mtime: 1 }));
  mocks.read.mockImplementation(async () => CSS);
  await loadEditorCore();
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); }); await flush();
  await act(async () => { root.querySelector<HTMLElement>('.trow[title="site.css"]')?.click(); });
  await vi.waitFor(async () => { await flush(); expect(root.querySelectorAll(".cm-colour")).toHaveLength(3); }, 5_000);
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); await flush(); });

it("tries colours in the text and keeps the last one as one step to undo", async () => {
  const v = view();
  await act(async () => { v.dispatch({ changes: { from: v.state.doc.length, insert: "/* a */" }, selection: EditorSelection.create([EditorSelection.cursor(3), EditorSelection.cursor(40)]) }); });
  const before = v.state.doc.toString();
  await press(1);
  const plane = picker()?.querySelector(".cp-plane");
  expect(document.activeElement).toBe(plane);
  // It is read against the ground its rule names, which is a variable of the project.
  await vi.waitFor(async () => { await flush(); expect(picker()?.querySelector(".cp-sub")?.textContent).toBe("on its background"); }, 5_000);
  for (const k of ["ArrowDown", "ArrowDown", "ArrowLeft"]) await key(plane, k);
  expect(line(3)).toMatch(/^ {2}color: #[0-9A-F]{6};$/);
  expect(line(3)).not.toContain("#1E90FF");
  const tried = line(3), radio = [...(picker()?.querySelectorAll<HTMLElement>('[role="radio"]') ?? [])];
  await act(async () => { radio.find((b) => b.textContent === "RGB")?.click(); }); await flush();
  expect(line(3)).toMatch(/^ {2}color: rgb\(\d+ \d+ \d+\);$/);
  await act(async () => { radio.find((b) => b.textContent === "Hex")?.click(); }); await flush();
  expect(line(3)).toBe(tried);
  await key(picker()?.querySelector(".cp-value input"), "Enter");
  expect(picker()).toBeNull();
  const after = v.state.doc.toString();
  act(() => { undo(v); }); expect(v.state.doc.toString()).toBe(before);
  act(() => { redo(v); }); expect(v.state.doc.toString()).toBe(after);
  act(() => { undo(v); undo(v); }); expect(v.state.doc.toString()).toBe(CSS);
  await vi.waitFor(() => expect(kv.data.get(recentKey("ws-a"))).toEqual([tried.slice(9, -1).toLowerCase()]));
});

it("Escape puts the old colour back and leaves nothing to undo", async () => {
  await key(view().contentDOM, "x", {}); // nothing typed: a key alone changes no text
  await press(2);
  await key(picker()?.querySelector(".cp-plane"), "ArrowDown");
  expect(line(6)).not.toContain("tomato");
  await key(picker()?.querySelector(".cp-plane"), "Escape");
  expect(picker()).toBeNull();
  expect(view().state.doc.toString()).toBe(CSS);
  expect(undo(view())).toBe(false);
});

it("lets go when something else writes over the colour, and leaves that alone", async () => {
  await act(async () => { view().dispatch({ selection: { anchor: view().state.doc.line(3).from } }); });
  await key(document.body, "P", { code: "KeyP", altKey: true, shiftKey: true });
  await vi.waitFor(async () => { await flush(); expect(picker()).toBeTruthy(); }, 5_000);
  const v = view(), at = v.state.doc.toString().indexOf("#1E90FF");
  await act(async () => { v.dispatch({ changes: [{ from: 0, insert: "/* new */\n" }, { from: at, to: at + 7, insert: "navy" }] }); });
  await key(picker()?.querySelector(".cp-plane"), "ArrowDown");
  expect(picker()).toBeNull();
  expect(line(4)).toBe("  color: navy;");
  expect(toast).toHaveBeenCalled();
});
