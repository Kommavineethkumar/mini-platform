// @vitest-environment happy-dom
// Living seams: the Editor reports a paste or drop that CodeMirror takes into the open file, by kind only, never the code.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { makeSeam } from "@mini/sdk/seam";

const mocks = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn() }));
const kv = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn(), delete: vi.fn() }));
vi.mock("@mini/sdk", () => ({ mini: { fs: mocks, kv, context: { workspace: "ws-seams" }, on: () => () => {}, handle: () => () => {}, view: {}, ui: { setTitle: () => {}, toast: () => {} } } }));

let root: HTMLDivElement;
let sent: Record<string, unknown>[];
let t = 0;
let stop: () => void;
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const editorView = () => vi.waitFor(() => {
  const el = root.querySelector<HTMLElement>(".cm-editor");
  if (!el) throw new Error("the editor is not showing yet");
  const view = EditorView.findFromDOM(el) as EditorView;
  // Under load the file can still be loading; paste into the view that holds it, not one about to be replaced.
  if (view.state.doc.toString() !== "a") throw new Error("the file is not open yet");
  return view;
});

beforeEach(async () => {
  localStorage.clear();
  const { App } = await import("../src/App");
  const { watchSeams } = await import("../src/seams");
  mocks.list.mockResolvedValue([{ name: "a.txt", kind: "file" }]);
  mocks.stat.mockResolvedValue({ kind: "file", size: 1, mtime: 1 });
  mocks.read.mockResolvedValue("a");
  kv.get.mockResolvedValue(undefined);
  sent = [];
  stop = watchSeams(makeSeam((p) => sent.push(p), () => t, () => document));
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); }); await flush();
  await act(async () => { root.querySelector<HTMLElement>('.trow[title="a.txt"]')?.click(); }); await flush();
});
afterEach(() => { stop(); act(() => render(null, root)); root.remove(); });

const fire = async (target: Element, type: "paste" | "drop", types: string[], data: Record<string, string>) => {
  // happy-dom fires selectionchange in the middle of CodeMirror's own selection write, which CodeMirror cannot take; with
  // the editor unfocused it leaves the DOM selection alone. A real engine does neither.
  (document.activeElement as HTMLElement | null)?.blur?.();
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(e, type === "paste" ? "clipboardData" : "dataTransfer", { value: { types, files: [], items: [], getData: (k: string) => data[k] ?? "", dropEffect: "none" } });
  target.dispatchEvent(e);
  await flush();
  t += 1000;
};

it("reports text pasted into the open file, and never the code", async () => {
  const view = await editorView();
  await fire(view.contentDOM, "paste", ["text/plain"], { "text/plain": "const secret = 1;" });
  expect(view.state.doc.toString()).toContain("const secret = 1;"); // CodeMirror took it
  await vi.waitFor(() => expect(sent).toEqual([{ kind: "text", landing: expect.stringMatching(/^el/) }]));
  expect(JSON.stringify(sent)).not.toContain("secret");
});

it("reports a link pasted into the open file as a link", async () => {
  const view = await editorView();
  await fire(view.contentDOM, "paste", ["text/plain"], { "text/plain": "https://example.com/docs" });
  await vi.waitFor(() => expect(sent).toEqual([{ kind: "link", landing: expect.stringMatching(/^el/) }]));
});

it("does nothing on an SDK without seams", async () => {
  const { watchSeams } = await import("../src/seams");
  expect(() => watchSeams(undefined)()).not.toThrow();
});
