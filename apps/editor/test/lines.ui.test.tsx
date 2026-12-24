// @vitest-environment happy-dom
// Lines you can work with (Labs, `labsLines`) through the app: off, on, flipped while the panel is open, and one Undo.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";

const mocks = vi.hoisted(() => ({
  write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn(), toast: vi.fn(), watch: vi.fn(),
  settings: {} as Record<string, unknown>, heard: new Map<string, Set<(v: unknown) => void>>(),
}));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: mocks, context: { workspace: "ws-lines" }, handle: () => () => {}, view: {}, ui: { setTitle: () => {}, toast: mocks.toast, toastError: () => {} },
  get settings() { return mocks.settings; },
  on: (name: string, fn: (v: unknown) => void) => { const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
} }));

const TEXT = "guests\npear\napple\npear\n\nfig\npear\n";
let root: HTMLDivElement;
const flip = async (on: boolean) => { mocks.settings = { labsLines: on }; await act(async () => { for (const fn of [...(mocks.heard.get("settings") ?? [])]) fn(mocks.settings); }); };
const mount = async () => {
  root = document.createElement("div"); document.body.appendChild(root); await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(root.querySelector('.trow[title="list.txt"]')).not.toBeNull());
  await act(async () => { root.querySelector<HTMLElement>('.trow[title="list.txt"]')?.click(); });
  await vi.waitFor(() => expect(root.querySelector(".cm-content")).not.toBeNull());
  await new Promise((r) => { requestAnimationFrame(r); });
  root.querySelector<HTMLElement>(".cm-content")?.blur();
};
const editor = () => { const el = root.querySelector<HTMLElement>(".cm-editor"); const v = el && EditorView.findFromDOM(el); if (!v) throw new Error("no editor is mounted"); return v; };
const doc = () => editor().state.doc.toString();
const press = async (el: Element | null | undefined) => { if (!el) throw new Error("nothing to press"); await act(async () => { (el as HTMLElement).click(); }); };
const row = () => [...document.querySelectorAll('[role="menuitem"]')].find((m) => m.textContent?.includes("Sort and tidy lines"));
const more = async () => { await press(root.querySelector('[aria-label="More"]')); };
const panel = () => root.querySelector<HTMLElement>(".qo.lines");
const show = async () => { await more(); await press(row()); await vi.waitFor(() => expect(panel()).not.toBeNull()); };
const option = (label: string) => [...(panel()?.querySelectorAll('[role="option"]') ?? [])].find((o) => o.textContent === label);
const key = async (k: string) => { await act(async () => { panel()?.querySelector('[role="listbox"]')?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };

beforeEach(() => {
  mocks.settings = { labsLines: true }; mocks.heard.clear();
  mocks.list.mockResolvedValue([{ name: "list.txt", kind: "file", size: TEXT.length, mtime: 1 }]);
  mocks.stat.mockResolvedValue({ exists: true, kind: "file", size: TEXT.length, mtime: 1 });
  mocks.read.mockResolvedValue(TEXT);
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.clearAllMocks(); localStorage.clear(); });

it("off: the menu as before; flipped off, an open panel goes and the text stays", async () => {
  mocks.settings = {};
  await mount(); await more();
  expect(row()).toBeUndefined();
  await flip(true);
  expect(row()).toBeDefined();
  await press(row());
  await vi.waitFor(() => expect(panel()).not.toBeNull());
  await flip(false);
  expect(panel()).toBeNull();
  expect(doc()).toBe(TEXT);
});

it("with nothing selected it takes the whole file, shows it first, and is one Undo", async () => {
  await mount(); await show();
  expect(panel()?.querySelector(".lines-of")?.textContent).toBe("The whole file, 8 lines");
  await act(async () => { option("Remove repeated lines")?.dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); });
  expect(panel()?.querySelector(".lines-says")?.textContent).toBe("Removes 2 repeated lines");
  expect([...(panel()?.querySelectorAll(".lines-pre .l") ?? [])].map((l) => l.textContent)).toEqual(["guests", "pear", "apple", " ", "fig", " "]);
  expect(doc()).toBe(TEXT);
  await key("Enter");
  expect(panel()).toBeNull();
  expect(doc()).toBe("guests\npear\napple\n\nfig\n");
  expect(root.querySelector(".status .lines-said")?.textContent).toBe("Removed 2 repeated lines");
  expect(mocks.write).not.toHaveBeenCalled();
  await act(async () => { undo(editor()); });
  expect(doc()).toBe(TEXT);
});

it("takes the selected lines in full, leaves the rest, and keeps them selected", async () => {
  await mount();
  await act(async () => { editor().dispatch({ selection: { anchor: 9, head: TEXT.indexOf("\n\nfig") } }); });
  await show();
  expect(panel()?.querySelector(".lines-of")?.textContent).toBe("Lines 2 to 4");
  await press(option("Sort A to Z"));
  expect(doc()).toBe("guests\napple\npear\npear\n\nfig\npear\n");
  const { from, to } = editor().state.selection.main;
  expect(editor().state.sliceDoc(from, to)).toBe("apple\npear\npear");
});

it("keeps an empty last line among the selected ones, so the next command takes the same lines", async () => {
  await mount();
  await act(async () => { editor().dispatch({ selection: { anchor: 7, head: TEXT.indexOf("fig") + 3 } }); });
  await show(); await press(option("Sort A to Z"));
  expect(doc()).toBe("guests\napple\nfig\npear\npear\n\npear\n");
  await show();
  expect(panel()?.querySelector(".lines-of")?.textContent).toBe("Lines 2 to 6");
  await press(option("Remove empty lines"));
  expect(doc()).toBe("guests\napple\nfig\npear\npear\npear\n");
});

it("does nothing when nothing would change, and says why; Escape leaves the text alone", async () => {
  await mount(); await show();
  await press(option("Trim spaces at line ends"));
  expect(panel()?.querySelector(".lines-says")?.textContent).toBe("No spaces at line ends, so nothing would change.");
  await key("Escape");
  expect(panel()).toBeNull();
  expect(doc()).toBe(TEXT);
});
