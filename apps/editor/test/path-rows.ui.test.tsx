// @vitest-environment happy-dom
// From a file in the Editor to Files and Terminal, through the app: the More menu, a tab's menu and a row's menu in the file list.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { WORKSPACE } from "../src/paths";

const mocks = vi.hoisted(() => ({ stat: vi.fn(), read: vi.fn(), list: vi.fn(), send: vi.fn(async (_r: unknown) => ({ ok: true })), request: vi.fn(), toast: vi.fn() }));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  settings: {}, fs: mocks, context: { workspace: "ws-a" }, view: { params: {} }, handle: () => () => {}, on: () => () => {},
  ui: { setTitle: () => {}, toast: mocks.toast, toastError: () => {} }, intents: { send: mocks.send }, request: mocks.request,
} }));
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

const BOTH = [{ id: "dev.mini.files", enabled: true }, { id: "dev.mini.terminal", enabled: true }];
const writeText = vi.fn(async () => {});
let root: HTMLDivElement;
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
const names = () => rows().map((b) => b.querySelector(".t")?.textContent);
const pressRow = async (name: string) => { const row = rows().find((b) => b.querySelector(".t")?.textContent === name); expect(row, name).toBeTruthy(); await act(async () => { row?.click(); }); await flush(); };
const click = async (selector: string) => { const el = root.querySelector<HTMLElement>(selector); expect(el, selector).toBeTruthy(); await act(async () => { el?.click(); }); await flush(); };
const more = () => click('.phead button[aria-label="More"]');
const menuOn = async (selector: string, e: Event) => { await act(async () => { root.querySelector(selector)?.dispatchEvent(e); }); await flush(); return e; };
const rightClick = (selector: string) => menuOn(selector, new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: 5, clientY: 5 }));

beforeEach(async () => {
  localStorage.clear(); vi.clearAllMocks(); mocks.request.mockResolvedValue(BOTH);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  const disk: Record<string, string> = { "src/util.ts": "one\ntwo\nthree\nfour\n" };
  const rel = (p: string) => p.replace(/^\$\{workspace\}\/?/, "");
  mocks.list.mockImplementation(async (p: string) => (rel(p) === "src" ? [{ name: "util.ts", kind: "file" }] : [{ name: "src", kind: "dir" }]));
  mocks.stat.mockImplementation(async (p: string) => ({ kind: rel(p) === "src" ? "dir" : "file", size: 5, mtime: 1 }));
  mocks.read.mockImplementation(async (p: string) => disk[rel(p)] ?? "");
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); }); await flush();
  await click('.trow[title="src"]');
  await click('.trow[title="src/util.ts"]');
  await vi.waitFor(() => expect(root.querySelector(".cm-editor")).toBeTruthy());
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("shows the open file in Files, and opens a terminal in its folder, from the More menu", async () => {
  await more();
  expect(rows().length).toBeLessThanOrEqual(10);
  await pressRow("Show in Files");
  expect(mocks.send).toHaveBeenLastCalledWith({ intent: "show.file", data: { path: `${WORKSPACE}/src/util.ts` } });
  await more();
  await pressRow("Open a terminal here");
  expect(mocks.send).toHaveBeenLastCalledWith({ intent: "open.terminal", data: { cwd: `${WORKSPACE}/src` } });
  expect(mocks.send).toHaveBeenCalledTimes(2);
  expect(mocks.request).toHaveBeenCalledTimes(1); // the list is not asked for at every opening
});

it("copies the path with the line, and with both ends of a selection", async () => {
  const v = EditorView.findFromDOM(root.querySelector(".cm-editor") as HTMLElement);
  await act(async () => { v?.dispatch({ selection: { anchor: 5 } }); });
  await more(); await pressRow("Copy path or name…"); await pressRow("Copy path with line");
  expect(writeText).toHaveBeenLastCalledWith("src/util.ts:2");
  expect(mocks.toast).toHaveBeenLastCalledWith("Copied src/util.ts:2");
  await act(async () => { v?.dispatch({ selection: { anchor: 5, head: 10 } }); });
  await more(); await pressRow("Copy path or name…"); await pressRow("Copy path with line");
  expect(writeText).toHaveBeenLastCalledWith("src/util.ts:2-3");
});

it("leaves out an app that is not installed or is turned off", async () => {
  mocks.request.mockResolvedValue([{ id: "dev.mini.files", enabled: false }]);
  await more(); await flush();
  expect(names()).not.toContain("Show in Files");
  expect(names()).not.toContain("Open a terminal here");
  expect(names()).toContain("Copy path or name…");
});

it("a right-click on a file, a folder and a tab offers the same", async () => {
  expect((await rightClick('.trow[title="src/util.ts"]')).defaultPrevented).toBe(true);
  expect(names()).toEqual(["Open", "Go to its tests", "Rename", "Move to folder", "Show in Files", "Open a terminal here", "Copy path", "Move to Trash"]);
  await pressRow("Open a terminal here");
  expect(mocks.send).toHaveBeenLastCalledWith({ intent: "open.terminal", data: { cwd: `${WORKSPACE}/src` } });

  await rightClick('.trow[title="src"]');
  expect(names()).toEqual(["New file here", "Find in this folder", "Rename", "Move to folder", "Show in Files", "Open a terminal here", "Copy path", "Move to Trash"]);
  await pressRow("Open a terminal here");
  expect(mocks.send).toHaveBeenLastCalledWith({ intent: "open.terminal", data: { cwd: `${WORKSPACE}/src` } });

  await rightClick(".tabs .tab .name");
  expect(names()).toEqual(["Go to its tests", "Rename", "Move to folder", "Show in Files", "Open a terminal here", "Copy path", "Close"]);
  await pressRow("Copy path");
  expect(writeText).toHaveBeenLastCalledWith("src/util.ts");
});

it.each([{ key: "F10", shiftKey: true }, { key: "ContextMenu" }])("opens a row's menu from the keyboard with $key", async (key) => {
  const e = await menuOn('.trow[title="src/util.ts"]', new KeyboardEvent("keydown", { ...key, bubbles: true, cancelable: true }));
  expect(e.defaultPrevented).toBe(true);
  expect(names()).toContain("Show in Files");
});

it("a right-click beside the rows is left to the browser", async () => {
  expect((await rightClick(".tree-head")).defaultPrevented).toBe(false);
  expect(rows()).toHaveLength(0);
});

it("goes to a pasted line from Quick open", async () => {
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "p", ctrlKey: true, bubbles: true, cancelable: true })); }); await flush();
  const input = await vi.waitFor(() => { const el = root.querySelector<HTMLInputElement>('input[aria-label="Go to file"]'); if (!el) throw new Error("no field"); return el; });
  await act(async () => { input.value = "/home/me/work/src/util.ts:3"; input.dispatchEvent(new Event("input", { bubbles: true })); }); await flush();
  expect(root.querySelector('[role="option"]')?.textContent).toContain("Line 3");
  await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }); await flush();
  const v = EditorView.findFromDOM(root.querySelector(".cm-editor") as HTMLElement);
  expect(v?.state.doc.lineAt(v.state.selection.main.head).number).toBe(3);
});
