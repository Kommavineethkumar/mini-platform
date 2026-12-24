// @vitest-environment happy-dom
// Format document in the real app: from More and from its shortcut, as one undo step, and never touching text that
// does not parse. What the formatter writes is pinned in format.test.ts.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { undo } from "@codemirror/commands";
import { App } from "../src/App";

const host = vi.hoisted(() => ({ disk: {} as Record<string, string>, toasts: [] as string[] }));
const mocks = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn() }));
const listeners = vi.hoisted(() => new Map<string, (data: unknown) => void>());
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  settings: {}, fs: mocks, cap: vi.fn(async () => ({})), context: { workspace: "ws-format" }, view: { params: {} }, handle: () => () => {},
  ui: { setTitle: () => {}, toast: (t: string) => { host.toasts.push(t); } },
  on: (event: string, cb: (data: unknown) => void) => { listeners.set(event, cb); return () => { listeners.delete(event); }; },
} }));

// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

let root: HTMLDivElement;
const name = (p: string) => p.split("/").pop() ?? "";
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const click = async (selector: string) => { const el = root.querySelector<HTMLElement>(selector); expect(el).toBeTruthy(); await act(async () => { el?.click(); }); await flush(); };
const editor = () => EditorView.findFromDOM(root.querySelector(".cm-editor") as HTMLElement) as EditorView;
const text = () => editor().state.doc.toString();
const type = (at: number, insert: string) => act(async () => { editor().dispatch({ changes: { from: at, insert }, userEvent: "input.type" }); });
const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
const rowNamed = (label: string) => rows().find((b) => b.querySelector(".t")?.textContent === label);
const openMore = () => click('.phead button[aria-label="More"]');
const pressRow = async (label: string) => { const row = rowNamed(label); expect(row).toBeTruthy(); await act(async () => { row?.click(); }); await flush(); };
/** The shortcut as the window hears it when the editor's own keymap has not taken it. */
const shortcut = async () => { await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "F", code: "KeyF", shiftKey: true, altKey: true })); }); await flush(); };
async function open(file: string) {
  await click(`.trow[title="${file}"]`);
  await vi.waitFor(() => expect(root.querySelector(".cm-editor")).toBeTruthy());
}

const MESSY = '{"name":"mini","list":[1,2]}\n';
const TIDY = '{\n  "name": "mini",\n  "list": [\n    1,\n    2\n  ]\n}\n';
const BROKEN = '{\n  "name": "mini",\n}\n';

beforeEach(async () => {
  localStorage.clear(); listeners.clear(); vi.clearAllMocks(); host.toasts = [];
  host.disk = { "data.json": MESSY, "broken.json": BROKEN, "tidy.json": TIDY, "util.ts": "export const one = 1;\n" };
  mocks.list.mockImplementation(async () => Object.keys(host.disk).map((n) => ({ name: n, kind: "file" })));
  mocks.stat.mockImplementation(async (p: string) => ({ kind: "file", size: host.disk[name(p)]?.length ?? 0, mtime: 1 }));
  mocks.read.mockImplementation(async (p: string) => host.disk[name(p)] ?? "");
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); }); await flush();
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("formats a JSON file from the More menu, without saving it", async () => {
  await open("data.json");
  await openMore();
  expect(rows().map((b) => b.querySelector(".t")?.textContent)).toEqual(["Find in this file", "Find in files", "Go to line", "Format document", "New file", "Rename file", "Copy path or name…", "Show in Files", "Open a terminal here", "Keyboard shortcuts"]);
  expect(rows().length).toBeLessThanOrEqual(10); // the menu budget
  await pressRow("Format document");
  expect(rows()).toHaveLength(0); // the menu closes on a press
  expect(text()).toBe(TIDY);
  expect(host.toasts).toEqual(["Formatted data.json"]);
  expect(mocks.write).not.toHaveBeenCalled(); // the file on disk changes only when the person saves
  expect(root.querySelector(".sb.unsaved")).toBeTruthy();
});

it("formats from the shortcut, shown beside the menu entry", async () => {
  await open("data.json");
  await openMore();
  expect(rowNamed("Format document")?.textContent).toMatch(/Alt\+Shift\+F|⌥⇧F/);
  await pressRow("Go to line");
  await shortcut();
  expect(text()).toBe(TIDY);
});

it("formats once when the shortcut is pressed while typing in the file", async () => {
  await open("data.json");
  await act(async () => { editor().contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "Ï", code: "KeyF", keyCode: 70, shiftKey: true, altKey: true, bubbles: true, cancelable: true })); });
  await flush();
  expect(text()).toBe(TIDY);
  expect(host.toasts).toEqual(["Formatted data.json"]); // the editor took the key; the window did not run it again
});

it("undoes a format in one step, back to exactly what was typed", async () => {
  await open("data.json");
  await type(1, '"typed":true,');
  const before = text();
  await shortcut();
  expect(text()).not.toBe(before);
  await act(async () => { undo(editor()); });
  expect(text()).toBe(before); // one undo: the format alone, not the typing before it
  await act(async () => { undo(editor()); });
  expect(text()).toBe(MESSY);
});

it("leaves the text untouched and says why when the file does not parse", async () => {
  await open("broken.json");
  await shortcut();
  expect(text()).toBe(BROKEN);
  expect(root.textContent).toContain("Could not format broken.json. Line 2: there is a comma with nothing after it. Nothing was changed.");
  expect(root.querySelector(".sb.saved")).toBeTruthy(); // not even marked as edited
  expect(host.toasts).toEqual([]);
  await act(async () => { undo(editor()); });
  expect(text()).toBe(BROKEN); // nothing was added to undo
});

it("says so when there is nothing to change", async () => {
  await open("tidy.json");
  await shortcut();
  expect(text()).toBe(TIDY);
  expect(host.toasts).toEqual(["tidy.json is already formatted"]);
  expect(root.querySelector(".sb.saved")).toBeTruthy();
});

it("offers Format document only for files it can format, and the shortcut says so elsewhere", async () => {
  await open("util.ts");
  await openMore();
  expect(rowNamed("Format document")).toBeUndefined();
  await pressRow("Go to line");
  await shortcut();
  expect(text()).toBe("export const one = 1;\n");
  expect(host.toasts).toEqual(["Format document works on JSON files only."]);
});
