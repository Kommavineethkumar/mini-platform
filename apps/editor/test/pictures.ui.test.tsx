// @vitest-environment happy-dom
// A picture opens to be looked at, on to the next one without a tab for each, and an SVG's drawing follows its code.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { loadEditorCore } from "../src/editorCoreLazy";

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
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", SVG = '<svg viewBox="0 0 48 24">\n  <rect width="48" height="24"/>\n</svg>\n';
const disk: Record<string, string> = { "a.png": PNG, "b.png": PNG, "c.svg": SVG };
const leaf = (p: string) => p.split("/").pop() ?? "";
// The text's own part loads when the first file opens, so opening a file waits for the text and not for a fixed time.
const settle = async () => { await vi.waitFor(async () => { await flush(); expect(root.querySelector(".cm-editor")).toBeTruthy(); }, 5_000); };
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const click = async (selector: string) => { const el = root.querySelector<HTMLElement>(selector); expect(el).toBeTruthy(); await act(async () => { el?.click(); }); await flush(); };
const view = (): EditorView => {
  const dom = root.querySelector<HTMLElement>(".cm-editor"), v = dom && EditorView.findFromDOM(dom);
  if (!v) throw new Error("the editor is not on screen");
  return v;
};
const start = async () => { root = document.createElement("div"); document.body.appendChild(root); await act(async () => { render(<App />, root); }); await flush(); };
const stop = async () => { await act(async () => { render(null, root); }); root.remove(); await flush(); };

beforeEach(async () => {
  localStorage.clear(); listeners.clear(); kv.data.clear();
  mocks.list.mockImplementation(async () => Object.keys(disk).map((name) => ({ name, kind: "file" })));
  mocks.stat.mockImplementation(async (p: string) => ({ kind: "file", size: disk[leaf(p)]?.length ?? 0, mtime: 1 }));
  mocks.read.mockImplementation(async (p: string, o?: { encoding?: string }) => { if (p.endsWith(".png") && o?.encoding !== "base64") throw Object.assign(new Error("file is not valid UTF-8 text"), { code: "invalid_input" }); return disk[leaf(p)] ?? ""; });
  await loadEditorCore(); // the first load of the text editor takes longer than a flush
  await start();
});
afterEach(stop);

const said = () => root.querySelector(".pic-bar")?.textContent ?? "", tabs = () => [...root.querySelectorAll(".tab .name")].map((e) => e.textContent);
const press = async (label: string) => { await act(async () => { root.querySelector<HTMLElement>(`.pic [aria-label="${label}"]`)?.click(); }); await flush(); };

it("a picture shows with its place in the folder, and the next one takes its tab", async () => {
  await click('.trow[title="a.png"]');
  await vi.waitFor(() => { expect(root.querySelector<HTMLImageElement>(".pic-stage img")?.src).toMatch(/^blob:/); }, 5_000);
  expect(said()).toContain("1 of 3"); expect(said()).toContain("PNG");
  expect(root.textContent).not.toContain("shows only text");
  await press("Next picture in this folder");
  await vi.waitFor(() => { expect(tabs()).toEqual(["b.png"]); }, 5_000);
  expect(said()).toContain("2 of 3");
  await press("Dark ground");
  expect(root.querySelector(".pic-stage")?.classList.contains("on-dark")).toBe(true);
  expect(kv.data.get("mini.editor.pictures.v1")).toMatchObject({ ground: "dark" });
});

it("an SVG opens as its code, and Picture draws what is typed, never as part of the page", async () => {
  await click('.trow[title="c.svg"]'); await settle();
  await act(async () => { const v = view(); v.dispatch({ changes: { from: v.state.doc.toString().indexOf("48 24"), to: v.state.doc.toString().indexOf("48 24") + 5, insert: "96 24" } }); });
  const picture = [...root.querySelectorAll<HTMLElement>('[role="tab"]')].find((b) => b.textContent === "Picture");
  await act(async () => { picture?.click(); }); await flush();
  await vi.waitFor(() => { expect(said()).toContain("96 × 24"); }, 5_000);
  expect(root.querySelector(".pic-stage img")?.getAttribute("src")).toMatch(/^blob:/);
  expect(root.querySelector(".pic-stage svg rect[width='48']")).toBeNull();
});

it("a picture that could not be read for a moment is back when the window is", async () => {
  await click('.trow[title="a.png"]');
  await vi.waitFor(() => { expect(root.querySelector<HTMLImageElement>(".pic-stage img")?.src).toMatch(/^blob:/); }, 5_000);
  const back = async () => { await act(async () => { window.dispatchEvent(new Event("focus")); }); await flush(); };
  const stat = mocks.stat.getMockImplementation();
  mocks.stat.mockImplementation(async () => { throw Object.assign(new Error("away"), { code: "network_error" }); });
  await back();
  expect(root.querySelector(".pic-none")?.textContent).toContain("Can't reach Mini right now");
  if (stat) mocks.stat.mockImplementation(stat);
  await back();
  await vi.waitFor(() => { expect(root.querySelector<HTMLImageElement>(".pic-stage img")?.src).toMatch(/^blob:/); }, 2_000);
});
