// @vitest-environment happy-dom
// Write beside the preview (Labs, `labsBeside`) through the app: off, on, and flipped while a file is open.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";

const mocks = vi.hoisted(() => ({
  write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn(), send: vi.fn(),
  settings: {} as Record<string, unknown>, heard: new Map<string, Set<(v: unknown) => void>>(), kept: new Map<string, unknown>(), kvGet: vi.fn(),
}));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: mocks, intents: { send: mocks.send }, context: { workspace: "ws-beside" }, handle: () => () => {}, view: {}, ui: { setTitle: () => {}, toast: () => {} },
  get settings() { return mocks.settings; },
  on: (name: string, fn: (v: unknown) => void) => { const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
  kv: { get: async (k: string) => { mocks.kvGet(k); return mocks.kept.get(k); }, set: async (k: string, v: unknown) => { mocks.kept.set(k, v); }, delete: async () => {}, list: async () => [] },
} }));

const KEY = "mini.editor.beside.v1";
const TEXT = "# Launch week\n\nThe van leaves at nine.\n\n- [ ] Book the hall\n- [x] Print the posters\n";
let root: HTMLDivElement, width = 900;
const watched: { el: Element; fn: ResizeObserverCallback }[] = [];
class Watch { constructor(private fn: ResizeObserverCallback) {} observe(el: Element) { watched.push({ el, fn: this.fn }); } unobserve() {} disconnect() { for (let i = watched.length - 1; i >= 0; i--) if (watched[i]?.fn === this.fn) watched.splice(i, 1); } }
const resize = async (w: number) => { width = w; await act(async () => { for (const x of [...watched]) if (x.el.classList.contains("body")) x.fn([{ contentRect: { width: w } } as ResizeObserverEntry], {} as ResizeObserver); }); };
const flip = async (on: boolean) => { mocks.settings = { labsBeside: on }; await act(async () => { for (const fn of [...(mocks.heard.get("settings") ?? [])]) fn(mocks.settings); }); };
const mount = async () => { root = document.createElement("div"); document.body.appendChild(root); await act(async () => { render(<App />, root); }); };
const open = async (name: string) => {
  const row = () => root.querySelector<HTMLElement>(`.trow[title="${name}"]`);
  await vi.waitFor(() => expect(row()).not.toBeNull());
  await act(async () => { row()?.click(); });
  await vi.waitFor(() => expect(root.querySelector(`.tabs .tab[data-on="true"][title="${name}"]`)).not.toBeNull());
  // happy-dom reports a selection change in the middle of a CodeMirror update, which a focused editor refuses.
  await new Promise((r) => { requestAnimationFrame(r); });
  root.querySelector<HTMLElement>(".cm-content")?.blur();
};
const views = () => [...root.querySelectorAll<HTMLElement>('[aria-label="View"] [role="tab"]')];
const labels = () => views().map((b) => b.textContent);
const pick = async (label: string) => { await act(async () => { views().find((b) => b.textContent === label)?.click(); }); };
const now = () => views().find((b) => b.getAttribute("aria-selected") === "true")?.textContent;
const editor = () => { const el = root.querySelector<HTMLElement>(".cm-editor"); const v = el && EditorView.findFromDOM(el); if (!v) throw new Error("no editor is mounted"); return v; };
const page = () => root.querySelector<HTMLElement>(".beside-page");

beforeEach(() => {
  width = 900; watched.length = 0; mocks.heard.clear(); mocks.kept.clear(); mocks.kvGet.mockClear();
  vi.stubGlobal("ResizeObserver", Watch);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width);
  mocks.list.mockResolvedValue([{ name: "plan.md", kind: "file" }, { name: "plain.txt", kind: "file" }]);
  mocks.stat.mockResolvedValue({ kind: "file", size: 1, mtime: 1 });
  mocks.read.mockResolvedValue(TEXT);
  mocks.send.mockReset().mockResolvedValue({ ok: true });
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("off: the View control is as before and nothing of the lab is read", async () => {
  mocks.settings = {}; mocks.kept.set(KEY, { on: true, part: 0.5 });
  await mount(); await open("plan.md");
  expect(labels()).toEqual(["Edit", "Preview", "Changes"]);
  expect(page()).toBeNull();
  expect(root.querySelector(".body")?.className).toBe("body");
  expect(mocks.kvGet.mock.calls.flat()).not.toContain(KEY);
});

it("on: Both shows the page beside the text, follows typing, and is remembered", async () => {
  mocks.settings = { labsBeside: true };
  await mount(); await open("plan.md");
  expect(labels()).toEqual(["Edit", "Both", "Preview", "Changes"]);
  expect(now()).toBe("Edit");
  await pick("Both");
  expect(now()).toBe("Both");
  await vi.waitFor(() => expect(page()?.querySelector("h1")?.textContent).toBe("Launch week"));
  expect(root.querySelector(".cm-host")?.className).toBe("cm-host");
  const v = editor();
  await act(async () => { v.dispatch({ changes: { from: 2, to: 8, insert: "Opening" } }); });
  await vi.waitFor(() => expect(page()?.querySelector("h1")?.textContent).toBe("Opening week"));
  expect(mocks.kept.get(KEY)).toEqual({ on: true, part: 0.5 });
  // Preview and Diff still take the whole place, and other files stay as they were.
  await pick("Preview");
  expect(page()).toBeNull();
  expect(root.querySelector('[aria-label="Preview of plan.md"]')).not.toBeNull();
  await open("plain.txt");
  expect(labels()).toEqual(["Edit", "Changes"]);
});

it("a ticked task is ticked in the text as one Undo step; a press on the page moves the caret", async () => {
  mocks.settings = { labsBeside: true }; mocks.kept.set(KEY, { on: true, part: 0.5 });
  await mount(); await open("plan.md");
  await vi.waitFor(() => expect(page()?.querySelectorAll("input")).toHaveLength(2));
  const v = editor(), box = page()?.querySelector<HTMLInputElement>("input");
  expect(box?.getAttribute("aria-label")).toBe("Book the hall");
  await act(async () => { v.dispatch({ changes: { from: v.state.doc.length, insert: "Typed" }, userEvent: "input.type" }); });
  await act(async () => { box?.click(); });
  expect(v.state.doc.line(5).text).toBe("- [x] Book the hall");
  expect(page()?.querySelector("input")).toBe(box);
  await act(async () => { undo(v); });
  expect(v.state.doc.toString()).toBe(`${TEXT}Typed`);
  await vi.waitFor(() => expect(page()?.querySelector<HTMLInputElement>("input")?.checked).toBe(false));
  await act(async () => { page()?.querySelector<HTMLElement>("p")?.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 })); });
  expect(v.state.doc.lineAt(v.state.selection.main.head).number).toBe(3);
});

it("goes back to Edit when the pane is narrow and returns when it is wide", async () => {
  mocks.settings = { labsBeside: true }; mocks.kept.set(KEY, { on: true, part: 0.5 });
  await mount(); await open("plan.md");
  await vi.waitFor(() => expect(now()).toBe("Both"));
  await resize(500);
  expect(labels()).toEqual(["Edit", "Preview", "Changes"]);
  expect(now()).toBe("Edit");
  await pick("Preview"); await pick("Edit");
  await resize(900);
  expect(now()).toBe("Both");
});

it("flipped while open: the text and the selection stay, both ways", async () => {
  mocks.settings = {};
  await mount(); await open("plan.md");
  const v = editor();
  await act(async () => { v.dispatch({ changes: { from: 0, insert: "x" }, selection: { anchor: 4, head: 9 } }); });
  await flip(true);
  await pick("Both");
  await vi.waitFor(() => expect(page()).not.toBeNull());
  await flip(false);
  expect(page()).toBeNull();
  expect(labels()).toEqual(["Edit", "Preview", "Changes"]);
  expect(editor()).toBe(v);
  expect([v.state.selection.main.anchor, v.state.selection.main.head, v.state.doc.toString()]).toEqual([4, 9, `x${TEXT}`]);
  await flip(true);
  expect(now()).toBe("Both");
});

it("the divider moves with the arrow keys and its place is kept", async () => {
  mocks.settings = { labsBeside: true }; mocks.kept.set(KEY, { on: true, part: 0.5 });
  await mount(); await open("plan.md");
  await vi.waitFor(() => expect(page()).not.toBeNull());
  const bar = root.querySelector<HTMLElement>(".beside-bar");
  const press = (key: string) => act(async () => { bar?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
  await press("ArrowRight");
  expect(bar?.getAttribute("aria-valuenow")).toBe("52");
  await press("End");
  expect(mocks.kept.get(KEY)).toEqual({ on: true, part: 1 - 300 / 900 });
  await press("Enter");
  expect(bar?.getAttribute("aria-valuetext")).toBe("Text 50%, preview 50%");
});
