// @vitest-environment happy-dom
// A file opened again is at the line it was left at (leftAt.ts), also after the Editor was closed; a named line still wins.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { loadEditorCore } from "../src/editorCoreLazy";
import { leftKey } from "../src/leftAt";

const mocks = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn() }));
const listeners = vi.hoisted(() => new Map<string, (data: unknown) => void>());
const kv = vi.hoisted(() => { const data = new Map<string, unknown>(); return { data, get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => { data.set(k, v); }, delete: async (k: string) => { data.delete(k); } }; });
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  settings: {}, fs: mocks, cap: vi.fn(), kv, context: { workspace: "ws-a" }, view: { params: {} }, handle: () => () => {},
  ui: { setTitle: () => {}, toast: () => {}, toastError: () => {} },
  on: (event: string, cb: (data: unknown) => void) => { listeners.set(event, cb); return () => { listeners.delete(event); }; },
} }));

// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

let root: HTMLDivElement;
const disk: Record<string, string> = { "a.txt": "a\nb\n", "long.txt": Array.from({ length: 60 }, (_, i) => `line ${i + 1}`).join("\n") };
const leaf = (p: string) => p.split("/").pop() ?? "";
// The text's own part loads when the first file opens, so opening a file waits for the text and not for a fixed time.
const settle = async () => { await vi.waitFor(async () => { await flush(); expect(root.querySelector(".cm-editor")).toBeTruthy(); }, 5_000); };
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const click = async (selector: string) => { const el = root.querySelector<HTMLElement>(selector); expect(el).toBeTruthy(); await act(async () => { el?.click(); }); await flush(); if (selector.startsWith(".trow")) await settle(); };
const view = (): EditorView => {
  const dom = root.querySelector<HTMLElement>(".cm-editor"), v = dom && EditorView.findFromDOM(dom);
  if (!v) throw new Error("the editor is not on screen");
  return v;
};
const at = () => { const v = view(), l = v.state.doc.lineAt(v.state.selection.main.head); return [l.number, v.state.selection.main.head - l.from + 1]; };
const goTo = async (line: number, column: number) => { await act(async () => { const v = view(); v.dispatch({ selection: { anchor: v.state.doc.line(line).from + column - 1 } }); }); };
const start = async () => { root = document.createElement("div"); document.body.appendChild(root); await act(async () => { render(<App />, root); }); await flush(); };
const stop = async () => { await act(async () => { render(null, root); }); root.remove(); await flush(); };

beforeEach(async () => {
  localStorage.clear(); listeners.clear(); kv.data.clear();
  mocks.list.mockImplementation(async () => Object.keys(disk).map((name) => ({ name, kind: "file" })));
  mocks.stat.mockImplementation(async (p: string) => ({ kind: "file", size: disk[leaf(p)]?.length ?? 0, mtime: 1 }));
  mocks.read.mockImplementation(async (p: string) => disk[leaf(p)] ?? "");
  await loadEditorCore(); // the first load of the text editor takes longer than a flush
  await start();
});
afterEach(stop);

it("opens a closed file again at the line it was left at, from the list", async () => {
  await click('.trow[title="long.txt"]');
  await goTo(42, 4);
  await click('button[aria-label="Close long.txt"]');
  await click('.trow[title="long.txt"]');
  expect(at()).toEqual([42, 4]);
});

it("comes back there after the Editor was closed, for every file that was open, and stores no words", async () => {
  await click('.trow[title="long.txt"]'); await goTo(42, 4);
  await click('.trow[title="a.txt"]'); await goTo(2, 1);
  await stop();
  const kept = kv.data.get(leftKey("ws-a"));
  expect(kept).toEqual([expect.objectContaining({ path: "a.txt", line: 2 }), expect.objectContaining({ path: "long.txt", line: 42, column: 4 })]);
  expect(JSON.stringify(kept)).not.toContain("line 42");
  await start();
  expect(at()).toEqual([2, 1]);
  await click('.tab[title="long.txt"] .name, .tab .name[title="long.txt"]');
  expect(at()).toEqual([42, 4]);
});

it("goes to a line that was asked for, and to the end of a file that is shorter now", async () => {
  await click('.trow[title="long.txt"]'); await goTo(42, 4);
  await click('button[aria-label="Close long.txt"]');
  await act(async () => { listeners.get("command")?.({ name: "view.params", args: { params: { path: "long.txt", line: 7 } } }); }); await flush();
  expect(at()).toEqual([7, 1]);
  await goTo(42, 4);
  await click('button[aria-label="Close long.txt"]');
  const was = disk["long.txt"] ?? "";
  disk["long.txt"] = "one\ntwo";
  try { await click('.trow[title="long.txt"]'); expect(at()).toEqual([2, 4]); } finally { disk["long.txt"] = was; }
});

it("shows the start of the lines of a file, however far to the side the last one was scrolled", async () => {
  await click('.trow[title="long.txt"]');
  view().scrollDOM.scrollLeft = 180;
  await click('.trow[title="a.txt"]');
  expect(view().scrollDOM.scrollLeft).toBe(0);
});
