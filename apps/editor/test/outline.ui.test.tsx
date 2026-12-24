// @vitest-environment happy-dom
// "Read JSON as an outline" (Labs) through the app: it reads the tab's own text, saved or not, leads back to a line, keeps
// the choice for a file, and the switch off leaves the Editor as it was.
import { EditorView } from "@codemirror/view";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";

const mocks = vi.hoisted(() => {
  const kept = new Map<string, unknown>();
  return { write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn(), listeners: new Set<(s: Record<string, unknown>) => void>(), settings: {} as Record<string, unknown>, kept, set: vi.fn(async (k: string, v: unknown) => { kept.set(k, v); }) };
});
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: mocks, intents: { send: async () => ({ ok: true }) }, context: { workspace: "ws-json" }, get settings() { return mocks.settings; },
  kv: { get: async (k: string) => mocks.kept.get(k), set: mocks.set },
  on: (name: string, fn: (s: Record<string, unknown>) => void) => { if (name !== "settings") return () => {}; mocks.listeners.add(fn); return () => { mocks.listeners.delete(fn); }; },
  handle: () => () => {}, view: {}, ui: { setTitle: () => {}, toast: () => {}, toastError: () => {} },
} }));

const KEY = "mini.editor.outline.v1";
const FILES: Record<string, string> = { "a.json": '{\n  "name": "Mini",\n  "size": 12\n}\n', "bad.json": '{\n  "name": oops\n}\n', "b.ts": "let a = 1;\n" };
const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("missing"); return x; };
let root: HTMLDivElement;
const start = async () => { root = document.createElement("div"); document.body.appendChild(root); await act(async () => { render(<App />, root); }); };
const stop = () => { act(() => render(null, root)); root.remove(); };
const open = async (name: string) => {
  await vi.waitFor(() => expect(root.querySelector(`.trow[title="${name}"]`)).not.toBeNull());
  await act(async () => { must(root.querySelector<HTMLElement>(`.trow[title="${name}"]`)).click(); });
  await vi.waitFor(() => expect(root.querySelector(`.tabs .tab[data-on="true"][title="${name}"]`)).not.toBeNull());
};
const tab = (label: string) => [...root.querySelectorAll<HTMLElement>('[aria-label="View"] [role="tab"]')].find((b) => b.textContent === label);
const pick = async (label: string) => { await act(async () => { must(tab(label)).click(); }); };
const rows = () => [...root.querySelectorAll('.jv [role="treeitem"]')].map((r) => r.getAttribute("aria-label"));
const editor = () => must(EditorView.findFromDOM(must(root.querySelector<HTMLElement>(".cm-editor"))));
const frame = () => act(async () => { await new Promise((r) => setTimeout(r, 40)); });

beforeEach(() => {
  vi.spyOn(EditorView.prototype, "focus").mockImplementation(() => {}); // the test DOM tells CodeMirror of a selection in the middle of its own update
  mocks.settings = { labsJsonView: true }; mocks.listeners.clear(); mocks.kept.clear(); mocks.set.mockClear(); mocks.write.mockReset();
  mocks.list.mockResolvedValue(Object.keys(FILES).map((name) => ({ name, kind: "file" })));
  mocks.stat.mockImplementation(async () => ({ kind: "file", size: 30, mtime: 1 }));
  mocks.read.mockImplementation(async (p: string) => FILES[p.slice(p.lastIndexOf("/") + 1)]);
});
afterEach(() => { stop(); localStorage.clear(); });

it("with the switch off nothing is added, read or kept", async () => {
  mocks.settings = {};
  mocks.kept.set(KEY, { "ws-json": ["a.json"] });
  await start(); await open("a.json");
  expect(tab("Outline")).toBeUndefined();
  expect(root.querySelector(".jv")).toBeNull();
  expect(mocks.set.mock.calls.some(([k]) => k === KEY)).toBe(false);
});

it("opens as text, and Outline reads what is typed, without writing anything", async () => {
  await start(); await open("a.json");
  expect(tab("Edit")?.getAttribute("aria-selected")).toBe("true");
  await act(async () => { editor().dispatch({ changes: { from: 1, insert: '"new": true,' } }); });
  await pick("Outline");
  await vi.waitFor(() => expect(rows()).toEqual(["3 fields", "new: true", "name: Mini", "size: 12"]));
  expect(root.querySelector(".status")?.textContent).toContain("Outline · read-only");
  expect(mocks.write).not.toHaveBeenCalled();
  await open("b.ts");
  expect(tab("Outline")).toBeUndefined();
});

it("Go to line shows the text there; the file still opens as an outline next time", async () => {
  await start(); await open("a.json"); await pick("Outline");
  await vi.waitFor(() => expect(rows()).toHaveLength(3));
  await act(async () => { must(root.querySelector<HTMLElement>('[aria-label^="size"] .jv-pick')).click(); });
  await frame();
  expect(tab("Edit")?.getAttribute("aria-selected")).toBe("true");
  expect(editor().state.doc.lineAt(editor().state.selection.main.head).text).toContain('"size"');
  expect(mocks.kept.get(KEY)).toEqual({ "ws-json": ["a.json"] });
  stop(); localStorage.clear();
  await start(); await open("a.json");
  await vi.waitFor(() => expect(rows()).toHaveLength(3));
  await pick("Edit");
  expect(mocks.kept.get(KEY)).toEqual({});
});

it("a text that can't be read says so and leads to the place", async () => {
  await start(); await open("bad.json"); await pick("Outline");
  await vi.waitFor(() => expect(root.textContent).toContain("oops is not a JSON value."));
  await act(async () => { must([...root.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent === "Go to line 2")).click(); });
  await frame();
  expect(editor().state.sliceDoc(editor().state.selection.main.head).startsWith("oops")).toBe(true);
});
